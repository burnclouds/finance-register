// Merging and splitting categories, and the Categories screen. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { effectiveMark, liveIds, setMark } from '../app/kit/merge.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import { budgetView } from '../app/js/budget.js';
import { mergeCategories, revertChange, splitCategory, splitSeen, changeOf } from '../app/js/categorymanage.js';
import { run } from '../app/js/register.js';
import { latestSplits } from '../app/js/suggest.js';
import * as S from '../app/js/schema.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

const t = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString();
const NOW = new Date(Date.UTC(2026, 5, 1));
const category = (id, name, more = {}) => S.makeCategory({ name, kind: 'expense', ...more }, t(1), id);
const entry = (id, date, cents, payee, categoryId, more = {}) => S.makeEntry(
  { accountId: 'chk', date, amountCents: cents, payee, splits: [{ categoryId, amountCents: cents, memo: '' }], ...more },
  t(2), id);
const month = (m, id, cents) => S.makeBudgetMonth({ month: m, categoryId: id, budgetedCents: cents }, t(1));
const register = () => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [S.makeAccount({ name: 'Checking', type: 'checking', openingBalanceCents: 100000, openingDate: '2025-01-01' },
    t(1), 'chk')],
  categories: [category('food', 'Food'), category('dine', 'Dining'), category('snack', 'Snacks'),
    category('pay', 'Pay', { kind: 'income' })],
  entries: [entry('e1', '2026-03-01', -1000, 'Grocer', 'food'), entry('e2', '2026-03-02', -2000, 'Cafe', 'dine'),
    entry('e3', '2026-03-03', -300, 'Kiosk', 'snack'), entry('e4', '2026-03-04', -500, 'Cafe', 'food')],
});
const ok = result => {
  assert.equal(result.ok, true, result.message);
  return result;
};
const live = (data, name) => data[name].filter(r => liveIds(data, S.manifest).get(name).has(r.id));
const inCategory = (data, id) => live(data, 'entries').filter(r => r.splits?.some(s => s.categoryId === id)).map(r => r.id);
const budgeted = (data, m, id) => budgetView(data, m).expense.rows.find(r => r.id === id)?.line.budgetedCents ?? 0;

test('merging moves entries, adds amounts, renames the one kept and is undone as a whole', () => {
  const saved = { ...register(), budgetMonths: [month('2026-03', 'food', 1000), month('2026-03', 'dine', 500)] };
  const after = ok(mergeCategories(saved, { ids: ['food', 'dine', 'snack'], keepId: 'food', name: 'Eating' }, NOW)).data;
  assert.deepEqual(inCategory(after, 'food'), ['e1', 'e2', 'e3', 'e4']);
  assert.deepEqual(live(after, 'categories').map(c => c.name).sort(), ['Eating', 'Pay']);
  assert.equal(budgeted(after, '2026-03', 'food'), 1500);
  const lines = changeLines(after, saved);
  const gone = lines.find(l => l.collection === 'categories' && l.kind === 'deleted');
  const undone = ok(undoLine(after, saved, gone)).data;
  assert.deepEqual(changeLines(undone, saved), []);
  const back = ok(revertChange(after, { change: changeOf(saved, after) }, new Date(NOW.getTime() + 1000))).data;
  assert.deepEqual(inCategory(back, 'dine'), ['e2']);
  assert.equal(live(back, 'categories').find(c => c.id === 'food').name, 'Food');
  assert.equal(budgeted(back, '2026-03', 'dine'), 500);
});

test('mixed kinds are refused, and a parent can be merged into its child', () => {
  assert.equal(mergeCategories(register(), { ids: ['food', 'pay'], keepId: 'food' }, NOW).ok, false);
  const data = register();
  data.categories = data.categories.map(c => (c.id === 'snack' ? { ...c, parentId: 'food' } : c));
  const after = ok(mergeCategories(data, { ids: ['food', 'snack'], keepId: 'snack' }, NOW)).data;
  assert.equal(live(after, 'categories').find(c => c.id === 'snack').parentId, undefined);
  assert.deepEqual(inCategory(after, 'snack'), ['e1', 'e3', 'e4']);
});

const split = more => ({ sourceId: 'food', entryIds: ['e4'], budgets: [], follow: false, ...more });

