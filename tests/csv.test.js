// CSV export and the figures of one budget line over a year. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { budgetView, categoryYear, yearReview } from '../app/js/budget.js';
import { NO_FILTERS } from '../app/js/filters.js';
import { budgetYearCsv, csvText, monthlyCsv, registerCsv } from '../app/js/csv.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function made() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  await store.create(S.createRegister({ fileId: 'file-1' }));
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result.id;
  };
  const account = name => ok(R.addAccount, { name, type: 'checking', openingBalanceCents: 100000, openingDate: '2025-01-01' });
  const checking = await account('Example Checking');
  const savings = await account('Sample Savings');
  const food = await ok(R.addCategory, { name: 'Sample Food' });
  const snacks = await ok(R.addCategory, { name: 'Snacks', parentId: food });
  const fees = await ok(R.addCategory, { name: 'Fees' });
  const pay = await ok(R.addCategory, { name: 'Sample Pay', kind: 'income' });
  await ok(R.addEntry, { accountId: checking, date: '2026-02-03', amountCents: -123456, payee: '=SUM(A1), "Mart"',
    memo: 'line one\nline two', splits: [
      { categoryId: food, amountCents: -123000, memo: '' }, { categoryId: snacks, amountCents: -456, memo: '@chips' }] });
  await ok(R.addEntry, { accountId: checking, date: '2026-01-15', amountCents: 500000, payee: 'Sample Employer', categoryId: pay });
  await ok(R.addTransfer, { fromAccountId: checking, toAccountId: savings, date: '2026-02-10', amountCents: 10000,
    chargeCents: 250, chargeCategoryId: fees, memo: '' });
  await ok(R.addEntry, { accountId: savings, date: '2026-03-01', amountCents: -700, payee: 'Sample Kiosk' });
  await ok(R.setYearBudget, { categoryId: food, year: 2026, cents: 240000, remainderMonth: 1 });
  await ok(R.setMonthBudget, { categoryId: snacks, month: '2026-02', cents: 1000 });
  const data = async () => (await store.load()).data;
  return { ok, data, checking, savings, food, snacks, fees, pay };
}

// Reads RFC 4180 back.
function parse(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\r' && text[i + 1] === '\n') {
      rows.push([...row, cell]); row = []; cell = ''; i += 1;
    } else cell += c;
  }
  assert.equal(cell, '', 'ends with CRLF');
  assert.equal(row.length, 0);
  return rows;
}
const cents = text => (text === '' ? 0 : Number(text.replace('.', '')));

test('cells are quoted, formulas are defused and amounts are bare', () => {
  assert.equal(csvText([['a', 'b,c', 'd"e', 'f\ng', null]]), 'a,"b,c","d""e","f\ng",\r\n');
  for (const start of ['=', '+', '-', '@', '\t', '\r']) {
    assert.equal(parse(csvText([[`${start}x`]]))[0][0], `'${start}x`);
  }
  assert.deepEqual(parse(csvText([[{ cents: -123456 }, { cents: 5 }, { cents: -5 }, { cents: 0 }, { cents: null },
    { cents: undefined }]]))[0], ['-1234.56', '0.05', '-0.05', '0.00', 'unknown', 'unknown']);
});

test('a formula after a delimiter or line break inside a text is defused, for another delimiter', () => {
  const text = value => parse(csvText([[value]]))[0][0];
  for (const split of [';', '\t', '|', ',', '\r', '\n']) {
    for (const start of ['=', '+', '-', '@']) {
      assert.equal(text(`x${split}${start}1`), `x${split}'${start}1`);
      assert.equal(text(`x${split}  ${start}1`), `x${split}  '${start}1`);
    }
  }
  assert.equal(text('a;=1|+2'), "a;'=1|'+2");
  assert.equal(text('x\r\n=1'), "x\r\n'=1");
  assert.equal(text('  =1'), "  '=1");
  assert.equal(text('\t=1'), "'\t'=1");
});

test('double quotes before the formula character do not hide it', () => {
  const text = value => parse(csvText([[value]]))[0][0];
  assert.equal(text('x;"=1+1"'), 'x;"\'=1+1"');
  assert.equal(text('x| " " @1'), 'x| " " \'@1');
  assert.equal(text('"=1'), '"\'=1');
  assert.equal(text('  ""+1'), '  ""\'+1');
  for (const value of ['"Mart"', 'Joe "JJ" Smith', 'x; "Mart"', 'The "A" - Team']) assert.equal(text(value), value);
});

test('text with another delimiter is quoted; ordinary text and number cells are untouched', () => {
  for (const value of ['a;b', 'a\tb', 'a|b', 'x; y']) assert.equal(csvText([[value]]), `"${value}"\r\n`);
  for (const value of ['Smith - Jones', 'a+b', 'me@example.com', ' Smith']) {
    assert.equal(csvText([[value]]), `${value}\r\n`);
  }
  assert.equal(csvText([[{ cents: -123456 }, { cents: 5 }, { cents: null }]]), '-1234.56,0.05,unknown\r\n');
});

test('one account: a row for each part, the charge its own part, a balance on the last part', async () => {
  const s = await made();
  const { text, count, leftOut } = registerCsv(await s.data(), { accountId: s.checking, filters: NO_FILTERS });
  const [head, ...rows] = parse(text);
  assert.deepEqual(head, ['Date', 'Account', 'Payee', 'Category', 'Memo', 'Outflow', 'Inflow', 'Status', 'Balance']);
  assert.equal(count, rows.length);
  assert.equal(leftOut, 0);
  assert.deepEqual(rows.map(r => [r[0], r[3], r[5], r[6], r[8]]), [
    ['2026-01-15', 'Sample Pay', '', '5000.00', '6000.00'],
    ['2026-02-03', 'Sample Food', '1230.00', '', ''],
    ['2026-02-03', 'Sample Food: Snacks', '4.56', '', '4765.44'],
    ['2026-02-10', 'Transfer', '97.50', '', ''],
    ['2026-02-10', 'Fees', '2.50', '', '4665.44'],
  ]);
  assert.equal(rows[1][2], '\'=SUM(A1), "Mart"');
  assert.equal(rows[1][4], 'line one\nline two');
  assert.equal(rows[2][4], 'line one\nline two / @chips');
  assert.equal(rows[3][2], 'Sample Savings');
  assert.equal(rows[0][7], 'unreconciled');
});

