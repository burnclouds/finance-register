// The unsaved changes, one line to a record, and undoing one. No DOM.
//
// A line compares a record with the saved copy by its values: change times are not values. Undo puts the saved record
// back exactly, change times included, and takes out one the saved copy does not have, so that what another device did
// stands. Where only part of a record goes back, that part gets the saved times again.

import { linkCategoryDeletes } from './categorymanage.js';
import { asSaved, deleteRecord, editRecord, effectiveMark, liveIds, putRecord, selfLive, setMark, unionOrder } from '../kit/merge.js';
import { canonical, groupsOf, knownKeys, ms, sameJson, specOf } from '../kit/records.js';
import { shiftedSince, unshifted } from './balance.js';
import { bankConfirmed, isMade } from './paycheckcommands.js';
import { addDays, occurrences } from './recurring.js';
import { newProblems } from './review.js';
import { turnedRecord } from './reversal.js';
import { flipSigns, lineage, manifest, missingReferences, oneSidedMark, reimports, turnedRowId } from './schema.js';
import { nameKey } from './view.js';

const EARLIEST = new Date(0);
const NOT_VALUES = ['id', 'createdAt', 'updatedAt', 'deletedAt', 'notTaken'];
const refused = (code, message) => ({ ok: false, code, message });

const isSingle = collection => Object.hasOwn(manifest.singletons, collection);

// What a record holds, without its change times.
function values(record, spec) {
  const times = new Set(groupsOf(spec).map(g => g.time));
  return Object.fromEntries(Object.entries(record ?? {})
    .filter(([key, v]) => v !== undefined && !NOT_VALUES.includes(key) && !times.has(key)));
}

// Whether the saved record holds something later than anything here, as after a merge was undone.
function savedIsNewer(spec, now, was, nowLive, wasLive) {
  let newer = false;
  for (const group of groupsOf(spec)) {
    const [a, b] = [now, was].map(r => canonical(Object.fromEntries(
      Object.entries(values(r, spec)).filter(([key]) => group.has(key)),
    )));
    if (a === b) continue;
    if (ms(now[group.time]) > ms(was[group.time])) return false;
    newer ||= ms(was[group.time]) > ms(now[group.time]);
  }
  if (nowLive !== wasLive) {
    const [dead, alive] = nowLive ? [was, now] : [now, was];
    const lastAlive = Math.max(...groupsOf(spec).filter(g => g.revives).map(g => ms(alive[g.time])));
    const deletionLater = ms(dead.deletedAt) > lastAlive;
    // The saved side is the deleted one and deleted after everything here, or the live one and changed since.
    return nowLive ? deletionLater : !deletionLater;
  }
  return newer;
}

// {key, collection, id, kind, now, was, together, seen, goneThere?}. `kind` is 'added', 'changed', 'deleted', 'linked'
// (an added entry's link to a paycheck with no line of its own, which can be taken back alone), or one that has no
// Undo: 'file' (the saved file holds something this device does not) and 'other' (data this version does not know).
// `saved` is the saved copy, or null where there is none. `together` are the keys undone with this one. `goneThere`
// marks a 'file' line whose record the saved file has deleted.
export function changeLines(data, saved) {
  const lines = [];
  const add = (collection, id, kind, now, was, more) => lines.push({
    key: JSON.stringify([collection, id]), collection, id, kind, now, was, ...more,
  });
  const live = liveIds(data, manifest);
  const savedLive = saved && liveIds(saved, manifest);
  for (const [name, spec] of Object.entries(manifest.collections)) {
    const before = new Map((saved?.[name] ?? []).map(r => [r.id, r]));
    for (const now of data[name] ?? []) {
      const was = before.get(now.id);
      before.delete(now.id);
      const nowLive = live.get(name).has(now.id);
      const wasLive = Boolean(was) && savedLive.get(name).has(now.id);
      if (!nowLive && !wasLive) continue;
      if (!was) add(name, now.id, 'added', now);
      // Most records are untouched, and this is asked at every repaint.
      else if (nowLive === wasLive && sameJson(now, was)) continue;
      else if (nowLive === wasLive && canonical(values(now, spec)) === canonical(values(was, spec))) continue;
      else if (savedIsNewer(spec, now, was, nowLive, wasLive)) add(name, now.id, 'file', now, was, !wasLive && { goneThere: true });
      else add(name, now.id, !nowLive ? 'deleted' : !wasLive ? 'added' : 'changed', now, was);
    }
    for (const was of before.values()) if (savedLive.get(name).has(was.id)) add(name, was.id, 'file', undefined, was);
  }
  for (const [name, spec] of Object.entries(manifest.singletons)) {
    const [now, was] = [data[name], saved?.[name]];
    if (!now) {
      if (was) add(name, null, 'file', now, was);
    } else if (!was) {
      // Settings never edited say nothing.
      if (groupsOf(spec).some(g => ms(now[g.time]) > 0)) add(name, null, 'changed', now);
    } else if (canonical(values(now, spec)) !== canonical(values(was, spec))) {
      add(name, null, savedIsNewer(spec, now, was, true, true) ? 'file' : 'changed', now, was);
    }
  }
  const known = knownKeys(manifest);
  for (const key of new Set([...Object.keys(data), ...Object.keys(saved ?? {})])) {
    if (known.has(key)) continue;
    const [now, was] = [data[key], saved?.[key]];
    if (now === undefined || was === undefined || canonical(now) !== canonical(was)) add(key, null, 'other', now, was);
  }
  group(lines, data, saved);
  return lines;
}

