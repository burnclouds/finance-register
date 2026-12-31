// A budget transfer: one $0.00 entry whose two category lines move what counts as spent. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { merge } from '../app/kit/merge.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import { budgetView, yearReview } from '../app/js/budget.js';
import { isBudgetTransfer, partsOf, sentence, splitsFor } from '../app/js/budgettransfer.js';
import { deleteCategory } from '../app/js/categorymanage.js';
import { registerCsv } from '../app/js/csv.js';
import { addCommand, blankForm, blankSplit, editCommand, formFromRow } from '../app/js/forms.js';
import { figuresOf, historyRecords } from '../app/js/history.js';
import { reversible, reverseAccount, turnedRecord } from '../app/js/reversal.js';
import { planImport } from '../app/js/importing.js';
import { payeeList } from '../app/js/payeegroups.js';
import { reconcileView } from '../app/js/reconcile.js';
import { addEntry, editEntry } from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { payeeGroups, proposals, recurringPayments, transferPairs } from '../app/js/setup.js';
import { autofill } from '../app/js/suggest.js';
import { taxYears } from '../app/js/taxyear.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { categoryLabels, registerView } from '../app/js/view.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

const t = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString();
const NOW = new Date(Date.UTC(2026, 5, 1));
const category = (id, name, kind = 'expense') => S.makeCategory({ name, kind }, t(1), id);
const register = () => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [S.makeAccount({ name: 'Checking', type: 'checking', openingBalanceCents: 100000, openingDate: '2025-01-01' },
    t(1), 'chk')],
  categories: [category('food', 'Groceries'), category('dine', 'Dining out'), category('pay', 'Paycheck', 'income'),
    category('side', 'Side work', 'income')],
  entries: [],
});
const ok = result => {
  assert.equal(result.ok, true, result.message);
  return result;
};
const made = (data, fromId = 'food', toId = 'dine', more = {}) => {
  const splits = ok(splitsFor(data, { fromId, toId, cents: 4000 })).splits;
  return ok(addEntry(data, { accountId: 'chk', date: '2025-03-10', amountCents: 0, splits, ...more }, NOW));
};
const row = (data, id) => [...budgetView(data, '2025-03').expense.rows, ...budgetView(data, '2025-03').income.rows]
  .find(r => r.id === id).line;

test('from one spending category to another: the first shows less spent, the second more, and no money moves', () => {
  const { data } = made(register());
  const [entry] = data.entries;
  assert.ok(isBudgetTransfer(entry));
  assert.deepEqual(partsOf(data, entry), { fromId: 'food', toId: 'dine', cents: 4000 });
  assert.equal(row(data, 'food').spentCents, -4000);
  assert.equal(row(data, 'dine').spentCents, 4000);
  assert.equal(budgetView(data, '2025-03').uncategorised.outCents, 0);
  assert.equal(registerView(data, 'chk').balanceCents, 100000);
  assert.match(sentence(data, { fromId: 'food', toId: 'dine', cents: 4000 }),
    /Dining out will show \$40\.00 more spent, and Groceries \$40\.00 less\./);
});

test('between income categories the words say received; the two kinds are not mixed', () => {
  const { data } = made(register(), 'pay', 'side');
  assert.equal(row(data, 'side').spentCents, 4000);
  assert.equal(row(data, 'pay').spentCents, -4000);
  assert.deepEqual(partsOf(data, data.entries[0]), { fromId: 'pay', toId: 'side', cents: 4000 });
  assert.equal(splitsFor(register(), { fromId: 'pay', toId: 'food', cents: 4000 }).ok, false);
  assert.equal(splitsFor(register(), { fromId: 'food', toId: 'food', cents: 4000 }).ok, false);
  const mixed = addEntry(register(), { accountId: 'chk', date: '2025-03-10', amountCents: 0, splits: [
    { categoryId: 'pay', amountCents: -100, memo: '' }, { categoryId: 'food', amountCents: 100, memo: '' }] }, NOW);
  assert.equal(mixed.ok, false);
});

test('typed by hand as a $0 split it is the same thing, and an edit keeps the signs', () => {
  const form = { ...blankForm({ accountId: 'chk', date: '2025-03-10' }), outflow: '0', splits: [
    { ...blankSplit(), categoryId: 'food', categoryText: 'Groceries', amountText: '-40' },
    { ...blankSplit(), categoryId: 'dine', categoryText: 'Dining out', amountText: '40' }] };
  const command = addCommand(form);
  assert.equal(command.ok, true, command.message);
  const { data } = ok(addEntry(register(), command.input, NOW));
  assert.ok(isBudgetTransfer(data.entries[0]));
  const view = registerView(data, 'chk').rows[0];
  const opened = formFromRow(view, 'chk', categoryLabels(data));
  const edit = editCommand(opened, { ...opened, memo: 'note' }, view);
  assert.equal(edit.ok, true, edit.message);
  const after = ok(editEntry(data, edit.input, NOW)).data;
  assert.deepEqual(after.entries[0].splits.map(s => s.amountCents), data.entries[0].splits.map(s => s.amountCents));
});

test('the register row is labelled, and searching and the CSV show both categories', () => {
  const { data } = made(register());
  const [view] = registerView(data, 'chk').rows;
  assert.equal(view.budgetTransfer, true);
  assert.equal(view.payee, 'Budget transfer');
  assert.equal(view.category, 'Groceries → Dining out, $40.00');
  const { text } = registerCsv(data, { accountId: 'chk', filters: {} });
  assert.match(text, /Budget transfer,Groceries,[^\n]*40\.00/);
  assert.match(text, /Budget transfer,Dining out,/);
});

