// A transfer's category is always "Transfer": a display of the record type, never a category. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as V from '../app/js/view.js';
import * as F from '../app/js/forms.js';
import { searchCategories } from '../app/js/suggest.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, press, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

const NAMES = ['Transfer', 'transfer', 'TRANSFER', '  Transfer  ', '\u00a0Transfer\t', '\uff34\uff52ansfer', 'Trans\u200bfer'];

async function basics() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const load = async () => (await store.load()).data;
  const account = async name => (await ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' })).id;
  const checking = await account('Example Checking');
  const savings = await account('Example Savings');
  const fees = (await ok(R.addCategory, { name: 'Fees' })).id;
  // As a file made before the rule, or elsewhere, would hold them.
  const legacy = async () => {
    const made = await store.change(data => {
      data.categories.push(S.makeCategory({ name: 'Transfer' }, now(), 'old-t'));
      data.categories.push(S.makeCategory({ name: 'transfer', parentId: fees }, now(), 'old-sub'));
      return data;
    });
    assert.ok(made.ok, made.message);
  };
  return { store, ok, load, checking, savings, fees, legacy };
}

test('no category or subcategory can be made with the name "Transfer"', async () => {
  const s = await basics();
  const before = (await s.store.exportText()).text;
  for (const name of NAMES) {
    for (const input of [{ name }, { name, parentId: s.fees }]) {
      const result = await R.run(s.store, R.addCategory, input, now());
      assert.equal(result.code, 'reserved-name', JSON.stringify(name));
      assert.match(result.message, /Transfer.*payee/);
    }
  }
  assert.equal((await s.store.exportText()).text, before);
  await s.ok(R.addCategory, { name: 'Transfer fees' });
});

test('a file that already holds such a category loads and keeps it', async () => {
  const s = await basics();
  await s.legacy();
  const found = await s.store.load();
  assert.equal(found.state, 'ready');
  assert.deepEqual(found.data.categories.filter(c => c.id.startsWith('old')).map(c => c.name), ['Transfer', 'transfer']);
  await s.ok(R.addEntry, { accountId: s.checking, date: '2026-02-01', amountCents: -100, categoryId: 'old-t' });
  assert.equal((await s.load()).categories.length, 3);
});

test('a charge cannot be put in a category called "Transfer"', async () => {
  const s = await basics();
  await s.legacy();
  const data = await s.load();
  assert.deepEqual(searchCategories(data, '', { charge: true }).map(c => c.id), [s.fees]);
  const move = { fromAccountId: s.checking, toAccountId: s.savings, amountCents: 1000, date: '2026-02-01' };
  for (const chargeCategoryId of ['old-t', 'old-sub']) {
    const result = await R.run(s.store, R.addTransfer, { ...move, chargeCents: 100, chargeCategoryId }, now());
    assert.equal(result.code, 'bad-category');
  }
  const id = (await s.ok(R.addTransfer, { ...move, chargeCents: 100, chargeCategoryId: s.fees })).id;
  assert.equal((await R.run(s.store, R.editTransfer, { id, chargeCategoryId: 'old-t' }, now())).code, 'bad-category');
  const entry = (await s.ok(R.addEntry, { accountId: s.checking, date: '2026-02-01', amountCents: -500 })).id;
  const converted = await R.run(s.store, R.toTransfer,
    { id: entry, otherAccountId: s.savings, chargeCents: 100, chargeCategoryId: 'old-t' }, now());
  assert.equal(converted.code, 'bad-category');
  // One that an earlier version stored does not block other changes, and still counts as that category.
  const held = await s.load();
  held.entries.find(e => e.id === id).chargeCategoryId = 'old-t';
  assert.equal(R.editTransfer(held, { id, memo: 'x', chargeCategoryId: 'old-t' }, now()).ok, true);
});

