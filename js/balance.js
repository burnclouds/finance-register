// Balances typed as of a day: the opening balance that makes an account come to one, the move it takes when history
// dated by that day is imported later, and taking that move back. Pure: no DOM or storage.
//
// `balanceDate` on an account says that its balance at the end of that day is pinned: what is dated by then is part of
// the figure the user typed. Without it the opening balance is what was typed, and nothing is known of any other day.
//
// An import that moves the opening balance notes it on each row it moved for, in that row's import note:
// `pins: [{accountId, cents, date, openedWas, openedTo, markWas?, markTo}]`. `openedWas` and `markWas` are what the
// account had before any import moved it, so that imports can be undone in any order.

import { asSaved, editRecord, liveIds, unionOrder } from '../kit/merge.js';
import { canonical, compare } from '../kit/records.js';
import { addDays } from './recurring.js';
import { manifest, satsOn, turnedSince } from './schema.js';

const safe = sum => (Number.isSafeInteger(Number(sum)) ? Number(sum) : null);
const total = (start, rows) => safe(rows.reduce((sum, row) => sum + BigInt(row.cents), BigInt(start)));
const earliest = dates => dates.reduce((first, date) => (date < first ? date : first));

// The money a record moves in an account, or null if it is not in it.
export function effectOn(record, accountId) {
  if (record.type === 'entry') return record.accountId === accountId ? record.amountCents : null;
  if (record.fromAccountId === accountId) return 0 - record.amountCents;
  return record.toAccountId === accountId ? record.amountCents - (record.chargeCents ?? 0) : null;
}

// The live entries of an account: [{id, date, cents, sats?}], `sats` where it moves Bitcoin.
export function entryEffects(data, accountId) {
  const live = liveIds(data, manifest).get('entries');
  return data.entries.flatMap(record => {
    const cents = live.has(record.id) ? effectOn(record, accountId) : null;
    const sats = cents === null ? 0 : satsOn(record, accountId);
    return cents === null ? [] : [{ id: record.id, date: record.date, cents, ...(sats && { sats }) }];
  });
}

// The same rows with the satoshis as the amounts, for the sums that are in Bitcoin.
export const inSats = rows => rows.map(row => ({ ...row, cents: row.sats ?? 0 }));

// The satoshis at the end of `date`.
export function satsThrough(data, accountId, date) {
  const account = data.accounts.find(a => a.id === accountId);
  return account ? total(account.openingSats ?? 0, inSats(entryEffects(data, accountId)).filter(row => row.date <= date))
    : null;
}

// The balance at the end of `date`, or null if the account is not there or the sum cannot be held exactly.
export function balanceThrough(data, accountId, date) {
  const account = data.accounts.find(a => a.id === accountId);
  return account ? total(account.openingBalanceCents, entryEffects(data, accountId).filter(row => row.date <= date)) : null;
}

// The opening balance and date under which the account shows `cents` at the end of `date`. `opened` is the opening date
// it has, kept where it is the earlier. Null if not exact. `count` entries are in the figure, `later` are not.
export function fromCurrent(cents, date, effects, opened) {
  const within = effects.filter(row => row.date <= date);
  const opening = total(cents, within.map(row => ({ cents: 0 - row.cents })));
  return opening === null ? null : {
    openingBalanceCents: opening || 0,
    openingDate: earliest([date, ...(opened ? [opened] : []), ...within.map(row => row.date)]),
    count: within.length,
    later: effects.length - within.length,
  };
}

// ---------------------------------------------------------------- history imported after the balance was typed

// Whether rows about to be added may be in the typed balance already: null, or {marked, date, rows, choices, default}.
// An unmarked opening balance is before its own day, so that day is asked about apart from the earlier ones.
export function importQuestion(account, rows) {
  const marked = account.balanceDate !== undefined;
  const date = marked ? account.balanceDate : account.openingDate;
  const early = rows.filter(row => row.date <= date);
  if (!early.length) return null;
  const before = early.some(row => row.date < date);
  const on = early.some(row => row.date === date);
  const choices = marked || !before ? ['no', 'all'] : on ? ['no', 'before', 'all'] : ['no', 'before'];
  return { marked, date, rows: early, choices, default: marked ? 'all' : null };
}

// The account under the answer 'before' (those dated before the opening date) or 'all': {included, sum, changes}, or
// null if the figures cannot be held exactly.
export function importShift(account, rows, answer) {
  const date = account.balanceDate ?? account.openingDate;
  const mark = answer === 'before' ? addDays(date, -1) : date;
  const included = rows.filter(row => row.date <= mark);
  const sum = total(0, included);
  const back = rows => rows.map(row => ({ cents: 0 - row.cents }));
  const coin = account.type === 'bitcoin';
  // A dollar cost that was never given stays as it is: nothing is known to take off it.
  const opening = account.openingCostUnknown === true ? account.openingBalanceCents
    : total(account.openingBalanceCents, back(included));
  const sats = coin ? total(account.openingSats ?? 0, back(inSats(included))) : 0;
  if (sum === null || opening === null || sats === null) return null;
  return {
    included,
    sum,
    changes: {
      openingBalanceCents: opening || 0,
      ...(coin && { openingSats: sats || 0 }),
      openingDate: earliest([account.openingDate, ...included.map(row => row.date)]),
      balanceDate: mark,
    },
  };
}

