// Bank import: matching the rows of bankfile.js to the register, and writing what was chosen. Pure: no DOM or storage.
//
// `planImport` says what each row is; `applyImport` works that out again on the data as stored now and writes all of it
// as one change. Times matter: a new entry is timed GENERATED, so that a second device importing the same file makes
// the same record and any edit or deletion beats it; a `cleared` mark on a matched entry is timed just after the one it
// replaces, so that it never brings a deleted entry back. Bank IDs are timed now (they never restore a record), which
// is how `reimports` knows that the bank still lists a deleted entry.
//
// A bank ID is matched, and a new entry's record ID made, without regard to its kind (`fitid` from OFX, `txId` from
// CSV), so one export in two formats is one set of transactions. The ID is still kept under its own kind.
//
// A row near an entry accepted from a repeating item (or said to be one), which has no bank ID yet, is often that
// money with another amount or date. It is asked about, and where the amounts differ the bank's is taken only by the
// choice 'match-bank'.
//
// A posted row without a bank ID gets a row ID (`rowId` in schema.js), kept as a CSV's ID is. It is weaker than a
// bank's: it never stops a row being offered for an entry, and a bank's ID takes its place. Where an entry's field is
// taken, the import note remembers the row ID, so that the row reads as imported next time.

import { editRecord, effectiveMark, liveIds, putRecord, selfLive, setMark } from '../kit/merge.js';
import { canonical, compare } from '../kit/records.js';
import { newProblems } from './review.js';
import {
  GENERATED, attachBankId, bankFacts, isDate, isRowId, lineage, makeImportProfile, manifest, missingReferences,
  normalizePayee, rememberedFacts, rowId,
} from './schema.js';
import { NEAR } from './recurring.js';
import { latestSplits, namer } from './suggest.js';
import { isReservedCategoryName } from './view.js';

export const WINDOW_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;
const EARLIEST = new Date(0);
const spec = manifest.collections.entries;

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const sided = (side, name) => (side ? `${side}${name[0].toUpperCase()}${name.slice(1)}` : name);
const sidesOf = record => (record.type === 'transfer' ? ['from', 'to'] : ['']);
// The side of a record in an account: '', 'from', 'to', or undefined.
const sideIn = (record, accountId) => sidesOf(record).find(side => record[sided(side, 'accountId')] === accountId);
// The money a record moves in the account of one side, signed.
const effect = (record, side) => {
  if (side === 'from') return -record.amountCents;
  if (side === 'to') return record.amountCents - (record.chargeCents ?? 0);
  return record.amountCents;
};
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
// A transfer made of two entries has one date, and its "to" side may have moved days later: either day counts there.
const daysFrom = (record, side, date) => Math.min(daysApart(record.date, date),
  ...(side === 'to' && record.pairedFrom && record.toPostedDate ? [daysApart(record.toPostedDate, date)] : []));
const bankIdOf = row => {
  if (row.fitid) return { kind: 'fitid', id: row.fitid };
  return row.txId ? { kind: 'txId', id: row.txId } : null;
};

const goodRow = row => row && isDate(row.date) && Number.isSafeInteger(row.cents)
  && typeof row.payee === 'string';

// Where each row stands among rows like it in this file, and its ID: the bank's, else for a posted row one made from
// the row. Pending rows are counted last, so that leaving one out does not renumber the others.
function ordinals(rows) {
  const seen = new Map();
  const count = key => {
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n;
  };
  const found = [];
  const order = rows.map((row, i) => i).sort((a, b) => Boolean(rows[a].pending) - Boolean(rows[b].pending) || a - b);
  for (const i of order) {
    const row = rows[i];
    let bank = bankIdOf(row);
    const like = JSON.stringify(['row', row.date, row.cents, normalizePayee(row.payee), normalizePayee(row.memo ?? '')]);
    if (!bank && !row.pending) bank = { kind: 'txId', id: rowId(row, count(like)) };
    const key = bank && !row.pending ? JSON.stringify(['bank', bank.id, row.cents]) : like;
    found[i] = { key, n: count(key), bank };
  }
  return found;
}

