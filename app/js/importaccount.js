// Adding the account while importing: its name and type, the opening balance worked back from the bank's figure, which
// account a file is for, and writing the account and the rows as one change. Pure: no DOM or storage.

import { editRecord, liveIds } from '../kit/merge.js';
import { effectOn, importQuestion, importShift, shiftAccount } from './balance.js';
import { accountsWithRows, applyImport } from './importing.js';
import { DEBT_TYPES, addAccount } from './register.js';
import { MONEY_TYPES, manifest, normalizePayee, satsOn } from './schema.js';
import { accountList, nameKey } from './view.js';
import { SHORT_TYPE_NAMES } from './wording.js';

const FILE_TYPES = { CHECKING: 'checking', SAVINGS: 'savings', MONEYMRKT: 'savings', CREDITCARD: 'credit', CREDITLINE: 'credit' };
// The type an OFX statement says, or '' where it does not.
export const typeFromFile = accountType => FILE_TYPES[accountType] ?? '';

// The name, or with ' 2', ' 3' … where an account (open or closed) has it.
export function freeName(data, name) {
  const live = liveIds(data, manifest).get('accounts');
  const taken = new Set(data.accounts.filter(a => live.has(a.id)).map(a => nameKey(a.name)));
  let found = name;
  for (let n = 2; taken.has(nameKey(found)); n += 1) found = `${name} ${n}`;
  return found;
}

// The default name: "Institution - Type", or the type alone without an institution. '' until the type is known.
export const defaultName = (data, institution, type) => (SHORT_TYPE_NAMES[type] ? freeName(data,
  [institution.trim(), SHORT_TYPE_NAMES[type]].filter(Boolean).join(' - ')) : '');

// The import's, where the institution is always asked for: '' until both are known.
export const accountName = (data, institution, type) => (institution.trim() ? defaultName(data, institution, type) : '');

// Institutions already used: those of the import settings, and what stands before " - " in an account's name.
export function knownInstitutions(data) {
  const profiles = liveIds(data, manifest).get('importProfiles');
  const accounts = liveIds(data, manifest).get('accounts');
  const found = [
    ...(data.importProfiles ?? []).filter(p => profiles.has(p.id)).map(p => p.institution),
    ...data.accounts.filter(a => accounts.has(a.id) && a.name.includes(' - ')).map(a => a.name.split(' - ')[0]),
  ].map(name => name.trim()).filter(Boolean);
  return [...new Map(found.map(name => [nameKey(name), name])).values()].sort((a, b) => a.localeCompare(b));
}

// ---------------------------------------------------------------- the opening balance

const posted = rows => rows.filter(row => !row.pending);

// The balance column as the bank's figure: it must add up row by row, in one order of the file, and every way it does
// must give one answer. Signed as stored: money owed is negative.
function fromColumn(rows, type) {
  const list = posted(rows);
  const found = [];
  if (list.length && list.every(row => Number.isSafeInteger(row.balanceCents))) {
    for (const order of [list, [...list].reverse()]) {
      // A card or loan may show what is owed, which a purchase (negative) raises.
      for (const sign of DEBT_TYPES.includes(type) ? [1, -1] : [1]) {
        const adds = order.every((row, i) => !i || (row.date >= order[i - 1].date
          && sign * (row.balanceCents - order[i - 1].balanceCents) === row.cents));
        if (adds) {
          const last = order.at(-1);
          found.push({ balanceCents: sign * last.balanceCents || 0, date: last.date,
            opening: sign * order[0].balanceCents - order[0].cents });
        }
      }
    }
  }
  return found.length && found.every(one => one.opening === found[0].opening && one.balanceCents === found[0].balanceCents)
    ? found[0] : null;
}