test('splitting moves only the chosen entries to a new category and keeps a reconciled mark', () => {
  const data = register();
  data.entries = data.entries.map(r => (r.id === 'e4'
    ? setMark(r, S.manifest.collections.entries, 'status', 'reconciled', new Date(t(3))) : r));
  const done = ok(splitCategory(data, split({ create: { name: 'Coffee' }, seen: splitSeen(data, split()) }), NOW));
  assert.deepEqual(inCategory(done.data, done.id), ['e4']);
  assert.deepEqual(inCategory(done.data, 'food'), ['e1']);
  assert.equal(effectiveMark(done.data.entries.find(r => r.id === 'e4'), S.manifest.collections.entries, 'status'),
    'reconciled');
  assert.equal(splitCategory(data, split({ targetId: 'dine', seen: 'old' }), NOW).code, 'changed-elsewhere');
  assert.equal(splitCategory(data, split({ targetId: 'pay' }), NOW).ok, false);
});

test('later imports follow the choice', () => {
  const data = register();
  const stays = ok(splitCategory(data, split({ targetId: 'snack' }), NOW)).data;
  assert.equal(latestSplits(stays)('Cafe')[0].categoryId, latestSplits(data)('Cafe')[0].categoryId);
  const follows = ok(splitCategory(data, split({ targetId: 'snack', follow: true }), NOW)).data;
  assert.equal(latestSplits(follows)('Cafe')[0].categoryId, 'snack');
});

test('only the typed budget amounts move, and each month keeps its total', () => {
  const data = { ...register(), budgetMonths: [month('2026-02', 'food', 900), month('2026-03', 'dine', 500)],
    annualBudgets: [S.makeAnnualBudget({ year: '2026', categoryId: 'food', annualCents: 12000 }, t(1))] };
  const total = (d, m) => budgeted(d, m, 'food') + budgeted(d, m, 'dine');
  const after = ok(splitCategory(data, split({ targetId: 'dine',
    budgets: [{ year: '2026', cents: 2400 }, { month: '2026-02', cents: 400 }] }), NOW)).data;
  for (const m of ['2026-01', '2026-02', '2026-03', '2026-12']) assert.equal(total(after, m), total(data, m), m);
  assert.equal(budgeted(after, '2026-01', 'dine'), 200);
  assert.equal(budgeted(after, '2026-02', 'dine'), 400);
  assert.equal(splitCategory(data, split({ targetId: 'dine', budgets: [{ month: '2026-02', cents: 901 }] }), NOW).ok,
    false);
  const lines = changeLines(after, data);
  const one = lines.find(l => l.collection === 'budgetMonths');
  const undone = ok(undoLine(after, data, one)).data;
  for (const m of ['2026-01', '2026-02', '2026-03']) assert.equal(total(undone, m), total(data, m));
});