// The ID of the entry a row makes: from the file alone, but for `again`, used where the ID is already taken.
function recordId(accountId, { key, n }, taken) {
  for (let again = 1; ; again += 1) {
    const id = `imp:${JSON.stringify([accountId, ...JSON.parse(key), n, again])}`;
    if (!taken.has(id)) return id;
  }
}

function targetView(record, side) {
  return {
    id: record.id,
    type: record.type,
    side,
    date: record.date,
    payee: record.payee ?? '',
    memo: record.memo ?? '',
    cents: effect(record, side),
    status: effectiveMark(record, spec, side || 'status'),
  };
}

// Accepted from a repeating item, or made from one that was, or said to be one.
const repeating = (byId, record) => record.answers !== undefined
  || lineage(byId, record).some(id => id.startsWith('rec:'));

// Why a matched entry's amount cannot be changed to the bank's, or undefined.
const keptBecause = record => {
  if (effectiveMark(record, spec, 'status') === 'reconciled') return 'reconciled';
  return (record.splits?.length ?? 0) > 1 ? 'split' : undefined;
};

// One category, taken from the payee's latest entry, for the whole amount; else none.
function splitsFor(data, past, cents) {
  const [categoryId, ...others] = new Set(past.map(s => s.categoryId));
  if (categoryId === undefined || others.length
    || isReservedCategoryName(data.categories.find(c => c.id === categoryId)?.name)) return [];
  return [{ categoryId, amountCents: cents, memo: '' }];
}

