// History rollups. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { budgetView } from '../app/js/budget.js';
import * as H from '../app/js/history.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function book() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  await store.create(S.createRegister({ fileId: 'file-1' }));
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result.id;
  };
  const account = name => ok(R.addAccount, { name, type: 'checking', openingBalanceCents: 0, openingDate: '2020-01-01' });
  const a = await account('Example Checking');
  const b = await account('Example Savings');
  const food = await ok(R.addCategory, { name: 'Sample Food' });
  const fees = await ok(R.addCategory, { name: 'Sample Fees' });
  const pay = await ok(R.addCategory, { name: 'Sample Pay', kind: 'income' });
  const add = (date, amountCents, more = {}) => ok(R.addEntry, { accountId: a, date, amountCents, ...more });
  const move = (date, amountCents, more = {}) => ok(R.addTransfer,
    { fromAccountId: a, toAccountId: b, date, amountCents, ...more });
  return { data: async () => (await store.load()).data, ok, a, b, food, fees, pay, add, move };
}

async function messy() {
  const s = await book();
  await s.add('2025-01-05', -5000, { categoryId: s.food, payee: 'Sample Market' });
  await s.add('2025-01-06', 1200, { categoryId: s.food, payee: 'Sample Market' });
  await s.add('2025-01-31', 300000, { categoryId: s.pay, payee: 'Sample Employer' });
  await s.add('2025-02-01', -900, {});
  await s.add('2025-02-02', 450, {});
  await s.add('2025-02-03', -10000,
    { splits: [{ categoryId: s.food, amountCents: -7000 }, { categoryId: s.fees, amountCents: -3000 }], payee: 'Sample Mart' });
  await s.move('2025-02-04', 20000, { chargeCents: 250, chargeCategoryId: s.fees });
  await s.move('2025-02-05', 7000);
  const gone = await s.add('2025-02-06', -999999, { categoryId: s.food });
  await s.ok(R.deleteEntry, { id: gone });
  await s.add('2024-12-31', -100, { categoryId: s.food, payee: 'sample market' });
  return s;
}
// A split with no category, as a file can leave one.
const partial = data => {
  delete data.entries.find(r => r.splits?.length === 2).splits[1].categoryId;
  return data;
};

test('history counts each month as the budget does', async () => {
  const s = await messy();
  const data = partial(await s.data());
  // A charge without a category, and a category that is not there.
  data.entries.find(r => r.chargeCents).chargeCategoryId = 'cat-not-there';
  const records = H.historyRecords(data);
  for (const month of ['2024-12', '2025-01', '2025-02']) {
    const view = budgetView(data, month);
    const mine = H.figuresOf(H.within(records, H.monthRange(month)));
    assert.equal(mine.spendingCents, view.expense.totals.spentCents, month);
    assert.equal(mine.incomeCents, view.income.totals.spentCents, month);
    assert.equal(mine.netCents, mine.incomeCents - mine.spendingCents);
  }
  assert.deepEqual(H.figuresOf(H.within(records, H.monthRange('2025-02'))),
    { count: 4, spendingCents: 900 + 10000 + 250, incomeCents: 450, netCents: 450 - 11150 });
});

test('a charge with no category is counted as the budget counts it', async () => {
  const s = await messy();
  const data = await s.data();
  delete data.entries.find(r => r.chargeCents).chargeCategoryId;
  const mine = H.figuresOf(H.within(H.historyRecords(data), H.monthRange('2025-02')));
  assert.equal(mine.spendingCents, budgetView(data, '2025-02').expense.totals.spentCents);
});

test('a year has the whole weeks that start in it', async () => {
  const s = await book();
  await s.add('2024-12-30', -100);
  await s.add('2025-01-02', -200);
  const records = H.historyRecords(await s.data());
  for (const [day, from, to] of [['sunday', '2024-12-29', '2025-01-04'], ['monday', '2024-12-30', '2025-01-05']]) {
    const data = { settings: { weekStart: day } };
    const earlier = H.filled(records, H.weeksStarting(H.yearRange('2024'), data)).filter(w => w.count);
    assert.deepEqual(earlier.map(w => [w.from, w.to, w.spendingCents]), [[from, to, 300]]);
    assert.deepEqual(H.filled(records, H.weeksStarting(H.yearRange('2025'), data)).filter(w => w.count), []);
  }
  // A year that begins on the first day of a week has that week.
  assert.equal(H.weeksStarting(H.yearRange('2023'), {})[0].from, '2023-01-01');
});

