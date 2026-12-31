// Turning money in and money out round on an account whose bank file was imported the wrong way: what there is to turn,
// and the command that does it as one change. No DOM.
//
// The bank's facts of a CSV are turned with the amount, so that the same file, now read with Invert, finds its entries.
// An OFX file has the usual sign and is never inverted, so its facts stay. Each entry gets a note with one ID (`flip`,
// see schema.js), by which Undo takes the whole step back.

import { editRecord, effectiveMark, liveIds, setMark, unionOrder } from '../kit/merge.js';
import { canonical, compare, nextTime } from '../kit/records.js';
import { balanceThrough, entryEffects, fromCurrent } from './balance.js';
import { cardLook } from './carddirection.js';
import { isBudgetTransfer } from './budgettransfer.js';
import { paycheckIndex } from './paychecks.js';
import { payeeGroupKey } from './payees.js';
import { newProblems } from './review.js';
import {
  PAIR_DAYS, balanceOnly, bankFacts, flipSigns, isDate, lineage, manifest, rememberedFacts, turnedRowId,
} from './schema.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const spec = manifest.collections.entries;
export const REVERSIBLE = ['credit', 'loan'];
const minus = cents => 0 - cents || 0;
const reconciled = record => effectiveMark(record, spec, 'status') === 'reconciled';

// The record with its money, its CSV facts for `accountId`, or both turned. A reconciled mark stays.
export function turnedRecord(record, accountId, { fact, money }, now, changes = {}) {
  if (isBudgetTransfer(record)) return record;
  const held = reconciled(record);
  const next = editRecord(record, {
    ...changes,
    ...(money && {
      amountCents: minus(record.amountCents),
      ...(record.splits && { splits: record.splits.map(split => ({ ...split, amountCents: minus(split.amountCents) })) }),
    }),
    ...(fact && record.txId !== undefined && record.txIdAccountId === accountId && {
      txId: turnedRowId(record.txId), txIdCents: minus(record.txIdCents),
    }),
  }, spec, now);
  return held && money ? setMark(next, spec, 'status', 'reconciled', now) : next;
}

// The import that brought a record here from a file for `accountId`: {id, at, source, inverted, cents}, or null for one
// typed by hand. What was converted is told by what it came from.
function cameWith(byId, record, accountId) {
  let unnamed = null;
  for (const id of lineage(byId, record)) {
    const one = byId.get(id);
    if (!one) continue;
    const facts = [...bankFacts(one).filter(f => f.accountId === accountId),
      ...rememberedFacts(one).filter(f => f.accountId === accountId).map(f => ({ ...f, kind: 'txId' }))];
    const csv = facts.find(f => f.kind === 'txId');
    const mine = side => side === undefined || one[side ? `${side}AccountId` : 'accountId'] === accountId;
    const notes = (one.imports ?? []).filter(n => !n.flip && mine(n.side)).sort((a, b) => compare(a.at ?? '', b.at ?? ''));
    const made = one.type === 'entry' && notes.find(n => n.made && n.rowId === undefined);
    // A transfer's notes are matching's, but for a row an import put on it.
    const note = made || notes.find(n => !n.made && (n.kind === 'txId' || n.rowId !== undefined)) || notes.find(n => !n.made && n.kind);
    if (!facts.length && !made) continue;
    const source = csv || !facts.length ? 'csv' : 'ofx';
    const found = { id: `${source}:${note?.id ?? ''}`, at: note?.at, source, inverted: note?.inverted === true, cents: (csv ?? facts[0])?.cents };
    if (note) return { ...found, cents: unnamed?.cents ?? found.cents };
    // A transfer or converted entry carries the row, and what it was made from says which import that was.
    unnamed ??= found;
  }
  return unnamed;
}

