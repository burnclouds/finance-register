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
// A deposit of a paycheck (an entry with its `paycheckId`) is often listed by the bank some days later, or with another
// amount: like a repeating entry it is looked for further off, and the item says which paycheck. A payer listed as never
// a transfer (nottransfers.js) stops new pairs only: a transfer already there is offered, or it would count twice.
//
// A row near an entry accepted from a repeating item (or said to be one), which has no bank ID yet, is often that
// money with another amount or date. It is asked about, and where the amounts differ the bank's is taken only by the
// choice 'match-bank'.
//
// A posted row without a bank ID gets a row ID (`rowId` in schema.js), kept as a CSV's ID is. It is weaker than a
// bank's: it never stops a row being offered for an entry, and a bank's ID takes its place. Where an entry's field is
// taken, the import note remembers the row ID, so that the row reads as imported next time.
//
// A record holds a bank ID for the account that reported it. One kept from another account, after the entry moved, does
// not stop the entry being offered, and the new account's ID is remembered in the note the same way.
//
// A bank may use one ID again for a later transaction. A bank's ID and amount on an entry dated more than WINDOW_DAYS
// from the row (its posted date too) is not taken as imported: the user chooses.

import { editRecord, effectiveMark, liveIds, putRecord, selfLive, setMark, unionOrder } from '../kit/merge.js';
import { canonical, compare } from '../kit/records.js';
import { isBudgetTransfer } from './budgettransfer.js';
import { paycheckIndex } from './paychecks.js';
import { newProblems } from './review.js';
import {
  GENERATED, INVESTMENT_TYPES, PAIR_DAYS, WINDOW_DAYS, addedSide, attachBankId, bankFacts, isDate, isRowId, lineage, makeImportProfile,
  manifest, missingReferences, normalizePayee, rememberedFacts, rowId,
} from './schema.js';
import { payeeGroupKey } from './payees.js';
import { NEAR } from './recurring.js';
import { latestSplits, namer } from './suggest.js';
import { isReservedCategoryName } from './view.js';

export { WINDOW_DAYS };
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
  && typeof row.payee === 'string' && (row.sats === undefined || (Number.isSafeInteger(row.sats) && row.sats !== 0));

// The quantity a record's side moves, without its sign; undefined where it records none.
const coinsOf = (record, side) => (side ? record[`${side}Sats`] ?? record[`${side === 'from' ? 'to' : 'from'}Sats`]
  : record.sats === undefined ? undefined : Math.abs(record.sats));

// Rows that move Bitcoin and none of this account's money are looked for on the entries that hold satoshis, by bank ID
// and quantity. One typed by hand is asked about.
function findCoins(data, items, isLive) {
  const records = [...data.entries].filter(r => r.sats !== undefined).sort((a, b) => compare(a.id, b.id));
  const claimed = new Set();
  const take = (item, fits) => records.find(r => !claimed.has(r.id) && r.sats === item.row.sats && fits(r));
  const mark = (item, cls, record, more) => {
    claimed.add(record.id);
    Object.assign(item, { class: cls, ...more, target: targetView(record, '') });
  };
  const listed = items.filter(item => !item.row.pending && item.bank);
  for (const item of listed) {
    const found = take(item, r => isLive(r) && [...bankFacts(r), ...rememberedFacts(r)].some(f => f.id === item.bank.id));
    if (found) mark(item, 'imported', found);
  }
  for (const item of items.filter(one => one.class === 'new')) {
    const near = r => daysApart(r.date, item.row.date) <= WINDOW_DAYS;
    const found = take(item, r => isLive(r) && near(r) && !bankFacts(r).length);
    if (found) mark(item, 'entered', found);
    else if (records.some(r => !isLive(r) && r.sats === item.row.sats && near(r))) item.deletedBefore = true;
  }
}

