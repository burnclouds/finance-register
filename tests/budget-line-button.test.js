// The Budget screen: the floating button adds a budget line, and every line has Edit and Delete. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { today } from '../app/js/draft.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const thisMonth = today().slice(0, 7);
const year = thisMonth.slice(0, 4);

async function page({ hash = '#budget', account = true, prepare } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  if (account) await ok(R.addAccount, { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' });
  const home = (await ok(R.addCategory, { name: 'House Things' })).id;
  const more = await prepare?.({ ok, home });
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const go = async to => {
    env.location.hash = to;
    env.onhashchange();
    await settle();
  };
  const opener = () => root.querySelector('.new-entry');
  return { root, data, home, go, opener, more };
}
const named = title => document.querySelectorAll('dialog').find(d => d.querySelector('h2').textContent === title);
const open = async s => {
  click(s.opener());
  await settle(() => named('New entry') || named('New budget line'));
  if (!named('New budget line')) click(buttonNamed(named('New entry'), 'New budget line'));
  await settle(() => named('New budget line'));
  return named('New budget line');
};
const submit = async window => {
  click(buttonNamed(window, 'Add budget line'));
  await settle(() => !named('New budget line'));
  await settle();
};
const field = (window, name) => window.querySelector(`[name=${name}]`);

test('on the Budget screen and its views the button adds a budget line; elsewhere an entry', async () => {
  const s = await page();
  assert.equal(s.opener().textContent, '+ Add entry');
  assert.equal(buttonNamed(s.root.querySelector('.budget'), 'Add category'), null);
  click(buttonNamed(s.root, 'Year review'));
  assert.equal(s.opener().textContent, '+ Add entry');
  await open(s);
  assert.equal(named('New entry').hasAttribute('open'), false);
  click(buttonNamed(named('New budget line'), 'Cancel'));
  await s.go('');
  assert.equal(s.opener().textContent, '+ New entry');
  click(s.opener());
  await settle(() => named('New entry'));
  assert.equal(named('New budget line'), undefined);
});

test('it is there with no account, and hidden on the payee screen', async () => {
  const s = await page({ account: false });
  assert.equal(s.opener().hidden, false);
  click(s.opener());
  await settle(() => named('New budget line'));
  click(buttonNamed(named('New budget line'), 'Cancel'));
  await s.go('');
  assert.equal(s.opener().hidden, true);
  await s.go('#payees');
  assert.equal(s.opener().hidden, true);
});

test('a line with no amount, and a subcategory typed as "Parent: Child"', async () => {
  const s = await page();
  const window = await open(s);
  type(field(window, 'name'), 'House Things: Water');
  await submit(window);
  const data = await s.data();
  assert.equal(data.categories.find(c => c.name === 'Water').parentId, s.home);
  assert.equal(data.annualBudgets.length + data.budgetMonths.length, 0);
  assert.match(s.root.querySelector('.budget').textContent, /Water/);
});

test('an amount for the shown month, for a year by the month, or for a year', async () => {
  for (const [scope, amount, annual, month] of [['month', '40', [], [4000]], ['monthly', '40', [48000], []],
    ['yearly', '500', [50000], []]]) {
    const s = await page();
    const window = await open(s);
    type(field(window, 'name'), 'Snacks');
    type(field(window, 'amount'), amount);
    field(window, 'scope').value = scope;
    await submit(window);
    const data = await s.data();
    const id = data.categories.find(c => c.name === 'Snacks').id;
    assert.deepEqual(data.annualBudgets.map(r => [r.id, r.annualCents]), annual.map(c => [`ab:${year}:${id}`, c]), scope);
    assert.deepEqual(data.budgetMonths.map(r => [r.id, r.budgetedCents]), month.map(c => [`bm:${thisMonth}:${id}`, c]), scope);
  }
});

test('a wrong amount or an existing line adds nothing', async () => {
  const s = await page();
  const window = await open(s);
  type(field(window, 'name'), 'Snacks');
  type(field(window, 'amount'), '-4');
  click(buttonNamed(window, 'Add budget line'));
  await settle(() => window.querySelector('.problem').textContent);
  type(field(window, 'name'), 'house things');
  type(field(window, 'amount'), '4');
  click(buttonNamed(window, 'Add budget line'));
  await settle(() => /already/.test(window.querySelector('.problem').textContent));
  const data = await s.data();
  assert.equal(data.categories.length, 1);
  assert.equal(data.annualBudgets.length + data.budgetMonths.length, 0);
});

test('every line has Edit and Delete beside its name, and Delete asks first', async () => {
  const s = await page({ prepare: async ({ ok, home }) => {
    const child = (await ok(R.addCategory, { name: 'Water', parentId: home })).id;
    const pay = (await ok(R.addCategory, { name: 'Wages', kind: 'income' })).id;
    const gone = (await ok(R.addCategory, { name: 'Old Line' })).id;
    await ok(R.editCategory, { id: gone, archived: true });
    return { child, pay, gone };
  } });
  const { child, pay, gone } = s.more;
  const archived = s.root.querySelector('[name=showArchived]');
  archived.checked = true;
  archived.fire('change');
  const line = id => s.root.querySelectorAll('.budget-row').find(r => r.getAttribute('data-id') === id);
  for (const [id, label] of [[s.home, 'House Things'], [child, 'House Things: Water'], [pay, 'Wages'], [gone, 'Old Line']]) {
    const head = line(id).querySelector('.budget-name');
    for (const word of ['Edit', 'Delete']) {
      const control = buttonNamed(head, word);
      assert.ok(control, `${word} ${label}`);
      assert.equal(control.getAttribute('aria-label'), `${word} ${label}`);
    }
  }
  const before = JSON.stringify((await s.data()).categories);
  click(buttonNamed(line(child), 'Delete'));
  await settle(() => named('Delete House Things: Water?'));
  assert.ok(named('Delete House Things: Water?'));
  assert.equal(JSON.stringify((await s.data()).categories), before);
});

test('an entry half typed is still there after adding a budget line, and was not added', async () => {
  const s = await page({ hash: '' });
  const entryBox = async () => {
    click(s.opener());
    await settle(() => named('New entry'));
    return named('New entry');
  };
  let entry = await entryBox();
  type(field(entry, 'payee'), 'Invented Cafe');
  type(field(entry, 'outflow'), '7');
  click(buttonNamed(entry, 'Close'));
  await s.go('#budget');
  const window = await open(s);
  type(field(window, 'name'), 'Snacks');
  await submit(window);
  await s.go('');
  entry = await entryBox();
  assert.equal(field(entry, 'payee').value, 'Invented Cafe');
  assert.equal(field(entry, 'outflow').value, '7');
  assert.equal((await s.data()).entries.length, 0);
});