test('all accounts: by date, transfers net to the charge alone, and no balance', async () => {
  const s = await made();
  const [head, ...rows] = parse(registerCsv(await s.data(), { accountId: '', filters: NO_FILTERS }).text);
  assert.ok(!head.includes('Balance'));
  assert.deepEqual(rows.map(r => r[0]), [...rows.map(r => r[0])].sort());
  const transfer = rows.filter(r => r[0] === '2026-02-10');
  assert.equal(transfer.length, 3);
  assert.equal(transfer.reduce((sum, r) => sum + cents(r[6]) - cents(r[5]), 0), -250);
  assert.equal(transfer.filter(r => r[3] === 'Fees').length, 1);
});

test('filters and search narrow the export; a text search leaves out the balance', async () => {
  const s = await made();
  const data = await s.data();
  const read = filters => parse(registerCsv(data, { accountId: s.checking, filters: { ...NO_FILTERS, ...filters } }).text);
  const searched = read({ text: 'employer' });
  assert.ok(!searched[0].includes('Balance'));
  assert.equal(searched.length, 2);
  const dated = read({ dateFrom: '2026-02-01', dateTo: '2026-02-09' });
  assert.ok(dated[0].includes('Balance'));
  assert.deepEqual(dated.slice(1).map(r => r[0]), ['2026-02-03', '2026-02-03']);
  // A split that matches is whole, so that it still adds up.
  assert.equal(read({ categoryId: s.snacks }).length, 3);
});

test('a split that does not add up gets a row for the rest, and an entry of nothing still has a row', async () => {
  const s = await made();
  const data = await s.data();
  const entry = data.entries.find(r => r.payee?.startsWith('=SUM'));
  entry.splits = [{ categoryId: s.food, amountCents: -100, memo: '' }];
  data.entries.push({ ...entry, id: 'nothing', date: '2026-04-01', amountCents: 0, splits: [], memo: '' });
  const rows = parse(registerCsv(data, { accountId: s.checking, filters: NO_FILTERS }).text).slice(1);
  const mine = rows.filter(r => r[0] === '2026-02-03');
  assert.equal(mine.reduce((sum, r) => sum + cents(r[5]), 0), 123456);
  assert.equal(mine[1][3], 'Uncategorised');
  assert.equal(rows.filter(r => r[0] === '2026-04-01').length, 1);
});

test('category by month, with totals that are the sum of the lines', async () => {
  const s = await made();
  const [head, ...rows] = parse(monthlyCsv(await s.data(), '2026'));
  assert.deepEqual(head.slice(0, 4), ['Type', 'Category', '2026-01', '2026-02']);
  assert.equal(head.at(-1), 'Total');
  const line = (type, name) => rows.find(r => r[0] === type && r[1] === name);
  assert.equal(line('Spending', 'Sample Food')[3], '1230.00');
  assert.equal(line('Spending', 'Sample Food: Snacks')[3], '4.56');
  assert.equal(line('Spending', 'Fees')[3], '2.50');
  assert.equal(line('Spending', 'Uncategorised')[4], '7.00');
  assert.equal(line('Income', 'Sample Pay')[2], '5000.00');
  assert.equal(line('Spending', 'Total spending')[14], '1244.06');
  assert.equal(line('Income', 'Total income')[14], '5000.00');
});

test('the budget year view as CSV agrees with the screen figures', async () => {
  const s = await made();
  const data = await s.data();
  const [head, ...rows] = parse(budgetYearCsv(data, 2026));
  assert.deepEqual(head, ['Type', 'Category', 'Budgeted or expected', 'Spent or received', 'Difference']);
  const line = name => rows.find(r => r[1] === name);
  assert.deepEqual(line('Sample Food').slice(2), ['2400.00', '1230.00', '1170.00']);
  assert.deepEqual(line('Fees').slice(2), ['', '2.50', '-2.50']);
  const review = yearReview(data, 2026);
  assert.equal(cents(line('Total spending')[3]), review.expense.totals.spentCents);
  assert.deepEqual(line('Uncategorised (not in the totals)').slice(2), ['', '7.00', '']);
});

test('one budget line over a year is the Budget screen month by month; a parent has its total', async () => {
  const s = await made();
  const data = await s.data();
  for (const total of [false, true]) {
    const found = categoryYear(data, s.food, 2026, { total });
    assert.equal(found.months.length, 12);
    found.months.forEach(one => {
      const row = budgetView(data, one.month, { showArchived: true }).expense.rows.find(r => r.id === s.food);
      const shown = total ? row.total ?? row.line : row.line;
      assert.equal(one.budgetedCents, shown.budgetedCents);
      assert.equal(one.spentCents, shown.spentCents);
    });
    assert.deepEqual([...found.categoryIds].sort(), (total ? [s.food, s.snacks] : [s.food]).sort());
  }
  assert.equal(categoryYear(data, s.food, 2026, { total: true }).months[1].spentCents, 123456);
  assert.equal(categoryYear(data, s.snacks, 2026).months[0].budgetedCents, null);
  assert.equal(categoryYear(data, s.pay, 2026).kind, 'income');
  assert.equal(categoryYear(data, 'gone', 2026), null);
});