// What of an account could be turned: {account, batches, singles, linked, transfers, rules, shown}, or null.
// A batch is what one import brought: {id, at, source, ids, corrected, look, turnedAt, preselect}; `corrected` are those of
// its entries whose amount was already put right by hand, so that only the bank's facts are turned. `singles` were typed
// by hand and are chosen one by one. `linked` (part of a paycheck) are left alone. `transfers` hold a row of a file for
// this account, and `batch` is its import. `rules` post entries to it. `shown` tells whether any of it changed since.
export function reversible(data, accountId) {
  const live = liveIds(data, manifest);
  const account = data.accounts.find(a => a.id === accountId && live.get('accounts').has(a.id));
  if (!account) return null;
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const records = data.entries.filter(r => live.get('entries').has(r.id));
  const mine = records.filter(r => r.type === 'entry' && r.accountId === accountId);
  const inPaycheck = paycheckIndex(data, live).linked;
  const batches = new Map();
  const singles = [];
  const linked = [];
  for (const record of mine) {
    if (balanceOnly(record) || record.amountCents === 0) continue;
    if (inPaycheck.has(record.id)) {
      linked.push(record);
      continue;
    }
    const from = cameWith(byId, record, accountId);
    if (!from) {
      singles.push(record);
      continue;
    }
    if (!batches.has(from.id)) batches.set(from.id, { ...from, ids: [], corrected: [], rows: [], turnedAt: undefined });
    const batch = batches.get(from.id);
    const corrected = from.source === 'csv' && from.cents !== undefined && Math.sign(from.cents) === -Math.sign(record.amountCents);
    (corrected ? batch.corrected : batch.ids).push(record.id);
    batch.rows.push({ ...record, cents: from.source === 'csv' ? from.cents ?? record.amountCents : record.amountCents });
    const flip = (record.imports ?? []).filter(n => n.flip?.accountId === accountId).map(n => n.at).sort().at(-1);
    if (flip && (!batch.turnedAt || flip > batch.turnedAt)) batch.turnedAt = flip;
  }
  const list = [...batches.values()].map(({ rows, cents, ...batch }) => {
    const look = account.type === 'credit' ? cardLook(rows) : null;
    return { ...batch, look, preselect: batch.source === 'csv' && (look ? look === 'reversed' : !batch.inverted && !batch.turnedAt) };
  }).sort((a, b) => compare(a.at ?? '', b.at ?? '') || compare(a.id, b.id));
  const transfers = records.filter(r => r.type === 'transfer' && [r.fromAccountId, r.toAccountId].includes(accountId));
  const holding = transfers.filter(r => [...bankFacts(r).filter(f => f.kind === 'txId'), ...rememberedFacts(r)]
    .some(f => f.accountId === accountId)).map(record => {
    const from = cameWith(byId, record, accountId);
    // Without a time no note named the import.
    return { record, batch: from?.at && from.id };
  });
  const ticked = new Set(list.filter(b => b.preselect).flatMap(b => b.ids));
  const wrong = new Set(mine.filter(r => ticked.has(r.id)).map(r => `${Math.sign(r.amountCents)} ${payeeGroupKey(r.payee ?? '')}`));
  const rules = (data.recurringRules ?? []).filter(r => live.get('recurringRules').has(r.id) && r.template?.type !== 'transfer'
    && r.template?.accountId === accountId && r.template.amountCents)
    .map(record => ({ record, preselect: wrong.has(`${Math.sign(record.template.amountCents)} ${payeeGroupKey(record.template.payee ?? '')}`) }));
  return {
    account, batches: list, singles, linked, holding, transfers: transfers.length, rules,
    shown: canonical([account, mine, transfers, rules.map(one => one.record)]),
  };
}

// The balance after turning, where none is typed: a balance that was typed for a day stays what it was on that day; else
// the opening balance stays. Null if it cannot be held exactly.
function keptOpening(before, after, account) {
  if (account.balanceDate === undefined) return {};
  const cents = balanceThrough(before, account.id, account.balanceDate);
  const found = cents === null ? null : fromCurrent(cents, account.balanceDate, entryEffects(after, account.id), account.openingDate);
  return found && { openingBalanceCents: found.openingBalanceCents, openingDate: found.openingDate };
}

// Money that may be there twice once entries are turned: [{id, otherId}], the entry turned and another entry, or a
// transfer, that was left and moves the account by the same amount at about the same time. While the signs differed
// nothing could tell. Each is named once.
function doubledBy(next, accountId, full) {
  const live = liveIds(next, manifest).get('entries');
  const others = [];
  for (const r of next.entries) {
    if (!live.has(r.id) || full.has(r.id) || (r.type === 'entry' && balanceOnly(r))) continue;
    const cents = r.type === 'entry' ? r.accountId === accountId && r.amountCents
      : r.toAccountId === accountId ? r.amountCents - (r.chargeCents ?? 0) : r.fromAccountId === accountId && -r.amountCents;
    if (cents) others.push({ id: r.id, cents, date: r.date });
  }
  const found = [];
  const used = new Set();
  for (const r of next.entries) {
    if (!full.has(r.id)) continue;
    const away = one => Math.abs(Date.parse(one.date) - Date.parse(r.date)) / 86400000;
    const [near] = others.filter(one => !used.has(one.id) && one.cents === r.amountCents && away(one) <= PAIR_DAYS)
      .sort((a, b) => away(a) - away(b));
    if (!near) continue;
    used.add(near.id);
    found.push({ id: r.id, otherId: near.id });
  }
  return found;
}

