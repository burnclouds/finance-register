// CSV text for a spreadsheet: the register and the yearly reports. Read from the data; nothing here writes.
// RFC 4180, CRLF, ISO dates, amounts as -1234.56.

import { yearReview } from './budget.js';
import { filterRows, accountList, categoryLabels, registerView } from './view.js';
import { historyRecords, monthsOfYear, within, yearRange } from './history.js';
import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { manifest } from './schema.js';

// An amount cell; null or undefined cents read "unknown". A null cell is blank.
const amount = cents => ({ cents });
const bare = cents => {
  if (!Number.isSafeInteger(cents)) return 'unknown';
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return `${cents < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
};

function cell(value) {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'object' ? bare(value.cents) : String(value);
  // A spreadsheet would run a text that starts like this as a formula.
  if (typeof value !== 'object' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const csvText = rows => rows.map(row => `${row.map(cell).join(',')}\r\n`).join('');

// ---------------------------------------------------------------- the register

// The parts of one register row, as this account sees them; they add up to its amount. A transfer's charge is taken
// from what arrives, so on the paying side it is a part of its own.
function partsOf(row, labels) {
  const named = id => (id ? labels.get(id) ?? 'Missing category' : 'Uncategorised');
  if (row.type === 'transfer') {
    const charge = row.side === 'from' ? row.chargeCents : 0;
    return [
      { category: 'Transfer', cents: row.amountCents + charge, memo: '' },
      ...(charge ? [{ category: named(row.chargeCategoryId), cents: -charge, memo: '' }] : []),
    ];
  }
  const parts = row.splits.map(s => ({ category: named(s.categoryId), cents: s.amountCents, memo: s.memo ?? '' }));
  const left = row.splits.reduce((rest, s) => rest - s.amountCents, row.amountCents);
  if (left || !parts.length) parts.push({ category: 'Uncategorised', cents: left, memo: '' });
  return parts;
}

// One account, or all with `accountId` ''. `filters` are the register's own. A balance is given for one account with
// no text search. `leftOut` counts live entries in no current account, which no register shows.
export function registerCsv(data, { accountId, filters }) {
  const labels = categoryLabels(data);
  const accounts = accountId ? [registerView(data, accountId).account] : accountList(data, { showClosed: true });
  const balance = Boolean(accountId) && !String(filters.text ?? '').trim();
  const found = accounts.flatMap(account => filterRows(data, registerView(data, account.id).rows, filters).rows
    .map(row => ({ account, row })));
  // Each account is oldest first already, and the sort keeps that order within a day.
  found.sort((a, b) => compare(a.row.date, b.row.date));
  const lines = found.flatMap(({ account, row }) => {
    const parts = partsOf(row, labels);
    return parts.map((part, i) => [
      row.date, account.name, row.payee || (row.type === 'transfer' ? 'Missing account' : ''), part.category,
      [row.memo, part.memo].filter(Boolean).join(' / '),
      part.cents < 0 ? amount(-part.cents) : null, part.cents < 0 ? null : amount(part.cents), row.status,
      ...(balance ? [i === parts.length - 1 ? amount(row.runningCents) : null] : []),
    ]);
  });
  const head = ['Date', 'Account', 'Payee', 'Category', 'Memo', 'Outflow', 'Inflow', 'Status',
    ...(balance ? ['Balance'] : [])];
  const live = liveIds(data, manifest);
  const leftOut = accountId ? 0 : (data.entries ?? []).filter(record => live.get('entries').has(record.id)
    && ![record.accountId, record.fromAccountId, record.toAccountId].some(id => live.get('accounts').has(id))).length;
  return { text: csvText([head, ...lines]), count: lines.length, leftOut };
}

// ---------------------------------------------------------------- reports

const exact = big => (Number.isSafeInteger(Number(big)) ? Number(big) : null);

// Each category's own money by month, spending and income apart, with a total of each. No parent totals, so that a
// column adds up once.
export function monthlyCsv(data, year) {
  const labels = categoryLabels(data);
  const months = monthsOfYear(year);
  const sides = { spending: new Map(), income: new Map() };
  for (const record of within(historyRecords(data), yearRange(year))) {
    for (const part of record.parts) {
      const side = sides[part.income ? 'income' : 'spending'];
      if (!side.has(part.categoryId)) side.set(part.categoryId, months.map(() => 0n));
      side.get(part.categoryId)[Number(record.date.slice(5, 7)) - 1] += BigInt(part.income ? part.cents : -part.cents);
    }
  }
  const line = (type, name, sums) => [type, name, ...sums.map(sum => amount(exact(sum))),
    amount(exact(sums.reduce((all, sum) => all + sum, 0n)))];
  const part = (type, side) => {
    const name = id => (id === null ? 'Uncategorised' : labels.get(id) ?? 'Missing category');
    const ids = [...side.keys()].sort((a, b) => (a === null) - (b === null) || name(a).localeCompare(name(b)) || compare(a, b));
    const totals = months.map((month, i) => [...side.values()].reduce((all, sums) => all + sums[i], 0n));
    return [...ids.map(id => line(type, name(id), side.get(id))), line(type, `Total ${type.toLowerCase()}`, totals)];
  };
  return csvText([['Type', 'Category', ...months, 'Total'],
    ...part('Spending', sides.spending), ...part('Income', sides.income)]);
}

// The Budget screen's year view. Uncategorised money is apart there, and so here.
export function budgetYearCsv(data, year) {
  const review = yearReview(data, year);
  const labels = categoryLabels(data);
  const budgeted = cents => (cents === null ? null : amount(cents));
  const line = (type, name, one) => [type, name, budgeted(one.budgetedCents), amount(one.spentCents),
    amount(one.differenceCents)];
  const part = (type, { rows, totals }, loose) => [
    ...rows.map(row => line(type, labels.get(row.id) ?? 'Missing category', row.line)),
    line(type, `Total ${type.toLowerCase()}`, totals),
    [type, 'Uncategorised (not in the totals)', null, amount(loose), null],
  ];
  return csvText([['Type', 'Category', 'Budgeted or expected', 'Spent or received', 'Difference'],
    ...part('Spending', review.expense, review.uncategorised.outCents),
    ...part('Income', review.income, review.uncategorised.inCents)]);
}