test('no records is unknown, and a real zero is zero', async () => {
  const s = await book();
  await s.move('2025-03-01', 5000);
  assert.deepEqual(H.historyRecords(await s.data()), [], 'a plain transfer counts for nothing');
  assert.deepEqual(H.figuresOf([]), { count: 0, spendingCents: null, incomeCents: null, netCents: null });
  await s.add('2025-03-02', -100, { categoryId: s.food });
  await s.add('2025-03-03', 100, { categoryId: s.food });
  const figures = H.figuresOf(H.historyRecords(await s.data()));
  assert.equal(figures.spendingCents, 0);
  assert.equal(figures.incomeCents, 0);
});

test('a sum too large to hold is null, not rounded', () => {
  const record = id => ({ id, parts: [{ categoryId: null, cents: Number.MAX_SAFE_INTEGER, income: true }] });
  const found = H.figuresOf([record('a'), record('b')]);
  assert.equal(found.incomeCents, null);
  assert.equal(found.count, 2);
});

test('lines by category and payee add up, aliases joined, and each opens what makes it up', async () => {
  const s = await messy();
  const data = partial(await s.data());
  data.aliases.push(S.makeAlias({ name: 'Sample Mart', sameAs: 'Sample Market' }, now()));
  const records = H.within(H.historyRecords(data), H.yearRange('2025'));
  const figures = H.figuresOf(records);
  for (const lines of [H.byCategory(records), H.byPayee(records)]) {
    assert.equal(lines.spending.reduce((sum, l) => sum + l.cents, 0), figures.spendingCents);
    assert.equal(lines.income.reduce((sum, l) => sum + l.cents, 0), figures.incomeCents);
  }
  const market = H.byPayee(records).spending.find(l => l.key === 'sample market');
  assert.deepEqual([market.cents, market.count], [3800 + 10000, 3]);
  assert.ok(H.byPayee(records).spending.some(l => l.key === H.CHARGES));
  assert.ok(H.byPayee(records).spending.some(l => l.key === H.NO_PAYEE));
  const food = H.behind(records, { measure: 'spending', categoryId: s.food });
  assert.equal(food.reduce((sum, one) => sum + one.cents, 0), 3800 + 7000);
  const loose = H.behind(records, { measure: 'spending', categoryId: null });
  assert.equal(loose.reduce((sum, one) => sum + one.cents, 0), 900 + 3000);
  // A charge is opened from the account that paid it.
  assert.equal(records.find(r => r.payeeKey === H.CHARGES).accountId, s.a);
});

test('weeks start on the set day, are cut to the range, and add up to it', () => {
  // 1 January 2025 was a Wednesday.
  const weeks = H.weeksOf(H.yearRange('2025'), { settings: { weekStart: 'sunday' } });
  assert.deepEqual(weeks[0], { from: '2025-01-01', to: '2025-01-04', part: true });
  assert.deepEqual(weeks[1], { from: '2025-01-05', to: '2025-01-11', part: false });
  assert.deepEqual(weeks.at(-1), { from: '2025-12-28', to: '2025-12-31', part: true });
  for (let i = 1; i < weeks.length; i += 1) {
    assert.equal(new Date(weeks[i].from) - new Date(weeks[i - 1].to), 86400000);
  }
  const monday = H.weeksOf(H.yearRange('2025'), { settings: { weekStart: 'monday' } });
  assert.deepEqual(monday[1], { from: '2025-01-06', to: '2025-01-12', part: false });
  assert.equal(H.weeksOf(H.monthRange('2024-02'), {}).at(-1).to, '2024-02-29');
});

test('filled periods and rankings', async () => {
  const s = await messy();
  const records = H.historyRecords(partial(await s.data()));
  const months = H.filled(records, H.monthsOfYear('2025').map(H.monthRange));
  assert.equal(months[2].spendingCents, null);
  assert.deepEqual(H.top(months, 'costliest').map(m => m.from), ['2025-02-01', '2025-01-01']);
  assert.equal(H.top(months, 'busiest', 1)[0].from, '2025-02-01');
  // Ties go to the earliest.
  const tie = ['2025-02-01', '2025-01-01'].map(from => ({ from, count: 1, spendingCents: 5 }));
  assert.equal(H.top(tie, 'costliest')[0].from, '2025-01-01');
});

