// One category for every ticked entry, whatever screen ticked them. Split entries, transfers and records that only
// move a value are left as they are and counted. The change itself is `saveGroup` of payeegroups.js, given entries
// alone, so it names no payee, and a reconciled entry gets the category and stays reconciled. Pure.

import { liveIds } from '../kit/merge.js';
import { planGroup, saveGroup } from './payeegroups.js';
import { balanceOnly, manifest } from './schema.js';
import { isReservedCategoryName } from './view.js';

const refused = (code, message) => ({ ok: false, code, message });

// {ok, set, change, unchanged, split, reconciled, transfer, other, gone, entryIds}. `set` have no category, `change`
// have another one, `unchanged` this one; `reconciled` are those of `set` and `change` that are reconciled.
export function planCategory(data, { ids, categoryId }) {
  const live = liveIds(data, manifest);
  if (!(data.categories ?? []).some(c => c.id === categoryId && live.get('categories').has(c.id) && !c.archived
    && !isReservedCategoryName(c.name))) return refused('bad-category', 'Choose a category that exists.');
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const counts = { transfer: 0, other: 0, gone: 0 };
  const entryIds = [];
  for (const id of new Set(ids)) {
    const record = live.get('entries').has(id) && byId.get(id);
    if (!record) counts.gone += 1;
    else if (balanceOnly(record)) counts.other += 1;
    else if (record.type !== 'entry') counts.transfer += 1;
    else entryIds.push(id);
  }
  const plan = entryIds.length ? planGroup(data, { entryIds, categoryId }) : null;
  if (plan && !plan.ok) return plan;
  return {
    ok: true,
    set: plan?.set ?? 0, change: plan?.change ?? 0, unchanged: plan?.unchanged ?? 0, split: plan?.multi ?? 0,
    reconciled: plan?.reconciled ?? 0, ...counts, entryIds,
  };
}

// {ids, categoryId, expectChange, expectReconciled}: the counts are those the user was shown and agreed to.
// {ok, data, categorised}.
export function setCategory(data, { ids, categoryId, expectChange, expectReconciled }, now) {
  const plan = planCategory(data, { ids, categoryId });
  if (!plan.ok) return plan;
  if (plan.change !== expectChange || plan.reconciled !== expectReconciled) {
    return refused('changed-elsewhere', 'The entries changed while you were looking. Check the counts again.');
  }
  if (!plan.set && !plan.change) return refused('nothing', 'Nothing would change.');
  return saveGroup(data, { entryIds: plan.entryIds, categoryId, recategorise: true, expectChange: plan.change }, now);
}
