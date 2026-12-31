// Payee suggestions and autofill, and searching categories and accounts. Nothing here writes.

import { isBudgetTransfer } from './budgettransfer.js';
import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { balanceOnly, manifest, normalizePayee } from './schema.js';
import { groupCategories, namer } from './payeenames.js';
import { categoryLabels, isReservedCategoryName } from './view.js';

const liveOf = (data, name, live = liveIds(data, manifest)) => (data[name] ?? []).filter(r => live.get(name).has(r.id));
// Newest first: date, then when it was made.
const newestFirst = (a, b) => compare(b.date, a.date)
  || compare(Date.parse(b.createdAt) || 0, Date.parse(a.createdAt) || 0) || compare(b.id, a.id);

export { namer };

// Live entries with a payee, newest first, each with the key of the payee it counts as.
function history(data, live) {
  const name = namer(data, live);
  return liveOf(data, 'entries', live)
    .filter(r => r.type === 'entry' && !balanceOnly(r) && !isBudgetTransfer(r) && r.payee?.trim())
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
    // Money reaches a Bitcoin account only with its quantity, so it is not offered here.
    .filter(a => a.type !== 'bitcoin' && a.status !== 'closed' && a.id !== excludeId
      && normalizePayee(a.name).includes(wanted))
    .sort((a, b) => a.name.localeCompare(b.name) || compare(a.id, b.id))
    .map(({ id, name, type }) => ({ id, name, type }));
}

// "Transfer", "Transfer: sav" or "transfer sav" as a payee: {colon, rest}, or null. "Transferwise" is not one.
export function transferText(text) {
  const found = /^\s*transfer(?:\s*(:)|(?=\s)|$)(.*)$/is.exec(text);
  return found ? { colon: Boolean(found[1]), rest: found[2].trim() } : null;
}

// The accounts to offer for what was typed as a payee, by the text or by what follows "Transfer:". Names that start
// with it come first, then the rest, each in order of name.
export function transferSuggestions(data, typed, { excludeId } = {}) {
  const whole = normalizePayee(typed);
  const asked = transferText(typed);
  const wanted = asked ? [whole, normalizePayee(asked.rest)] : [whole];
  const last = wanted.at(-1);
  const found = accountSuggestions(data, '', { excludeId })
    .filter(a => wanted.some(part => normalizePayee(a.name).includes(part)));
  const starts = a => normalizePayee(a.name).startsWith(last);
  return [...found.filter(starts), ...found.filter(a => !starts(a))];
}

// Whether an entry already has exactly this payee, but for case and spaces.
export function isPastPayee(data, text) {
  const wanted = normalizePayee(text);
  return history(data, liveIds(data, manifest)).some(({ record }) => normalizePayee(record.payee) === wanted);
}

// Categories that can be chosen (live, not archived) whose own or parents' name holds what was typed:
// [{id, name, label, kind, parentId}], in order of label. No limit unless given. For a transfer `charge`, none called
// "Transfer".
export function searchCategories(data, typed = '', { limit = Infinity, kind, charge = false } = {}) {
  const wanted = typed.trim().toLowerCase();
  const labels = categoryLabels(data);
  return liveOf(data, 'categories')
    .filter(c => !c.archived && (!kind || c.kind === kind) && !(charge && isReservedCategoryName(c.name)) && labels.get(c.id).toLowerCase().includes(wanted))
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

// For many payees at once: a function from a payee to the splits that `autofill` would fill from, or [].
export function latestSplits(data) {
  const live = liveIds(data, manifest);
  const usable = new Set(liveOf(data, 'categories', live).filter(c => !c.archived).map(c => c.id));
  const latest = new Map();
  for (const { record, key } of history(data, live)) {
    if (!latest.has(key) && record.splits?.length && record.splits.every(s => usable.has(s.categoryId))) {
      latest.set(key, record.splits);
    }
  }
  const name = namer(data, live);
  const chosen = groupCategories(data, live);
  return payee => {
    if (!payee.trim()) return [];
    // What was chosen for the payee's group comes before its latest entry.
    const categoryId = chosen(payee);
    if (usable.has(categoryId)) return [{ categoryId, amountCents: 0, memo: '' }];
    return latest.get(normalizePayee(name(payee))) || [];
  };
}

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
  const chosen = groupCategories(data, live)(payee);
  const group = usable.has(chosen) ? chosen : null;
  if (!past.length && !group) return nothing;
  const touched = Boolean(typed.categoryId) || Boolean(typed.splits?.length);
  const latest = categorySet(group ? [{ categoryId: group }] : past[0].splits);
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
    fill: touched ? {} : group ? { categoryId: group } : fitted(past[0].splits, amountCents),
    other: most ? { ...fitted(most.record.splits, amountCents), count: most.count } : null,
  };
}