test('a transfer lists the other account as payee and "Transfer" as category, and is found by the word', async () => {
  const s = await basics();
  await s.ok(R.addTransfer, {
    fromAccountId: s.checking, toAccountId: s.savings, amountCents: 1000, date: '2026-02-01', chargeCents: 100,
    chargeCategoryId: s.fees,
  });
  await s.ok(R.addEntry, { accountId: s.checking, date: '2026-02-02', payee: 'Example Store', amountCents: -500 });
  const data = await s.load();
  const view = V.registerView(data, s.checking);
  const [move] = view.rows;
  assert.deepEqual([move.payee, move.category, move.splits], ['Example Savings', 'Transfer', []]);
  assert.equal(V.filterRows(data, view.rows, { text: 'transfer' }).shown, 1);
  assert.equal(V.filterRows(data, view.rows, { text: 'fees' }).shown, 1);
  // Nothing about it is stored, and no category filter but the charge's finds it.
  const stored = data.entries[0];
  assert.equal(stored.splits, undefined);
  assert.equal(data.categories.length, 1);
});

test('typing "Transfer" as a category says how to record one', () => {
  const form = { ...F.blankForm({ accountId: 'a', date: '2026-02-01' }), outflow: '1', categoryText: ' transfer ' };
  assert.match(F.addCommand(form).message, /other account as the payee/);
});

async function page(s) {
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash: `#a/${s.checking}`, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store: s.store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  return root;
}
const dialogNamed = title => document.querySelectorAll('dialog[open]')
  .find(d => d.querySelector('h2').textContent === title) ?? null;
const locked = node => {
  assert.equal(node.querySelector('.transfer-category').textContent, 'CategoryTransfer');
  assert.equal(node.querySelector('[name=category]'), null);
  assert.equal(node.querySelector('[name=split-category]'), null);
  assert.equal(buttonNamed(node, 'Split'), null);
};

test('the new-entry window locks the category of a transfer, and gives it back', async () => {
  const s = await basics();
  const root = await page(s);
  click(root.querySelector('.new-entry'));
  await settle(() => dialogNamed('New entry'));
  const box = dialogNamed('New entry');
  type(box.querySelector('[name=category]'), 'Fees');
  click(buttonNamed(box, 'Split'));
  type(box.querySelector('[name=payee]'), 'Example Savings');
  box.querySelector('[name=payee]').focus();
  press('Tab');
  locked(box);
  assert.match(box.querySelector('.field.transfer').textContent, /^PayeeExample Savings/);
  click(buttonNamed(box, 'Not a transfer'));
  assert.equal(box.querySelectorAll('[name=split-category]').length, 2);
});

test('a row and its edit show the other account and a locked "Transfer"; so does making one', async () => {
  const s = await basics();
  const id = (await s.ok(R.addTransfer,
    { fromAccountId: s.checking, toAccountId: s.savings, amountCents: 1000, date: '2026-02-01' })).id;
  const entry = (await s.ok(R.addEntry, { accountId: s.checking, date: '2026-02-02', amountCents: -500 })).id;
  const root = await page(s);
  const row = () => root.querySelector(`[data-id="${id}"]`);
  assert.equal(row().querySelector('strong').textContent, 'Example Savings');
  assert.equal(row().querySelector('.r-category').textContent, 'Transfer');
  click(row().querySelector('[data-action=edit]'));
  await settle(() => root.querySelector('form.editing'));
  const form = root.querySelector('form.editing');
  locked(form);
  assert.match(form.querySelector('[name=otherAccountId]').parentElement.textContent, /^Payee/);
  click(buttonNamed(form, 'Cancel'));
  click(root.querySelector(`[data-id="${entry}"] [data-action=edit]`));
  await settle(() => root.querySelector('form.editing'));
  click(buttonNamed(root.querySelector('form.editing'), 'Make it a transfer…'));
  await settle(() => dialogNamed('Make it a transfer'));
  assert.equal(dialogNamed('Make it a transfer').querySelector('.transfer-category').textContent, 'CategoryTransfer');
});

test('"New…" in the category box refuses the name', async () => {
  const s = await basics();
  const root = await page(s);
  click(root.querySelector('.new-entry'));
  await settle(() => dialogNamed('New entry'));
  const category = dialogNamed('New entry').querySelector('[name=category]');
  type(category, 'transfer');
  click(category.parentElement.querySelectorAll('li').find(li => li.textContent === 'New…'));
  await settle(() => dialogNamed('New category'));
  const before = (await s.store.exportText()).text;
  click(buttonNamed(dialogNamed('New category'), 'Add category'));
  await settle(() => dialogNamed('New category').querySelector('.problem').textContent);
  assert.match(dialogNamed('New category').querySelector('.problem').textContent, /no category can have that name/);
  assert.equal((await s.store.exportText()).text, before);
});
