// What the budget setup screens work out for themselves: which years have entries, what each account covers, and the
// amounts offered for a proposed line. Pure: no DOM or storage.

import { liveIds } from '../kit/merge.js';
import { plain } from './forms.js';
import { parseCents } from './money.js';
import { manifest } from './schema.js';
import { accountList } from './view.js';

const liveEntries = (data, live = liveIds(data, manifest)) => data.entries.filter(r => live.get('entries').has(r.id));

// [{year, count}], latest first.
export function sourceYears(data) {
  const counts = new Map();
  for (const { date } of liveEntries(data)) {
    const year = Number(date.slice(0, 4));
    counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  const live = liveIds(data, manifest);
  for (const id of [...live.get('annualBudgets'), ...live.get('budgetMonths')]) {
    const year = Number(id.slice(3, 7));
    if (!counts.has(year)) counts.set(year, 0);
  }
  return [...counts].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
}

// What each account holds for the year: [{id, name, type, count, first, last}].
export function accountSpans(data, year) {
  const spans = new Map();
  for (const record of liveEntries(data)) {
    if (!record.date.startsWith(`${year}-`)) continue;
    for (const id of [record.accountId, record.fromAccountId, record.toAccountId]) {
      if (!id) continue;
      const span = spans.get(id) ?? { count: 0, first: record.date, last: record.date };
      span.count += 1;
      if (record.date < span.first) span.first = record.date;
      if (record.date > span.last) span.last = record.date;
      spans.set(id, span);
    }
  }
  return accountList(data, { showClosed: true }).map(({ id, name, type, status }) => ({
    id, name, type, closed: status === 'closed', ...(spans.get(id) ?? { count: 0, first: null, last: null }),
  }));
}

// Whether any year or month has a budget amount.
export function hasBudget(data) {
  const live = liveIds(data, manifest);
  return [['annualBudgets', 'annualCents'], ['budgetMonths', 'budgetedCents']].some(([name, field]) => (data[name] ?? [])
    .some(r => live.get(name).has(r.id) && r[field] !== null && r[field] !== undefined));
}

// Whole cents nearest to a twelfth, halves up, for zero or more.
export const twelfth = cents => Number((BigInt(cents) * 2n + 12n) / 24n);

// The amount offered for a line of `proposals`, a month or a year. `mode`: 'proposed' (as setup.js has it: a monthly
// line scaled to twelve months, a yearly one as it was), 'scaled' or 'asis'.
export function offered(line, mode, how) {
  const scale = mode === 'scaled' || (mode === 'proposed' && line.how === 'month');
  const yearly = scale ? line.scaledCents : line.actualCents;
  return how === 'month' ? twelfth(yearly) : yearly;
}

// A typed budget amount: {cents} or {reason}. Empty is not zero.
export function readAmount(text) {
  if (!String(text).trim()) return { reason: 'Enter an amount, or leave the line out.' };
  const found = parseCents(text);
  if (!found.ok) return { reason: found.reason };
  return found.cents < 0 ? { reason: 'A budget amount cannot be below zero.' } : { cents: found.cents };
}

// What a line shows and would write. `choice` is {how?, typed?: {how, text}}: what was typed is kept with the way it
// was typed for, so that switching back and forth does not round it again. {how, text, cents | reason, yearlyCents}.
export function lineAmount(line, mode, choice = {}) {
  const how = choice.how ?? line.how;
  let text;
  const { typed } = choice;
  if (!typed) text = plain(offered(line, mode, how));
  else if (typed.how === how) text = typed.text;
  else {
    const read = readAmount(typed.text);
    if (read.reason) text = typed.text;
    else {
      const other = how === 'month' ? twelfth(read.cents) : read.cents * 12;
      text = Number.isSafeInteger(other) ? plain(other) : typed.text;
    }
  }
  const read = readAmount(text);
  if (read.reason) return { how, text, reason: read.reason };
  const yearlyCents = how === 'month' ? read.cents * 12 : read.cents;
  return Number.isSafeInteger(yearlyCents) ? { how, text, cents: read.cents, yearlyCents }
    : { how, text, reason: 'This amount is too large.' };
}

// The month ('YYYY-MM') most of a line fell in, or null: one year of history shows a yearly charge only as that.
export function dominantMonth(line, coveredMonths) {
  if (coveredMonths < 3) return null;
  const most = line.months.reduce((best, one) => (one.cents > best.cents ? one : best), line.months[0]);
  return most.cents * 2 > line.actualCents ? most.month : null;
}
