// Ticking several payees or entries on three screens and giving them one category. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function page(screen) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = (await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  const savings = (await ok(R.addAccount,
    { name: 'Example Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  const food = (await ok(R.addCategory, { name: 'Sample Food' })).id;
  const fun = (await ok(R.addCategory, { name: 'Sample Fun' })).id;
  const ids = {};
  const add = async (key, payee, more = {}) => {
    ids[key] = (await ok(R.addEntry, { accountId: account, date: '2026-02-01', amountCents: -100, payee, ...more })).id;
  };
  await add('a1', 'Alpha Mart');
  await add('a2', 'Alpha Mart', { date: '2026-02-03' });
  await add('b1', 'Beta Cafe', { amountCents: -300 });
  await add('c1', 'Gamma Gym', { categoryId: fun });
  ids.moved = (await ok(R.addTransfer,
    { fromAccountId: account, toAccountId: savings, amountCents: 100, date: '2026-02-02' })).id;
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash: screen === 'register' ? `#a/${account}` : `#${screen}`, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const category = async key => (await data()).entries.find(r => r.id === ids[key]).splits?.[0]?.categoryId ?? '';
  return { root, data, food, fun, ids, category };
}

const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const tick = async (node, on = true) => {
  node.checked = on;
  node.fire('change');
  await settle();
};
const box = () => document.querySelector('dialog[open]');
const bar = s => s.root.querySelector('.bulk-bar');
const inBar = (s, label) => buttonNamed(bar(s), label);
const ticks = (s, name) => s.root.querySelectorAll(`[name=${name}]`);
const card = (s, words) => s.root.querySelectorAll('li').find(li => li.textContent.includes(words) && li.querySelector('.check'));

// Opens the window, names the category and applies; answers the question with `answer` if one is asked.
async function assign(s, name, answer) {
  await press(inBar(s, 'Set category…'));
  type(box().querySelector('[name=bulkCategory]'), name);
  box().querySelector('form').fire('submit');
  await settle();
  if (answer) {
    const asked = document.querySelectorAll('dialog[open]').at(-1);
    await press(buttonNamed(asked, answer));
  }
  await settle(() => !document.querySelector('.busy'));
  await settle();
}

test('payees: select all shown respects the search, and ticked payees and entries get one category', async () => {
  const s = await page('payees');
  type(s.root.querySelector('[name=search]'), 'alpha');
  await press(inBar(s, 'Select all shown'));
  assert.match(bar(s).textContent, /2 entries ticked/);
  type(s.root.querySelector('[name=search]'), 'beta');
  assert.match(bar(s).textContent, /2 entries ticked, 2 not shown/);
  await press(buttonNamed(card(s, 'Beta Cafe'), 'Show entries'));
  await tick(card(s, 'Beta Cafe').querySelector('[name=entry]'));
  assert.match(bar(s).textContent, /3 entries ticked/);
  await assign(s, 'Sample Food');
  assert.equal(box(), null);
  for (const key of ['a1', 'a2', 'b1']) assert.equal(await s.category(key), s.food);
  assert.equal(await s.category('c1'), s.fun);
  assert.match(bar(s).textContent, /3 entries given “Sample Food”/);
  assert.equal(inBar(s, 'Set category…').hidden, true);
});

test('payees: unticking one entry of a ticked payee leaves the others ticked', async () => {
  const s = await page('payees');
  await press(buttonNamed(card(s, 'Alpha Mart'), 'Show entries'));
  await tick(card(s, 'Alpha Mart').querySelector('[name=payee]'));
  const entries = card(s, 'Alpha Mart').querySelectorAll('[name=entry]');
  assert.deepEqual(entries.map(e => e.checked), [true, true]);
  await tick(entries[0], false);
  assert.equal(card(s, 'Alpha Mart').querySelector('[name=payee]').checked, false);
  assert.match(bar(s).textContent, /1 entry ticked/);
});

