// What a merge would do, checked against the whole data. No DOM.

import { parse } from '../kit/envelopes.js';
import { selfLive } from '../kit/merge.js';
import { canonical, groupsOf } from '../kit/records.js';
import {
  closedWithBalance, deletedBankIds, doubleCounted, droppedAmounts, duplicateBankIds, entriesBeforeOpening,
  lostConversions, manifest, missingReferences, notReAdded, possibleDoubles, reimports, strandedEntries,
} from './schema.js';
import { overCovered } from './budget.js';
import { paycheckProblems } from './paychecks.js';

// Only what `after` has that `before` does not.
const fresh = (before, after) => {
  const had = new Set(before.map(canonical));
  return after.filter(one => !had.has(canonical(one)));
};

export function withReimports(data, list) {
  return list.length ? { ...data, entries: [...data.entries, ...list.map(one => one.record)] } : data;
}

// The data with its re-imports added, or null if there are none. For `store.change`.
export function addReimports(data) {
  const list = reimports(data);
  return list.length ? withReimports(data, list) : null;
}

// Paychecks that do not come to zero and deposits whose paycheck is gone, as one list: {paycheckId, cents} or
// {entryId, paycheckId}.
const payProblems = data => {
  const { off, loose } = paycheckProblems(data);
  return [...off, ...loose];
};

// Problems in `after` that `before` did not have.
export function newProblems(before, after) {
  return {
    doubleCounted: fresh(doubleCounted(before), doubleCounted(after)),
    duplicateBankIds: fresh(duplicateBankIds(before), duplicateBankIds(after)),
    closedWithBalance: fresh(closedWithBalance(before), closedWithBalance(after)),
    overCovered: fresh(overCovered(before), overCovered(after)),
    paychecks: fresh(payProblems(before), payProblems(after)),
  };
}

// Whether the file has lost the deletion `was` holds: it is not marked deleted as late as that, and nothing in it was
// changed afterwards to bring the record back.
const lostDeletion = (spec, theirs, was) => was.deletedAt !== undefined && !selfLive(was, spec)
  && !(Date.parse(theirs?.deletedAt) >= Date.parse(was.deletedAt))
  && !groupsOf(spec).some(g => g.revives && Date.parse(theirs?.[g.time]) > Date.parse(was.deletedAt));

// What the last synced text had and the file has lost, as when an older version is put back:
// [{collection, id, missing, deleted?}]. `missing` is false where the file holds an earlier version; `deleted` is set
// where what it lost is a deletion. `id` is null for settings.
function fileLacks(saved, incoming) {
  if (!saved?.ok) return [];
  const earlier = (spec, theirs, was) => groupsOf(spec)
    .some(g => was[g.time] !== undefined && !(Date.parse(theirs[g.time]) >= Date.parse(was[g.time])));
  const found = [];
  const look = (collection, spec, id, theirs, was) => {
    if (lostDeletion(spec, theirs, was)) found.push({ collection, id, missing: !theirs, deleted: true });
    else if (!theirs) found.push({ collection, id, missing: true });
    else if (earlier(spec, theirs, was)) found.push({ collection, id, missing: false });
  };
  for (const [name, spec] of Object.entries(manifest.collections)) {
    const theirs = new Map(incoming[name].map(r => [r.id, r]));
    for (const was of saved.data[name] ?? []) look(name, spec, was.id, theirs.get(was.id), was);
  }
  for (const [name, spec] of Object.entries(manifest.singletons ?? {})) {
    if (saved.data[name]) look(name, spec, null, incoming[name], saved.data[name]);
  }
  return found;
}

// The marks of `report` that a later, weaker one took the place of, but for those where the copy that lost holds just
// what was last synced: that is what an Unreconcile looks like. With no last synced copy of this data, all of them.
function weakenedMarks(saved, base, incoming, result, report) {
  const last = saved?.ok && saved.data.fileId === result.fileId ? saved.data : null;
  const spec = manifest.collections.entries;
  const byId = data => new Map((data?.entries ?? []).map(r => [r.id, r]));
  const [was, copies] = [byId(last), { base: byId(base), incoming: byId(incoming) }];
  const synced = ({ id, group, from }) => {
    const { time, mark } = spec.groups[group];
    const [then, lost] = [was.get(id), copies[from].get(id)];
    return then !== undefined && [mark.field, mark.basis, time].every(field => then[field] === lost[field]);
  };
  return report.warnings.filter(w => w.type === 'markWeakened' && !synced(w))
    .map(({ type, ...one }) => one);
}

// The checks on one merge or restore review: `base` is the current data, `incoming` the file (for a restore, the data
// with the ticked records filed in), `result` the merge, `warnings` the merge report's, and `lastSynced` the last
// synced text of that file, or null.
export function reviewChecks({ kind, base, incoming, result, report }, lastSynced) {
  const list = reimports(result);
  // Judged as it will be once the re-imports are in.
  const final = withReimports(result, list);
  const missing = new Set(missingReferences(base).map(canonical));
  const saved = lastSynced === null ? null : parse(lastSynced, manifest);
  return {
    fileLacks: fileLacks(saved, incoming),
    weakenedMarks: weakenedMarks(saved, base, incoming, result, report),
    ...newProblems(base, final),
    // Named unless both copies already had it: the other side may not know.
    paychecks: fresh(payProblems(base).filter(one => payProblems(incoming).some(two => canonical(one) === canonical(two))),
      payProblems(final)),
    lostConversions: lostConversions(base, incoming, result),
    possibleDoubles: fresh(possibleDoubles(base), possibleDoubles(final)),
    stranded: fresh(strandedEntries(base), strandedEntries(final)),
    // Not for a restore: the user picked those records.
    droppedAmounts: kind === 'restore' ? [] : droppedAmounts(base, incoming, result, lastSynced),
    ...(kind === 'restore' && { beforeOpening: fresh(entriesBeforeOpening(base), entriesBeforeOpening(final)) }),
    reimports: list,
    deletedBankIds: fresh(deletedBankIds(base), deletedBankIds(final)),
    notReAdded: fresh(notReAdded(base), notReAdded(final)),
    missingReferences: report.warnings.filter(w => w.type === 'missingReference' && !missing.has(canonical(
      { collection: w.collection, id: w.id, target: w.target, targetId: w.targetId },
    ))),
  };
}