test('it is no payee to group, learn, fill in or repeat', () => {
  let data = register();
  for (const date of ['2025-01-10', '2025-02-10', '2025-03-10']) data = made(data, 'food', 'dine', { date, payee: 'Move' }).data;
  assert.deepEqual(payeeGroups(data).groups, []);
  assert.deepEqual(payeeList(data).payees, []);
  assert.equal(payeeList(data).blank, 0);
  assert.deepEqual(autofill(data, { payee: 'Move' }).fill, {});
  assert.deepEqual(recurringPayments(data), []);
  assert.deepEqual(transferPairs(data).pairs, []);
});

test('nothing to reconcile, and no open year because of it', () => {
  const { data } = made(register());
  assert.deepEqual(reconcileView(data, 'chk').rows, []);
  const years = taxYears(registerView(data, 'chk'), [], '2026');
  assert.equal(years.open.size, 0);
});

test('history and next year’s budget count the moved amounts', () => {
  let { data } = made(register());
  data = ok(addEntry(data, { accountId: 'chk', date: '2025-03-11', payee: 'Grocer', amountCents: -10000,
    categoryId: 'food' }, NOW)).data;
  const records = historyRecords(data);
  assert.equal(records.find(r => r.amountCents === 0).payee, 'Budget transfer');
  assert.equal(figuresOf(records).spendingCents, 10000);
  assert.equal(figuresOf(records).incomeCents, 0);
  const spent = id => yearReview(data, 2025).expense.rows.find(r => r.id === id).line.spentCents;
  assert.equal(spent('food'), 6000);
  assert.equal(spent('dine'), 4000);
  const actual = id => proposals(data, 2026).lines.find(l => l.categoryId === id).actualCents;
  assert.equal(actual('food'), 6000);
  assert.equal(actual('dine'), 4000);
});

test('Undo takes it out, and it survives a merge', () => {
  const saved = register();
  const { data } = made(saved);
  const [line] = changeLines(data, saved).filter(l => l.collection === 'entries');
  assert.equal(ok(undoLine(data, saved, line)).data.entries.filter(r => !r.deletedAt).length, 0);
  const merged = merge(saved, data, S.manifest, { now: NOW }).result;
  assert.ok(isBudgetTransfer(merged.entries[0]));
});

// app/js/importing.js is owned by other work just now: a bank row of $0.00 can still be offered this entry. The fix
// is one line where `standing` is built: skip a record for which `isBudgetTransfer` is true.
test('a $0.00 bank row is not matched with it', () => {
  const { data } = made(register());
  const [item] = ok(planImport(data, 'chk', [{ date: '2025-03-10', cents: 0, payee: 'Card check', fitid: 'z' }])).items;
  assert.equal(item.class, 'new');
});

test('a bank row with money is never matched with it', () => {
  const { data } = made(register());
  for (const cents of [-4000, 4000]) {
    const [item] = ok(planImport(data, 'chk', [{ date: '2025-03-10', cents, payee: 'Shop', fitid: 'y' }])).items;
    assert.equal(item.class, 'new');
  }
});

// ---------------------------------------------------------------- the screens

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
const put = async (name, value) => {
  type(top().querySelector(`[name=${name}]`), value);
  await settle();
};

test('made from New entry, it says what it will do before saving, and Edit opens the same window', async () => {
  const s = await page(register(), '#a/chk');
  await press(s.root.querySelector('.new-entry') ?? document.querySelector('.new-entry'));
  await press(document.querySelector('[name=budget-transfer]'));
  assert.equal(top().querySelector('[name=moveAccount]').value, 'chk');
  await put('moveAmount', '40');
  await put('moveFrom', 'Groceries');
  await put('moveTo', 'Dining out');
  assert.match(top().textContent, /Dining out will show \$40\.00 more spent, and Groceries \$40\.00 less/);
  await submit();
  let [entry] = (await s.data()).entries;
  assert.deepEqual(partsOf(await s.data(), entry), { fromId: 'food', toId: 'dine', cents: 4000 });
  assert.match(s.root.textContent, /Budget transfer.*Groceries → Dining out, \$40\.00/);
  assert.equal(buttonNamed(s.root, 'Repeat'), null);
  await press(s.root.querySelector('[data-action=edit]'));
  assert.equal(top().querySelector('[name=moveFrom]').value, 'Groceries');
  await put('moveAmount', '25');
  await put('moveMemo', 'party');
  await submit();
  [entry] = (await s.data()).entries;
  assert.deepEqual([entry.memo, partsOf(await s.data(), entry).cents, entry.amountCents], ['party', 2500, 0]);
});

test('it stays one when its two categories become one', () => {
  const { data } = made(register());
  const merged = ok(deleteCategory(data, { id: 'food', to: 'dine' }, NOW)).data;
  assert.ok(isBudgetTransfer(merged.entries[0]));
  assert.deepEqual(reconcileView(merged, 'chk').rows, []);
});

test('turning a card leaves a budget transfer intact', () => {
  const card = register();
  card.accounts[0].type = 'credit';
  const { data } = made(card);
  const [move] = data.entries;
  const before = structuredClone(move);
  const next = ok(addEntry(data, { accountId: 'chk', date: '2025-03-11', payee: 'Shop',
    amountCents: 250, categoryId: 'food' }, NOW)).data;
  const { singles, shown } = reversible(next, 'chk');
  assert.deepEqual(singles.map(r => r.amountCents), [250]);
  const result = ok(reverseAccount(next, { accountId: 'chk', shown, entryIds: [singles[0].id] }, NOW));
  assert.deepEqual(result.data.entries.find(r => r.id === move.id), before);
  assert.deepEqual(turnedRecord(move, 'chk', { money: true }, NOW), before);
});
