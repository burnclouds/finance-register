// A category to suggest, learned from the user's own choices: this payee's history first; then what most payees with
// the same bank category were put in; then a category named like the bank's. Worked out from the stored entries.
// Nothing here writes, and nothing is applied without the user's action. Pure.

import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { payeeGroupKey } from './payees.js';
import { balanceOnly, manifest } from './schema.js';
import { latestSplits, namer } from './suggest.js';
import { categoryLabels, categoryTwin, isReservedCategoryName, pathKey, placeCategory } from './view.js';

// Payees that must agree before a bank category's name is passed over, and the share of those with that bank category.
export const MIN_PAYEES = 3;
const agrees = (votes, all) => votes >= MIN_PAYEES && votes * 3 >= all * 2;

const liveOf = (data, name, live) => (data[name] ?? []).filter(r => live.get(name).has(r.id));

// Categories that can be chosen: live, not archived, not called "Transfer".
export const choosable = (data, live) => liveOf(data, 'categories', live)
  .filter(c => !c.archived && !isReservedCategoryName(c.name));

// The category the bank's word names: by its full label, else by a name only one has. Of the kind of the money first.
export function named(categories, labels, text, kind) {
  const wanted = pathKey(text);
  for (const list of [categories.filter(c => c.kind === kind), categories]) {
    for (const read of [c => labels.get(c.id), c => c.name]) {
      const found = list.filter(c => pathKey(read(c)) === wanted);
      if (found.length === 1) return found[0].id;
    }
  }
  return categoryTwin(categories, placeCategory(categories, { name: text }))?.id ?? null;
}

const directionOf = cents => (cents > 0 ? 'in' : 'out');
const bankKey = (direction, text) => `${direction} ${pathKey(text)}`;
const oldestFirst = (a, b) => compare(a.date, b.date)
  || compare(Date.parse(a.createdAt) || 0, Date.parse(b.createdAt) || 0) || compare(a.id, b.id);

// What is read from the data once, however many payees are asked about.
const read = new WeakMap();
function index(data) {
  if (read.has(data)) return read.get(data);
  const live = liveIds(data, manifest);
  const categories = choosable(data, live);
  const usable = new Set(categories.map(c => c.id));
  const name = namer(data, live);
  const entries = liveOf(data, 'entries', live)
    .filter(r => r.type === 'entry' && !balanceOnly(r) && r.payee?.trim())
    .sort(oldestFirst)
    .map(r => ({ record: r, payee: payeeGroupKey(name(r.payee)) }));
  const records = entries.filter(one => one.record.bankCategory?.trim() && !isReservedCategoryName(one.record.bankCategory))
    .map(one => ({ ...one, bank: bankKey(directionOf(one.record.amountCents), one.record.bankCategory) }));
  // Each payee's latest single category, store numbers aside.
  const chosen = new Map();
  for (const { record, payee } of entries) {
    if (record.splits?.length === 1 && usable.has(record.splits[0].categoryId)) chosen.set(payee, record.splits[0].categoryId);
  }
  // One vote for each payee under a bank category: its latest choice.
  const votes = new Map();
  for (const { record, payee, bank } of records) {
    if (record.splits?.length !== 1 || !usable.has(record.splits[0].categoryId)) continue;
    if (!votes.has(bank)) votes.set(bank, new Map());
    votes.get(bank).set(payee, record.splits[0].categoryId);
  }
  const shared = new Map();
  for (const { record, payee } of records) {
    const id = record.splits?.[0]?.categoryId;
    if (record.splits?.length !== 1 || !usable.has(id)) continue;
    const label = record.bankCategory.trim().replace(/\s+/gu, ' ').toLowerCase();
    if (!shared.has(label)) shared.set(label, new Map());
    shared.get(label).set(payee, id);
  }
  const made = {
    shared, categories, usable, name, records, votes, chosen, byName: new Map(), labels: categoryLabels(data), own: latestSplits(data),
  };
  read.set(data, made);
  return made;
}

