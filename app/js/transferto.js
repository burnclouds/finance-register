// Entries that are money moved to or from another account of the user's (cash from a machine, say), made into
// transfers with it. What that account already holds is linked, never added again. Pure: no DOM or storage.

import { effectiveMark, liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { neverTransfer } from './nottransfers.js';
import {
  DOUBLE_DAYS, MONEY_TYPES, addedSide, balanceOnly, bankFacts, convertedId, joinEntryToTransfer, manifest, oneSidedMark,
  rememberedFacts,
} from './schema.js';
import { addOtherHalf, applyPairs, ends, possiblePair } from './setup.js';
import { newProblems } from './review.js';

const spec = manifest.collections.entries;
const refused = (code, message) => ({ ok: false, code, message });
const reconciled = (record, group = 'status') => effectiveMark(record, spec, group) === 'reconciled';
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const byDate = (a, b) => compare(a.date, b.date) || compare(a.id, b.id);

// Whether this account gets bank files: something in it holds what a bank said.
export const importsFrom = (data, accountId) => data.entries.some(r => [...bankFacts(r), ...rememberedFacts(r)]
  .some(fact => fact.accountId === accountId));

// What a transfer's side in one account is worth, signed; 0 where it has no side there.
const sideOf = (t, accountId) => (t.fromAccountId === accountId ? 'from' : t.toAccountId === accountId ? 'to' : '');
const worth = (t, side) => (side === 'from' ? -t.amountCents : t.amountCents - (t.chargeCents ?? 0));

// Whether nothing shows that the money on this side of a transfer was ever a transaction of its own: typed by hand, or
// made from the other account's entry without saying so.
function unconfirmed(byId, t, side, accountId) {
  if ([...bankFacts(t), ...rememberedFacts(t)].some(fact => fact.side === side)) return false;
  if (t.pairedFrom !== undefined) return false;
  const added = oneSidedMark(t);
  if (added) return added === side;
  return byId.get(t.convertedFrom)?.accountId !== accountId;
}

// {ok, items, stamp}: what would be done with each of `ids`, [{id, how, targetId?, why?}]. `how` is 'link' (an entry
// there is the other half), 'join' (a transfer there already added this side), 'add' (the other side is made) or 'skip'
// (left as it is, and `why`). `aside` is what Match transfers keeps.
export function planMove(data, { ids, otherAccountId, aside = {} }) {
  const live = liveIds(data, manifest);
  const other = data.accounts.find(a => a.id === otherAccountId && live.get('accounts').has(a.id));
  if (!other || other.status === 'closed' || !MONEY_TYPES.includes(other.type)) {
    return refused('bad-account', 'Choose another open account that holds money.');
  }
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const never = neverTransfer(data, live);
  const usable = new Set(ends(data, live).map(r => r.id));
  const said = new Set(aside.refused);
  const dismissed = new Set(aside.dismissed);
  const results = new Map();
  const skip = (id, why) => results.set(id, { id, how: 'skip', why });

  const wanted = [];
  for (const id of new Set(ids)) {
    const record = byId.get(id);
    if (!record || !live.get('entries').has(id)) skip(id, 'It is no longer there.');
    else if (record.type !== 'entry') skip(id, 'It is a transfer already.');
    else if (balanceOnly(record)) skip(id, 'It records a value, not money.');
    else if (record.paycheckId !== undefined) skip(id, 'It is part of a paycheck.');
    else if (record.accountId === other.id) skip(id, `It is in ${other.name} itself.`);
    else if (reconciled(record)) skip(id, 'It is reconciled, and is left alone.');
    else if (never(record)) skip(id, 'This payer is listed as never a transfer.');
    else if (!usable.has(id)) skip(id, 'It cannot be made a transfer.');
    else wanted.push(record);
  }
  wanted.sort(byDate);

  const transfers = data.entries.filter(r => r.type === 'transfer' && live.get('entries').has(r.id));
  const claimed = new Set();
  const between = own => transfers.filter(t => !claimed.has(t.id) && sideOf(t, own.accountId) && sideOf(t, other.id)
    && worth(t, sideOf(t, own.accountId)) === own.amountCents && daysApart(t.date, own.date) <= DOUBLE_DAYS)
    .sort((a, b) => daysApart(a.date, own.date) - daysApart(b.date, own.date) || byDate(a, b));
  const take = (own, how, targetId) => {
    claimed.add(targetId);
    results.set(own.id, { id: own.id, how, targetId });
  };

  // 1. A transfer that was made with this side added: the entry is that side.
  for (const own of wanted) {
    const found = between(own).find(t => addedSide(t) === sideOf(t, own.accountId)
      && !reconciled(t, addedSide(t)));
    if (found) take(own, 'join', found.id);
  }
  // 2. Entries there, nearest dates first, each once.
  const there = ends(data, live, { withLinked: true }).filter(r => r.accountId === other.id);
  const pairsWith = (own, r) => (own.amountCents < 0 ? [own, r] : [r, own]);
  const linkable = (own, r) => {
    const [out, into] = pairsWith(own, r);
    return r.paycheckId === undefined && !reconciled(r) && !never(r) && !dismissed.has(r.id)
      && !said.has(JSON.stringify([out.id, into.id])) && possiblePair(out, into);
  };
  // Money on the other side of these, wherever it is, that could claim the same entry.
  const open = ends(data, live).filter(r => r.accountId !== other.id);
  const unsure = (own, r) => there.filter(one => one.amountCents === r.amountCents && linkable(own, one)).length > 1
    || open.filter(one => one.amountCents === own.amountCents && linkable(one, r)).length > 1;
  wanted.filter(own => !results.has(own.id))
    .flatMap(own => there.filter(r => linkable(own, r)).map(r => ({ own, r, days: daysApart(own.date, r.date) })))
    .sort((a, b) => a.days - b.days || byDate(a.own, b.own) || byDate(a.r, b.r))
    .forEach(({ own, r }) => {
      if (results.has(own.id) || claimed.has(r.id)) return;
      take(own, 'link', r.id);
      if (unsure(own, r)) results.get(own.id).unsure = true;
    });
  // 3. What may be the other half, and cannot be linked, stops a second one being made.
  for (const own of wanted.filter(one => !results.has(one.id))) {
    const recorded = between(own).find(t => unconfirmed(byId, t, sideOf(t, own.accountId), own.accountId));
    if (recorded) {
      claimed.add(recorded.id);
      skip(own.id, `A transfer of ${recorded.date} with ${other.name} already records it.`);
      continue;
    }
    const near = there.find(r => !claimed.has(r.id) && r.amountCents === -own.amountCents
      && daysApart(r.date, own.date) <= DOUBLE_DAYS);
    if (near) {
      const because = reconciled(near) ? 'is reconciled'
        : near.paycheckId !== undefined ? 'is part of a paycheck' : 'cannot be linked from here';
      skip(own.id, `${other.name} has this amount on ${near.date}, and it ${because}. Nothing is added for it.`);
    } else results.set(own.id, { id: own.id, how: 'add' });
  }
  const items = [...results.values()].sort((a, b) => byDate(byId.get(a.id) ?? { date: '', id: a.id },
    byId.get(b.id) ?? { date: '', id: b.id }));
  return { ok: true, items, stamp: JSON.stringify([otherAccountId, items.map(i => [i.id, i.how, i.targetId ?? ''])]) };
}

// Each side is made on its own records alone, and all are put back at once, as `applyPairs` does: on the whole register
// a few dozen take seconds.
function addSides(data, { ids, otherAccountId, noteId }, now) {
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const slim = Object.fromEntries(Object.keys(manifest.collections).map(name => [name, []]));
  Object.assign(slim, { accounts: data.accounts, categories: data.categories });
  const changed = new Map();
  const dropped = [];
  for (const entryId of ids) {
    const own = [byId.get(entryId)];
    for (let id = convertedId(entryId); byId.has(id); id = convertedId(id)) own.push(byId.get(id));
    const result = addOtherHalf({ ...slim, entries: own }, { entryId, otherAccountId, anyway: true, noteId }, now);
    if (!result.ok) return result;
    for (const record of result.data.entries) if (record !== byId.get(record.id)) changed.set(record.id, record);
    dropped.push(...result.dropped);
  }
  const entries = [...data.entries.map(r => changed.get(r.id) ?? r),
    ...[...changed.values()].filter(r => !byId.has(r.id))];
  return { ok: true, data: { ...data, entries }, dropped };
}

// The plan written, as one change with one Undo. `expect` is the stamp of the plan shown: refused if it is not the
// same now. {ok, data, id, linked, added, skipped, dropped}.
export function moveToAccount(data, { ids, otherAccountId, aside, expect }, now) {
  const found = planMove(data, { ids, otherAccountId, aside });
  if (!found.ok) return found;
  if (expect !== undefined && found.stamp !== expect) {
    return refused('changed', 'The entries changed while you were looking. Check the list again.');
  }
  const of = how => found.items.filter(one => one.how === how);
  const [links, joins, adds] = [of('link'), of('join'), of('add')];
  if (!links.length && !joins.length && !adds.length) return refused('nothing', 'There is nothing here to move.');
  const noteId = crypto.randomUUID();
  let next = data;
  const dropped = [];
  for (const { id, targetId } of joins) {
    const result = joinEntryToTransfer(next, { transferId: targetId, entryId: id, noteId }, now);
    if (!result.ok) return result;
    next = result.data;
  }
  if (links.length) {
    const amount = new Map(data.entries.map(r => [r.id, r.amountCents]));
    const pairs = links.map(({ id, targetId }) => (amount.get(id) < 0
      ? { outId: id, inId: targetId } : { outId: targetId, inId: id }));
    const result = applyPairs(next, { pairs, noteId }, now);
    if (!result.ok) return result;
    next = result.data;
    dropped.push(...result.dropped);
  }
  if (adds.length) {
    const result = addSides(next, { ids: adds.map(one => one.id), otherAccountId, noteId }, now);
    if (!result.ok) return result;
    next = result.data;
    dropped.push(...result.dropped);
  }
  const problems = newProblems(data, next);
  if (problems.doubleCounted.length || problems.duplicateBankIds.length || problems.closedWithBalance.length) {
    return refused('unsafe', 'This would count money twice or move a closed account. Nothing was changed.');
  }
  return { ok: true, data: next, id: noteId, linked: links.length + joins.length, added: adds.length,
    skipped: of('skip').length, dropped };
}
