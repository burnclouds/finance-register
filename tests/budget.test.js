// The budget: month and yearly arithmetic, overrides, rollover, totals, and the commands. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { liveIds } from '../app/kit/merge.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { parse } from '../app/kit/envelopes.js';
import { budgetOverrides, budgetView, coverSources, shiftMonth, yearReview } from '../app/js/budget.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { editCommand, formFromRow } from '../app/js/forms.js';
import { searchCategories } from '../app/js/suggest.js';
import { categoryLabels, registerView } from '../app/js/view.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function setup() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const data = async () => (await store.load()).data;
  const run = (command, input) => R.run(store, command, input, now());
  const ok = async (command, input) => {
    const result = await run(command, input);
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = async (name, cents = 0) => (await ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents: cents, openingDate: '2025-01-01' })).id;
  const main = await account('Example Checking');
  const category = async (name, more = {}) => (await ok(R.addCategory, { name, ...more })).id;
  const spend = (categoryId, date, amountCents, more = {}) => ok(R.addEntry,
    { accountId: main, date, payee: 'Sample Shop', amountCents, categoryId, ...more });
  const month = (categoryId, key, cents) => ok(R.setMonthBudget, { categoryId, month: key, cents });
  const year = (categoryId, y, cents, more = {}) => ok(R.setYearBudget, { categoryId, year: y, cents, ...more });
  const view = async key => budgetView(await data(), key);
  return { store, data, run, ok, account, main, category, spend, month, year, view };
}

const rowOf = (view, id) => [...view.expense.rows, ...view.income.rows].find(r => r.id === id);
const own = (view, id) => rowOf(view, id).line;

// Everything that moved in the month, however it is filed, is in the budget once.
function assertNothingLost(data, view) {
  const live = liveIds(data, S.manifest).get('entries');
  const moved = data.entries.filter(r => live.has(r.id) && r.date.startsWith(view.month))
    .reduce((sum, r) => sum + (r.type === 'entry' ? r.amountCents : -(r.chargeCents ?? 0)), 0);
  assert.equal(view.income.totals.spentCents - view.expense.totals.spentCents, moved);
}

test('months move across a year boundary', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('1900-01', -1), '1900-01');
});

test('a yearly amount gives twelve shares, the rest in the remainder month', async () => {
  const s = await setup();
  const food = await s.category('Sample Food');
  await s.year(food, 2026, 100005, { remainderMonth: 3 });
  assert.equal(own(await s.view('2026-02'), food).budgetedCents, 8333);
  assert.equal(own(await s.view('2026-03'), food).budgetedCents, 8342);
  assert.equal(own(await s.view('2027-03'), food).budgetedCents, null);
  assert.equal(rowOf(await s.view('2026-02'), food).source, 'year');
  assert.equal(rowOf(await s.view('2026-02'), food).annualCents, 100005);
});

test('a month amount overrides the yearly share; removing it brings the share back', async () => {
  const s = await setup();
  const food = await s.category('Sample Food');
  await s.year(food, 2026, 120000);
  await s.month(food, '2026-04', 0);
  assert.equal(own(await s.view('2026-04'), food).budgetedCents, 0);
  assert.equal(rowOf(await s.view('2026-04'), food).source, 'month');
  await s.month(food, '2026-04', null);
  assert.equal(own(await s.view('2026-04'), food).budgetedCents, 10000);
  // The same ID again, after its deletion.
  await s.month(food, '2026-04', 0);
  assert.equal(own(await s.view('2026-04'), food).budgetedCents, 0);
  assert.equal((await s.data()).budgetMonths.length, 1);
});

test('changing a yearly amount asks about the month amounts, and clears only those shown', async () => {
  const s = await setup();
  const food = await s.category('Sample Food');
  await s.year(food, 2026, 120000);
  await s.month(food, '2026-02', 500);
  await s.month(food, '2026-07', 900);
  await s.month(food, '2027-01', 100);

  const asked = await s.run(R.setYearBudget, { categoryId: food, year: 2026, cents: 240000 });
  assert.equal(asked.code, 'has-overrides');
  assert.deepEqual(asked.overrides.map(o => [o.month, o.cents]), [['2026-02', 500], ['2026-07', 900]]);
  assert.equal((await s.data()).annualBudgets[0].annualCents, 120000);

  await s.month(food, '2026-07', 901);
  const stale = await s.run(R.setYearBudget,
    { categoryId: food, year: 2026, cents: 240000, clear: true, overrides: asked.overrides });
  assert.equal(stale.code, 'changed-elsewhere');

  await s.year(food, 2026, 240000, { clear: false });
  assert.equal(own(await s.view('2026-02'), food).budgetedCents, 500);
  await s.year(food, 2026, 240000, { clear: true, overrides: budgetOverrides(await s.data(), food, 2026) });
  const data = await s.data();
  assert.equal(own(budgetView(data, '2026-02'), food).budgetedCents, 20000);
  assert.equal(own(budgetView(data, '2027-01'), food).budgetedCents, 100);
  // Deletion marks, with their contents.
  assert.equal(data.budgetMonths.filter(r => r.deletedAt).length, 2);
  assert.equal(data.budgetMonths.length, 3);
});