// {ok, accountId, rows, items} or a refusal. One item to a row, in the order of the rows:
// {index, row, class, choices, default, target?, carry?, repeatedId?, deletedBefore?, dateDiffers?, nearTaken?,
//  beforeOpening, categoryId}
// class: 'imported' | 'new' | 'possible' | 'maybe' | 'repeating' | 'changed-amount' | 'moved'. `default` is null where
// the user must choose. `target` is the entry the row was found on. On a 'repeating' item whose amount differs, `keeps`
// says why the entry's amount cannot be changed, where it cannot.
export function planImport(data, accountId, rows) {
  const live = liveIds(data, manifest);
  const account = data.accounts.find(a => a.id === accountId);
  if (!account || !live.get('accounts').has(accountId)) return refused('bad-account', 'That account is not there.');
  if (account.status === 'closed') return refused('closed-account', 'Reopen the account before importing into it.');
  if (!Array.isArray(rows) || !rows.every(goodRow)) return refused('bad-rows', 'A row has no usable date or amount.');

  const records = [...data.entries].sort((a, b) => compare(a.id, b.id));
  const byId = new Map(records.map(r => [r.id, r]));
  const isLive = r => live.get('entries').has(r.id);
  const successors = new Map();
  for (const record of records.filter(isLive)) {
    for (const id of lineage(byId, record).slice(1)) successors.set(id, [...(successors.get(id) ?? []), record]);
  }
  // Bank facts of this account: the account is the one the bank reported, wherever the record is now.
  const factsOf = record => [...bankFacts(record), ...rememberedFacts(record)];
  const facts = new Map();
  for (const record of records) {
    for (const fact of factsOf(record)) {
      if (fact.accountId !== accountId) continue;
      facts.set(fact.id, [...(facts.get(fact.id) ?? []), { record, fact }]);
    }
  }

  const places = ordinals(rows);
  const items = rows.map((row, index) => ({ index, row, class: 'new', bank: places[index].bank }));
  // One record, or side of a transfer, absorbs one row.
  const claimed = new Set();
  const claimKey = (record, side) => JSON.stringify([record.id, side ?? '*']);
  const free = (record, side) => !claimed.has(claimKey(record, side));
  const found = (item, cls, record, side, more) => {
    claimed.add(claimKey(record, side));
    Object.assign(item, { class: cls, target: targetView(record, side), ...more });
    if (daysFrom(record, side, item.row.date) > WINDOW_DAYS) item.dateDiffers = true;
  };
  // Posted rows first, so that a pending one takes nothing from them.
  const inTurn = [...items].sort((a, b) => Boolean(a.row.pending) - Boolean(b.row.pending) || a.index - b.index);

  // 1. By bank ID. All exact rows first, so that nothing else takes their records.
  const deletedIds = new Set();
  // Each holder of a row's ID: the live record that stands for it, and whether that is another record.
  const holdersOf = bank => (facts.get(bank.id) ?? []).flatMap(({ record, fact }) => (
    isLive(record) ? [record] : successors.get(record.id) ?? []
  ).map(one => ({ record: one, side: sideIn(one, accountId), cents: fact.cents, carried: one.id !== record.id })));
  for (const item of inTurn) {
    const { bank } = item;
    if (!bank) continue;
    const [here] = holdersOf(bank)
      .filter(h => h.cents === item.row.cents && h.side !== undefined && free(h.record, h.side))
      .sort((a, b) => Number(a.carried) - Number(b.carried));
    if (!here) continue;
    const { record, side } = here;
    // The ID reached only the record this one replaced: give it to this one. Nothing is written where this one holds
    // it already, under either kind.
    const holds = factsOf(record).some(f => f.side === side && f.id === bank.id && f.accountId === accountId);
    const carry = !item.row.pending && !holds && record[sided(side, bank.kind)] === undefined;
    found(item, 'imported', record, side, carry ? { carry: true } : {});
  }
  for (const item of inTurn) {
    if (places[item.index].n > 1 && !item.row.pending && item.bank) item.repeatedId = true;
    const { bank } = item;
    if (!bank || item.class !== 'new') continue;
    const holders = holdersOf(bank);
    const same = holders.filter(h => h.cents === item.row.cents);
    const moved = same.find(h => h.side === undefined && free(h.record, h.side));
    if (moved) {
      found(item, 'moved', moved.record, sidesOf(moved.record)[0]);
    } else if (same.length) {
      item.repeatedId = true;
    } else if (holders.length) {
      const [{ record, side = sidesOf(record)[0] }] = holders;
      // Not claimed: another row may rightly be this record.
      Object.assign(item, { class: 'changed-amount', target: targetView(record, side) });
    } else if ((facts.get(bank.id) ?? []).some(({ fact }) => fact.cents === item.row.cents)) {
      deletedIds.add(item.index);
    }
  }

  // 2. By amount, date and payee.
  const name = namer(data, live);
  const payeeKey = text => normalizePayee(name(text));
  const pairs = [];
  const near = (item, record, side) => side !== undefined && effect(record, side) === item.row.cents
    && daysFrom(record, side, item.row.date) <= WINDOW_DAYS;
  for (const item of inTurn) {
    if (item.class !== 'new') continue;
    const bank = !item.row.pending && item.bank;
    for (const record of records) {
      if (!isLive(record)) continue;
      const side = sideIn(record, accountId);
      if (!near(item, record, side)) continue;
      // A record that holds another of the bank's IDs of this kind is another transaction. An ID the app made says
      // no such thing, of the row or of the record.
      const held = bank && record[sided(side, bank.kind)];
      if (bank && held !== undefined && !isRowId(bank.id) && !isRowId(held)) continue;
      const samePayee = record.type === 'entry' && payeeKey(record.payee ?? '') === payeeKey(item.row.payee);
      pairs.push({ item, record, side, rank: samePayee ? 0 : 2, days: daysFrom(record, side, item.row.date) });
    }
    // A pending row cannot be matched.
    if (item.row.pending) continue;
    for (const record of records) {
      if (!isLive(record) || !repeating(byId, record)) continue;
      const side = sideIn(record, accountId);
      if (side === undefined || factsOf(record).some(fact => fact.side === side)) continue;
      const cents = effect(record, side);
      const days = daysFrom(record, side, item.row.date);
      if (days > NEAR || Math.sign(cents) !== Math.sign(item.row.cents) || near(item, record, side)) continue;
      // A transfer has no payee to go by: only the same amount.
      const same = record.type === 'transfer' ? cents === item.row.cents
        : Boolean(payeeKey(item.row.payee)) && payeeKey(record.payee ?? '') === payeeKey(item.row.payee);
      if (same) pairs.push({ item, record, side, rank: 1, days });
    }
  }
  // The same payee and amount, then a repeating entry of the payee, then the amount alone. Among repeating entries the
  // same amount comes first, then the nearest day, then the nearest amount.
  const off = ({ item, record, side }) => Math.abs(effect(record, side) - item.row.cents);
  pairs.sort((a, b) => Boolean(a.item.row.pending) - Boolean(b.item.row.pending)
    || a.rank - b.rank || Number(off(a) !== 0) - Number(off(b) !== 0) || a.days - b.days || off(a) - off(b)
    || a.item.index - b.item.index
    || compare(a.record.id, b.record.id));
  for (const { item, record, side, rank } of pairs) {
    if (item.class !== 'new') continue;
    if (!free(record, side)) {
      item.nearTaken = true;
      continue;
    }
    const keeps = rank === 1 && record.type === 'entry' && record.amountCents !== item.row.cents && keptBecause(record);
    found(item, ['possible', 'repeating', 'maybe'][rank], record, side, keeps ? { keeps } : {});
  }

  // 3. What is left.
  const pastSplits = latestSplits(data);
  for (const item of items) {
    const { row } = item;
    if (item.class === 'new') {
      const gone = record => {
        const side = sideIn(record, accountId);
        // Not a repeating bill that was skipped: that is marked deleted at the beginning of time.
        return !isLive(record) && !successors.has(record.id) && Date.parse(record.deletedAt) > DAY
          && near(item, record, side) && payeeKey(record.payee ?? '') === payeeKey(row.payee);
      };
      if (deletedIds.has(item.index) || records.some(gone)) item.deletedBefore = true;
    }
    item.splits = item.class === 'imported' ? [] : splitsFor(data, pastSplits(row.payee), row.cents);
    item.categoryId = item.splits[0]?.categoryId ?? null;
    item.beforeOpening = row.date < account.openingDate;
    Object.assign(item, choicesFor(item));
  }
  return { ok: true, accountId, rows, items };
}