// The covers a budget line's record has gained since the saved copy.
const newCovers = ({ collection, id, kind, now, was }) => {
  if (collection === 'budgetCovers') return kind === 'added' ? [id] : [];
  if (collection !== 'budgetMonths' || !Array.isArray(now?.covers)) return [];
  return now.covers.filter(one => !(Array.isArray(was?.covers) && was.covers.includes(one)));
};

// The imports a line's entry has gained since the saved copy. A deleted one keeps its own Undo.
const newImports = ({ collection, kind, now, was }) => {
  if (collection !== 'entries' || (kind !== 'added' && kind !== 'changed')) return [];
  const had = new Set((was?.imports ?? []).map(one => one.id));
  return (now.imports ?? []).filter(one => !had.has(one.id));
};

// An entry that an import matched, not one it made: its Undo takes back only what the import set, so that an entry
// typed by hand, or changed since the last save, is kept.
const onlyMarked = line => {
  const marks = newImports(line);
  return marks.length > 0 && !marks.some(one => one.made);
};

// The notes, latest first. One with no time is from before notes had them, and counts as the oldest.
const latestFirst = marks => [...marks].sort((a, b) => (ms(a.at) || 0) - (ms(b.at) || 0)).reverse();

// What `imports` holds once `left` are what stays: the saved list itself where they are the same notes, so that the
// order of a list from before does not leave a line behind.
function notesLeft(left, was) {
  if (!left.length) return undefined;
  const text = list => canonical(list.map(canonical).sort());
  return was?.imports && text(left) === text(was.imports) ? was.imports : unionOrder(left);
}

function unimported(record, was, marks) {
  const spec = manifest.collections.entries;
  // A deleted record is left alone: a change to its status would bring it back.
  if (!selfLive(record, spec)) return record;
  const taken = new Set(marks.map(one => one.id));
  const changes = {};
  // Money in and out turned round since the save go back first, whatever else was changed: the signs are then those of
  // the saved record, and the other notes are read as they stood to it.
  const now = marks.filter(one => one.flip).map(one => one.flip.accountId).filter((id, i, all) => all.indexOf(id) === i)
    .reduce((so, accountId, i) => {
      const [is, before] = [flipSigns(record, accountId), flipSigns(was ?? {}, accountId)];
      return turnedRecord(so, accountId, { fact: is.fact !== before.fact, money: !i && is.money !== before.money }, EARLIEST);
    }, record);
  const stood = mark => {
    const accountId = now[mark.side ? `${mark.side}AccountId` : 'accountId'];
    const [then, before] = [mark.at === undefined ? { fact: 1, money: 1 } : flipSigns(record, accountId, mark.at),
      flipSigns(was ?? {}, accountId)];
    const [fact, money] = [then.fact * before.fact, then.money * before.money];
    if (fact === 1 && money === 1) return mark;
    const turned = cents => 0 - cents || 0;
    return {
      ...mark,
      ...(fact === -1 && mark.kind === 'txId' && { bankId: turnedRowId(mark.bankId) }),
      ...(fact === -1 && mark.rowId !== undefined && { rowId: turnedRowId(mark.rowId), cents: turned(mark.cents) }),
      ...(money === -1 && mark.amount && { amount: { from: turned(mark.amount.from), to: turned(mark.amount.to) } }),
    };
  };
  // Latest first, so that the earliest prior value is the one left.
  for (const mark of latestFirst(marks.filter(one => !one.flip)).map(stood)) {
    const name = field => (mark.side ? `${mark.side}${field[0].toUpperCase()}${field.slice(1)}` : field);
    // As an earlier turn of this loop leaves it: one import may have replaced what another set.
    const held = field => (field in changes ? changes[field] : now[field]);
    // Reconciled by the user since: the mark stays.
    if (mark.cleared && effectiveMark(now, spec, mark.side || 'status') === 'cleared') {
      changes[name('status')] = mark.statusWas;
      changes[name('statusBasis')] = undefined;
    }
    if (mark.kind && held(name(mark.kind)) === mark.bankId) {
      // With it goes the same ID under the other kind, as a merge with another device's import of the other format
      // leaves it: else the row would still read as imported. One the saved copy holds stays.
      const account = held(`${name(mark.kind)}AccountId`);
      for (const kind of ['fitid', 'txId']) {
        const same = kind === mark.kind || (held(name(kind)) === mark.bankId && held(`${name(kind)}AccountId`) === account
          && was?.[name(kind)] !== mark.bankId);
        if (same) for (const end of ['', 'Cents', 'AccountId']) changes[`${name(kind)}${end}`] = undefined;
      }
      // The ID the app made, which the bank's replaced, goes back.
      if (mark.replaced) {
        Object.assign(changes, {
          [name(mark.kind)]: mark.rowId,
          [`${name(mark.kind)}Cents`]: mark.cents,
          [`${name(mark.kind)}AccountId`]: mark.accountId,
        });
      }
    }
    if (mark.posted && now[name('postedDate')] === mark.posted) changes[name('postedDate')] = undefined;
    if (mark.category && now.bankCategory === mark.category) changes.bankCategory = undefined;
    // The amount goes back while it is still what the import set and not reconciled. A category chosen since is kept;
    // an entry split into several since cannot be shared out again, so it is left.
    const splits = held('splits') ?? [];
    if (mark.amount && held('amountCents') === mark.amount.to && splits.length <= 1
      && effectiveMark(now, spec, 'status') !== 'reconciled') {
      changes.amountCents = mark.amount.from;
      if (splits.length) changes.splits = [{ ...splits[0], amountCents: mark.amount.from }];
    }
  }
  const left = record.imports.filter(one => !taken.has(one.id));
  const next = editRecord(now, { ...changes, imports: notesLeft(left, was) }, spec, EARLIEST);
  return asSaved(next, was, spec);
}

