// The commands of retirement, investment and Bitcoin accounts, of the same shape as those of register.js. A value change
// and a contribution are entries with `flow`; a Bitcoin movement holds satoshis. None of them is income or spending.
// Nothing is fetched: a value and a price are what the user or an imported file says.

import { editRecord, liveIds } from '../kit/merge.js';
import { balanceThrough } from './balance.js';
import { confirmedEdit, contributionProblem, freeId } from './register.js';
import { INVESTMENT_TYPES, isDate, makeEntry, makeTransfer, manifest } from './schema.js';

const refused = (code, message) => ({ ok: false, code, message });
const done = (data, id) => ({ ok: true, data, id });
const live = (data, name, id) => (liveIds(data, manifest).get(name).has(id) ? data[name].find(r => r.id === id) : undefined);

// The live, open account of one of the types, or a refusal.
function accountFor(data, id, types, what) {
  const account = live(data, 'accounts', id);
  if (!account || !types.includes(account.type)) return { problem: refused('not-found', `That ${what} account is not there.`) };
  if (account.status === 'closed') return { problem: refused('closed', 'This account is closed. Reopen it first.') };
  return { account };
}

function added(data, factory) {
  let record;
  try {
    record = factory();
  } catch (error) {
    return refused('invalid', error.message);
  }
  return done({ ...data, entries: [...data.entries, record] }, record.id);
}

// The value a statement shows on a date: the difference from what the register had then becomes a dated value change,
// kept as that amount whatever is changed before it later. `shownDeltaCents` is the difference the user was shown.
export function updateValue(data, { accountId, valueCents, date, memo = '', shownDeltaCents }, now) {
  const { account, problem } = accountFor(data, accountId, INVESTMENT_TYPES, 'retirement or investment');
  if (problem) return problem;
  if (!Number.isSafeInteger(valueCents)) return refused('invalid', 'Enter the value the statement shows.');
  if (!isDate(date)) return refused('invalid', 'Enter the date of the value.');
  if (date < account.openingDate) {
    return refused('invalid', `This account starts on ${account.openingDate}. Change its opening date first.`);
  }
  const was = balanceThrough(data, accountId, date);
  const delta = was === null ? NaN : valueCents - was;
  if (!Number.isSafeInteger(delta)) return refused('invalid', 'The change cannot be worked out exactly.');
  if (shownDeltaCents !== undefined && shownDeltaCents !== delta) {
    return refused('balance-changed', 'The entries changed while you were typing. Check the change and try again.');
  }
  if (delta === 0) return refused('no-change', 'The value on that date is already this. There is nothing to record.');
  // The same update on two devices is one record.
  const id = freeId(data.entries, `val:${accountId}:${date}:${delta}`);
  return added(data, () => makeEntry(
    { accountId, date, payee: 'Value change', memo, amountCents: delta, flow: 'value' }, now, id,
  ));
}

// Money put in that came through none of the accounts here: from pay ('employee') or from an employer ('match').
export function addContribution(data, { accountId, cents, date, source, memo = '', taxTreatment, limitYear }, now) {
  const { problem } = accountFor(data, accountId, [...INVESTMENT_TYPES, 'hsa'], 'retirement, investment or HSA');
  if (problem) return problem;
  if (!Number.isSafeInteger(cents) || cents <= 0) return refused('invalid', 'Enter an amount above zero.');
  if (!isDate(date)) return refused('invalid', 'Enter the date of the contribution.');
  if (source !== 'employee' && source !== 'match') return refused('invalid', 'Say whether it is yours or the employer’s.');
  const id = freeId(data.entries, `contrib:${accountId}:${date}:${source}:${cents}`);
  const payee = source === 'match' ? 'Employer match' : 'Employee contribution';
  const result = added(data, () => makeEntry({
    accountId, date, payee, memo, amountCents: cents, flow: source,
    ...(taxTreatment && { taxTreatment }), ...(limitYear && { limitYear }),
  }, now, id));
  return result.ok ? contributionProblem(data, result.data.entries.at(-1)) ?? result : result;
}