test('bad amounts, months and categories are refused', async () => {
  const s = await setup();
  const food = await s.category('Sample Food');
  for (const cents of [-1, 1.5, '5']) {
    assert.equal((await s.run(R.setMonthBudget, { categoryId: food, month: '2026-01', cents })).ok, false);
    assert.equal((await s.run(R.setYearBudget, { categoryId: food, year: 2026, cents })).ok, false);
  }
  assert.equal((await s.run(R.setMonthBudget, { categoryId: food, month: '2026-13', cents: 1 })).ok, false);
  assert.equal((await s.run(R.setMonthBudget, { categoryId: 'nothing', month: '2026-01', cents: 1 })).code, 'missing-category');
  assert.equal((await s.run(R.setYearBudget, { categoryId: 'nothing', year: 2026, cents: 1 })).code, 'missing-category');
});

test('rollover carries what was left, over a year boundary, and overspending as a negative', async () => {
  const s = await setup();
  const food = await s.category('Sample Food', { rollover: true });
  const plain = await s.category('Sample Fuel');
  // Before the first budget: not carried.
  await s.spend(food, '2025-10-05', -7000);
  for (const id of [food, plain]) {
    await s.month(id, '2025-11', 10000);
    await s.month(id, '2025-12', 10000);
    await s.spend(id, '2025-11-05', -4000);
    await s.spend(id, '2025-12-05', -9000);
    await s.spend(id, '2026-02-05', -20000);
  }
  await s.year(food, 2026, 12000);
  assert.equal(own(await s.view('2025-11'), food).carriedCents, 0);
  assert.equal(own(await s.view('2026-01'), food).carriedCents, 7000);
  assert.equal(own(await s.view('2026-01'), food).remainingCents, 8000);
  assert.equal(own(await s.view('2026-03'), food).carriedCents, 7000 + 1000 + 1000 - 20000);
  assert.equal(own(await s.view('2026-03'), food).remainingCents, -11000 + 1000);
  assert.equal(own(await s.view('2026-01'), plain).carriedCents, 0);
  assert.equal(own(await s.view('2026-01'), plain).remainingCents, 0 - 0);
  // A month with no budget after the first still counts what was spent.
  await s.ok(R.editCategory, { id: plain, rollover: true });
  assert.equal(own(await s.view('2026-03'), plain).carriedCents, 6000 + 1000 - 20000);
});

test('a carry too large to hold exactly is unknown, not zero', async () => {
  const s = await setup();
  const food = await s.category('Sample Food', { rollover: true });
  await s.month(food, '2026-01', Number.MAX_SAFE_INTEGER);
  await s.month(food, '2026-02', Number.MAX_SAFE_INTEGER);
  const view = await s.view('2026-03');
  assert.equal(own(view, food).carriedCents, null);
  assert.equal(own(view, food).remainingCents, null);
  assert.equal(view.expense.totals.remainingCents, null);
});

test('a yearly budget starts carrying in January of its year', async () => {
  const s = await setup();
  const food = await s.category('Sample Food', { rollover: true });
  await s.year(food, 2025, 1200);
  await s.year(food, 2027, 2400);
  await s.month(food, '2027-01', 0);
  assert.equal(own(await s.view('2027-03'), food).carriedCents, 1200 + 0 + 200);
});