// The lines of rules that were added in one step with the account of `line`, to pay into it.
const rulesAddedWith = ({ collection, kind, id, now }, lines) => (collection === 'accounts' && kind === 'added'
  ? lines.filter(one => one.collection === 'recurringRules' && one.kind === 'added'
    && one.now.createdAt === now.createdAt && one.now.template?.toAccountId === id) : []);

// What turning an account round (reversal.js) changed beside its entries, for the entries' lines `members`: the account,
// where its opening balance or the way its CSV is read moved, and the rules, told by their time.
export const flipsOf = line => newImports(line).filter(one => one.flip);
const TURNED = ['openingBalanceCents', 'openingDate', 'balanceDate', 'csvReversed'];
function turnedWith(members, lines) {
  const accounts = new Set();
  const times = new Set();
  for (const mark of members.flatMap(flipsOf)) {
    accounts.add(mark.flip.accountId);
    times.add(mark.at);
  }
  if (!accounts.size) return [];
  return lines.filter(({ collection, kind, id, now, was }) => kind === 'changed' && was
    && ((collection === 'accounts' && accounts.has(id) && TURNED.some(key => now[key] !== was[key]))
      || (collection === 'recurringRules' && times.has(now.updatedAt) && accounts.has(now.template?.accountId))));
}

