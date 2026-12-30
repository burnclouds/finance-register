// Payee suggestions and autofill, and searching categories and accounts. Nothing here writes.

import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { manifest, normalizePayee } from './schema.js';
import { categoryLabels } from './view.js';

const liveOf = (data, name, live = liveIds(data, manifest)) => (data[name] ?? []).filter(r => live.get(name).has(r.id));
// Newest first: date, then when it was made.
const newestFirst = (a, b) => compare(b.date, a.date)
  || compare(Date.parse(b.createdAt) || 0, Date.parse(a.createdAt) || 0) || compare(b.id, a.id);

// The one name a payee goes by, following aliases.
function namer(data, live) {
  const same = new Map(liveOf(data, 'aliases', live).map(a => [normalizePayee(a.name), a.sameAs]));
  return name => {
    let current = name;
    const seen = new Set();
    while (same.has(normalizePayee(current)) && !seen.has(normalizePayee(current))) {
      seen.add(normalizePayee(current));
      current = same.get(normalizePayee(current));
    }
    return current;
  };
}

// Live entries with a payee, newest first, each with the key of the payee it counts as.
function history(data, live) {
  const name = namer(data, live);
  return liveOf(data, 'entries', live)
    .filter(r => r.type === 'entry' && r.payee?.trim())
    .sort(newestFirst)
    .map(record => ({ record, payee: name(record.payee), key: normalizePayee(name(record.payee)) }));
}

// Payees matching any part of what was typed, most recently used first: [{payee, lastDate}].
export function payeeSuggestions(data, typed = '', { limit = 10 } = {}) {
  const wanted = normalizePayee(typed);
  const found = new Map();
  for (const { record, payee, key } of history(data, liveIds(data, manifest))) {
    if (found.size >= limit) break;
    if (found.has(key)) continue;
    if (!key.includes(wanted) && !normalizePayee(record.payee).includes(wanted)) continue;
    found.set(key, { payee, lastDate: record.date });
  }
  return [...found.values()];
}

// Active accounts matching what was typed, for a transfer: [{id, name, type}].
export function accountSuggestions(data, typed = '', { excludeId } = {}) {
  const wanted = normalizePayee(typed);
  return liveOf(data, 'accounts')
    .filter(a => a.status !== 'closed' && a.id !== excludeId && normalizePayee(a.name).includes(wanted))
    .sort((a, b) => a.name.localeCompare(b.name) || compare(a.id, b.id))
    .map(({ id, name, type }) => ({ id, name, type }));
}

// Categories that can be chosen (live, not archived) whose own or parents' name holds what was typed:
// [{id, name, label, kind, parentId}], in order of label. No limit unless given.
export function searchCategories(data, typed = '', { limit = Infinity, kind } = {}) {
  const wanted = typed.trim().toLowerCase();
  const labels = categoryLabels(data);
  return liveOf(data, 'categories')
    .filter(c => !c.archived && (!kind || c.kind === kind) && labels.get(c.id).toLowerCase().includes(wanted))
    .map(c => ({ id: c.id, name: c.name, label: labels.get(c.id), kind: c.kind, parentId: c.parentId ?? null }))
    .sort((a, b) => a.label.localeCompare(b.label) || compare(a.id, b.id))
    .slice(0, limit);
}

// Earlier splits fitted to an amount: {categoryId} for one, or {splits}. Amounts are never made up: they are kept
// where they add up to the amount (or to it with the sign turned), and left null where they do not.
function fitted(splits, amountCents) {
  if (splits.length === 1) return { categoryId: splits[0].categoryId };
  const total = splits.reduce((sum, s) => sum + s.amountCents, 0);
  const sign = amountCents === undefined || amountCents === total ? 1 : amountCents === -total ? -1 : null;
  return {
    splits: splits.map(s => ({
      categoryId: s.categoryId, memo: s.memo ?? '', amountCents: sign === null ? null : sign * s.amountCents,
    })),
  };
}

const categorySet = splits => JSON.stringify([...new Set(splits.map(s => s.categoryId))].sort());

// What to fill in for a payee: {fill, other}. `fill` is {categoryId} or {splits} from the latest categorised entry, or
// {} where there is none or the user has typed a category or splits (`typed` holds only what the user typed).
// `other` is the most frequent different choice of categories, in the same shape with `count`, or null.
export function autofill(data, { payee = '', amountCents, typed = {} } = {}) {
  const nothing = { fill: {}, other: null };
  if (!payee.trim()) return nothing;
  const live = liveIds(data, manifest);
  const usable = new Set(liveOf(data, 'categories', live).filter(c => !c.archived).map(c => c.id));
  const all = history(data, live);
  const wanted = normalizePayee(namer(data, live)(payee));
  const past = all
    .filter(one => one.key === wanted && one.record.splits?.length
      && one.record.splits.every(s => usable.has(s.categoryId)))
    .map(one => one.record);
  if (!past.length) return nothing;
  const touched = Boolean(typed.categoryId) || Boolean(typed.splits?.length);
  const latest = categorySet(past[0].splits);
  const groups = new Map();
  for (const record of past) {
    const set = categorySet(record.splits);
    if (set === latest) continue;
    // Newest first, so the first of a set is its most recent use, and sets stand in order of recency.
    const group = groups.get(set) ?? { record, count: 0 };
    group.count += 1;
    groups.set(set, group);
  }
  const [most] = [...groups.values()].sort((a, b) => b.count - a.count);
  return {
    fill: touched ? {} : fitted(past[0].splits, amountCents),
    other: most ? { ...fitted(most.record.splits, amountCents), count: most.count } : null,
  };
}