// Turns the chosen imports (`batches`), hand-typed entries (`entryIds`) and rules (`ruleIds`) in one change. `shown` is
// that of `reversible` as the user saw it. `balance`, {cents, date}, is what the account comes to at the end of that day,
// as stored: money owed is negative. {ok, data, id, turned, corrected, doubles}.
export function reverseAccount(data, { accountId, batches = [], entryIds = [], ruleIds = [], balance, shown }, now) {
  const found = reversible(data, accountId);
  if (!found) return refused('not-found', 'That account is not there.');
  const { account } = found;
  if (!REVERSIBLE.includes(account.type)) return refused('invalid', 'Only a card or loan account can be turned round.');
  if (account.status === 'closed') return refused('closed', 'This account is closed. Reopen it first.');
  if (shown !== found.shown) {
    return refused('changed-elsewhere', 'The account changed while you were looking. Check it again.');
  }
  const wanted = new Set(batches);
  const chosen = found.batches.filter(b => wanted.has(b.id));
  const singles = found.singles.filter(r => entryIds.includes(r.id));
  const rules = found.rules.filter(one => ruleIds.includes(one.record.id)).map(one => one.record);
  if (chosen.length !== wanted.size || singles.length !== new Set(entryIds).size || rules.length !== new Set(ruleIds).size) {
    return refused('changed-elsewhere', 'The account changed while you were looking. Check it again.');
  }
  const full = new Set([...chosen.flatMap(b => b.ids), ...singles.map(r => r.id)]);
  const factsOnly = new Set(chosen.flatMap(b => b.corrected));
  if (!full.size) return refused('nothing', 'Choose what to turn round.');
  const blocked = found.holding.filter(one => one.batch === undefined || wanted.has(one.batch));
  if (blocked.length) {
    return refused('in-transfer', 'Some of these rows are in a transfer, whose direction is the other account’s too.',
      { transferIds: blocked.map(one => one.record.id) });
  }
  if (balance && !(Number.isSafeInteger(balance.cents) && isDate(balance.date))) {
    return refused('invalid', 'Give the balance and its date.');
  }

  const id = crypto.randomUUID();
  // After every time it has to follow, so that all of it has one time, and older copies give way to it.
  const touched = data.entries.filter(r => full.has(r.id) || factsOnly.has(r.id));
  const at = nextTime(now, ...touched.flatMap(r => (r.imports ?? []).map(n => n.at)), account.openingUpdatedAt, account.updatedAt,
    ...rules.map(r => r.updatedAt));
  const turn = record => {
    const money = full.has(record.id);
    const was = flipSigns(record, accountId);
    const flip = { accountId, fact: -was.fact, money: money ? -was.money : was.money };
    return turnedRecord(record, accountId, { fact: true, money }, at,
      { imports: unionOrder([...(record.imports ?? []), { id, made: false, at, flip }]) });
  };
  const next = { ...data, entries: data.entries.map(r => (full.has(r.id) || factsOnly.has(r.id) ? turn(r) : r)) };
  if (rules.length) {
    const kind = manifest.collections.recurringRules;
    next.recurringRules = data.recurringRules.map(r => (rules.includes(r) ? editRecord(r, { template: {
      ...r.template, amountCents: minus(r.template.amountCents),
      ...(r.template.splits && { splits: r.template.splits.map(s => ({ ...s, amountCents: minus(s.amountCents) })) }),
    } }, kind, at) : r));
  }

  const typed = balance && fromCurrent(balance.cents, balance.date, entryEffects(next, accountId), account.openingDate);
  const opening = balance ? typed && { openingBalanceCents: typed.openingBalanceCents, openingDate: typed.openingDate,
    balanceDate: balance.date } : keptOpening(data, next, account);
  if (!opening) return refused('balance-out-of-range', 'The starting balance cannot be worked out exactly.');
  // Which way the bank's file is to be read from now on: the way most of what was turned now stands to it.
  const csv = chosen.filter(b => b.source === 'csv');
  const byId = new Map(next.entries.map(r => [r.id, r]));
  const ways = csv.flatMap(b => [...b.ids, ...b.corrected].map(one => (b.inverted ? -1 : 1) * flipSigns(byId.get(one), accountId).fact));
  const csvReversed = ways.length ? ways.reduce((sum, way) => sum + way, 0) < 0 : account.csvReversed;
  next.accounts = data.accounts.map(a => (a.id === accountId
    ? editRecord(a, { ...opening, csvReversed }, manifest.collections.accounts, at) : a));

  for (const [name, ids] of [['entries', [...full, ...factsOnly]], ['recurringRules', rules.map(r => r.id)], ['accounts', [accountId]]]) {
    const set = new Set(ids);
    const errors = next[name].filter(r => set.has(r.id)).flatMap(r => manifest.collections[name].validate(r));
    if (errors.length) return refused('invalid', errors[0]);
  }
  if (newProblems(data, next).duplicateBankIds.length) {
    return refused('duplicate-bank-id', 'This would put one bank transaction on two entries. Choose both of them, or '
      + 'neither.');
  }
  return { ok: true, data: next, id, turned: full.size, corrected: factsOnly.size, doubles: doubledBy(next, accountId, full) };
}
