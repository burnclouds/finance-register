// CSV text for a spreadsheet: the register and the yearly reports. Read from the data; nothing here writes.
// RFC 4180, CRLF, ISO dates, amounts as -1234.56.

import { yearReview } from './budget.js';
import { plainSats } from './btc.js';
import { payYear } from './paychecks.js';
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
  let text = typeof value !== 'object' ? String(value)
    : 'sats' in value ? (Number.isSafeInteger(value.sats) ? plainSats(value.sats) : 'unknown') : bare(value.cents);
  if (typeof value !== 'object') {
    // A spreadsheet would run this as a formula. One that splits on another delimiter or on a line break makes a cell
    // of the middle of a text, where quoting does not help, so the apostrophe goes there too.
    text = text.replace(/(^|[;\t|,\r\n])((?:[^\S\t\r\n]|")*)([=+\-@])/g, "$1$2'$3");
    if (/^[\t\r]/.test(text)) text = `'${text}`;
  }
  return /[",;\t|\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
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
  const running = Boolean(accountId) && !String(filters.text ?? '').trim();
  // Bitcoin has its own columns. The dollars in and out of a Bitcoin account are not a balance, so none is given.
  const coins = accounts.some(account => account.type === 'bitcoin');
  const coinBalance = running && coins;
  const balance = running && !coins;
  const found = accounts.flatMap(account => filterRows(data, registerView(data, account.id).rows, filters).rows
    .map(row => ({ account, row })));
  // Each account is oldest first already, and the sort keeps that order within a day.
  found.sort((a, b) => compare(a.row.date, b.row.date));
  const lines = found.flatMap(({ account, row }) => {
    const parts = row.type !== 'transfer' && (row.flow || row.isCoin)
      ? [{ category: row.category, cents: row.amountCents, memo: '' }] : partsOf(row, labels);
    return parts.map((part, i) => [
      row.date, account.name, row.payee || (row.type === 'transfer' ? 'Missing account' : ''), part.category,
      [row.memo, part.memo].filter(Boolean).join(' / '),
      part.cents < 0 ? amount(-part.cents) : null, part.cents < 0 ? null : amount(part.cents), row.status,
      ...(balance ? [i === parts.length - 1 ? amount(row.runningCents) : null] : []),
      ...(coins ? [!i && row.sats ? { sats: row.sats } : null] : []),
      ...(coinBalance ? [i === parts.length - 1 ? { sats: row.runningSats } : null] : []),
    ]);
  });
  const head = ['Date', 'Account', 'Payee', 'Category', 'Memo', 'Outflow', 'Inflow', 'Status',
    ...(balance ? ['Balance'] : []), ...(coins ? ['BTC'] : []), ...(coinBalance ? ['BTC balance'] : [])];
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

const PART_NAMES = {
  earning: 'Earnings', tax: 'Tax', pretax: 'Pre-tax', posttax: 'Post-tax', contribution: 'Contribution',
  deposit: 'Deposit', unallocated: 'Unallocated', match: 'Employer match',
};

// The year report: one row for each paycheck and part, so that a spreadsheet can total it either way.
export function payYearCsv(data, year) {
  const labels = categoryLabels(data);
  const accounts = new Map((data.accounts ?? []).map(a => [a.id, a.name]));
  const { columns, rows } = payYear(data, year);
  const name = row => (row.categoryId ? labels.get(row.categoryId) ?? 'Missing category'
    : row.accountId ? accounts.get(row.accountId) ?? 'Missing account' : row.label);
  const lines = columns.flatMap((column, i) => rows
    // A part the paycheck does not have is zero here; unallocated is shown whatever it is.
    .filter(row => row.cents[i] !== 0 || row.part === 'unallocated')
    .map(row => [column.date, column.employer, PART_NAMES[row.part], name(row), amount(row.cents[i])]));
  return csvText([['Pay date', 'Employer', 'Part', 'Name', 'Amount'], ...lines]);
}
