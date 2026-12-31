// A budget transfer: one $0.00 entry with two category lines, -X and +X. No money moves; what counts in each category
// does. Nothing about it is stored but the entry. Pure.
//
// "From A to B": A shows X less, B shows X more, spent or received. For spending categories that is A +X and B -X (as
// money back and money spent); for income categories the other way round.

import { money } from './wording.js';

export const isBudgetTransfer = record => record?.type === 'entry' && record.amountCents === 0
  && record.flow === undefined && record.sats === undefined && record.splits?.length === 2
  // Both lines may name one category, as after two categories are merged; it then moves nothing.
  && record.splits[0].amountCents !== 0 && record.splits[0].amountCents === -record.splits[1].amountCents;

const find = (data, id) => (data.categories ?? []).find(c => c.id === id);
const incomeId = (data, id) => find(data, id)?.kind === 'income';

// Whether the lines of a $0.00 entry put income and spending categories together, which would change both totals.
export const mixedKinds = (data, splits) => splits.some(s => s.amountCents !== 0)
  && new Set(splits.map(s => incomeId(data, s.categoryId))).size > 1;

export const MIXED = 'Spending and income categories are not mixed in an entry of $0.00.';

// {fromId, toId, cents} of one, `cents` above zero.
export function partsOf(data, record) {
  const income = incomeId(data, record.splits[0].categoryId);
  const [a, b] = record.splits;
  const from = (a.amountCents > 0) !== income ? a : b;
  return { fromId: from.categoryId, toId: (from === a ? b : a).categoryId, cents: Math.abs(a.amountCents) };
}

// {ok, splits} to write, or {ok: false, message, field}. `held` are the lines there now, whose memos stay.
export function splitsFor(data, { fromId, toId, cents }, held = []) {
  const no = (field, message) => ({ ok: false, field, message });
  if (!(Number.isSafeInteger(cents) && cents > 0)) return no('amount', 'Enter an amount above zero.');
  if (!find(data, fromId)) return no('from', 'Choose the category it comes from.');
  if (!find(data, toId)) return no('to', 'Choose the category it goes to.');
  if (fromId === toId) return no('to', 'Choose two different categories.');
  if (incomeId(data, fromId) !== incomeId(data, toId)) {
    return no('to', 'Choose two spending categories, or two income categories.');
  }
  const away = incomeId(data, fromId) ? -cents : cents;
  const memo = id => held.find(s => s.categoryId === id)?.memo ?? '';
  return { ok: true, splits: [{ categoryId: fromId, amountCents: away, memo: memo(fromId) },
    { categoryId: toId, amountCents: -away, memo: memo(toId) }] };
}

// What saving it does, in words. `labels` is a Map of category ID to name.
export function sentence(data, { fromId, toId, cents }, labels = new Map(data.categories.map(c => [c.id, c.name]))) {
  const word = incomeId(data, fromId) ? 'received' : 'spent';
  return `${labels.get(toId)} will show ${money(cents)} more ${word}, and ${labels.get(fromId)} ${money(cents)} less. `
    + 'No money moves; the account’s balance does not change.';
}

// "A → B, $40.00".
export const movedWords = (data, record, labels) => {
  const { fromId, toId, cents } = partsOf(data, record);
  const name = id => labels.get(id) ?? 'missing category';
  return `${name(fromId)} → ${name(toId)}, ${money(cents)}`;
};
