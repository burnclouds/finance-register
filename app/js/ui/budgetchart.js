// One budget line through a year: budgeted beside spent, and the entries of a month.

import { today } from '../draft.js';
import { readingOf } from '../budget.js';
import { historyRecords, monthRange, within } from '../history.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { barChart, markLabel } from './charts.js';
import { button, el } from './dom.js';
import { table } from './print.js';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
export const monthName = month => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

const names = found => (found.kind === 'income' ? ['Expected', 'Received'] : ['Budgeted', 'Spent']);
const budgetedText = cents => (cents === null ? 'Not set' : money(cents));
// As the Budget screen's year view has it.
function difference(found, { budgetedCents, spentCents }) {
  if (budgetedCents === undefined || spentCents === null) return 'unknown';
  const by = (budgetedCents ?? 0) - spentCents;
  return money(found.kind === 'income' ? 0 - by || 0 : by);
}

// The reading, for headings and file names: nothing where it cannot differ (Take-home with no paycheck).
export function readingTag(data) {
  const reading = readingOf(data);
  if (reading === 'takeHome' && !data.paychecks?.some(p => !p.deletedAt)) return { words: '', file: '' };
  return reading === 'gross' ? { words: 'Gross reading', file: '-gross' } : { words: 'Take-home reading', file: '-take-home' };
}

export const chartTitle = found => `${found.name}${found.categoryIds.length > 1 ? ' with subcategories' : ''}`;

export function chartNodes(found, open) {
  const [planned, actual] = names(found);
  const now = today().slice(0, 7);
  const bar = (month, series, label, cents) => ({
    cents, key: `bar:${series}:${month}`, label: markLabel(monthName(month), label.toLowerCase(), cents),
    open: () => open(month),
  });
  const head = ['Month', planned, actual, 'Difference'];
  return [
    barChart({
      title: `${chartTitle(found)}, by month`, series: [planned, actual],
      groups: found.months.map(one => ({
        tick: `${MONTHS[Number(one.month.slice(5)) - 1][0]}${one.month === now ? '*' : ''}`,
        marks: [
          Number.isSafeInteger(one.budgetedCents) ? bar(one.month, 0, planned, one.budgetedCents) : null,
          // Nothing has happened yet in a month to come.
          one.month > now && !one.spentCents ? null : bar(one.month, 1, actual, one.spentCents),
        ],
      })),
      note: `${found.months.some(one => one.month === now) ? '* Not finished. ' : ''}A gap means no amount is set, or `
        + `the month is still to come.${found.kind === 'income' ? '' : ' Carried-over amounts are not counted here.'}`,
    }),
    // Scrolls within itself if the amounts are too long for a narrow screen; they are never broken.
    el('div', { class: 'month-scroll' }, el('table', { class: 'month-table' },
      el('thead', {}, el('tr', {}, head.map(label => el('th', {}, label)))),
      el('tbody', {}, found.months.map(one => el('tr', {},
        el('td', {}, button(MONTHS[Number(one.month.slice(5)) - 1].slice(0, 3), () => open(one.month),
          { class: 'tap', 'data-key': `month:${one.month}`, 'aria-label': `Entries of ${monthName(one.month)}` })),
        el('td', {}, budgetedText(one.budgetedCents)),
        el('td', {}, money(one.spentCents)),
        el('td', {}, difference(found, one))))))),
  ];
}

export const chartTables = found => [table('', ['Month', ...names(found).map(label => [label, 'num']), ['Difference', 'num']],
  found.months.map(one => [monthName(one.month), budgetedText(one.budgetedCents), money(one.spentCents),
    difference(found, one)]))];

// The entries behind one month of a line: what counts is what the budget counts.
export function monthEntries(data, found, month) {
  const ids = new Set(found.categoryIds);
  const sign = found.kind === 'income' ? 1n : -1n;
  const labels = categoryLabels(data);
  const accounts = new Map(data.accounts.map(a => [a.id, a.name]));
  let sum = 0n;
  const list = within(historyRecords(data), monthRange(month)).flatMap(record => {
    const parts = record.parts.filter(p => ids.has(p.categoryId));
    if (!parts.length) return [];
    const mine = parts.reduce((all, p) => all + sign * BigInt(p.cents), 0n);
    sum += mine;
    return [{
      record, cents: Number(mine),
      account: record.paycheckId ? 'Paycheck' : accounts.get(record.accountId) ?? 'missing account',
      categories: [...new Set(parts.map(p => labels.get(p.categoryId) ?? 'Missing category'))].join(', '),
    }];
  });
  return { list, cents: Number(sum) };
}

export function entryNodes(data, found, month, openEntry, openPaycheck) {
  const { list, cents } = monthEntries(data, found, month);
  const word = names(found)[1].toLowerCase();
  return [
    el('p', { class: 'note' }, list.length
      ? `${list.length} ${list.length === 1 ? 'entry' : 'entries'}, ${word} ${money(cents)}` : 'No entries.'),
    el('ul', { class: 'budget-rows' }, list.map(({ record, cents: part, account, categories }) => el('li',
      { class: 'budget-row' },
      el('div', { class: 'month-entry' }, el('strong', {}, record.payee), el('strong', {}, money(part))),
      el('p', { class: 'note' }, [record.date, account, categories].join(' · ')),
      record.memo && el('p', { class: 'note' }, record.memo),
      (record.accountId || record.paycheckId) && button('Edit', () => (record.paycheckId
        ? openPaycheck(record.paycheckId) : openEntry(record.accountId, record.id)),
      { class: 'button small', 'aria-label': `Edit ${record.date} ${record.payee}` })))),
  ];
}

export function entryTables(data, found, month) {
  const { list, cents } = monthEntries(data, found, month);
  return [table('', [['Date', 'date'], 'Payee', 'Account', 'Category', 'Memo', ['Amount', 'num']],
    list.map(one => [one.record.date, one.record.payee, one.account, one.categories, one.record.memo, money(one.cents)])),
  el('p', {}, `${names(found)[1]}: ${money(cents)}`)];
}