test('charges count, transfers do not, refunds reduce, and nothing is left out', async () => {
  const s = await setup();
  const other = await s.account('Example Savings');
  const food = await s.category('Sample Food');
  const fees = await s.category('Sample Fees');
  const pay = await s.category('Sample Pay', { kind: 'income' });
  await s.spend(food, '2026-03-02', -5000);
  await s.spend(food, '2026-03-09', 1200);
  await s.spend(pay, '2026-03-01', 300000);
  await s.spend('', '2026-03-03', -250);
  await s.spend('', '2026-03-04', 999);
  await s.ok(R.addTransfer, {
    fromAccountId: s.main, toAccountId: other, date: '2026-03-05', amountCents: 50000, chargeCents: 150,
    chargeCategoryId: fees,
  });
  await s.ok(R.addEntry, {
    accountId: s.main, date: '2026-03-06', payee: 'Sample Split', amountCents: -300,
    splits: [{ categoryId: food, amountCents: -100 }, { categoryId: fees, amountCents: -200 }],
  });
  await s.month(food, '2026-03', 10000);
  await s.month(pay, '2026-03', 310000);
  const view = await s.view('2026-03');
  assert.equal(own(view, food).spentCents, 3900);
  assert.equal(own(view, food).remainingCents, 6100);
  assert.equal(own(view, fees).spentCents, 350);
  assert.equal(own(view, fees).budgetedCents, null);
  assert.equal(own(view, pay).budgetedCents, 310000);
  assert.equal(own(view, pay).spentCents, 300000);
  assert.deepEqual(view.uncategorised, { outCents: 250, inCents: 999 });
  assert.deepEqual(view.expense.totals,
    { budgetedCents: 10000, carriedCents: 0, spentCents: 3900 + 350 + 250, remainingCents: 10000 - 4500 });
  assert.equal(view.income.totals.budgetedCents, 310000);
  assert.equal(view.income.totals.spentCents, 300999);
  assertNothingLost(await s.data(), view);
});

test('a category called "Transfer" on an ordinary entry counts', async () => {
  const s = await setup();
  const data = await s.data();
  const old = S.makeCategory({ name: 'Transfer' }, now());
  const entry = S.makeEntry({
    accountId: s.main, date: '2026-03-02', amountCents: -10, splits: [{ categoryId: old.id, amountCents: -10 }],
  }, now());
  const view = budgetView({ ...data, categories: [old], entries: [entry] }, '2026-03');
  assert.equal(own(view, old.id).spentCents, 10);
  assert.equal(view.expense.totals.spentCents, 10);
});

// Food over Groceries and Dining.
async function family(rollover = false) {
  const s = await setup();
  const food = await s.category('Sample Food', { rollover });
  const groceries = await s.category('Sample Groceries', { parentId: food });
  const dining = await s.category('Sample Dining', { parentId: food });
  return { ...s, food, groceries, dining };
}

// $100 Food, $400 Groceries with $450 spent, $150 Dining with $100 spent.
async function overspent() {
  const s = await family();
  await s.month(s.food, '2026-03', 10000);
  await s.month(s.groceries, '2026-03', 40000);
  await s.month(s.dining, '2026-03', 15000);
  await s.spend(s.groceries, '2026-03-02', -45000);
  await s.spend(s.dining, '2026-03-02', -10000);
  const cover = (sourceId, cents, more = {}) => ({
    month: '2026-03', targetId: s.groceries, sourceId, cents, shortfallCents: 5000, ...more,
  });
  return { ...s, cover };
}

const line = (budgetedCents, carriedCents, spentCents, remainingCents) =>
  ({ budgetedCents, carriedCents, spentCents, remainingCents });

test('each category has its own figures, and a parent also shows the total', async () => {
  const s = await overspent();
  const view = await s.view('2026-03');
  assert.deepEqual(own(view, s.food), line(10000, 0, 0, 10000));
  assert.deepEqual(own(view, s.groceries), line(40000, 0, 45000, -5000));
  assert.deepEqual(rowOf(view, s.food).total, line(65000, 0, 55000, 10000));
  assert.equal(rowOf(view, s.groceries).total, null);
  assert.deepEqual(view.expense.totals, line(65000, 0, 55000, 10000));
});

test('each line carries its own money, and the parent total adds the carries', async () => {
  const s = await family(true);
  await s.ok(R.editCategory, { id: s.groceries, rollover: true });
  await s.month(s.food, '2026-03', 50000);
  await s.month(s.groceries, '2026-03', 1000);
  await s.month(s.dining, '2026-03', 700);
  await s.spend(s.groceries, '2026-03-02', -40000);
  const view = await s.view('2026-04');
  assert.equal(own(view, s.food).carriedCents, 50000);
  assert.equal(own(view, s.groceries).carriedCents, -39000);
  assert.equal(own(view, s.dining).carriedCents, 0);
  assert.equal(rowOf(view, s.food).total.carriedCents, 11000);
  assert.equal(view.expense.totals.carriedCents, 11000);
});

test('cover moves budget from a sibling to the overspent line, leaving the total as it was', async () => {
  const s = await overspent();
  await s.ok(R.coverOverspend, s.cover(s.dining, 5000));
  const view = await s.view('2026-03');
  assert.deepEqual(own(view, s.groceries), line(45000, 0, 45000, 0));
  assert.deepEqual(own(view, s.dining), line(10000, 0, 10000, 0));
  assert.deepEqual(rowOf(view, s.food).total, line(65000, 0, 55000, 10000));
});