// Where each row stands among rows like it in this file, and its ID: the bank's, else for a posted row one made from
// the row. Pending rows are counted last, so that leaving one out does not renumber the others. `repeat` counts the
// rows with one bank ID and amount. `key` and `n` make the record ID: for a bank's ID the date is in them too, as a
// bank may use an ID again and the row must be numbered alike in a file that holds only its month.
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
    const listed = bank && !row.pending;
    const same = listed ? JSON.stringify(['bank', bank.id, row.cents]) : like;
    // An ID the app made holds the date already.
    const key = listed && !isRowId(bank.id) ? JSON.stringify(['bank', bank.id, row.cents, row.date]) : same;
    const repeat = count(same);
    found[i] = { key, n: key === same ? repeat : count(key), repeat, bank };
  }
  return found;
}

// Where each row of a file stands in time: the file's order, turned round where its dates run newest first. Entries
// added by an import are given this order among those of one day.
export function fileRank(rows) {
  const newestFirst = rows.length > 1 && rows[0].date > rows.at(-1).date;
  return index => (newestFirst ? rows.length - 1 - index : index);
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
// class: 'imported' | 'reused-id' | 'new' | 'possible' | 'maybe' | 'repeating' | 'changed-amount' | 'moved'. `reused`:
// the row's ID and amount are on an entry of another date, whatever the class. `default` is null where
// the user must choose. `target` is the entry the row was found on. On a 'repeating' item whose amount differs, `keeps`
// says why the entry's amount cannot be changed, where it cannot.
export function planImport(data, accountId, rows) {
  const live = liveIds(data, manifest);
  const account = data.accounts.find(a => a.id === accountId);
  if (!account || !live.get('accounts').has(accountId)) return refused('bad-account', 'That account is not there.');
  if (account.status === 'closed') return refused('closed-account', 'Reopen the account before importing into it.');
  if (account.type === 'bitcoin' || INVESTMENT_TYPES.includes(account.type)) {
    return refused('balance-record', 'A bank file cannot be imported into a Bitcoin, retirement or investment account. '
      + 'Choose the account the file’s money is in.');
  }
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

  // When the money in and out of this account were last turned round on a record (reversal.js), or undefined.
  const turnedAt = record => (record.imports ?? []).filter(note => note.flip?.accountId === accountId)
    .map(note => note.at).sort().at(-1);

  const places = ordinals(rows);
  const items = rows.map((row, index) => ({ index, row, class: 'new', bank: places[index].bank }));
  findCoins(data, items.filter(item => item.row.coinOnly || (item.row.bitcoin && item.row.elsewhere)), isLive);
  // What is left for the account of the file.
  const money = items.filter(item => !item.row.coinOnly && !(item.row.bitcoin && item.row.elsewhere));
  // One record, or side of a transfer, absorbs one row.
  const claimed = new Set();
  const claimKey = (record, side) => JSON.stringify([record.id, side ?? '*']);
  const free = (record, side) => !claimed.has(claimKey(record, side));
  const found = (item, cls, record, side, more) => {
    claimed.add(claimKey(record, side));
    Object.assign(item, { class: cls, target: targetView(record, side), ...more });
    if (side && addedSide(record) === side) item.addedHalf = true;
    if (daysFrom(record, side, item.row.date) > WINDOW_DAYS) item.dateDiffers = true;
  };
  // Posted rows first, so that a pending one takes nothing from them.
  const inTurn = [...money].sort((a, b) => Boolean(a.row.pending) - Boolean(b.row.pending) || a.index - b.index);

  // 1. By bank ID. All exact rows first, so that nothing else takes their records.
  const deletedIds = new Set();
  // Each holder of a row's ID: the live record that stands for it, and whether that is another record.
  // An app-made ID on a record replaced by one turned round since is that of the row the other way: it says nothing now.
  const holdersOf = bank => (facts.get(bank.id) ?? []).flatMap(({ record, fact }) => (
    isLive(record) ? [record] : (successors.get(record.id) ?? []).filter(one => !(isRowId(bank.id) && turnedAt(one)))
  ).map(one => ({ record: one, side: sideIn(one, accountId), cents: fact.cents, carried: one.id !== record.id })));
  // How far a row is from the date an entry has, or the day the bank posted it.
  const apart = (record, side, date) => {
    const posted = record[sided(side ?? '', 'postedDate')];
    return Math.min(daysFrom(record, side, date), ...(posted ? [daysApart(posted, date)] : []));
  };
  // An ID the app made holds the date, so it is never a later transaction's.
  const another = ({ row, bank }, { record, side }) => !row.pending && !isRowId(bank.id)
    && apart(record, side, row.date) > WINDOW_DAYS;
  const exact = inTurn.flatMap(item => (item.bank ? holdersOf(item.bank) : [])
    .filter(h => h.cents === item.row.cents && h.side !== undefined)
    .map(holder => ({ item, holder, days: apart(holder.record, holder.side, item.row.date) })));
  // Over all the rows at once, so that each takes the entry of its own date where one ID is on several.
  exact.sort((a, b) => Boolean(a.item.row.pending) - Boolean(b.item.row.pending)
    || Number(a.holder.carried) - Number(b.holder.carried) || a.days - b.days || a.item.index - b.item.index
    || compare(a.holder.record.id, b.holder.record.id));
  for (const { item, holder } of exact) {
    const { record, side } = holder;
    if (item.class !== 'new' || !free(record, side) || another(item, holder)) continue;
    const { bank } = item;
    // The ID reached only the record this one replaced: give it to this one. Nothing is written where this one holds
    // it already, under either kind.
    const holds = factsOf(record).some(f => f.side === side && f.id === bank.id && f.accountId === accountId);
    const carry = !item.row.pending && !holds && record[sided(side, bank.kind)] === undefined;
    found(item, 'imported', record, side, carry ? { carry: true } : {});
  }
  // Rows whose ID is only on an entry of another date: {item.index: holder}.
  const reused = new Map();
  for (const item of inTurn) {
    if (places[item.index].repeat > 1 && !item.row.pending && item.bank) item.repeatedId = true;
    const { bank } = item;
    if (!bank || item.class !== 'new') continue;
    const holders = holdersOf(bank);
    const same = holders.filter(h => h.cents === item.row.cents);
    const moved = same.find(h => h.side === undefined && free(h.record, h.side));
    const far = same.find(h => h.side !== undefined && free(h.record, h.side) && another(item, h));
    if (far) {
      // Not claimed, and not decided yet: it may be an entry typed for this row.
      item.reused = true;
      reused.set(item.index, far);
    } else if (moved) {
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
  const keys = new Map();
  const payeeKey = text => {
    if (!keys.has(text)) {
      // As written first, so that of two texts of one group the same one is preferred.
      const [exact, said] = [normalizePayee(text), normalizePayee(name(text))];
      keys.set(text, { exact, said, isName: exact === said, group: payeeGroupKey(text) });
    }
    return keys.get(text);
  };
  // A payee group's name is what was typed by hand for any of its texts. Two bank texts of one group are not made
  // alike by it, so that grouping changes nothing about what is taken for a duplicate.
  const alike = (a, b) => a.group === b.group || ((a.isName || b.isName) && a.said === b.said);
  // What the rows are compared with is worked out once, and looked up by cents: a large file against a large register
  // must not go through every record for every row.
  const add = (map, cents, one) => (map.has(cents) ? map.get(cents).push(one) : map.set(cents, [one]));
  const standing = new Map();
  const deleted = new Map();
  const repeats = [];
  // Deleted entries were not turned with the rest, so a row like one of them has the other sign now.
  const lastTurned = records.filter(isLive).map(turnedAt).filter(Boolean).sort().at(-1);
  for (const record of records) {
    if (isBudgetTransfer(record)) continue;
    const side = sideIn(record, accountId);
    if (side === undefined) continue;
    const cents = effect(record, side);
    if (isLive(record)) {
      add(standing, cents, { record, side });
      if (repeating(byId, record)
        && !factsOf(record).some(fact => fact.side === side && fact.accountId === accountId)) {
        repeats.push({ record, side, cents });
      }
    // Not a repeating bill that was skipped: that is marked deleted at the beginning of time.
    } else if (!successors.has(record.id) && Date.parse(record.deletedAt) > DAY) {
      add(deleted, cents, { record, side });
      if (Date.parse(record.deletedAt) < Date.parse(lastTurned)) add(deleted, 0 - cents, { record, side });
    }
  }
  // A side added by hand has no day of its own yet: the other bank may post as far off as a pair is looked for.
  const near = (item, record, side) => daysFrom(record, side, item.row.date)
    <= (side && addedSide(record) === side ? PAIR_DAYS : WINDOW_DAYS);
  // Deposits of live paychecks in this account that the bank has not confirmed yet.
  const paid = paycheckIndex(data, live);
  const paychecks = new Map(paid.paychecks.map(p => [p.id, p]));
  const paycheckOf = record => (paid.linked.has(record.id) ? paychecks.get(record.paycheckId) : undefined);
  const unconfirmed = ({ record, side }) => !factsOf(record)
    .some(fact => fact.side === side && fact.accountId === accountId);
  const deposits = [...standing.values()].flat().filter(one => paycheckOf(one.record) && unconfirmed(one))
    .map(one => ({ ...one, cents: effect(one.record, one.side) }));
  const pairs = [];
  for (const item of inTurn) {
    // A row that did not move this account's money takes no entry's place.
    if (item.class !== 'new' || item.row.elsewhere) continue;
    const bank = !item.row.pending && item.bank;
    const payee = payeeKey(item.row.payee);
    for (const { record, side } of standing.get(item.row.cents) ?? []) {
      if (!near(item, record, side)) continue;
      // Another quantity is another trade.
      const coins = item.row.sats === undefined ? undefined : coinsOf(record, side);
      if (coins !== undefined && coins !== Math.abs(item.row.sats)) continue;
      // A record that holds another of this account's IDs of this kind is another transaction. An ID the app made says
      // no such thing, of the row or of the record.
      const field = bank && sided(side, bank.kind);
      const held = bank && record[field];
      if (bank && held !== undefined && record[`${field}AccountId`] === accountId
        && !isRowId(bank.id) && !isRowId(held)) continue;
      const own = record.type === 'entry' && payeeKey(record.payee ?? '');
      const samePayee = own && alike(own, payee);
      pairs.push({ item, record, side, rank: samePayee ? 0 : 2,
        loose: Number(samePayee && own.exact !== payee.exact), days: daysFrom(record, side, item.row.date) });
    }
    // A pending row cannot be matched.
    if (item.row.pending) continue;
    for (const { record, side, cents } of repeats) {
      if (Math.sign(cents) !== Math.sign(item.row.cents) || (cents === item.row.cents && near(item, record, side))) continue;
      // Looked for below, once.
      if (paycheckOf(record)) continue;
      const days = daysFrom(record, side, item.row.date);
      if (days > NEAR) continue;
      // A transfer has no payee to go by: only the same amount.
      const own = record.type !== 'transfer' && payeeKey(record.payee ?? '');
      const same = record.type === 'transfer' ? cents === item.row.cents
        : Boolean(payee.exact) && alike(own, payee);
      if (same) pairs.push({ item, record, side, rank: 1, loose: Number(Boolean(own) && own.exact !== payee.exact), days });
    }
    // A paycheck's deposit: the employer's payee with any amount, or the amount alone under another payee. Ranked as
    // the amount alone, the nearer day wins, so it takes nothing from a match on the same day.
    for (const { record, side, cents } of deposits) {
      if (Math.sign(cents) !== Math.sign(item.row.cents) || (cents === item.row.cents && near(item, record, side))) continue;
      const days = daysFrom(record, side, item.row.date);
      if (days > NEAR) continue;
      const own = payeeKey(record.payee ?? '');
      const same = Boolean(payee.exact) && alike(own, payee);
      if (!same && cents !== item.row.cents) continue;
      pairs.push({ item, record, side, rank: same ? 1 : 2, loose: Number(same && own.exact !== payee.exact), days });
    }
  }
  // The same payee and amount, then a repeating entry of the payee, then the amount alone. Among repeating entries the
  // same amount comes first. Then the payee as written before one of its group, the nearest day, the nearest amount.
  const off = ({ item, record, side }) => Math.abs(effect(record, side) - item.row.cents);
  pairs.sort((a, b) => Boolean(a.item.row.pending) - Boolean(b.item.row.pending)
    || a.rank - b.rank || Number(off(a) !== 0) - Number(off(b) !== 0) || a.loose - b.loose || a.days - b.days
    || off(a) - off(b)
    || a.item.index - b.item.index
    || compare(a.record.id, b.record.id));
  for (const { item, record, side, rank } of pairs) {
    if (item.class !== 'new') continue;
    if (!free(record, side)) {
      item.nearTaken = true;
      continue;
    }
    const keeps = rank === 1 && record.type === 'entry' && record.amountCents !== item.row.cents && keptBecause(record);
    const paycheck = paycheckOf(record);
    found(item, ['possible', 'repeating', 'maybe'][rank], record, side, {
      ...(keeps && { keeps }), ...(paycheck && { paycheck: { id: paycheck.id, date: paycheck.date } }),
    });
  }

  // 3. What is left.
  const pastSplits = latestSplits(data);
  for (const item of items) {
    const { row } = item;
    if (item.class === 'new' && !row.coinOnly) {
      const gone = ({ record, side }) => near(item, record, side)
        && alike(payeeKey(record.payee ?? ''), payeeKey(row.payee));
      if (deletedIds.has(item.index) || deleted.get(row.cents)?.some(gone)) item.deletedBefore = true;
      const holder = reused.get(item.index);
      if (holder) {
        Object.assign(item, {
          class: 'reused-id', target: targetView(holder.record, holder.side), dateDiffers: true,
        });
      }
    }
    item.splits = item.class === 'imported' || row.bitcoin ? [] : splitsFor(data, pastSplits(row.payee), row.cents);
    item.categoryId = item.splits[0]?.categoryId ?? null;
    item.beforeOpening = !row.coinOnly && row.date < account.openingDate;
    // The match keeps an entry that records no Bitcoin, so the quantity would be counted nowhere: said on the row.
    if (row.bitcoin && item.target && !row.coinOnly && item.class !== 'imported'
      && coinsOf(data.entries.find(r => r.id === item.target.id), item.target.side) === undefined) item.noCoin = true;
    Object.assign(item, choicesFor(item));
  }
  return { ok: true, accountId, rows, items };
}

// An entry typed for a row whose ID an older entry has can be matched, and the row can still be left out.
function choicesFor(item) {
  const found = choicesByClass(item);
  return item.reused && !found.choices.includes('skip') ? { ...found, choices: [...found.choices, 'skip'] } : found;
}

function choicesByClass({ class: cls, row, repeatedId, target, keeps }) {
  if (cls === 'imported') return { choices: ['skip'], default: 'skip' };
  if (cls === 'entered') return { choices: ['skip', 'add'], default: null };
  // The bank has not posted it: left out unless asked for, and it cannot be matched.
  if (row.pending) return { choices: ['skip', 'add'], default: 'skip' };
  // Money that did not come from or reach this account (a payment app paid by card): the same.
  if (row.elsewhere) return { choices: ['skip', 'add'], default: 'skip' };
  if (cls === 'repeating') {
    const take = target.cents !== row.cents && !keeps;
    return { choices: take ? ['match-bank', 'match', 'add'] : ['match', 'add'], default: null };
  }
  if (cls === 'possible' || cls === 'maybe') return { choices: ['match', 'add'], default: null };
  if (cls === 'changed-amount' || cls === 'moved' || cls === 'reused-id') return { choices: ['skip', 'add'], default: null };
  // The bank gave one ID twice: a second purchase, or the same one listed twice.
  return { choices: ['add', 'skip'], default: repeatedId ? null : 'add' };
}

const signature = item => canonical([item.class, item.target?.id ?? null, item.target?.side ?? null,
  Boolean(item.carry), Boolean(item.repeatedId), Boolean(item.reused), Boolean(item.deletedBefore), item.splits,
  ...(item.class === 'repeating' ? [item.target.cents, item.target.status, item.choices] : []),
  ...(item.paycheck ? [item.paycheck.id] : [])]);

// A row recorded as money moved to or from another account of the user's: a transfer, with the bank's facts on the
// side of the account the file is for. Nothing is known of the other side.
function newTransfer(accountId, otherId, item, id, importId, at, order, inverted) {
  const { row } = item;
  const out = row.cents < 0;
  const side = out ? 'from' : 'to';
  const bank = !row.pending && item.bank;
  const time = new Date(at).toISOString();
  const record = {
    id,
    createdAt: new Date(new Date(at).getTime() + order).toISOString(),
    updatedAt: GENERATED,
    type: 'transfer',
    fromAccountId: out ? accountId : otherId,
    toAccountId: out ? otherId : accountId,
    date: row.date,
    memo: row.memo || row.payee,
    amountCents: Math.abs(row.cents),
    ...(bank && {
      [sided(side, bank.kind)]: bank.id, [sided(side, `${bank.kind}Cents`)]: row.cents,
      [sided(side, `${bank.kind}AccountId`)]: accountId,
    }),
    ...(!row.pending && { [sided(side, 'postedDate')]: row.date }),
    // The quantity goes to the Bitcoin account's side.
    ...(row.sats && { [row.sats > 0 ? 'toSats' : 'fromSats']: Math.abs(row.sats) }),
    ...(row.priceCents && { priceCents: row.priceCents }),
    imports: [{ id: importId, made: true, side, at: time, ...(inverted && { inverted }) }],
  };
  for (const group of Object.values(spec.groups)) {
    if (group.fields.some(field => field in record)) record[group.time] = GENERATED;
  }
  if (bank) record[`${sided(side, bank.kind)}UpdatedAt`] = time;
  record.importUpdatedAt = time;
  return row.pending ? record : setMark(record, spec, side, 'cleared', GENERATED);
}

function newEntry(accountId, item, id, importId, categoryId, at, order, inverted) {
  const { row } = item;
  const bank = !row.pending && item.bank;
  let { splits } = item;
  if (categoryId !== undefined) splits = categoryId ? [{ categoryId, amountCents: row.cents, memo: '' }] : [];
  const time = new Date(at).toISOString();
  const record = {
    id,
    createdAt: new Date(new Date(at).getTime() + order).toISOString(),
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
    ...(item.coins && { sats: row.sats, ...(row.priceCents && { priceCents: row.priceCents }) }),
    imports: [{ id: importId, made: true, at: time, ...(inverted && { inverted }) }],
  };
  for (const group of Object.values(spec.groups)) {
    if (group.fields.some(field => field in record)) record[group.time] = GENERATED;
  }
  if (bank) record[`${bank.kind}UpdatedAt`] = time;
  record.importUpdatedAt = time;
  return row.pending ? record : setMark(record, spec, 'status', 'cleared', GENERATED);
}

// The matched or carried-to record with what the import adds, and a note of it for Undo. The same record if nothing.
function absorb(record, accountId, item, importId, at, takeAmount, inverted) {
  const { row, bank, target: { side } } = item;
  const mark = { id: importId, made: false, at: new Date(at).toISOString(), ...(side && { side }),
    ...(inverted && { inverted }) };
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
    // The field is taken: by a bank's ID where this is one the app made, or by the ID of the account the entry was in.
    } else if ((isRowId(bank.id) || next[`${field}AccountId`] !== accountId)
      && (held !== bank.id || next[`${field}AccountId`] !== accountId)) {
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
  return editRecord(next, { imports: unionOrder([...(next.imports ?? []), mark]) }, spec, at);
}

// Paycheck deposits of the account that the bank has still not listed, though the file covers their time or has just
// added money in near them: it may have been added beside one of them.
function unmatchedPaycheck(data, accountId, rows, added) {
  const live = liveIds(data, manifest);
  const { linked } = paycheckIndex(data, live);
  const dates = rows.map(row => row.date).sort();
  const money = data.entries.filter(r => added.includes(r.id) && r.accountId === accountId && r.amountCents > 0);
  return data.entries.filter(r => linked.has(r.id) && r.accountId === accountId
    && effectiveMark(r, spec, 'status') === 'unreconciled'
    && !bankFacts(r).some(f => f.accountId === accountId) && !rememberedFacts(r).some(f => f.accountId === accountId)
    && ((r.date >= dates[0] && r.date <= dates.at(-1)) || money.some(one => daysApart(one.date, r.date) <= NEAR)))
    .map(r => r.id);
}

// `choices` is {[index]: 'match' | 'match-bank' | 'add' | 'skip' | {action, categoryId}}; a row left out takes its default.
// `inverted`: the file was read with money in and out turned round, which the import notes say (reversal.js).
// `categoryId` (null for none) applies to an added row. `profile` is for `saveProfile`, saved in the same change.
// With `transferTo`, a Bitcoin account, the added rows marked `bitcoin` are recorded with their quantity: a trade paid
// from the balance as a transfer with it, the rest as entries on it. Without it a row that moves only Bitcoin is left out
// (`coinsLeft` counts them).
// {ok, data, id, added, matched, carried, skipped, unmatchedPaycheck: [ids], doubleCounted, duplicateBankIds, closedWithBalance,
// missingReferences} or a refusal: 'changed' (with `changed`, the rows, and the new `plan`), 'undecided' (with
// `undecided`), 'bad-choice', 'bad-category', and those of `planImport`. Nothing is written on a refusal.
export function applyImport(data, plan, choices = {}, now = new Date(),
  { profile, importId = crypto.randomUUID(), transferTo, inverted = false } = {}) {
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

  if (transferTo && data.accounts.find(a => a.id === transferTo)?.type !== 'bitcoin') {
    return refused('bad-account', 'Bitcoin can only be recorded on a Bitcoin account.');
  }
  const places = ordinals(fresh.rows);
  const rank = fileRank(fresh.rows);
  const records = new Map(data.entries.map(r => [r.id, r]));
  const added = [];
  const counts = { added: 0, matched: 0, carried: 0, skipped: 0, amountsChanged: 0, coinsLeft: 0 };
  for (const { item, action, categoryId } of chosen) {
    if (action === 'add' && item.row.coinOnly && !transferTo) {
      counts.coinsLeft += 1;
      counts.skipped += 1;
    } else if (action === 'add') {
      const { row } = item;
      // Recorded on the Bitcoin account itself: no money of the file's account moved.
      const coins = transferTo && (row.coinOnly || (row.bitcoin && row.elsewhere));
      const into = coins ? transferTo : plan.accountId;
      const id = recordId(into, places[item.index], records);
      const order = rank(item.index);
      const record = !coins && transferTo && row.bitcoin
        ? newTransfer(plan.accountId, transferTo, item, id, importId, now, order, inverted)
        : newEntry(into, coins ? { ...item, coins, splits: [], row: { ...row, cents: 0 - row.cents || 0 } } : item,
          id, importId, coins ? undefined : categoryId, now, order, inverted);
      const errors = spec.validate(record);
      if (errors.length) return refused('invalid', errors.join('; '));
      records.set(id, record);
      added.push(id);
      counts.added += 1;
    } else if (action === 'match' || action === 'match-bank' || item.carry) {
      const record = records.get(item.target.id);
      const take = action === 'match-bank';
      const next = absorb(record, plan.accountId, item, importId, now, take, inverted);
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
    unmatchedPaycheck: unmatchedPaycheck(next, plan.accountId, plan.rows, added),
    ...newProblems(data, next),
    missingReferences: missingReferences(next).filter(one => !had.has(canonical(one))),
  };
}

// The accounts that already hold some of these rows, and how many each: {accountId: count}.
export function accountsWithRows(data, rows) {
  const held = new Set();
  for (const record of data.entries) {
    for (const fact of [...bankFacts(record), ...rememberedFacts(record)]) {
      held.add(JSON.stringify([fact.accountId, fact.id, fact.cents]));
    }
  }
  const places = ordinals(rows);
  const found = new Map();
  for (const account of data.accounts) {
    const count = rows.filter((row, i) => places[i].bank && held.has(JSON.stringify([account.id, places[i].bank.id, row.cents]))).length;
    if (count) found.set(account.id, count);
  }
  return found;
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