function choicesFor({ class: cls, row, repeatedId, target, keeps }) {
  if (cls === 'imported') return { choices: ['skip'], default: 'skip' };
  // The bank has not posted it: left out unless asked for, and it cannot be matched.
  if (row.pending) return { choices: ['skip', 'add'], default: 'skip' };
  if (cls === 'repeating') {
    const take = target.cents !== row.cents && !keeps;
    return { choices: take ? ['match-bank', 'match', 'add'] : ['match', 'add'], default: null };
  }
  if (cls === 'possible' || cls === 'maybe') return { choices: ['match', 'add'], default: null };
  if (cls === 'changed-amount' || cls === 'moved') return { choices: ['skip', 'add'], default: null };
  // The bank gave one ID twice: a second purchase, or the same one listed twice.
  return { choices: ['add', 'skip'], default: repeatedId ? null : 'add' };
}

const signature = item => canonical([item.class, item.target?.id ?? null, item.target?.side ?? null,
  Boolean(item.carry), Boolean(item.repeatedId), Boolean(item.deletedBefore), item.splits,
  ...(item.class === 'repeating' ? [item.target.cents, item.target.status, item.choices] : [])]);

function newEntry(accountId, item, id, importId, categoryId, at) {
  const { row } = item;
  const bank = !row.pending && item.bank;
  let { splits } = item;
  if (categoryId !== undefined) splits = categoryId ? [{ categoryId, amountCents: row.cents, memo: '' }] : [];
  const time = new Date(at).toISOString();
  const record = {
    id,
    createdAt: time,
    updatedAt: GENERATED,
    type: 'entry',
    accountId,
    date: row.date,
    payee: row.payee,
    memo: row.memo ?? '',
    amountCents: row.cents,
    splits: structuredClone(splits),
    ...(bank && { [bank.kind]: bank.id, [`${bank.kind}Cents`]: row.cents, [`${bank.kind}AccountId`]: accountId }),
    ...(!row.pending && { postedDate: row.date }),
    ...(row.bankCategory && { bankCategory: row.bankCategory }),
    imports: [{ id: importId, made: true }],
  };
  for (const group of Object.values(spec.groups)) {
    if (group.fields.some(field => field in record)) record[group.time] = GENERATED;
  }
  if (bank) record[`${bank.kind}UpdatedAt`] = time;
  record.importUpdatedAt = time;
  return row.pending ? record : setMark(record, spec, 'status', 'cleared', GENERATED);
}