// What the file says of the balance: {balanceCents, date, settled, why}. `balanceCents` null where it gives none.
// `settled` false: the opening balance must not be filled in from it, and `why` says so. `statement` is an OFX one;
// without it the rows of a CSV carry `balanceCents` where it has a balance column.
export function bankFigure({ statement, rows, held, type }) {
  const none = why => ({ balanceCents: null, date: null, settled: false, why });
  const debt = DEBT_TYPES.includes(type);
  let figure;
  let why = '';
  // A card or loan the file shows as positive: which way round it is cannot be told.
  let unsigned = false;
  if (statement) {
    const { balanceCents, balanceDate, endDate } = statement;
    if (balanceCents === null || balanceCents === undefined) return none('The file gives no balance.');
    figure = { balanceCents, date: balanceDate };
    if (!balanceDate) why = 'The file does not say the date of its balance.';
    else if (!endDate) why = 'The file does not say how far its transactions go, so some before the balance may be missing.';
    else if (endDate < balanceDate) why = `The transactions listed stop at ${endDate}, before the balance of ${balanceDate}.`;
    else if (posted(rows).length && posted(rows).every(row => row.date > balanceDate)) {
      why = 'Every transaction is dated after the balance.';
    } else if (debt && balanceCents > 0) {
      why = 'The bank’s figure is positive: some banks mean money owed by it, others a credit.';
      unsigned = true;
    }
  } else {
    if (!rows.some(row => row.balanceCents !== undefined)) return none('The file gives no balance.');
    if (!type) return none('Choose the type, so that the balance column can be read.');
    figure = fromColumn(rows, type);
    if (!figure) return none('The balance column does not add up row by row in one way, so it is not used.');
    figure = { balanceCents: figure.balanceCents, date: figure.date };
  }
  if (!why && held.length) {
    why = `${held.length === 1 ? 'A row is' : `${held.length} rows are`} held back, so what came before the first `
      + 'imported row cannot be worked out exactly.';
  }
  return { ...figure, settled: !why, why, ...(unsigned && { unsigned }) };
}

const total = rows => rows.reduce((sum, row) => sum + row.cents, 0);

// The balance before `firstDate`: the bank's, less what the file lists from that date up to it. Null if not exact.
export function openingFrom(figure, rows, firstDate) {
  const found = figure.balanceCents - total(posted(rows).filter(row => row.date >= firstDate && row.date <= figure.date));
  return Number.isSafeInteger(found) ? found : null;
}

// What an account opened with `openingCents` and given `added` shows as of `date`.
export const balanceWith = (openingCents, added, date) => openingCents + total(added.filter(row => row.date <= date));

// ---------------------------------------------------------------- which account

const bitcoinName = institution => `${institution.trim()} - Bitcoin`;

// The open Bitcoin account that holds this institution's, or null: the one of the default name, else the only one whose
// name starts with the institution (as " 2" does, or a name the user changed the end of).
export function bitcoinAccount(data, institution, notId) {
  if (!institution.trim()) return null;
  const wanted = nameKey(bitcoinName(institution));
  const open = accountList(data).filter(a => a.id !== notId && a.type === 'bitcoin');
  const theirs = open.filter(a => nameKey(a.name).startsWith(nameKey(`${institution.trim()} - `)));
  return (open.find(a => nameKey(a.name) === wanted) ?? (theirs.length === 1 ? theirs[0] : null))?.id ?? null;
}

export const newBitcoinName = (data, institution) => freeName(data, bitcoinName(institution));

// The account a file is taken to be for: {id, why}. An open account is chosen only for rows already in it: a name does
// not show whose file it is, so a name alone gives '' and the user chooses. 'new' where nothing is like it.
// `turned` are the rows with money in and out turned round, as a card or loan may hold them.
export function matchAccount(data, { institution, type, rows, turned = [] }) {
  // A file's money is never in a Bitcoin, retirement or investment account.
  const open = accountList(data).filter(a => MONEY_TYPES.includes(a.type));
  const holding = accountsWithRows(data, rows);
  const other = turned.length ? accountsWithRows(data, turned) : new Map();
  for (const { id } of open.filter(a => DEBT_TYPES.includes(a.type))) {
    if ((other.get(id) ?? 0) > (holding.get(id) ?? 0)) holding.set(id, other.get(id));
  }
  const held = open.filter(a => holding.has(a.id)).sort((a, b) => holding.get(b.id) - holding.get(a.id));
  if (held.length && (held.length === 1 || holding.get(held[0].id) > holding.get(held[1].id))) {
    return { id: held[0].id, why: `Chosen because ${holding.get(held[0].id)} of the file’s rows are already in it.` };
  }
  const start = `${normalizePayee(institution)} - `;
  if (institution.trim()) {
    const theirs = open.filter(a => normalizePayee(a.name).startsWith(start));
    const like = type ? theirs.filter(a => a.type === type) : theirs;
    if (like.length) {
      return { id: '', why: `This may be for ${like.map(a => a.name).join(' or ')}. Choose it, or New account.` };
    }
  }
  return { id: 'new', why: '' };
}