test('cover takes no more than the source has budgeted and left', async () => {
  const s = await overspent();
  const before = await s.data();
  for (const input of [s.cover(s.dining, 5001), s.cover(s.groceries, 100), s.cover('nothing', 100), s.cover(s.dining, 0),
    s.cover(s.dining, -1), s.cover(s.dining, 100, { shortfallCents: 4000 })]) {
    assert.equal((await s.run(R.coverOverspend, input)).ok, false, JSON.stringify(input));
  }
  assert.deepEqual(await s.data(), before);
  // Carried money is remaining, but only this month's budget can be moved.
  await s.ok(R.editCategory, { id: s.food, rollover: true });
  await s.month(s.food, '2026-02', 80000);
  const sources = coverSources(await s.view('2026-03'), s.groceries);
  assert.deepEqual(sources.map(x => [x.id, x.maxCents]), [[s.food, 10000], [s.dining, 5000]]);
});

test('any expense category can cover, and the cover is recorded with the budget change', async () => {
  const s = await overspent();
  const other = await s.category('Sample Other');
  const pay = await s.category('Sample Pay', { kind: 'income' });
  await s.month(other, '2026-03', 90000);
  await s.month(pay, '2026-03', 90000);
  assert.ok(!coverSources(await s.view('2026-03'), s.groceries).some(x => x.id === pay));
  assert.equal((await s.run(R.coverOverspend, s.cover(pay, 100))).ok, false);
  await s.ok(R.coverOverspend, s.cover(other, 5000));
  const data = await s.data();
  assert.deepEqual(data.budgetCovers.map(c => [c.month, c.fromCategoryId, c.toCategoryId, c.amountCents]),
    [['2026-03', other, s.groceries, 5000]]);
  assert.equal(own(budgetView(data, '2026-03'), other).budgetedCents, 85000);
});

test('a source that cannot give says why', async () => {
  const s = await family();
  await s.month(s.dining, '2026-03', 100);
  await s.spend(s.dining, '2026-03-02', -100);
  await s.spend(s.food, '2026-03-02', -50);
  const sources = coverSources(await s.view('2026-03'), s.food);
  assert.deepEqual(sources.map(x => [x.id, x.maxCents]), [[s.dining, 0], [s.groceries, 0]]);
  assert.match(sources[0].why, /nothing left/);
  assert.match(sources[1].why, /nothing is budgeted/);
});

test('cover from a yearly share writes month amounts only for that month', async () => {
  const s = await family();
  await s.year(s.dining, 2026, 12000);
  await s.spend(s.groceries, '2026-03-02', -300);
  await s.ok(R.coverOverspend, {
    month: '2026-03', targetId: s.groceries, sourceId: s.dining, cents: 300, shortfallCents: 300,
  });
  assert.equal(own(await s.view('2026-03'), s.dining).budgetedCents, 700);
  assert.equal(own(await s.view('2026-03'), s.groceries).budgetedCents, 300);
  assert.equal(own(await s.view('2026-04'), s.dining).budgetedCents, 1000);
});

test('a cover and its two month changes are listed, and undoing any undoes all', async () => {
  for (const pick of ['budgetCovers', 'groceries', 'dining']) {
    const s = await overspent();
    const saved = await s.data();
    await s.ok(R.coverOverspend, s.cover(s.dining, 5000));
    const data = await s.data();
    const lines = changeLines(data, saved);
    assert.equal(lines.length, 3);
    assert.ok(lines.every(l => l.together.length === 3));
    const line = lines.find(l => l.collection === pick || l.id.endsWith(s[pick]));
    const undone = undoLine(data, saved, line);
    assert.ok(undone.ok, undone.message);
    assert.equal(changeLines(undone.data, saved).length, 0);
    assert.equal(own(budgetView(undone.data, '2026-03'), s.dining).budgetedCents, 15000);
    assert.ok(undone.data.budgetCovers[0].deletedAt);
  }
});

test('amounts set by hand after an undone cover are not tied together', async () => {
  const s = await family();
  await s.year(s.dining, 2026, 12000);
  await s.spend(s.groceries, '2026-03-02', -300);
  const saved = await s.data();
  await s.ok(R.coverOverspend, {
    month: '2026-03', targetId: s.groceries, sourceId: s.dining, cents: 300, shortfallCents: 300,
  });
  const data = await s.data();
  const undone = undoLine(data, saved, changeLines(data, saved)[0]);
  assert.ok((await s.store.change(() => undone.data)).ok);
  await s.month(s.dining, '2026-03', 5);
  await s.month(s.groceries, '2026-03', 6);
  const lines = changeLines(await s.data(), saved);
  assert.equal(lines.length, 2);
  assert.ok(lines.every(l => l.together.length === 1));
});

