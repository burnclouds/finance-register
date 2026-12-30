// Rollups for the history screen, read from the data. Nothing here writes.
//
// What counts is what the budget counts (`countedParts`): spending is what is in spending categories, less refunds, and
// money out in no category; income is what is in income categories and money in in no category. Transfers count only
// by their charges. A period with no counted record has no figures (null), which is not the same as zero.

import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { countedParts, isIncome } from './budget.js';
import { stepDate } from './draft.js';
import { WEEK_DAYS, manifest, normalizePayee, weekStart } from './schema.js';
import { namer } from './suggest.js';

// Keys no payee's name can be.
export const CHARGES = '\u0000charges';
export const NO_PAYEE = '\u0000none';

// The counted records, newest first: {id, date, accountId, payee, payeeKey, memo, amountCents, parts: [{categoryId,
// income, cents}]}. `accountId` is where it is opened from, null where no live account holds it; `amountCents` is the
// whole record's own amount, a transfer's charge as money out.
export function historyRecords(data) {
  const live = liveIds(data, manifest);
  const name = namer(data, live);
  const income = new Set((data.categories ?? [])
    .filter(c => live.get('categories').has(c.id) && isIncome(c)).map(c => c.id));
  const found = [];
  for (const record of data.entries ?? []) {
    if (!live.get('entries').has(record.id)) continue;
    const moved = countedParts(record);
    if (!moved.length) continue;
    const transfer = record.type === 'transfer';
    const accountId = (transfer ? [record.toAccountId, record.fromAccountId] : [record.accountId])
      .find(id => live.get('accounts').has(id)) ?? null;
    const typed = transfer ? '' : (record.payee ?? '').trim();
    const payee = transfer ? 'Transfer charges' : typed ? name(typed) : '(no payee)';
    found.push({
      id: record.id, date: record.date, accountId, payee,
      payeeKey: transfer ? CHARGES : typed ? normalizePayee(payee) : NO_PAYEE,
      memo: record.memo ?? '',
      amountCents: transfer ? moved[0].cents : record.amountCents,
      parts: moved.map(({ categoryId, cents }) => ({
        categoryId, cents, income: categoryId ? income.has(categoryId) : cents > 0,
      })),
    });
  }
  return found.sort((a, b) => compare(b.date, a.date) || compare(a.id, b.id));
}

const exact = big => (Number.isSafeInteger(Number(big)) ? Number(big) : null);

export const within = (records, { from, to }) => records.filter(r => r.date >= from && r.date <= to);

// {count, spendingCents, incomeCents, netCents}. All null with no records; one is null where it cannot be held.
export function figuresOf(records) {
  if (!records.length) return { count: 0, spendingCents: null, incomeCents: null, netCents: null };
  let spending = 0n;
  let income = 0n;
  for (const record of records) {
    for (const part of record.parts) {
      if (part.income) income += BigInt(part.cents);
      else spending -= BigInt(part.cents);
    }
  }
  return { count: records.length, spendingCents: exact(spending), incomeCents: exact(income), netCents: exact(income - spending) };
}

// The records behind a figure, each with what it puts into it: [{record, cents}]. `measure` is 'spending', 'income' or
// 'net'; `categoryId` (null for no category) and `payeeKey` narrow it. Spending is positive for money spent.
export function behind(records, { measure = 'net', categoryId, payeeKey } = {}) {
  const found = [];
  for (const record of records) {
    if (payeeKey !== undefined && record.payeeKey !== payeeKey) continue;
    const parts = record.parts.filter(p => (categoryId === undefined || p.categoryId === categoryId)
      && (measure === 'net' || p.income === (measure === 'income')));
    if (!parts.length) continue;
    const sum = parts.reduce((all, p) => all + BigInt(p.cents), 0n);
    found.push({ record, cents: exact(measure === 'spending' ? -sum : sum) });
  }
  return found;
}