// ---------------------------------------------------------------- writing

const refused = (code, message) => ({ ok: false, code, message });

// The rows of an import may be in a balance typed before it. For an account that was there, `includes` answers
// (`importQuestion`), with the figures the user was shown; one made now with a `balanceDate` is made to come to the
// figure typed for that day.
function moveOpenings(data, next, includes, made, importId, now) {
  const had = new Set(data.entries.map(r => r.id));
  const fresh = next.entries.filter(r => !had.has(r.id));
  const rowsOf = id => fresh.flatMap(r => {
    const cents = effectOn(r, id);
    const sats = cents === null ? 0 : satsOn(r, id);
    return cents === null ? [] : [{ id: r.id, date: r.date, cents, ...(sats && { sats }) }];
  });
  let so = next;
  for (const { id, balanceDate } of made) {
    const account = so.accounts.find(a => a.id === id);
    if (balanceDate === undefined || !account) continue;
    const shift = importShift(account, rowsOf(id), 'all');
    if (!shift) return refused('balance-out-of-range', 'The starting balance cannot be worked out exactly.');
    so = shiftAccount(so, id, [], shift, undefined, now);
  }
  for (const account of data.accounts) {
    const rows = rowsOf(account.id);
    const question = rows.length && importQuestion(account, rows);
    if (!question) continue;
    const given = includes[account.id];
    if (!question.choices.includes(given?.answer)) {
      return refused('include-unanswered', `Say whether the balance of “${account.name}” already includes these rows.`,
        { accountId: account.id });
    }
    if (given.answer === 'no') continue;
    const shift = importShift(account, rows, given.answer);
    if (!shift) return refused('balance-out-of-range', 'The starting balance cannot be worked out exactly.');
    if (Object.entries(shift.changes).some(([key, value]) => given[key] !== value)) {
      return refused('changed', 'The register has changed since the preview. Look at the rows again.');
    }
    so = shiftAccount(so, account.id, rows, shift, importId, now);
  }
  return { ok: true, data: so };
}

// The command of the import screen. `account` and `bitcoin`, where given, are accounts to make ({id, name, type,
// openingBalanceCents, openingDate}, or with `balanceDate` the balance on that day); `transferTo` is an existing
// Bitcoin account. An account is written only with rows of its own: the main one is refused without any, the Bitcoin
// one left out. `includes` is {[accountId]: {answer, openingBalanceCents?, openingDate?, balanceDate?}}. `inverted`, for a
// CSV into a card or loan, is whether it was read turned round: the account remembers it.
export function importWithAccounts(data, {
  plan, choices, profile, importId = crypto.randomUUID(), account, bitcoin, transferTo, includes = {}, inverted,
}, now) {
  let next = data;
  for (const one of [account, bitcoin]) {
    if (!one) continue;
    const result = addAccount(next, one, now);
    if (!result.ok) return result;
    next = result.data;
  }
  const result = applyImport(next, plan, choices, now, { profile, importId, transferTo: bitcoin?.id ?? transferTo, inverted });
  if (!result.ok) return result;
  const had = new Set(data.entries.map(r => r.id));
  const named = new Set(result.data.entries.filter(r => !had.has(r.id))
    .flatMap(r => [r.accountId, r.fromAccountId, r.toAccountId]));
  if (account && !named.has(account.id)) {
    return refused('nothing-added', 'No row is being added, so the new account is not made.');
  }
  const unused = bitcoin && !named.has(bitcoin.id);
  const imported = unused
    ? { ...result.data, accounts: result.data.accounts.filter(a => a.id !== bitcoin.id) } : result.data;
  const moved = moveOpenings(data, imported, includes, [account, bitcoin].filter(Boolean), importId, now);
  if (!moved.ok) return moved;
  const accounts = inverted === undefined ? moved.data.accounts : moved.data.accounts.map(a => (
    a.id === plan.accountId && (a.csvReversed ?? false) !== inverted
      ? editRecord(a, { csvReversed: inverted }, manifest.collections.accounts, now) : a));
  return { ...result, accountId: plan.accountId, data: { ...moved.data, accounts } };
}