test('covers that share a side are undone as one, and a saved cover ties nothing', async () => {
  const s = await overspent();
  const saved = await s.data();
  await s.ok(R.coverOverspend, s.cover(s.dining, 2000));
  await s.ok(R.coverOverspend, s.cover(s.food, 3000, { shortfallCents: 3000 }));
  const data = await s.data();
  const lines = changeLines(data, saved);
  assert.ok(lines.length === 5 && lines.every(l => l.together.length === 5));
  await s.month(s.dining, '2026-03', 1);
  await s.month(s.food, '2026-03', 1);
  const later = changeLines(await s.data(), data);
  assert.ok(later.length === 2 && later.every(l => l.together.length === 1));
});

// A register file as written before covers were recorded.
async function oldText(s) {
  const data = await s.data();
  delete data.budgetCovers;
  return JSON.stringify(data);
}

test('a file written before covers were recorded opens, merges and saves with nothing lost', async () => {
  const s = await overspent();
  const old = await oldText(s);
  const parsed = parse(old, S.manifest);
  assert.ok(parsed.ok, parsed.message);
  assert.deepEqual(parsed.warnings.map(w => [w.type, w.collection]), [['missingCollection', 'budgetCovers']]);
  assert.ok(parsed.warnings.every(S.notRecordedThen));
  assert.ok(!S.notRecordedThen({ type: 'missingCollection', collection: 'entries' }));

  // Stored on this device by the earlier version: loads, and takes a change.
  const store = openStore({ manifest: S.manifest, backend: memoryBackend({ data: old }), now });
  assert.equal((await store.load()).state, 'ready');
  const changed = await R.run(store, R.coverOverspend, s.cover(s.dining, 5000), now());
  assert.ok(changed.ok, changed.message);
  const text = (await store.exportText()).text;
  assert.equal(JSON.parse(text).budgetCovers.length, 1);

  // The old file merged into the newer data keeps the cover; the newer file merged into the old keeps everything.
  for (const [held, file] of [[text, old], [old, text]]) {
    const one = openStore({ manifest: S.manifest, backend: memoryBackend({ data: held }), now });
    const review = await one.previewMerge(file);
    assert.ok(review.ok, review.message);
    assert.deepEqual([review.errors, review.report.conflicts, review.report.removed], [[], [], []]);
    assert.ok((await one.applyMerge(review)).ok);
    const merged = (await one.load()).data;
    assert.equal(merged.budgetCovers.length, 1);
    assert.equal(merged.budgetMonths.length, 3);
    assert.equal(merged.entries.length, 2);
    assert.equal(budgetView(merged, '2026-03').expense.totals.budgetedCents, 65000);
  }
});

test('a cover record is checked like any other', async () => {
  const good = { month: '2026-03', fromCategoryId: 'a', toCategoryId: 'b', amountCents: 1 };
  assert.ok(S.makeBudgetCover(good, now()));
  for (const bad of [{ amountCents: 0 }, { amountCents: -1 }, { amountCents: 1.5 }, { month: '2026-13' },
    { toCategoryId: 'a' }, { fromCategoryId: '' }]) {
    assert.throws(() => S.makeBudgetCover({ ...good, ...bad }, now()), JSON.stringify(bad));
  }
});

// 2026: Food and Groceries, with covers both ways.
async function lastYear() {
  const s = await family(true);
  await s.year(s.food, 2026, 100000);
  await s.month(s.groceries, '2026-03', 40000);
  await s.month(s.dining, '2026-03', 15000);
  await s.spend(s.groceries, '2026-03-02', -45000);
  await s.spend(s.dining, '2026-07-02', -700);
  await s.spend(s.dining, '2025-07-02', -999);
  await s.ok(R.coverOverspend, {
    month: '2026-03', targetId: s.groceries, sourceId: s.dining, cents: 5000, shortfallCents: 5000,
  });
  return s;
}