// Returns ({payee, bankCategory, direction: 'out' | 'in'}) → {categoryId, source: 'payee' | 'learned' | 'bank', count,
// bankName} or null. `count` is how many other payees say so, for 'learned'. `staged` is choices not yet written,
// [{ids, categoryId}], which count as if they were.
export function suggester(data, staged = []) {
  const found = index(data);
  const { categories, usable, name, records, chosen: theirs, byName: names, labels, own } = found;
  let { votes } = found;
  if (staged.length) {
    const chosen = new Map(staged.flatMap(one => (usable.has(one.categoryId)
      ? one.ids.map(id => [id, one.categoryId]) : [])));
    votes = new Map(votes);
    const copied = new Set();
    for (const { record, payee, bank } of records) {
      if (record.splits?.length || !chosen.has(record.id)) continue;
      if (!copied.has(bank)) {
        copied.add(bank);
        votes.set(bank, new Map(votes.get(bank)));
      }
      votes.get(bank).set(payee, chosen.get(record.id));
    }
  }

  // For each bank category, how many payees chose each category.
  const counts = new Map();
  const countsFor = bank => {
    if (!counts.has(bank)) {
      const all = new Map();
      for (const categoryId of votes.get(bank)?.values() ?? []) all.set(categoryId, (all.get(categoryId) ?? 0) + 1);
      counts.set(bank, all);
    }
    return counts.get(bank);
  };

  return ({ payee = '', bankCategory, direction = 'out' }) => {
    const bankName = bankCategory?.trim() && !isReservedCategoryName(bankCategory) ? bankCategory.trim() : '';
    const made = (categoryId, source, count = 0) => ({ categoryId, source, count, bankName });
    const past = own(payee);
    if (past.length > 1) return null;
    if (past.length && usable.has(past[0].categoryId)) return made(past[0].categoryId, 'payee');
    const key = payee.trim() ? payeeGroupKey(name(payee)) : '';
    // The same payee under another store number.
    if (theirs.has(key)) return made(theirs.get(key), 'payee');
    if (!bankName) return null;
    const bank = bankKey(direction, bankName);
    // The payee asked about is left out, so that the others are what is counted. It has a vote only if staged.
    const mine = votes.get(bank)?.get(key);
    const tally = countsFor(bank);
    const others = (votes.get(bank)?.size ?? 0) - (mine ? 1 : 0);
    for (const [categoryId, all] of tally) {
      const count = all - (categoryId === mine ? 1 : 0);
      if (agrees(count, others)) return made(categoryId, 'learned', count);
    }
    if (!names.has(bank)) names.set(bank, named(categories, labels, bankName, direction === 'in' ? 'income' : 'expense'));
    return names.get(bank) ? made(names.get(bank), 'bank') : null;
  };
}

export const labelsOf = data => index(data).labels;

// Why it is suggested, in words.
export function reasonText({ categoryId, source, count, bankName }, labels) {
  if (source === 'learned') return `You put ${count} other ${bankName} payees in ${labels.get(categoryId)}.`;
  if (source === 'bank') return `The bank calls it “${bankName}”.`;
  return 'You chose it for this payee before.';
}

// The bank category the payee's entries most often carry, or ''.
export function payeeBank(data, payee) {
  if (!payee.trim()) return '';
  const { name, records } = index(data);
  const wanted = payeeGroupKey(name(payee));
  const tally = new Map();
  for (const one of records) {
    if (one.payee === wanted) tally.set(one.record.bankCategory, (tally.get(one.record.bankCategory) ?? 0) + 1);
  }
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

// Items with a suggestion, by the category suggested, the most first: [{categoryId, items}].
export function batches(items) {
  const found = new Map();
  for (const item of items) {
    if (!item.suggestion) continue;
    const { categoryId } = item.suggestion;
    if (!found.has(categoryId)) found.set(categoryId, { categoryId, items: [] });
    found.get(categoryId).items.push(item);
  }
  return [...found.values()].sort((a, b) => b.items.length - a.items.length);
}

export function bankDefaults(data) {
  const { shared, categories, labels } = index(data);
  const result = new Map();
  for (const [label, votes] of shared) {
    const counts = new Map();
    for (const id of votes.values()) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const [id, count] of counts) {
      if (count * 3 >= votes.size * 2) result.set(label, { id, source: 'Register payees' });
    }
  }
  const aliases = new Map([['fast food', 'dining out'], ['restaurants', 'dining out'],
    ['gas', 'fuel'], ['gas stations', 'fuel']]);
  return (label, kind) => {
    const learned = result.get(label);
    if (learned) return learned;
    const matches = categories.filter(c => c.kind === kind &&
      [c.name, labels.get(c.id)].some(name => name.trim().toLowerCase() === (aliases.get(label) ?? label)));
    return matches.length === 1 ? { id: matches[0].id, source: 'Name match' } : {};
  };
}