test('register: entries are ticked, a set category is replaced only after a yes, a transfer is left', async () => {
  const s = await page('register');
  await press(buttonNamed(s.root, 'Select entries'));
  await press(inBar(s, 'Select all shown'));
  assert.match(bar(s).textContent, /5 entries ticked/);
  await assign(s, 'Sample Food', 'Cancel');
  assert.match(box().textContent, /4 entries will get “Sample Food”/);
  assert.match(box().textContent, /1 transfer left as it is/);
  assert.equal(await s.category('a1'), '');
  await press(buttonNamed(box(), 'Cancel'));
  await assign(s, 'Sample Food', 'Replace');
  assert.equal(box(), null);
  for (const key of ['a1', 'a2', 'b1', 'c1']) assert.equal(await s.category(key), s.food);
  assert.equal((await s.data()).entries.find(r => r.id === s.ids.moved).splits, undefined);
});

test('register: search narrows what select all shown ticks', async () => {
  const s = await page('register');
  await press(buttonNamed(s.root, 'Select entries'));
  type(s.root.querySelector('[name=search]'), 'alpha');
  await settle();
  await press(inBar(s, 'Select all shown'));
  assert.match(bar(s).textContent, /2 entries ticked/);
  await press(inBar(s, 'Clear'));
  assert.equal(ticks(s, 'pick').filter(b => b.checked).length, 0);
});

test('setup: a whole group and a single entry get one category at once', async () => {
  const s = await page('setup');
  await press(s.root.querySelector('[name=step-payees]'));
  await press(buttonNamed(card(s, 'Alpha Mart'), 'Show entries'));
  await tick(card(s, 'Alpha Mart').querySelectorAll('[data-pick=entry]')[0]);
  await tick(card(s, 'Beta Cafe').querySelector('[data-pick=group]'));
  assert.match(bar(s).textContent, /2 entries ticked/);
  await assign(s, 'Sample Food');
  assert.equal(await s.category('b1'), s.food);
  assert.equal([await s.category('a1'), await s.category('a2')].filter(Boolean).length, 1);
  assert.match(bar(s).textContent, /2 entries given “Sample Food”/);
});

test('setup: what was done is still said once every group is categorised', async () => {
  const s = await page('setup');
  await press(s.root.querySelector('[name=step-payees]'));
  await press(inBar(s, 'Select all shown'));
  await assign(s, 'Sample Food');
  const setup = s.root.querySelector('.setup');
  assert.match(setup.textContent, /has a category/);
  assert.match(setup.textContent, /3 entries given “Sample Food”/);
});

test('register: shift selects a visible range without writing', async () => {
  const s = await page('register');
  const before = structuredClone(await s.data());
  await press(buttonNamed(s.root, 'Select entries'));
  const boxes = ticks(s, 'pick');
  const selected = () => boxes.map(b => b.checked);
  boxes[1].checked = true;
  boxes[1].fire('click');
  boxes[1].fire('change');
  boxes[4].checked = true;
  boxes[4].fire('click', { shiftKey: true });
  boxes[4].fire('change');
  assert.deepEqual(selected(), [false, true, true, true, true]);
  boxes[2].checked = false;
  boxes[2].fire('click');
  boxes[2].fire('change');
  assert.deepEqual(selected(), [false, false, true, false, false]);
  boxes[4].fire('click', { shiftKey: true });
  boxes[4].fire('change');
  await press(inBar(s, 'Select all shown'));
  const all = ticks(s, 'pick');
  all[2].checked = false;
  all[2].fire('click');
  all[2].fire('change');
  assert.deepEqual(all.map(box => box.checked), [true, true, false, true, true]);
  all[0].fire('click', { shiftKey: true });
  s.root.querySelector('.register').fire('keydown', { key: 'Escape' });
  assert.ok(all.every(b => !b.checked));
  assert.deepEqual(await s.data(), before);
});