export const BITCOIN_MOVES = [['buy', 'Buy'], ['sell', 'Sell'], ['in', 'Received'], ['out', 'Sent']];

// Which move a record with satoshis is, as the Bitcoin account `accountId` sees it.
export function moveOf(record, accountId) {
  if (record.type === 'transfer') return record.toAccountId === accountId ? 'buy' : 'sell';
  return record.sats > 0 ? 'in' : 'out';
}

// A Bitcoin movement, new or with `id` changed. Buy and Sell are a transfer with `otherAccountId`, of `cents` dollars;
// Received and Sent are quantity alone. `sats` is above zero either way. `priceCents` is a price the user typed.
export function saveBitcoin(data, input, now) {
  const { id, accountId, move, date, sats, cents, otherAccountId, memo = '', priceCents } = input;
  const { problem } = accountFor(data, accountId, ['bitcoin'], 'Bitcoin');
  if (problem) return problem;
  if (!BITCOIN_MOVES.some(([one]) => one === move)) return refused('invalid', 'Choose what happened.');
  if (!isDate(date)) return refused('invalid', 'Enter the date.');
  if (!Number.isSafeInteger(sats) || sats <= 0) return refused('invalid', 'Enter a quantity of Bitcoin above zero.');
  const trade = move === 'buy' || move === 'sell';
  const old = id === undefined ? undefined : live(data, 'entries', id);
  if (id !== undefined && !old) return refused('not-found', 'That record is not there.');
  if (old && ((old.type === 'transfer') !== trade || (trade && (old.toAccountId === accountId) !== (move === 'buy'))
    || (!trade && old.amountCents && (old.amountCents > 0) !== (move === 'in')))) {
    return refused('invalid', 'This cannot be turned into the other kind of movement. Delete it and record it again.');
  }
  const fields = { date, memo, ...(priceCents !== undefined && { priceCents }) };
  if (trade) {
    if (!Number.isSafeInteger(cents) || cents <= 0) return refused('invalid', 'Enter the dollars paid or received.');
    const other = live(data, 'accounts', otherAccountId);
    if (!other || other.type === 'bitcoin') return refused('bad-account', 'Choose the account the dollars came from or went to.');
    if (other.status === 'closed' && old?.fromAccountId !== other.id && old?.toAccountId !== other.id) {
      return refused('closed', `${other.name} is closed.`);
    }
    const [fromAccountId, toAccountId] = move === 'buy' ? [otherAccountId, accountId] : [accountId, otherAccountId];
    Object.assign(fields, { fromAccountId, toAccountId, amountCents: cents, [move === 'buy' ? 'toSats' : 'fromSats']: sats });
  } else {
    Object.assign(fields, { accountId, sats: move === 'in' ? sats : 0 - sats });
  }
  if (old) return confirmedEdit(data, old, fields, input, now);
  const stem = `btc:${accountId}:${date}:${move}:${sats}:${trade ? cents : 0}`;
  return added(data, () => (trade ? makeTransfer(fields, now, freeId(data.entries, stem))
    : makeEntry({ ...fields, amountCents: 0, payee: move === 'in' ? 'Bitcoin received' : 'Bitcoin sent' },
      now, freeId(data.entries, stem))));
}

// A price per Bitcoin the user types, with its date.
export function setBitcoinPrice(data, { accountId, priceCents, priceDate }, now) {
  const { account, problem } = accountFor(data, accountId, ['bitcoin'], 'Bitcoin');
  if (problem) return problem;
  if (!Number.isSafeInteger(priceCents) || priceCents <= 0) return refused('invalid', 'Enter a price above zero.');
  if (!isDate(priceDate)) return refused('invalid', 'Enter the date of the price.');
  const record = editRecord(account, { priceCents, priceDate }, manifest.collections.accounts, now);
  return done({ ...data, accounts: data.accounts.map(a => (a.id === accountId ? record : a)) }, accountId);
}