test('the year review totals each line and each parent, whatever carries over', async () => {
  const s = await lastYear();
  const review = yearReview(await s.data(), 2026);
  const of = id => review.expense.rows.find(r => r.id === id);
  const line = (budgetedCents, spentCents, differenceCents, coveredByCents, coveredForCents) =>
    ({ budgetedCents, spentCents, differenceCents, coveredByCents, coveredForCents });
  assert.deepEqual(of(s.food).line, line(100000, 0, 100000, 0, 0));
  assert.deepEqual(of(s.groceries).line, line(45000, 45000, 0, 5000, 0));
  assert.deepEqual(of(s.dining).line, line(10000, 700, 9300, 0, 5000));
  assert.deepEqual(of(s.food).total, line(155000, 45700, 109300, 5000, 5000));
  assert.deepEqual(review.expense.totals, line(155000, 45700, 109300, 5000, 5000));
  assert.equal(of(s.food).next.annualCents, null);
  assert.equal(yearReview(await s.data(), 2024).expense.rows[0].line.budgetedCents, null);
});

test('next year amounts are written together, adding to the yearly figure, over nothing unseen', async () => {
  const s = await lastYear();
  await s.year(s.groceries, 2027, 1200);
  await s.month(s.groceries, '2027-02', 7);
  const next = id => yearReview(s.held, 2026).expense.rows.find(r => r.id === id).next;
  s.held = await s.data();
  const item = (categoryId, cents, more = {}) => ({
    categoryId, cents, annualCents: next(categoryId).annualCents, overrides: next(categoryId).months, clear: false, ...more,
  });
  const before = await s.data();
  const stale = await s.run(R.setYearBudgets,
    { year: 2027, items: [item(s.food, 100005), item(s.groceries, 5, { annualCents: 1100 })] });
  assert.equal(stale.code, 'changed-elsewhere');
  assert.deepEqual(await s.data(), before);
  await s.ok(R.setYearBudgets, { year: 2027, items: [item(s.food, 100005), item(s.groceries, 46000)] });
  let data = await s.data();
  const months = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`);
  const food = months.map(m => own(budgetView(data, m), s.food).budgetedCents);
  assert.equal(food.reduce((a, b) => a + b, 0), 100005);
  assert.equal(own(budgetView(data, '2027-02'), s.groceries).budgetedCents, 7);
  s.held = data;
  await s.ok(R.setYearBudgets, { year: 2027, items: [item(s.groceries, 46000, { clear: true })] });
  data = await s.data();
  assert.equal(own(budgetView(data, '2027-02'), s.groceries).budgetedCents, 3833);
});

const copyOf = async (s, id) => yearReview(await s.data(), 2026).expense.rows.find(r => r.id === id).copy;
const coverMarch = (s, sourceId, targetId, cents, shortfallCents = cents) => s.ok(R.coverOverspend,
  { month: '2026-03', targetId, sourceId, cents, shortfallCents });

test('a yearly line copies as yearly, with the month amounts that were typed, before covers', async () => {
  const s = await family();
  await s.year(s.dining, 2026, 12005, { remainderMonth: 4 });
  await s.month(s.dining, '2026-02', 7);
  await s.month(s.groceries, '2026-03', 100);
  await s.spend(s.groceries, '2026-03-02', -400);
  await coverMarch(s, s.dining, s.groceries, 300);
  // March was the yearly share until the cover, so it is no month amount of its own.
  assert.deepEqual(await copyOf(s, s.dining),
    { shape: 'year', annualCents: 12005, remainderMonth: 4, months: [{ mm: '02', cents: 7 }], unclear: [] });
  assert.deepEqual(await copyOf(s, s.groceries),
    { shape: 'month', annualCents: null, remainderMonth: 1, months: [{ mm: '03', cents: 100 }], unclear: [] });
});

test('a month that had nothing before a cover stays empty, and a typed zero stays zero', async () => {
  const s = await family();
  await s.month(s.dining, '2026-03', 500);
  await s.month(s.dining, '2026-05', 0);
  await s.spend(s.groceries, '2026-03-02', -200);
  await coverMarch(s, s.dining, s.groceries, 200);
  assert.equal((await copyOf(s, s.groceries)).shape, null);
  assert.deepEqual((await copyOf(s, s.dining)).months, [{ mm: '03', cents: 500 }, { mm: '05', cents: 0 }]);
});

test('a month changed by hand after a cover is left to the user', async () => {
  const s = await family();
  await s.month(s.dining, '2026-03', 500);
  await s.spend(s.groceries, '2026-03-02', -200);
  await coverMarch(s, s.dining, s.groceries, 200);
  await s.month(s.dining, '2026-03', 50);
  await s.month(s.groceries, '2026-03', 80);
  const dining = await copyOf(s, s.dining);
  assert.deepEqual(dining.months, []);
  assert.deepEqual([dining.unclear[0].mm, dining.unclear[0].standing, dining.unclear[0].before], ['03', 50, 250]);
  assert.match(dining.unclear[0].why, /by hand/);
  // Below zero is not offered.
  const groceries = await copyOf(s, s.groceries);
  assert.deepEqual([groceries.unclear[0].standing, groceries.unclear[0].before], [80, null]);
});

test('a yearly amount changed after a cover leaves the covered month to the user', async () => {
  const s = await family();
  await s.year(s.dining, 2026, 12000);
  await s.spend(s.groceries, '2026-03-02', -200);
  await coverMarch(s, s.dining, s.groceries, 200);
  await s.year(s.dining, 2026, 24000, { clear: false });
  const dining = await copyOf(s, s.dining);
  assert.deepEqual([dining.unclear[0].standing, dining.unclear[0].before], [800, 1000]);
});

test('a yearly amount changed between two covers leaves the month to the user', async () => {
  const s = await family();
  await s.year(s.dining, 2026, 12000);
  await s.spend(s.groceries, '2026-03-02', -400);
  await coverMarch(s, s.dining, s.groceries, 100, 400);
  await s.year(s.dining, 2026, 24000, { clear: false });
  await coverMarch(s, s.dining, s.groceries, 100, 300);
  const dining = await copyOf(s, s.dining);
  assert.deepEqual(dining.months, []);
  assert.deepEqual([dining.unclear[0].standing, dining.unclear[0].before], [800, 1000]);
});

test('replacing with a month-by-month copy when the new year has months only', async () => {
  const s = await family();
  await s.month(s.dining, '2027-08', 8);
  const data = await s.data();
  const overrides = yearReview(data, 2026).expense.rows.find(r => r.id === s.dining).next.months;
  await s.ok(R.setYearBudgets, { year: 2027, items: [{
    categoryId: s.dining, cents: null, months: [{ mm: '01', cents: 100 }], clear: true, annualCents: null, overrides,
  }] });
  const after = await s.data();
  assert.deepEqual(['01', '08'].map(mm => own(budgetView(after, `2027-${mm}`), s.dining).budgetedCents), [100, null]);
});

test('copying writes the same months, and keeps what the new year already has unless told', async () => {
  const s = await family();
  await s.month(s.dining, '2026-01', 100);
  await s.month(s.dining, '2026-06', 600);
  await s.month(s.dining, '2027-06', 9);
  await s.month(s.dining, '2027-08', 8);
  await s.year(s.dining, 2027, 1200, { clear: false });
  const item = async clear => {
    const row = yearReview(await s.data(), 2026).expense.rows.find(r => r.id === s.dining);
    return {
      categoryId: s.dining, cents: null, months: row.copy.months, clear,
      annualCents: row.next.annualCents, overrides: row.next.months,
    };
  };
  const amounts = async () => {
    const data = await s.data();
    return ['01', '06', '07', '08'].map(mm => own(budgetView(data, `2027-${mm}`), s.dining).budgetedCents);
  };
  await s.ok(R.setYearBudgets, { year: 2027, items: [await item(false)] });
  assert.deepEqual(await amounts(), [100, 9, 100, 8]);
  await s.ok(R.setYearBudgets, { year: 2027, items: [await item(true)] });
  assert.deepEqual(await amounts(), [100, 600, null, null]);
});

test('a parent cycle does not hang or count twice', async () => {
  const s = await setup();
  const a = await s.category('Sample A', { rollover: true });
  const b = await s.category('Sample B', { parentId: a });
  const c = await s.category('Sample C', { parentId: b });
  await s.month(a, '2026-03', 1000);
  await s.month(b, '2026-03', 2);
  await s.month(c, '2026-03', 4);
  await s.spend(c, '2026-03-02', -10);
  const data = await s.data();
  // As a merge of two devices can leave it.
  data.categories = data.categories.map(r => (r.id === a ? { ...r, parentId: b } : r));
  const view = budgetView(data, '2026-03');
  assert.equal(view.expense.rows.length, 3);
  assert.equal(view.expense.totals.budgetedCents, 1006);
  assert.equal(view.expense.totals.spentCents, 10);
  assert.equal(rowOf(view, a).total.budgetedCents, 1006);
});

test('archived, deleted and missing categories with money still show', async () => {
  const s = await setup();
  const old = await s.category('Sample Old');
  const idle = await s.category('Sample Idle');
  const gone = await s.category('Sample Gone');
  await s.spend(old, '2026-03-02', -100);
  await s.spend(gone, '2026-03-02', -40);
  await s.ok(R.editCategory, { id: old, archived: true });
  await s.ok(R.editCategory, { id: idle, archived: true });
  let data = await s.data();
  data.categories = data.categories.map(r => (r.id === gone ? { ...r, deletedAt: '2027-01-01T00:00:00.000Z' } : r));
  data.entries.push({ ...data.entries[0], id: 'e-missing', splits: [{ categoryId: 'nowhere', amountCents: -100 }] });
  const view = budgetView(data, '2026-03');
  assert.equal(rowOf(view, old).archived, true);
  assert.equal(rowOf(view, idle), undefined);
  assert.equal(rowOf(view, gone).deleted, true);
  assert.equal(rowOf(view, 'nowhere').missing, true);
  assert.equal(view.expense.totals.spentCents, 240);
  assertNothingLost(data, view);
  // Asked for, the idle archived one is there to be brought back. A month with no money hides the others.
  assert.ok(rowOf(budgetView(data, '2026-03', { showArchived: true }), idle));
  assert.equal(rowOf(budgetView(data, '2026-04'), old), undefined);
});

test('renaming and archiving keep their rules', async () => {
  const s = await setup();
  const food = await s.category('Sample Food');
  await s.category('Sample Fuel');
  assert.equal((await s.run(R.editCategory, { id: food, name: 'transfer' })).code, 'reserved-name');
  assert.equal((await s.run(R.editCategory, { id: food, name: ' sample fuel ' })).code, 'duplicate-name');
  assert.equal((await s.run(R.editCategory, { id: food, name: '  ' })).ok, false);
  await s.ok(R.editCategory, { id: food, name: 'Sample Groceries' });
  assert.equal(categoryLabels(await s.data()).get(food), 'Sample Groceries');
});

test('archiving a category leaves the entries in it as they are when they are edited', async () => {
  const s = await setup();
  const other = await s.account('Example Savings');
  const food = await s.category('Sample Food');
  const fees = await s.category('Sample Fees');
  const one = (await s.spend(food, '2026-03-02', -100)).id;
  const split = (await s.ok(R.addEntry, {
    accountId: s.main, date: '2026-03-03', amountCents: -30,
    splits: [{ categoryId: food, amountCents: -10 }, { categoryId: fees, amountCents: -20 }],
  })).id;
  const moved = (await s.ok(R.addTransfer, {
    fromAccountId: s.main, toAccountId: other, date: '2026-03-04', amountCents: 500, chargeCents: 5,
    chargeCategoryId: fees,
  })).id;
  await s.ok(R.editCategory, { id: food, archived: true });
  await s.ok(R.editCategory, { id: fees, archived: true });
  assert.deepEqual(searchCategories(await s.data(), ''), []);
  for (const [id, change] of [[one, { memo: 'a' }], [one, { outflow: '2.00' }], [split, { memo: 'b' }], [moved, { memo: 'c' }],
    [moved, { outflow: '6.00' }]]) {
    const data = await s.data();
    const row = registerView(data, s.main).rows.find(r => r.id === id);
    const opened = formFromRow(row, s.main, categoryLabels(data));
    const built = editCommand(opened, { ...opened, ...change }, row);
    assert.ok(built.ok, built.message);
    await s.ok(R[built.command], built.input);
  }
  const data = await s.data();
  const held = id => data.entries.find(r => r.id === id);
  assert.deepEqual(held(one).splits.map(x => [x.categoryId, x.amountCents]), [[food, -200]]);
  assert.deepEqual(held(split).splits.map(x => x.categoryId), [food, fees]);
  assert.equal(held(moved).chargeCategoryId, fees);
});

test('budget changes are listed as unsaved and can each be undone', async () => {
  const s = await setup();
  const food = await s.category('Sample Food');
  await s.year(food, 2026, 1200);
  await s.month(food, '2026-02', 5);
  const saved = await s.data();
  await s.month(food, '2026-03', 7);
  await s.year(food, 2026, 2400, { clear: true, overrides: budgetOverrides(await s.data(), food, 2026) });
  let data = await s.data();
  const lines = changeLines(data, saved);
  assert.deepEqual(lines.map(l => [l.collection, l.kind]).sort(),
    [['annualBudgets', 'changed'], ['budgetMonths', 'deleted']]);
  for (const line of lines) {
    const result = undoLine(data, saved, changeLines(data, saved).find(l => l.key === line.key));
    assert.ok(result.ok, result.message);
    data = result.data;
  }
  assert.equal(changeLines(data, saved).length, 0);
  assert.equal(budgetView(data, '2026-02').expense.totals.budgetedCents, 5);

  // A new one, taken out again.
  const before = data;
  await s.month(food, '2026-05', 9);
  const after = await s.data();
  const added = changeLines(after, before).find(l => l.id === `bm:2026-05:${food}`);
  const undone = undoLine(after, before, added);
  assert.ok(undone.ok, undone.message);
});