// The accounts an import made: added since the save, at the very time of a note of an entry the import made in it.
// Returns a map from import ID to the lines of those accounts.
function accountsImported(entries, lines) {
  const added = new Map(lines.filter(l => l.collection === 'accounts' && l.kind === 'added').map(l => [l.id, l]));
  const found = new Map();
  for (const line of entries.values()) {
    for (const mark of newImports(line)) {
      for (const id of accountsOf(line.now)) {
        const account = added.get(id);
        if (mark.made && account && mark.at === account.now.createdAt) {
          found.set(mark.id, (found.get(mark.id) ?? new Set()).add(account));
        }
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------- paychecks

// An entry the paycheck added that the bank has not confirmed, before or now: it goes and comes back with the paycheck.
const goesWith = (paycheckId, now, was) => Boolean(now) && isMade(now, paycheckId)
  && [now, was].every(r => !r || (r.convertedTo === undefined && !bankConfirmed(r)));

// Whether the only value that differs is which paycheck the entry is part of.
export const onlyLink = ({ collection, kind, now, was }) => collection === 'entries' && kind === 'changed'
  && now.paycheckId !== was.paycheckId
  && sameValues({ ...now, paycheckId: was.paycheckId }, was, manifest.collections.entries);
const sameValues = (a, b, spec) => canonical(values(a, spec)) === canonical(values(b, spec));

// A changed paycheck and the entries it added are undone together. Of other entries only the link goes back: their
// IDs are the line's `links`. A link change that no paycheck line covers, on an added entry, gets a line of its own.
function paycheckLines(lines, data, saved) {
  const entries = new Map(lines.filter(l => l.collection === 'entries').map(l => [l.id, l]));
  const now = new Map((data.entries ?? []).map(r => [r.id, r]));
  const was = new Map((saved?.entries ?? []).map(r => [r.id, r]));
  const named = new Map();
  for (const record of [...now.values(), ...was.values()]) {
    if (record.paycheckId === undefined) continue;
    named.set(record.paycheckId, (named.get(record.paycheckId) ?? new Set()).add(record.id));
  }
  const covered = new Set();
  for (const line of lines.filter(l => l.collection === 'paychecks' && ['added', 'changed', 'deleted'].includes(l.kind))) {
    covered.add(line.id);
    const members = [line];
    const links = [];
    for (const id of [...named.get(line.id) ?? []].sort()) {
      const [is, before, own] = [now.get(id), was.get(id), entries.get(id)];
      if (goesWith(line.id, is, before)) {
        if (own && own.kind !== 'file') members.push(own);
      } else if (is && is.paycheckId !== before?.paycheckId) {
        links.push(id);
        if (own && onlyLink(own)) own.under = line.key;
      }
    }
    const seen = canonical([members.map(l => [l.key, l.kind, l.now ?? null, l.was ?? null]), links.map(id => now.get(id))]);
    const together = members.map(l => l.key);
    for (const one of members) Object.assign(one, { together, seen, ofPaycheck: true });
    line.links = links;
  }
  const live = liveIds(data, manifest).get('paychecks');
  for (const line of entries.values()) {
    const { id, kind, now: is } = line;
    if (kind !== 'added' || line.ofPaycheck || !live.has(is.paycheckId) || covered.has(is.paycheckId)
      || was.get(id)?.paycheckId === is.paycheckId || goesWith(is.paycheckId, is, was.get(id))) continue;
    const key = JSON.stringify(['paylink', id]);
    lines.push({
      key, collection: 'entries', id, kind: 'linked', now: is, was: was.get(id), together: [key],
      seen: canonical([key, is]),
    });
  }
}

// The entry put back on the paycheck it was part of at the last save, or on none. Nothing else of it changes.
function relink(data, saved, id, paycheckId) {
  const spec = manifest.collections.entries;
  const before = saved.entries.find(r => r.id === id);
  const live = liveIds(data, manifest).get('paychecks');
  return data.entries.map(r => {
    if (r.id !== id) return r;
    // Moved on to another paycheck since: that one keeps it.
    if (r.paycheckId !== paycheckId && live.has(r.paycheckId)) return r;
    return asSaved(editRecord(r, { paycheckId: before?.paycheckId }, spec, EARLIEST), before, spec);
  });
}

// A removed paycheck change leaves no deletion of an entry it added and that was never saved: that mark would delete
// the same deposit typed on another device.
function dropMade(data, saved, next, members) {
  const kept = new Set(saved.entries.map(r => r.id));
  const live = liveIds(data, manifest).get('entries');
  for (const { collection, id } of members) {
    if (collection !== 'paychecks') continue;
    next.entries = next.entries.filter(r => kept.has(r.id) || live.has(r.id) || r.convertedTo !== undefined
      || !isMade(r, id));
  }
}

// Undoing something else must not take a deposit away from a paycheck.
function takenFromPaycheck(data, saved, next, members) {
  const spec = manifest.collections.entries;
  const paychecks = liveIds(data, manifest).get('paychecks');
  const live = liveIds(data, manifest).get('entries');
  const after = liveIds(next, manifest).get('entries');
  const was = new Map(saved.entries.map(r => [r.id, r]));
  for (const { collection, id } of members) {
    if (collection !== 'entries' || !live.has(id) || after.has(id)) continue;
    const record = data.entries.find(r => r.id === id);
    if (!paychecks.has(record.paycheckId) || members.some(one => one.id === record.paycheckId)
      || goesWith(record.paycheckId, record, was.get(id))) continue;
    const paycheck = data.paychecks.find(p => p.id === record.paycheckId);
    const before = saved.paychecks?.find(p => p.id === paycheck.id);
    const unsaved = !before || !sameValues(paycheck, before, manifest.collections.paychecks);
    return refused('in-paycheck', unsaved ? `Undo the paycheck of ${paycheck.date} first.`
      : was.get(id)?.paycheckId === record.paycheckId ? `Take it off the paycheck of ${paycheck.date} first.`
        : `Undo its link to the paycheck of ${paycheck.date} first.`);
  }
  return null;
}

// A conversion, a cover, an import (with any account made for it), or an account with its payment rule is one change over several records, so its lines are undone together.
function group(lines, data, saved) {
  const linked = new Map();
  // By the key of an account's or rule's line, an entry turned round with it: the way into the family from there.
  const turnedStart = new Map();
  const link = (a, b) => linked.set(a, (linked.get(a) ?? new Set()).add(b));
  for (const record of [...data.entries, ...(saved?.entries ?? [])]) {
    for (const other of [record.convertedTo, record.convertedFrom]) {
      if (other === undefined) continue;
      link(record.id, other);
      link(other, record.id);
    }
  }
  const entries = new Map(lines.filter(l => l.collection === 'entries').map(l => [l.id, l]));
  const imported = new Map();
  for (const line of entries.values()) {
    for (const { id } of newImports(line)) {
      // Each is linked to the first of its import.
      if (!imported.has(id)) imported.set(id, line.id);
      link(line.id, imported.get(id));
      link(imported.get(id), line.id);
    }
  }
  // An entry turned round and then made into something else, such as half of a transfer: taken back apart from the rest,
  // either would leave its money the wrong way.
  const kept = new Map((saved?.entries ?? []).map(r => [r.id, r]));
  for (const record of data.entries) {
    if (record.convertedTo === undefined || selfLive(record, manifest.collections.entries)) continue;
    for (const note of record.imports ?? []) {
      if (!note.flip || !imported.has(note.id) || kept.get(record.id)?.imports?.some(one => one.id === note.id)) continue;
      link(record.id, imported.get(note.id));
      link(imported.get(note.id), record.id);
    }
  }
  const made = accountsImported(entries, lines);
  paycheckLines(lines, data, saved);
  // For each such account, one entry of its import: the way into the family from the account's line.
  const startOf = new Map();
  for (const [importId, accounts] of made) for (const account of accounts) startOf.set(account.id, imported.get(importId));
  const turnedLines = [...entries.values()].filter(line => flipsOf(line).length);
  for (const one of turnedWith(turnedLines, lines)) {
    turnedStart.set(one.key, turnedLines.find(line => turnedWith([line], [one]).length).id);
  }
  for (const line of lines) {
    // Done with another line of its family: working each out again took seconds after a year's import.
    if (line.seen !== undefined) continue;
    let members = [line];
    const start = line.collection === 'entries' ? line.id : turnedStart.get(line.key)
      ?? (line.collection === 'accounts' ? startOf.get(line.id) : undefined);
    if (start !== undefined) {
      const family = new Set([start]);
      for (const id of family) for (const next of linked.get(id) ?? []) family.add(next);
      members = [...family].sort().map(id => entries.get(id)).filter(one => one && !one.ofPaycheck);
      const accounts = new Set(members.flatMap(one => newImports(one).flatMap(mark => [...made.get(mark.id) ?? []])));
      const turned = turnedWith(members, lines);
      for (const one of turned) one.turned = true;
      members = [...[...accounts].sort((a, b) => (a.id < b.id ? -1 : 1)), ...turned, ...members];
    } else if (rulesAddedWith(line, lines).length) {
      members = [line, ...rulesAddedWith(line, lines)];
    } else if (newCovers(line).length) {
      // Two covers that share a side are one.
      const marks = new Set(newCovers(line));
      const family = new Set([line]);
      for (let size = 0; size !== family.size;) {
        size = family.size;
        for (const other of lines) {
          const theirs = newCovers(other);
          if (!theirs.some(one => marks.has(one))) continue;
          family.add(other);
          for (const one of theirs) marks.add(one);
        }
      }
      members = lines.filter(one => family.has(one));
    }
    line.together = members.map(l => l.key);
    const seen = members.map(l => [l.key, l.kind, l.now ?? null, l.was ?? null]);
    // Its Undo writes to its entries too, so they must be as they were listed.
    if (isNewStatement(line)) {
      const marked = new Set(line.now.entryIds ?? []);
      seen.push(data.entries.filter(r => marked.has(r.id)));
    }
    // Its Undo may also move an opening balance back, so the account must be as it was listed.
    const moved = new Set(members.flatMap(one => newImports(one).flatMap(mark => (mark.pins ?? []).map(pin => pin.accountId))));
    if (moved.size) seen.push(data.accounts.filter(a => moved.has(a.id)));
    line.seen = canonical(seen);
    if (line.collection === 'entries' || line.collection === 'accounts' || line.turned) {
      for (const one of members) Object.assign(one, { together: line.together, seen: line.seen });
    }
  }
  linkCategoryDeletes(lines, data, saved);
}

export const isNewStatement = ({ collection, kind }) => collection === 'statementCheckpoints' && kind === 'added';

// The entries with what a Done marked reconciled put back to ticked, which is what they were. Only the mark goes. One
// that a later Done (or one at the same moment elsewhere) marked too stays.
function unmarked(data, saved, entries, checkpoint) {
  const spec = manifest.collections.entries;
  const kept = new Map(saved.entries.map(r => [r.id, r]));
  const live = liveIds(data, manifest).get('statementCheckpoints');
  const later = new Set((data.statementCheckpoints ?? [])
    .filter(one => one.id !== checkpoint.id && live.has(one.id) && one.accountId === checkpoint.accountId
      && ms(one.reconciledAt) >= ms(checkpoint.reconciledAt))
    .flatMap(one => one.entryIds ?? []));
  const marked = new Set(checkpoint.entryIds);
  return entries.map(record => {
    // A deleted one is left alone: a change to its mark would bring it back.
    if (!marked.has(record.id) || later.has(record.id) || !selfLive(record, spec)) return record;
    const group = record.type === 'entry' ? record.accountId === checkpoint.accountId && 'status'
      : record.fromAccountId === checkpoint.accountId ? 'from' : record.toAccountId === checkpoint.accountId && 'to';
    return group && effectiveMark(record, spec, group) === 'reconciled'
      ? asSaved(setMark(record, spec, group, 'cleared', EARLIEST), kept.get(record.id), spec) : record;
  });
}

const NOT_HERE = {
  file: 'The saved file is ahead of this device here, so there is nothing to undo. The next Quick Save will offer '
    + 'what it holds.',
  other: 'This is data this version of the app does not know, so it cannot be undone here.',
};

// Why a line has no Undo whatever else is so, or null.
export const noUndo = line => NOT_HERE[line.kind] ?? null;

// The record as the undo of one line leaves it, or undefined where it is taken out. An account or category that was
// added is decided afterwards, when it is known what still names it.
function undone(line) {
  const { collection, now, was } = line;
  const spec = specOf(manifest, collection);
  if (onlyMarked(line)) return unimported(now, was, newImports(line));
  // Only what turning the account round changed: a name edited since stays.
  if (line.turned && collection === 'accounts') {
    return asSaved(editRecord(now, Object.fromEntries(TURNED.map(key => [key, was[key]])), spec, EARLIEST), was, spec);
  }
  if (was) {
    const record = { ...was, createdAt: now.createdAt, notTaken: now.notTaken };
    for (const field of ['createdAt', 'notTaken']) if (record[field] === undefined) delete record[field];
    return record;
  }
  // Without its mark the bank's row would be added all over again.
  if (now.reimportedFrom !== undefined) return deleteRecord(now, spec, EARLIEST);
  return collection === 'accounts' || collection === 'categories' ? now : undefined;
}

// A transfer made of two entries, or of one with the other half added, whose entries were themselves added since the
// save: they have no lines of their own, and would be lost with it. They come back. So does an entry joined to a saved
// transfer since.
function restorePaired(next, members) {
  const spec = manifest.collections.entries;
  const listed = new Set(members.filter(one => one.collection === 'entries').map(one => one.id));
  // One whose own import is taken back with an account turned round goes with the rest of that import.
  const taken = new Set(members.some(one => flipsOf(one).length)
    ? members.filter(one => flipsOf(one).length).flatMap(newImports).filter(one => one.made).map(one => one.id) : []);
  const gone = new Set(next.entries.filter(r => (r.imports ?? []).some(one => one.made && taken.has(one.id))).map(r => r.id));
  for (const { collection, kind, id, now, was } of members) {
    if (collection !== 'entries') continue;
    let from = [];
    if (kind === 'added' && (now.pairedFrom !== undefined || oneSidedMark(now))) from = [now.convertedFrom, now.pairedFrom];
    else if (kind === 'changed' && was.pairedFrom === undefined) from = [now.pairedFrom];
    from = from.filter(one => one !== undefined && !listed.has(one) && !gone.has(one));
    next.entries = next.entries.map(r => (from.includes(r.id) && r.convertedTo === id && !selfLive(r, spec)
      ? putRecord(r, { convertedTo: undefined }, spec, EARLIEST) : r));
  }
}

// Takes out what the removed entries were made from, all the way back: deleted records that were never saved, whose
// deletion marks would delete another device's import of the same row.
function dropSources(data, saved, next, members) {
  const spec = manifest.collections.entries;
  const byId = new Map(next.entries.map(r => [r.id, r]));
  const before = new Map(data.entries.map(r => [r.id, r]));
  const kept = new Set(saved.entries.map(r => r.id));
  const removed = new Set(members.filter(one => one.collection === 'entries' && !byId.has(one.id)).map(one => one.id));
  const namedBy = id => next.entries.some(r => !removed.has(r.id)
    && [r.convertedFrom, r.reimportedFrom, r.pairedFrom].includes(id));
  // A set visits what is added to it while it is walked.
  for (const id of removed) {
    const record = before.get(id);
    for (const source of [record.convertedFrom, record.pairedFrom]) {
      const old = byId.get(source);
      if (old && !kept.has(source) && !selfLive(old, spec) && old.reimportedFrom === undefined && !namedBy(source)) {
        removed.add(source);
      }
    }
  }
  next.entries = next.entries.filter(r => !removed.has(r.id));
}

// An account or category that was added: taken out, or marked deleted while a deleted record still names it. Returns
// the refusal where a live one does.
function dropAdded(next, members) {
  for (const member of members) {
    const { collection, id, now, was } = member;
    if (was || onlyMarked(member) || (collection !== 'accounts' && collection !== 'categories')) continue;
    const live = liveIds(next, manifest);
    const naming = manifest.references.filter(one => one.to === collection).flatMap(({ from, ids }) => next[from]
      .filter(r => ids(r).includes(id)).map(r => live.get(from).has(r.id)));
    if (naming.includes(true)) return inUse(now);
    next[collection] = naming.length
      ? next[collection].map(r => (r.id === id ? deleteRecord(now, manifest.collections[collection], EARLIEST) : r))
      : next[collection].filter(r => r.id !== id);
  }
  return null;
}

const inUse = record => refused('in-use', `“${record.name}” is in use, so it cannot be taken away. Undo or change what `
  + 'uses it first.');

// A changed schedule cannot go back while something unsaved stands for a date only the new one has: that date would
// come due again beside it.
function acceptedSince(data, saved, members) {
  const live = liveIds(data, manifest).get('entries');
  const savedLive = liveIds(saved, manifest).get('entries');
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const had = new Map(saved.entries.map(r => [r.id, r]));
  for (const { collection, id, now, was } of members) {
    if (collection !== 'recurringRules' || !was || canonical(now.pattern ?? null) === canonical(was.pattern ?? null)) {
      continue;
    }
    const prefix = `rec:${id}:`;
    const only = date => !occurrences(was.pattern, addDays(date, 7)).some(one => one.keys.includes(date));
    for (const record of data.entries) {
      if (!live.has(record.id)) continue;
      const times = [];
      if (!savedLive.has(record.id)) {
        times.push(...lineage(byId, record).filter(one => one.startsWith(prefix) && !savedLive.has(one)));
      }
      if (record.answers?.startsWith(prefix)
        && !(savedLive.has(record.id) && had.get(record.id).answers === record.answers)) times.push(record.answers);
      if (times.some(one => only(one.slice(prefix.length)))) {
        return refused('accepted-since', `Undo the entry dated ${record.date} first. It was accepted under the new `
          + 'schedule.');
      }
    }
  }
  return null;
}

const nameOf = (data, collection, id) => data[collection]?.find(r => r.id === id)?.name ?? 'a missing record';
const accountsOf = record => (record ? [record.accountId, record.fromAccountId, record.toAccountId] : []);

// The reason `next`, made by undoing `members`, must not be written, or null.
function problem(data, saved, next, members) {
  const live = liveIds(data, manifest);
  const nextLive = liveIds(next, manifest);

  // Taken back to deleted, or marked so, and still named.
  for (const member of members) {
    const { collection, id, kind, now } = member;
    if (kind !== 'added' || onlyMarked(member) || !nextLive.get(collection).has(id)) continue;
    return inUse(now);
  }

  // Money in an account closed since the last save: the close goes first.
  const closedSince = new Set(data.accounts.filter(a => a.status === 'closed'
    && saved.accounts.find(b => b.id === a.id)?.status !== 'closed').map(a => a.id));
  for (const { collection, now, was } of members) {
    if (collection !== 'entries') continue;
    const id = [...accountsOf(now), ...accountsOf(was)].find(one => closedSince.has(one));
    if (id) {
      return refused('closing', `“${nameOf(data, 'accounts', id)}” was closed since your last save. Undo the closing, or `
        + 'reopen the account, first.');
    }
  }

  // An entry from before its account was turned round would come back with money in and out the wrong way.
  const had = new Set(saved.entries.flatMap(r => (r.imports ?? []).filter(n => n.flip).map(n => n.id)));
  const turned = new Set(next.entries.filter(r => nextLive.get('entries').has(r.id))
    .flatMap(r => (r.imports ?? []).filter(n => n.flip && !had.has(n.id)).map(n => n.flip.accountId)));
  if (turned.size && members.some(({ collection, kind, was }) => collection === 'entries' && kind === 'deleted'
    && was.type === 'entry' && was.imports?.length && turned.has(was.accountId))) {
    return refused('turned-since', 'Money in and out were turned round on its account since your last save, so it would '
      + 'come back the wrong way. Undo that first, or if it was marked as a transfer, press Unmark on Match transfers.');
  }

  // A reference to something deleted would bring it back without saying so.
  for (const { collection, id } of members) {
    if (isSingle(collection) || !nextLive.get(collection).has(id)) continue;
    const record = next[collection].find(r => r.id === id);
    const old = data[collection].find(r => r.id === id);
    for (const { from, to, ids } of manifest.references) {
      if (from !== collection) continue;
      const had = new Set(live.get(collection).has(id) ? ids(old) : []);
      for (const target of ids(record)) {
        if (target === undefined || target === null || target === '' || had.has(target)) continue;
        const there = next[to].find(r => r.id === target);
        if (there && selfLive(there, manifest.collections[to])) continue;
        return refused('missing-reference', `It needs ${there ? `“${there.name}”` : 'an account or category'}, which is `
          + 'deleted or not there.');
      }
    }
  }

  for (const { collection, id, kind } of members) {
    if (kind === 'added' || (collection !== 'accounts' && collection !== 'categories')) continue;
    const record = next[collection].find(r => r.id === id);
    if (next[collection].some(r => r.id !== id && nextLive.get(collection).has(r.id)
      && (r.parentId || '') === (record.parentId || '') && nameKey(r.name) === nameKey(record.name))) {
      return refused('duplicate-name', `There is already another called “${record.name}”.`);
    }
  }

  const found = newProblems(data, next);
  if (found.doubleCounted.length) {
    return refused('double-counted', 'This would count the same money twice. Undo the other record first.');
  }
  if (found.duplicateBankIds.length) {
    return refused('duplicate-bank-id', 'This would put one bank transaction on two records.');
  }
  if (found.closedWithBalance.length) {
    const [{ accountId }] = found.closedWithBalance;
    return refused('closed-balance', `This would leave the closed account “${nameOf(next, 'accounts', accountId)}” with `
      + 'money in it. Reopen it first.');
  }
  const missed = new Set(missingReferences(data).map(canonical));
  if (missingReferences(next).some(one => !missed.has(canonical(one)))) {
    return refused('missing-reference', 'This would point at an account or category that is not there.');
  }
  const added = new Set(reimports(data).map(one => one.record.id));
  if (reimports(next).some(one => !added.has(one.record.id))) {
    return refused('re-add', 'This would leave a bank transaction to be added again by itself.');
  }
  return null;
}

// `data` with the change of `shown` undone, a line as the user saw it, or the refusal. `saved` must be the copy the
// line was listed against. {ok: true, data} writes through `store.change`.
export function undoLine(data, saved, shown) {
  if (!saved) return refused('no-target', 'There is no saved copy to go back to.');
  const lines = changeLines(data, saved);
  const line = lines.find(l => l.key === shown.key);
  if (!line || line.seen !== shown.seen) {
    return refused('moved', 'This changed since it was listed, so nothing was undone. Look at the list again.');
  }
  const members = line.together.map(key => lines.find(l => l.key === key));
  if (line.kind === 'linked') {
    return { ok: true, data: { ...data, entries: relink(data, saved, line.id, line.now.paycheckId) } };
  }
  for (const one of members) {
    if (one.kind === 'file') return refused('in-file', NOT_HERE.file);
    if (one.kind === 'other') return refused('unknown-data', NOT_HERE.other);
    if (!one.was && isSingle(one.collection)) {
      return refused('no-saved-value', 'The saved copy holds no settings to go back to.');
    }
    const fixed = one.was && (specOf(manifest, one.collection).immutable ?? [])
      .some(field => canonical(one.now[field] ?? null) !== canonical(one.was[field] ?? null));
    if (fixed) {
      return refused('kind-differs', 'The saved record is of another kind, which an Undo cannot put back.');
    }
  }
  const early = acceptedSince(data, saved, members);
  if (early) return early;
  // Its opening balance alone would go back, leaving the rows that moved it.
  if (line.collection === 'accounts' && !line.turned && line.was && shiftedSince(data, saved, line.id)
    && ['openingBalanceCents', 'openingDate', 'balanceDate', 'openingSats'].some(key => line.now[key] !== line.was[key])) {
    return refused('import-first', 'An import not yet saved moved this opening balance. Undo the import first.');
  }
  let next = { ...data };
  for (const one of members) {
    const record = undone(one);
    if (isSingle(one.collection)) next[one.collection] = record;
    else {
      next[one.collection] = record ? next[one.collection].map(r => (r.id === one.id ? record : r))
        : next[one.collection].filter(r => r.id !== one.id);
    }
    if (isNewStatement(one)) next.entries = unmarked(data, saved, next.entries, one.now);
  }
  restorePaired(next, members);
  dropSources(data, saved, next, members);
  for (const one of members.filter(m => m.collection === 'paychecks')) {
    for (const id of one.links ?? []) next.entries = relink(next, saved, id, one.id);
  }
  dropMade(data, saved, next, members);
  const taken = takenFromPaycheck(data, saved, next, members);
  if (taken) return taken;
  for (const one of members.filter(m => m.turned && m.collection === 'accounts')) {
    if (shiftedSince(next, saved, one.id)) {
      return refused('import-first', 'An import made since moved this opening balance. Undo that import first.');
    }
  }
  next = unshifted(data, next, saved);
  return dropAdded(next, members) ?? problem(data, saved, next, members) ?? { ok: true, data: next };
}