// The matched or carried-to record with what the import adds, and a note of it for Undo. The same record if nothing.
function absorb(record, accountId, item, importId, at, takeAmount) {
  const { row, bank, target: { side } } = item;
  const mark = { id: importId, made: false, ...(side && { side }) };
  let next = record;
  if (bank) {
    const field = sided(side, bank.kind);
    const held = next[field];
    const replaces = isRowId(held) && !isRowId(bank.id);
    if (held === undefined || replaces) {
      // The ID the app made is still remembered, so that a file without the bank's IDs reads as imported.
      if (replaces) {
        Object.assign(mark, {
          replaced: true, rowId: held, cents: next[`${field}Cents`], accountId: next[`${field}AccountId`],
        });
      }
      next = attachBankId(next, { [bank.kind]: bank.id, cents: row.cents, accountId }, at);
      Object.assign(mark, { kind: bank.kind, bankId: bank.id });
    } else if (isRowId(bank.id) && (held !== bank.id || next[`${field}AccountId`] !== accountId)) {
      Object.assign(mark, { rowId: bank.id, cents: row.cents, accountId });
    }
  }
  // Before the mark, and timed just after the last change, so that it never brings a deleted entry back.
  if (takeAmount) {
    mark.amount = { from: next.amountCents, to: row.cents };
    const [only] = next.splits ?? [];
    next = editRecord(next, { amountCents: row.cents, ...(only && { splits: [{ ...only, amountCents: row.cents }] }) },
      spec, EARLIEST);
  }
  if (item.class !== 'imported') {
    if (effectiveMark(next, spec, side || 'status') === 'unreconciled') {
      const statusWas = next[sided(side, 'status')];
      next = setMark(next, spec, side || 'status', 'cleared', EARLIEST);
      Object.assign(mark, { cleared: true, ...(statusWas !== undefined && { statusWas }) });
    }
    if (next[sided(side, 'postedDate')] === undefined) {
      next = editRecord(next, { [sided(side, 'postedDate')]: row.date }, spec, at);
      mark.posted = row.date;
    }
  }
  if (row.bankCategory && next.type === 'entry' && next.bankCategory === undefined) {
    next = editRecord(next, { bankCategory: row.bankCategory }, spec, at);
    mark.category = row.bankCategory;
  }
  if (next === record && mark.rowId === undefined) return record;
  return editRecord(next, { imports: [...(next.imports ?? []), mark] }, spec, at);
}