test('several categories merge quickly in a large register', () => {
  const data = register();
  for (let i = 0; i < 8000; i += 1) {
    data.entries.push(entry(`n${i}`, '2026-01-05', -100, `P${i % 50}`, ['food', 'dine', 'snack'][i % 3]));
  }
  const started = Date.now();
  ok(mergeCategories(data, { ids: ['food', 'dine', 'snack'], keepId: 'food' }, NOW));
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

// ---------------------------------------------------------------- the screen

async function page(data, hash) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now: () => NOW });
  assert.ok((await store.create(data)).ok);
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)),
      removeItem: k => memory.delete(k) };
  };
  globalThis.sessionStorage = storage();
  globalThis.localStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {}, now: () => NOW };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  return { root, data: async () => (await store.load()).data };
}
const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const top = () => document.querySelectorAll('dialog[open]').at(-1);
const submit = async () => {
  top().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const tick = async box => {
  box.checked = true;
  box.fire('change');
  await settle();
};

test('the screen lists, merges with a preview, and undoes', async () => {
  const s = await page(register(), '#categories');
  assert.match(s.root.textContent, /Food.*2 entries/);
  for (const id of ['food', 'dine']) await tick(s.root.querySelector(`[name=merge-${id}]`));
  await press(buttonNamed(s.root, 'Merge…'));
  assert.match(top().textContent, /1 entry moves/);
  await submit();
  assert.deepEqual(inCategory(await s.data(), 'food').length + inCategory(await s.data(), 'dine').length, 3);
  await press(buttonNamed(s.root, 'Undo this change'));
  assert.deepEqual(inCategory(await s.data(), 'dine'), ['e2']);
});

test('the screen splits a ticked payee into a new category', async () => {
  const s = await page(register(), '#categories');
  await press(buttonNamed(s.root, 'Food'));
  await tick(s.root.querySelector('[name=group-Cafe]'));
  await press(buttonNamed(s.root, 'Move ticked…'));
  type(top().querySelector('[name=newName]'), 'Coffee');
  await settle();
  assert.match(top().textContent, /1 entry moves from Food to Coffee/);
  await submit();
  const data = await s.data();
  const made = data.categories.find(c => c.name === 'Coffee');
  assert.deepEqual(inCategory(data, made.id), ['e4']);
});

// ---------------------------------------------------------------- Undo and linking

const later = n => new Date(NOW.getTime() + n * 1000);

test('undo after a second split takes away a brought-back amount', () => {
  let data = { ...register(), budgetMonths: [month('2026-02', 'food', 900)] };
  const start = budgeted(data, '2026-02', 'dine');
  for (const n of [1, 3]) {
    const moved = ok(splitCategory(data, split({ targetId: 'dine', budgets: [{ month: '2026-02', cents: 400 }] }), later(n)));
    assert.equal(budgeted(moved.data, '2026-02', 'dine'), start + 400);
    data = ok(revertChange(moved.data, { change: changeOf(data, moved.data) }, later(n + 1))).data;
    assert.equal(budgeted(data, '2026-02', 'dine'), start);
    assert.equal(budgeted(data, '2026-02', 'food'), 900);
  }
});

test('merging three with a cover between two that go can be saved', async () => {
  const data = { ...register(), budgetMonths: [month('2026-03', 'dine', 900)], budgetCovers: [S.makeBudgetCover(
    { month: '2026-03', fromCategoryId: 'dine', toCategoryId: 'snack', amountCents: 100 }, t(1), 'c1')] };
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now: () => NOW });
  assert.ok((await store.create(data)).ok);
  const saved = await run(store, mergeCategories, { ids: ['food', 'dine', 'snack'], keepId: 'food' });
  assert.equal(saved.ok, true, saved.message);
  assert.deepEqual(live((await store.load()).data, 'budgetCovers'), []);
});

test('month amounts set for two categories at once still undo one by one', () => {
  const saved = register();
  const now = later(1);
  const data = { ...saved, budgetMonths: [S.makeBudgetMonth({ month: '2026-03', categoryId: 'food', budgetedCents: 100 }, now),
    S.makeBudgetMonth({ month: '2026-03', categoryId: 'dine', budgetedCents: 200 }, now)] };
  for (const line of changeLines(data, saved)) assert.equal(line.together.length, 1);
});

test('unticked later imports says what will happen', () => {
  const data = register();
  const pinned = ok(splitCategory(data, split({ targetId: 'snack' }), NOW));
  assert.equal(pinned.pinned, 1);
  data.entries.push(entry('e5', '2026-04-01', -200, 'Cafe', 'food', {
    splits: [{ categoryId: 'food', amountCents: -100, memo: '' }, { categoryId: 'dine', amountCents: -100, memo: '' }] }));
  assert.deepEqual(ok(splitCategory(data, split({ entryIds: ['e5'], targetId: 'snack' }), NOW)).shifting, ['Cafe']);
});

test('a split of fifty payees with a yearly amount is quick', () => {
  const data = register();
  for (let i = 0; i < 8000; i += 1) data.entries.push(entry(`n${i}`, '2026-01-05', -100, `P${i % 50}`, 'food'));
  data.annualBudgets = [S.makeAnnualBudget({ year: '2026', categoryId: 'food', annualCents: 12000 }, t(1))];
  const entryIds = data.entries.slice(-50).map(r => r.id);
  for (const follow of [true, false]) {
    const started = Date.now();
    ok(splitCategory(data, split({ entryIds, targetId: 'dine', follow, budgets: [{ year: '2026', cents: 1200 }] }), NOW));
    assert.ok(Date.now() - started < 1500, `${Date.now() - started} ms`);
  }
});
