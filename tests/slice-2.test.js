// Slice 2: register commands, views, suggestions, drafts and filters, through the kit store. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { openStore, memoryBackend } from '../app/kit/store.js';
import { deleteRecord, liveIds } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as V from '../app/js/view.js';
import * as G from '../app/js/suggest.js';
import * as D from '../app/js/draft.js';
import { openFilters, NO_FILTERS } from '../app/js/filters.js';

const { manifest } = S;
let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function setup(data) {
  const backend = memoryBackend();
  const store = openStore({ manifest, backend, now });
  const created = await store.create(data ?? S.createRegister({ fileId: 'file-1' }));
  assert.ok(created.ok, created.message);
  const go = (command, input) => R.run(store, command, input, now());
  const ok = async (command, input) => {
    const result = await go(command, input);
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const load = async () => (await store.load()).data;
  const record = async (name, id) => (await load())[name].find(r => r.id === id);
  return { store, backend, go, ok, load, record };
}

// Two accounts, a loan, and categories Food: Groceries, Food: Dining, Fees.
async function basics() {
  const s = await setup();
  const account = async over => (await s.ok(R.addAccount, {
    type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01', ...over,
  })).id;
  const category = async over => (await s.ok(R.addCategory, over)).id;
  const checking = await account({ name: 'Example Checking' });
  const savings = await account({ name: 'Example Savings', type: 'savings', openingBalanceCents: 0 });
  const loan = await account({ name: 'Example Loan', type: 'loan', openingBalanceCents: undefined, owedCents: 500000 });
  const food = await category({ name: 'Food' });
  const groceries = await category({ name: 'Groceries', parentId: food });
  const dining = await category({ name: 'Dining', parentId: food });
  const fees = await category({ name: 'Fees' });
  const spend = async over => (await s.ok(R.addEntry, {
    accountId: checking, date: '2026-02-01', payee: 'Example Grocer', amountCents: -2500, categoryId: groceries, ...over,
  })).id;
  return { ...s, checking, savings, loan, food, groceries, dining, fees, spend };
}

const reconcile = (s, id, accountId) => s.ok(R.setStatus, { id, accountId, value: 'reconciled' });

test('accounts: add, edit, debts, close with a balance, reopen', async () => {
  const s = await basics();
  assert.equal((await s.record('accounts', s.loan)).openingBalanceCents, -500000);
  assert.equal((await s.go(R.addAccount, { name: 'x', type: 'checking', owedCents: 1, openingDate: '2026-01-01' })).ok, false);
  assert.equal((await s.go(R.addAccount, { name: ' ', type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' })).code, 'invalid');

  await s.ok(R.editAccount, { id: s.loan, owedCents: 400000, name: 'Example Car Loan', targetCents: 0 });
  assert.equal((await s.record('accounts', s.loan)).openingBalanceCents, -400000);
  await s.ok(R.editAccount, { id: s.loan, targetCents: null });
  assert.equal((await s.record('accounts', s.loan)).targetCents, undefined);
  const same = await s.ok(R.editAccount, { id: s.loan, name: 'Example Car Loan', creditLimitCents: '' });
  assert.equal(same.written, false);

  const refusedClose = await s.go(R.closeAccount, { id: s.checking, closedDate: '2026-03-01' });
  assert.deepEqual([refusedClose.code, refusedClose.balanceCents], ['nonzero-balance', 100000]);
  await s.ok(R.closeAccount, { id: s.checking, closedDate: '2026-03-01', override: true, balanceCents: 100000 });
  assert.deepEqual(V.accountList(await s.load()).map(a => a.name), ['Example Car Loan', 'Example Savings']);
  assert.equal(V.accountList(await s.load(), { showClosed: true }).length, 3);
  const data = await s.load();
  assert.deepEqual(V.warnings(data).closedWithBalance, S.closedWithBalance(data));
  assert.deepEqual(G.accountSuggestions(data, 'example', { excludeId: s.savings }).map(a => a.name), ['Example Car Loan']);
  await s.ok(R.reopenAccount, { id: s.checking });
  assert.equal((await s.go(R.reopenAccount, { id: s.checking })).code, 'not-closed');
  assert.equal((await s.record('accounts', s.checking)).status, 'active');
});

test('categories: subcategory takes the parent kind; search matches any part of name or parent', async () => {
  const s = await basics();
  const pay = (await s.ok(R.addCategory, { name: 'Pay', kind: 'income' })).id;
  const bonus = (await s.ok(R.addCategory, { name: 'Bonus', parentId: pay })).id;
  assert.equal((await s.record('categories', bonus)).kind, 'income');
  assert.equal((await s.go(R.addCategory, { name: 'x', parentId: 'nowhere' })).code, 'missing-category');
  const data = await s.load();
  assert.deepEqual(G.searchCategories(data, 'foo').map(c => c.label), ['Food', 'Food: Dining', 'Food: Groceries']);
  assert.deepEqual(G.searchCategories(data, 'ocer').map(c => c.label), ['Food: Groceries']);
});

test('register: date then row order, running balance, all balances in one pass', async () => {
  const s = await basics();
  const late = await s.spend({ date: '2026-02-03', amountCents: -100 });
  const early = await s.spend({ date: '2026-02-01', amountCents: -200 });
  const second = await s.spend({ date: '2026-02-01', amountCents: -300 });
  const paid = (await s.ok(R.addTransfer, {
    fromAccountId: s.checking, toAccountId: s.loan, amountCents: 30000, date: '2026-02-02',
    chargeCents: 1200, chargeCategoryId: s.fees,
  })).id;
  const data = await s.load();
  const view = V.registerView(data, s.checking);
  assert.deepEqual(view.rows.map(r => r.id), [early, second, paid, late]);
  assert.deepEqual(view.rows.map(r => r.runningCents), [99800, 99500, 69500, 69400]);
  const zero = { ...data, entries: data.entries.map(entry => entry.id === early
    ? { ...entry, amountCents: 0, splits: [] } : entry) };
  assert.equal(V.registerView(zero, s.checking).rows.find(row => row.id === early).uncategorised, true);
  assert.equal(view.rows[2].payee, 'Example Loan');
  const other = V.registerView(data, s.loan);
  assert.equal(other.rows[0].amountCents, 28800);
  assert.equal(other.balanceCents, -471200);
  const sums = V.balances(data);
  for (const id of [s.checking, s.savings, s.loan]) {
    assert.equal(sums.get(id), S.accountBalanceCents(data, id));
    assert.equal(V.registerView(data, id).balanceCents, sums.get(id));
  }
  assert.equal(V.registerView(data, 'nowhere'), null);
});

test('refuses a write that would leave a missing or deleted account or category, and changes nothing', async () => {
  const s = await basics();
  const id = await s.spend();
  const before = (await s.store.exportText()).text;
  const bad = [
    [R.addEntry, { accountId: 'gone', date: '2026-02-01', amountCents: -1 }],
    [R.addEntry, { accountId: s.checking, date: '2026-02-01', amountCents: -1, categoryId: 'gone' }],
    [R.addTransfer, { fromAccountId: s.checking, toAccountId: 'gone', amountCents: 1, date: '2026-02-01' }],
    [R.editEntry, { id, accountId: 'gone' }],
    [R.editEntry, { id, categoryId: 'gone' }],
    [R.addEntry, { accountId: s.checking, date: '2026-13-01', amountCents: -1 }],
    [R.addEntry, { accountId: s.checking, date: '2026-02-01', amountCents: -100, splits: [{ categoryId: s.fees, amountCents: -99 }] }],
    [R.editEntry, { id, amountCents: -9 }],
    [R.editEntry, { id: 'nowhere', memo: 'x' }],
    [R.editTransfer, { id, memo: 'x' }],
  ];
  for (const [command, input] of bad) {
    const result = await s.go(command, input);
    assert.equal(result.ok, false, `${command.name} ${JSON.stringify(input)}`);
    assert.ok(result.message);
  }
  assert.equal((await s.store.exportText()).text, before);

  // A deleted category would be brought back by a new reference.
  const unused = (await s.ok(R.addCategory, { name: 'Old' })).id;
  await s.store.change(data => ({
    ...data,
    categories: data.categories.map(c => (c.id === unused ? deleteRecord(c, manifest.collections.categories, now()) : c)),
  }));
  assert.equal((await s.go(R.editEntry, { id, categoryId: unused })).code, 'missing-category');
  assert.ok(!liveIds(await s.load(), manifest).get('categories').has(unused));
});

test('one old bad reference does not block other edits of that record', async () => {
  const data = S.createRegister({ fileId: 'file-1' });
  data.accounts = [S.makeAccount({ name: 'A', type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' }, now(), 'a1')];
  data.entries = [S.makeEntry({
    accountId: 'a1', date: '2026-02-01', amountCents: -5, splits: [{ categoryId: 'never', amountCents: -5 }],
  }, now(), 'e1')];
  const s = await setup(data);
  await s.ok(R.editEntry, { id: 'e1', memo: 'still editable' });
  assert.equal(V.warnings(await s.load()).missingReferences.length, 1);
});

test('edit and delete: a deleted record is not edited back to life', async () => {
  const s = await basics();
  const id = await s.spend();
  await s.ok(R.editEntry, { id, payee: 'Example Market', amountCents: -3000, categoryId: s.dining });
  assert.deepEqual((await s.record('entries', id)).splits, [{ categoryId: s.dining, amountCents: -3000, memo: '' }]);
  await s.ok(R.deleteEntry, { id });
  for (const command of [R.editEntry, R.deleteEntry]) assert.equal((await s.go(command, { id, memo: 'x' })).code, 'not-found');
  assert.equal((await s.go(R.setStatus, { id, accountId: s.checking, value: 'cleared' })).code, 'not-found');
  assert.equal(V.registerView(await s.load(), s.checking).rows.length, 0);
});

test('a category shorthand does not drop splits', async () => {
  const s = await basics();
  const id = await s.spend({
    categoryId: undefined,
    splits: [{ categoryId: s.groceries, amountCents: -2000 }, { categoryId: s.dining, amountCents: -500 }],
  });
  assert.equal((await s.go(R.editEntry, { id, categoryId: s.fees })).code, 'has-splits');
});

test('reconciled: edit, delete and unmark ask first; a no-op keeps the mark; a stale answer is asked again', async () => {
  const s = await basics();
  const id = await s.spend({ memo: '' });
  await reconcile(s, id, s.checking);
  const held = await s.record('entries', id);
  const noop = await s.ok(R.editEntry, {
    id, memo: '', payee: 'Example Grocer', splits: [{ categoryId: s.groceries, amountCents: -2500 }],
  });
  assert.equal(noop.written, false);
  assert.deepEqual(await s.record('entries', id), held);

  for (const [command, input] of [
    [R.editEntry, { id, memo: 'late' }], [R.deleteEntry, { id }],
    [R.setStatus, { id, accountId: s.checking, value: 'cleared' }],
  ]) {
    const asked = await s.go(command, input);
    assert.equal(asked.code, 'needs-confirmation');
    assert.deepEqual(asked.reconciled, ['status']);
    assert.ok(asked.confirm);
  }
  assert.deepEqual(await s.record('entries', id), held);

  const asked = await s.go(R.editEntry, { id, memo: 'late' });
  const saved = await s.ok(R.editEntry, { id, memo: 'late', confirm: asked.confirm });
  assert.equal(saved.warnings[0].type, 'markInvalidated');
  assert.equal(V.registerView(await s.load(), s.checking).rows[0].status, 'cleared');

  await reconcile(s, id, s.checking);
  assert.equal((await s.go(R.deleteEntry, { id, confirm: asked.confirm })).code, 'needs-confirmation');
  const again = await s.go(R.deleteEntry, { id });
  await s.ok(R.deleteEntry, { id, confirm: again.confirm });
});

test('a confirmation answers only the action and input it was asked for', async () => {
  const s = await basics();
  const id = await s.spend();
  await reconcile(s, id, s.checking);
  const edit = await s.go(R.editEntry, { id, memo: 'x' });
  assert.equal((await s.go(R.deleteEntry, { id, confirm: edit.confirm })).code, 'needs-confirmation');
  assert.equal((await s.go(R.toTransfer, { id, otherAccountId: s.savings, confirm: edit.confirm })).code, 'needs-confirmation');
  assert.equal((await s.go(R.editEntry, { id, amountCents: -1, categoryId: s.fees, confirm: edit.confirm })).code,
    'needs-confirmation');
  // An invalid change is refused at once, not after a confirmation.
  assert.equal((await s.go(R.editEntry, { id, date: 'soon' })).code, 'invalid');

  const moved = (await s.ok(R.addTransfer, {
    fromAccountId: s.checking, toAccountId: s.savings, amountCents: 500, date: '2026-02-01',
  })).id;
  const input = { id: moved, accountId: s.checking, payee: 'Example Payee' };
  const asked = await s.go(R.toEntry, input);
  const other = await s.go(R.toEntry, { ...input, accountId: s.savings, confirm: asked.confirm });
  assert.equal(other.code, 'needs-confirmation');
  await s.ok(R.toEntry, { ...input, confirm: asked.confirm });
});

test('a reconciled transfer side asks; a transfer with marks cannot be turned round', async () => {
  const s = await basics();
  const id = (await s.ok(R.addTransfer, {
    fromAccountId: s.checking, toAccountId: s.savings, amountCents: 500, date: '2026-02-01',
  })).id;
  await s.ok(R.editTransfer, { id, fromAccountId: s.savings, toAccountId: s.checking });
  await reconcile(s, id, s.checking);
  const data = await s.load();
  assert.equal(V.registerView(data, s.checking).rows[0].status, 'reconciled');
  assert.equal(V.registerView(data, s.savings).rows[0].status, 'unreconciled');
  assert.deepEqual((await s.go(R.deleteEntry, { id })).reconciled, ['to']);
  assert.equal((await s.go(R.editTransfer, { id, amountCents: 600 })).code, 'needs-confirmation');
  assert.equal((await s.go(R.editTransfer, { id, fromAccountId: s.checking, toAccountId: s.savings })).code, 'cannot-reverse');
  assert.equal((await s.go(R.setStatus, { id, accountId: s.loan, value: 'cleared' })).code, 'bad-account');
});

test('conversion: asks with the dropped list, then writes; and back again', async () => {
  const s = await basics();
  const id = await s.spend();
  const asked = await s.go(R.toTransfer, { id, otherAccountId: s.savings });
  assert.equal(asked.code, 'needs-confirmation');
  assert.deepEqual(asked.dropped.map(d => d.field), ['payee', 'splits']);
  assert.equal((await s.load()).entries.length, 1);

  await s.ok(R.editEntry, { id, memo: 'changed meanwhile' });
  assert.equal((await s.go(R.toTransfer, { id, otherAccountId: s.savings, confirm: asked.confirm })).code, 'needs-confirmation');
  const fresh = await s.go(R.toTransfer, { id, otherAccountId: s.savings });
  const made = await s.ok(R.toTransfer, { id, otherAccountId: s.savings, confirm: fresh.confirm });
  assert.equal(made.id, `conv:${id}`);
  assert.equal(V.registerView(await s.load(), s.savings).rows[0].amountCents, 2500);

  const input = { id: made.id, accountId: s.checking, payee: 'Example Grocer', categoryId: s.groceries };
  const back = await s.go(R.toEntry, input);
  assert.equal(back.code, 'needs-confirmation');
  await s.ok(R.toEntry, { ...input, confirm: back.confirm });
  assert.equal(V.registerView(await s.load(), s.checking).balanceCents, 97500);
  assert.equal((await s.go(R.toTransfer, { id, otherAccountId: s.savings })).code, 'not-found');
});

test('warnings: before opening, double counted and duplicate bank IDs', async () => {
  const s = await basics();
  const early = await s.spend({ date: '2025-12-31' });
  // Within 3 days: one bank transaction, not an ID the bank used again.
  const other = await s.spend({ date: '2026-01-02' });
  await s.store.change(data => ({
    ...data,
    entries: data.entries.map(r => S.attachBankId(r, { fitid: 'B1', cents: -2500, accountId: s.checking }, now())),
  }));
  const data = await s.load();
  const found = V.warnings(data);
  assert.deepEqual(found.beforeOpening.map(x => x.id), [early]);
  assert.deepEqual(found.duplicateBankIds[0].ids.sort(), [early, other].sort());
  assert.deepEqual(found.doubleCounted, []);
  assert.ok(V.registerView(data, s.checking).rows[0].beforeOpening);
  // A moved entry keeps its old bank ID as history, not as current.
  await s.ok(R.editEntry, { id: early, accountId: s.savings });
  assert.deepEqual(V.registerView(await s.load(), s.savings).rows[0].bankIds, []);
  assert.equal((await s.record('entries', early)).fitid, 'B1');
});

test('payee suggestions and autofill', async () => {
  const s = await basics();
  const split = [{ categoryId: s.groceries, amountCents: -2000, memo: 'food' }, { categoryId: s.fees, amountCents: -500 }];
  await s.spend({ date: '2026-02-01', categoryId: s.dining });
  await s.spend({ date: '2026-02-02', categoryId: undefined, splits: split });
  await s.spend({ date: '2026-02-03', categoryId: undefined, splits: split });
  await s.spend({ date: '2026-02-04' });
  await s.spend({ date: '2026-02-05', payee: 'Corner Cafe', categoryId: s.dining });
  const data = await s.load();
  assert.deepEqual(G.payeeSuggestions(data, '').map(p => p.payee), ['Corner Cafe', 'Example Grocer']);
  assert.deepEqual(G.payeeSuggestions(data, 'GROC').map(p => p.payee), ['Example Grocer']);

  const filled = G.autofill(data, { payee: ' example  grocer', amountCents: -2500 });
  assert.deepEqual(filled.fill, { categoryId: s.groceries });
  assert.equal(filled.other.count, 2);
  assert.deepEqual(filled.other.splits.map(x => x.amountCents), [-2000, -500]);
  const another = G.autofill(data, { payee: 'Example Grocer', amountCents: -999 });
  assert.deepEqual(another.other.splits.map(x => x.amountCents), [null, null]);
  assert.deepEqual(G.autofill(data, { payee: 'Example Grocer', amountCents: 2500 }).other.splits.map(x => x.amountCents), [2000, 500]);
  assert.deepEqual(G.autofill(data, { payee: 'Example Grocer', typed: { categoryId: s.fees } }).fill, {});
  assert.deepEqual(G.autofill(data, { payee: 'Nobody' }), { fill: {}, other: null });
});

test('aliases count as one payee', async () => {
  const s = await basics();
  await s.spend({ payee: 'EXMPL GRCR 004' });
  await s.store.change(data => ({ ...data, aliases: [S.makeAlias({ name: 'EXMPL GRCR 004', sameAs: 'Example Grocer' }, now())] }));
  const data = await s.load();
  assert.deepEqual(G.payeeSuggestions(data, 'exmpl').map(p => p.payee), ['Example Grocer']);
  assert.deepEqual(G.autofill(data, { payee: 'Example Grocer' }).fill, { categoryId: s.groceries });
});

test('filtering keeps true running balances and says how many are hidden', async () => {
  const s = await basics();
  await s.spend({ memo: 'weekly', date: '2026-02-01' });
  await s.spend({ payee: 'Corner Cafe', categoryId: s.dining, date: '2026-02-02', amountCents: -700 });
  const data = await s.load();
  const { rows } = V.registerView(data, s.checking);
  const cafe = V.filterRows(data, rows, { text: 'cafe' });
  assert.deepEqual([cafe.shown, cafe.total, cafe.rows[0].runningCents], [1, 2, 96800]);
  assert.equal(V.filterRows(data, rows, { categoryId: s.food }).shown, 2);
  assert.equal(V.filterRows(data, rows, { text: '$25.00' }).shown, 1);
  assert.equal(V.filterRows(data, rows, { dateFrom: '2026-02-02', status: 'unreconciled' }).shown, 1);
  assert.equal(V.filterRows(data, rows, {}).shown, 2);
});

test('amount boxes, splits, transfers and dates', () => {
  assert.deepEqual(D.amountFromInputs('20-0.5+3', ''), { ok: true, cents: -2250 });
  assert.deepEqual(D.amountFromInputs('', '1,000'), { ok: true, cents: 100000 });
  assert.ok(Object.is(D.amountFromInputs('0', '').cents, 0));
  for (const [out, into] of [['1', '1'], ['', ' '], ['20-30', ''], ['', '-5'], ['abc', '']]) {
    assert.equal(D.amountFromInputs(out, into).ok, false, `${out}|${into}`);
  }
  assert.deepEqual(D.inputsFromCents(-2250), { outflow: '$22.50', inflow: '' });
  assert.deepEqual(D.splitAmountFromInput('5', -100), { ok: true, cents: -500 });

  const splits = [{ categoryId: 'a', amountCents: -600 }, { categoryId: 'b', amountCents: null }];
  assert.deepEqual([D.splitState(-1000, splits).ok, D.splitState(-1000, splits).remainingCents], [false, -400]);
  const assigned = D.assignRemainder(-1000, splits);
  assert.deepEqual(assigned.map(x => x.amountCents), [-600, -400]);
  assert.ok(D.splitState(-1000, assigned).ok);
  assert.equal(D.assignRemainder(-1100, assigned, 0)[0].amountCents, -700);

  const out = D.transferFromSigned({ accountId: 'a', otherAccountId: 'b', amountCents: -500 });
  assert.deepEqual([out.fromAccountId, out.amountCents], ['a', 500]);
  const into = D.transferFromSigned({ accountId: 'a', otherAccountId: 'b', amountCents: 500, chargeCents: 20 });
  assert.deepEqual([into.fromAccountId, into.amountCents], ['b', 520]);
  assert.equal(D.transferFromSigned({ accountId: 'a', otherAccountId: 'b', amountCents: 0 }).ok, false);

  assert.equal(D.stepDate('2026-03-01', -1), '2026-02-28');
  assert.equal(D.stepDate('2028-02-28', 1), '2028-02-29');
  assert.equal(D.stepDate('', 1), '');
  assert.equal(D.today(new Date(2026, 0, 5, 23)), '2026-01-05');
});

test('filters are held, kept per folder, and reset only by clear', () => {
  const items = new Map();
  const storage = { getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, v) };
  const open = folder => openFilters({ folder, storage });
  const first = open('/app/');
  assert.deepEqual(first.get(), NO_FILTERS);
  first.set({ text: 'cafe', showClosed: true, junk: 1, status: 5 });
  assert.deepEqual(open('/app/').get(), { ...NO_FILTERS, text: 'cafe', showClosed: true });
  assert.ok(open('/app/').isActive());
  assert.deepEqual(open('/other/').get(), NO_FILTERS);
  first.clear();
  assert.equal(open('/app/').isActive(), false);

  items.set([...items.keys()][0], '{not json');
  assert.deepEqual(open('/app/').get(), NO_FILTERS);
  const broken = openFilters({ folder: '/x/', storage: { getItem() { throw new Error(); }, setItem() { throw new Error(); } } });
  broken.set({ text: 'held' });
  assert.equal(broken.get().text, 'held');
  assert.throws(() => openFilters({ storage }));
});

// Timings on the memory backend, printed rather than held to a limit.
test('one add with 20,000 entries, through the store', async t => {
  const data = S.createRegister({ fileId: 'file-1' });
  const accounts = ['a1', 'a2', 'a3', 'a4'];
  data.accounts = accounts.map(id => S.makeAccount(
    { name: `Account ${id}`, type: 'checking', openingBalanceCents: 0, openingDate: '2020-01-01' }, now(), id,
  ));
  data.categories = Array.from({ length: 30 }, (_, i) => S.makeCategory({ name: `Category ${i}` }, now(), `c${i}`));
  data.entries = Array.from({ length: 20_000 }, (_, i) => S.makeEntry({
    accountId: accounts[i % 4], date: D.stepDate('2020-01-01', Math.floor(i / 10)), payee: `Example Payee ${i % 300}`,
    amountCents: -100 - i, splits: [{ categoryId: `c${i % 30}`, amountCents: -100 - i, memo: '' }],
  }, now(), `e${i}`));
  const s = await setup(data);
  const median = async work => {
    const times = [];
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      await work();
      times.push(performance.now() - start);
    }
    return Math.round(times.sort((a, b) => a - b)[2]);
  };
  const add = await median(() => s.ok(R.addEntry, {
    accountId: 'a1', date: '2026-02-01', payee: 'Example Payee 1', amountCents: -100, categoryId: 'c1',
  }));
  const loaded = await s.load();
  const bytes = (await s.store.exportText()).text.length;
  const load = await median(() => s.load());
  const view = await median(() => V.registerView(loaded, 'a1'));
  const list = await median(() => V.accountList(loaded));
  const warn = await median(() => V.warnings(loaded));
  const suggest = await median(() => G.payeeSuggestions(loaded, 'payee 2'));
  const fill = await median(() => G.autofill(loaded, { payee: 'Example Payee 2', amountCents: -100 }));
  t.diagnostic(`file ${(bytes / 1e6).toFixed(1)} MB; median ms of 5: add ${add}, load ${load}, registerView ${view}, `
    + `accountList ${list}, warnings ${warn}, payeeSuggestions ${suggest}, autofill ${fill}`);
  assert.equal(loaded.entries.length, 20_005);
});