// `choices` is {[index]: 'match' | 'match-bank' | 'add' | 'skip' | {action, categoryId}}; a row left out takes its default.
// `categoryId` (null for none) applies to an added row. `profile` is for `saveProfile`, saved in the same change.
// {ok, data, id, added, matched, carried, skipped, doubleCounted, duplicateBankIds, closedWithBalance,
// missingReferences} or a refusal: 'changed' (with `changed`, the rows, and the new `plan`), 'undecided' (with
// `undecided`), 'bad-choice', 'bad-category', and those of `planImport`. Nothing is written on a refusal.
export function applyImport(data, plan, choices = {}, now = new Date(), { profile, importId = crypto.randomUUID() } = {}) {
  const fresh = planImport(data, plan.accountId, plan.rows);
  if (!fresh.ok) return fresh;
  const changed = fresh.items.filter((item, i) => signature(item) !== signature(plan.items[i])).map(item => item.index);
  if (changed.length) {
    return refused('changed', 'The register has changed since the preview. Look at the rows again.',
      { changed, plan: fresh });
  }
  const chosen = fresh.items.map(item => {
    const given = choices[item.index];
    const { action = item.default, categoryId } = typeof given === 'string' ? { action: given } : given ?? {};
    return { item, action, categoryId };
  });
  const undecided = chosen.filter(one => one.action === null).map(one => one.item.index);
  if (undecided.length) return refused('undecided', 'Some rows still need a choice.', { undecided });
  if (chosen.some(one => !one.item.choices.includes(one.action))) {
    return refused('bad-choice', 'That choice is not offered for this row.');
  }
  const live = liveIds(data, manifest);
  const usable = id => data.categories.some(c => c.id === id && live.get('categories').has(id) && !c.archived
    && !isReservedCategoryName(c.name));
  if (chosen.some(one => one.action === 'add' && one.categoryId && !usable(one.categoryId))) {
    return refused('bad-category', 'Choose categories that exist.');
  }

  const places = ordinals(fresh.rows);
  const records = new Map(data.entries.map(r => [r.id, r]));
  const added = [];
  const counts = { added: 0, matched: 0, carried: 0, skipped: 0, amountsChanged: 0 };
  for (const { item, action, categoryId } of chosen) {
    if (action === 'add') {
      const id = recordId(plan.accountId, places[item.index], records);
      const record = newEntry(plan.accountId, item, id, importId, categoryId, now);
      const errors = spec.validate(record);
      if (errors.length) return refused('invalid', errors.join('; '));
      records.set(id, record);
      added.push(id);
      counts.added += 1;
    } else if (action === 'match' || action === 'match-bank' || item.carry) {
      const record = records.get(item.target.id);
      const take = action === 'match-bank';
      const next = absorb(record, plan.accountId, item, importId, now, take);
      const errors = take ? spec.validate(next) : [];
      if (errors.length) return refused('invalid', errors.join('; '));
      records.set(record.id, next);
      if (take) counts.amountsChanged += 1;
      counts[action === 'skip' ? 'carried' : 'matched'] += 1;
    } else {
      counts.skipped += 1;
    }
  }
  let next = { ...data, entries: [...data.entries.map(r => records.get(r.id)), ...added.map(id => records.get(id))] };
  if (profile) {
    const saved = saveProfile(next, profile, now);
    if (!saved.ok) return saved;
    next = saved.data;
  }
  const had = new Set(missingReferences(data).map(canonical));
  return {
    ok: true,
    data: next,
    id: importId,
    ...counts,
    ...newProblems(data, next),
    missingReferences: missingReferences(next).filter(one => !had.has(canonical(one))),
  };
}

// ---------------------------------------------------------------- import profiles

const COLUMNS = ['dateCol', 'payeeCol', 'memoCol', 'amountCol', 'outflowCol', 'inflowCol', 'idCol', 'statusCol', 'categoryCol'];

// Fixed by the institution and, for CSV, the file's header. No header means OFX or QFX.
export const profileId = (institution, header) => `prof:${JSON.stringify([
  normalizePayee(institution), header ? header.map(normalizePayee) : 'ofx',
])}`;

// The profile for a file, or undefined. One saved before IDs were fixed is found by its columns.
export function findProfile(data, institution, header = null) {
  const live = liveIds(data, manifest).get('importProfiles');
  const all = (data.importProfiles ?? []).filter(p => live.has(p.id));
  const fixed = all.find(p => p.id === profileId(institution, header));
  if (fixed || !header) return fixed;
  return all.filter(p => !p.id.startsWith('prof:') && p.format !== 'ofx'
    && normalizePayee(p.institution) === normalizePayee(institution)
    && COLUMNS.every(key => p[key] === undefined || header.includes(p[key])))
    .sort((a, b) => compare(a.id, b.id))[0];
}

// {institution, header?, mapping?} -> {ok, data}. `mapping` is the CSV profile given to `mapRows`.
export function saveProfile(data, { institution, header = null, mapping = {} }, now) {
  const fields = header
    ? {
      institution,
      format: 'csv',
      ...Object.fromEntries([...COLUMNS, 'dateFormat'].map(key => [key, mapping[key] || undefined])),
      invertSign: Boolean(mapping.invertSign),
    }
    : { institution, format: 'ofx', invertSign: false };
  const id = profileId(institution, header);
  const old = (data.importProfiles ?? []).find(p => p.id === id);
  const kind = manifest.collections.importProfiles;
  let record;
  try {
    record = old ? putRecord(old, fields, kind, now) : makeImportProfile(fields, now, id);
  } catch (error) {
    return refused('invalid', error.message);
  }
  const errors = kind.validate(record);
  if (errors.length) return refused('invalid', errors.join('; '));
  const list = data.importProfiles ?? [];
  return { ok: true, data: { ...data, importProfiles: old ? list.map(p => (p.id === id ? record : p)) : [...list, record] } };
}