// Lines of spending and of income by `keyOf(record, part)`, largest first: {spending: [{key, cents, count}], income}.
function grouped(records, keyOf) {
  const sides = { spending: new Map(), income: new Map() };
  for (const record of records) {
    for (const part of record.parts) {
      const side = sides[part.income ? 'income' : 'spending'];
      const key = keyOf(record, part);
      if (!side.has(key)) side.set(key, { key, sum: 0n, ids: new Set() });
      const line = side.get(key);
      line.sum += BigInt(part.income ? part.cents : -part.cents);
      line.ids.add(record.id);
    }
  }
  const lines = side => [...side.values()]
    .sort((a, b) => (a.sum === b.sum ? compare(String(a.key), String(b.key)) : a.sum > b.sum ? -1 : 1))
    .map(({ key, sum, ids }) => ({ key, cents: exact(sum), count: ids.size }));
  return { spending: lines(sides.spending), income: lines(sides.income) };
}

export const byCategory = records => grouped(records, (record, part) => part.categoryId);
export const byPayee = records => grouped(records, record => record.payeeKey);

// Years that have records, newest first.
export const yearsOf = records => [...new Set(records.map(r => r.date.slice(0, 4)))].sort().reverse();

const pad = n => String(n).padStart(2, '0');
const utc = date => {
  const [y, m, d] = date.split('-').map(Number);
  const at = new Date(Date.UTC(2000, m - 1, d));
  at.setUTCFullYear(y);
  return at;
};

export const yearRange = year => ({ from: `${year}-01-01`, to: `${year}-12-31` });
export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return { from: `${month}-01`, to: `${month}-${pad(days)}` };
}
export const monthsOfYear = year => Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`);

// The weeks of a range, cut to it, so that they add up to it: [{from, to, part}]. `part` marks one cut short.
export function weeksOf({ from, to }, data) {
  const first = WEEK_DAYS.indexOf(weekStart(data));
  const weeks = [];
  for (let at = from; at <= to;) {
    const into = (utc(at).getUTCDay() - first + 7) % 7;
    const end = stepDate(at, 6 - into);
    const last = end < at || end > to ? to : end;
    weeks.push({ from: at, to: last, part: into !== 0 || last !== end });
    const next = stepDate(last, 1);
    if (next <= at) break;
    at = next;
  }
  return weeks;
}

// The whole weeks that start within a range: a year's weeks, the last of which may run into the next. Days before the
// first belong to the last week of the year before.
export function weeksStarting({ from, to }, data) {
  const starts = weeksOf({ from, to }, data).filter((week, i) => i > 0 || utc(from).getUTCDay()
    === WEEK_DAYS.indexOf(weekStart(data)));
  return starts.map(week => {
    const end = stepDate(week.from, 6);
    return { from: week.from, to: end < week.from ? to : end, part: false };
  });
}

// Each period with its figures. One pass over the records, however many periods there are.
export function filled(records, periods) {
  const held = periods.map(() => []);
  for (const record of records) {
    // Periods are in date order and do not overlap.
    let low = 0;
    let high = periods.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (record.date < periods[mid].from) high = mid - 1;
      else if (record.date > periods[mid].to) low = mid + 1;
      else {
        held[mid].push(record);
        break;
      }
    }
  }
  return periods.map((period, i) => ({ ...period, ...figuresOf(held[i]) }));
}

// The costliest (most spent, above zero) or busiest (most records) periods. Ties: the earliest first.
export function top(periods, by, limit = 3) {
  const value = by === 'costliest' ? p => p.spendingCents : p => p.count;
  return periods.filter(p => p.count && value(p) !== null && value(p) > 0)
    .sort((a, b) => value(b) - value(a) || compare(a.from, b.from))
    .slice(0, limit);
}

// This year up to `today` and last year up to the same date (28 February for 29 February). `startsLate` is the first
// record's date where records begin part way through last year's stretch.
export function yearToDate(records, today) {
  const year = Number(today.slice(0, 4));
  const day = today.slice(4) === '-02-29' ? '-02-28' : today.slice(4);
  const now = { from: `${year}-01-01`, to: today };
  const before = { from: `${year - 1}-01-01`, to: `${year - 1}${day}` };
  const first = records.length ? records[records.length - 1].date : '';
  return {
    now: { ...now, ...figuresOf(within(records, now)) },
    before: { ...before, ...figuresOf(within(records, before)) },
    startsLate: first > before.from && first <= before.to ? first : '',
  };
}