// The cents as the row moves the account now, where its money in and out were turned round since.
const pinsOf = record => (record.imports ?? []).flatMap(note => (note.pins ?? []).map(pin => ({
  ...pin, cents: turnedSince(record, note).money * pin.cents || 0, importId: note.id, recordId: record.id,
})));
const pinKey = pin => canonical([pin.recordId, pin.importId, pin.accountId]);

// Writes the move of one account and, with `importId`, notes it on the new rows `added` it was made for.
export function shiftAccount(data, accountId, added, shift, importId, now) {
  const spec = manifest.collections.accounts;
  const account = data.accounts.find(a => a.id === accountId);
  const next = { ...data, accounts: data.accounts.map(a => (a.id === accountId ? editRecord(a, shift.changes, spec, now) : a)) };
  if (importId === undefined) return next;
  // An earlier move that still governs: what was there before it is what was there before this one.
  const [first] = data.entries.flatMap(pinsOf)
    .filter(pin => pin.accountId === accountId && pin.openedTo === account.openingDate && pin.markTo === account.balanceDate)
    .sort((a, b) => compare(a.openedWas, b.openedWas));
  const markWas = first ? first.markWas : account.balanceDate;
  const rows = new Map(added.filter(row => row.date <= shift.changes.balanceDate).map(row => [row.id, row]));
  next.entries = data.entries.map(record => {
    const row = rows.get(record.id);
    if (!row) return record;
    const pin = {
      accountId, cents: row.cents, date: row.date, ...(row.sats && { sats: row.sats }),
      openedWas: first ? first.openedWas : account.openingDate, openedTo: shift.changes.openingDate,
      ...(markWas !== undefined && { markWas }), markTo: shift.changes.balanceDate,
    };
    return { ...record, imports: unionOrder((record.imports ?? []).map(note => (note.id === importId && note.made
      ? { ...note, pins: [...(note.pins ?? []), pin] } : note))) };
  });
  return next;
}

// Whether a live entry holds a move of this account that the saved copy does not: an import not yet saved.
export function shiftedSince(data, saved, accountId) {
  const had = new Set(saved.entries.flatMap(pinsOf).map(pinKey));
  const live = liveIds(data, manifest).get('entries');
  return data.entries.some(record => live.has(record.id)
    && pinsOf(record).some(pin => pin.accountId === accountId && !had.has(pinKey(pin))));
}

// `next`, made from `data` by undoing, with the moves of the rows it no longer holds taken back. An opening balance
// typed since (no `balanceDate`) stands.
export function unshifted(data, next, saved) {
  const before = data.entries.flatMap(pinsOf);
  // A move still stands while its row holds it under any import, as after another device's copy of the row was merged.
  const rowOf = pin => canonical([pin.recordId, pin.accountId]);
  const kept = new Set(next.entries.flatMap(pinsOf).map(rowOf));
  const lost = before.filter(pin => !kept.has(rowOf(pin)));
  if (!lost.length) return next;
  // Rows of an import deleted by hand and never saved go with the last of it: nothing is left to undo them by.
  const live = liveIds(next, manifest).get('entries');
  const savedIds = new Set(saved.entries.map(r => r.id));
  const gone = new Set();
  for (const importId of new Set(lost.map(pin => pin.importId))) {
    if (next.entries.some(r => live.has(r.id) && (r.imports ?? []).some(note => note.id === importId))) continue;
    for (const record of next.entries) {
      if (live.has(record.id) || savedIds.has(record.id) || record.convertedTo !== undefined) continue;
      const theirs = pinsOf(record).filter(pin => pin.importId === importId);
      if (!theirs.length) continue;
      gone.add(record.id);
      lost.push(...theirs);
    }
  }
  const lostKeys = new Set(lost.map(pinKey));
  const spec = manifest.collections.accounts;
  const accounts = next.accounts.map(account => {
    const mine = lost.filter(pin => pin.accountId === account.id);
    const was = saved.accounts.find(a => a.id === account.id);
    // Where the opening balance is the saved one, time and all, the move is not in it: a merge took the other copy's.
    const asKept = was && ['openingBalanceCents', 'openingDate', 'balanceDate', 'openingSats', 'openingUpdatedAt']
      .every(key => account[key] === was[key]);
    if (!mine.length || account.balanceDate === undefined || asKept) return account;
    const all = before.filter(pin => pin.accountId === account.id);
    const rest = all.filter(pin => !lostKeys.has(pinKey(pin)));
    const [first] = [...mine].sort((a, b) => compare(a.openedWas, b.openedWas));
    const base = earliest(all.map(pin => pin.openedWas));
    const theirs = mine.filter(pin => pin.date <= account.balanceDate);
    const changes = {
      ...(account.openingCostUnknown !== true && {
        openingBalanceCents: total(account.openingBalanceCents, theirs) || 0,
      }),
      ...(account.type === 'bitcoin' && { openingSats: total(account.openingSats ?? 0, inSats(theirs)) || 0 }),
    };
    if (account.openingDate === earliest([base, ...all.map(pin => pin.openedTo)])) {
      changes.openingDate = earliest([base, ...rest.map(pin => pin.openedTo)]);
    }
    if (!rest.length && mine.some(pin => pin.markTo === account.balanceDate)) changes.balanceDate = first.markWas;
    return asSaved(editRecord(account, changes, spec, new Date(0)), was, spec);
  });
  return { ...next, accounts, entries: gone.size ? next.entries.filter(r => !gone.has(r.id)) : next.entries };
}