test('this year to date is set against the same date last year', async () => {
  const s = await book();
  await s.add('2023-03-01', -100);
  await s.add('2023-12-01', -999);
  await s.add('2024-02-29', -200);
  await s.add('2024-03-01', -999);
  const records = H.historyRecords(await s.data());
  const leap = H.yearToDate(records, '2024-02-29');
  assert.equal(leap.before.to, '2023-02-28');
  assert.equal(leap.before.spendingCents, null, 'nothing that early last year');
  assert.equal(leap.now.spendingCents, 200);
  const later = H.yearToDate(records, '2024-03-01');
  assert.equal(later.before.spendingCents, 100);
  assert.equal(later.now.spendingCents, 1199);
  assert.equal(later.startsLate, '2023-03-01');
});

// ---- charts and trends

const made = (date, cents, more = {}) => ({
  id: `${date}:${cents}`, date, payeeKey: 'x', parts: [{ categoryId: 'c', income: false, cents: -cents }], ...more,
});
// Newest first, as historyRecords gives them.
const sorted = list => [...list].sort((a, b) => (a.date < b.date ? 1 : -1));
const everyMonth = (from, to, cents = 100) => H.monthsBetween(from, to).map(m => made(`${m}-01`, cents));

test('running totals end at the year to date figures, and are empty before the first record', () => {
  const records = sorted([made('2023-03-01', 100), made('2023-12-01', 999), made('2024-02-29', 200),
    made('2024-03-05', 999)]);
  const points = H.cumulative(records, '2024-02-29');
  const end = H.yearToDate(records, '2024-02-29');
  assert.deepEqual(points.map(p => p.month), ['2024-01', '2024-02']);
  assert.equal(points[0].now.spendingCents, null);
  assert.equal(points[1].now.spendingCents, end.now.spendingCents);
  assert.equal(points[1].before.to, '2023-02-28');
  assert.equal(points[1].before.spendingCents, end.before.spendingCents);
  const march = H.cumulative(records, '2024-03-10');
  assert.equal(march[2].now.spendingCents, 1199);
  assert.equal(march[2].before.spendingCents, 100);
});

test('rolling twelve months needs twelve complete months with entries', () => {
  assert.deepEqual(H.rolling([], '2025-01-15'), []);
  // Eleven finished months; December is running.
  assert.deepEqual(H.rolling(sorted(everyMonth('2024-01', '2024-12')), '2024-12-15'), []);
  const twelve = H.rolling(sorted(everyMonth('2024-01', '2024-12')), '2025-01-15');
  assert.equal(twelve.length, 1);
  assert.deepEqual([twelve[0].month, twelve[0].from, twelve[0].to, twelve[0].spendingCents],
    ['2024-12', '2024-01-01', '2024-12-31', 1200]);
  // A first record part way into a month leaves that month out.
  const late = sorted([made('2024-01-02', 5), ...everyMonth('2024-02', '2024-12')]);
  assert.deepEqual(H.rolling(late, '2025-01-15'), []);
  const gap = sorted(everyMonth('2024-01', '2025-03').filter(r => !r.date.startsWith('2024-02')));
  assert.deepEqual(H.rolling(gap, '2025-04-01').map(p => [p.month, p.spendingCents]),
    [['2024-12', null], ['2025-01', null], ['2025-02', 1200], ['2025-03', 1200]]);
});

test('a typical year leaves out the first and current years, and missing months are not zero', () => {
  const records = sorted([made('2022-05-01', 9999), made('2023-01-10', 100), made('2024-01-10', 201),
    made('2023-02-10', -3), made('2024-02-10', -4), made('2025-01-01', 9999), made('2027-01-01', 1)]);
  const typical = H.typicalYear(records, '2025-06-01');
  assert.deepEqual(typical.years, ['2023', '2024']);
  assert.equal(typical.months[0].averageCents, 151);
  // Net refunds, halves away from zero.
  assert.equal(typical.months[1].averageCents, -4);
  assert.equal(typical.months[2].averageCents, null);
  assert.deepEqual(H.typicalYear(sorted([made('2024-01-01', 1), made('2025-01-01', 1)]), '2025-06-01').years, []);
});

test('narrowing to a category keeps only its parts', () => {
  const two = made('2024-01-01', 0, { parts: [
    { categoryId: 'a', income: false, cents: -300 }, { categoryId: null, income: false, cents: -40 }] });
  assert.equal(H.figuresOf(H.narrowed([two], { categoryId: 'a', measure: 'spending' })).spendingCents, 300);
  assert.equal(H.figuresOf(H.narrowed([two], { categoryId: null })).spendingCents, 40);
  assert.deepEqual(H.narrowed([two], { categoryId: 'a', measure: 'income' }), []);
});
