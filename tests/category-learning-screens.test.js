// Learned category suggestions on the screens, with the small DOM stub. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const t = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString();

// `past` diners already in "Dining out", and `open` more payees with no category, all of the bank's "Restaurants".
function seeded(past, open) {
  let n = 0;
  const entry = (payee, categoryId) => {
    n += 1;
    return S.makeEntry({ accountId: 'a1', date: '2026-02-01', amountCents: -1000 - n, payee, bankCategory: 'Restaurants',
      ...(categoryId && { splits: [{ categoryId, amountCents: -1000 - n, memo: '' }] }) }, t(n), `e${n}`);
  };
  return {
    ...S.createRegister({ fileId: 'file-1' }),
    accounts: [S.makeAccount({ name: 'Example Checking', type: 'checking', openingBalanceCents: 100000,
      openingDate: '2025-01-01' }, t(1), 'a1')],
    categories: [S.makeCategory({ name: 'Dining out' }, t(1), 'dine'),
      S.makeCategory({ name: 'Restaurants' }, t(1), 'rest')],
    entries: [...past.map(p => entry(p, 'dine')), ...open.map(p => entry(p))],
  };
}

const storage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k) };
};

async function page(register, hash) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(register)).ok);
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const category = async payee => (await data()).entries.find(r => r.payee === payee).splits?.[0]?.categoryId ?? '';
  const go = async next => {
    env.location.hash = next;
    env.onhashchange();
    await settle();
  };
  return { root, data, category, go };
}

const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const named = name => document.querySelector(`[name=${name}]`);
const box = () => document.querySelector('dialog[open]');
const card = (s, words) => s.root.querySelectorAll('.budget-row').find(li => li.textContent.includes(words));
const tick = async (node, on = true) => {
  node.checked = on;
  node.fire('change');
  await settle();
};
const confirm = async () => {
  box().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const WHY = /You put 3 other Restaurants payees in Dining out\./;
const PAST = ['Diner Ant', 'Diner Bee', 'Diner Cat'];

test('setup step 3: choices on three cards change the fourth before anything is written', async () => {
  const s = await page(seeded([], ['Diner Ant', 'Diner Bee', 'Diner Cat', 'Zed Grill']), '#setup');
  await press(named('step-payees'));
  assert.ok(buttonNamed(card(s, 'Zed Grill'), 'Use Restaurants (bank)'));
  for (const payee of PAST) {
    const open = card(s, payee).querySelector('.category-open');
    const name = open.getAttribute('name');
    await press(open);
    type(named(name), 'Dining out');
    await settle();
  }
  assert.ok(buttonNamed(card(s, 'Zed Grill'), 'Use Dining out'));
  assert.match(card(s, 'Zed Grill').textContent, WHY);
  assert.equal(await s.category('Zed Grill'), '');
});

test('setup step 3: all payees with one suggestion are named, counted and applied at once', async () => {
  const s = await page(seeded(PAST, ['New One', 'New Two', 'New Three']), '#setup');
  await press(named('step-payees'));
  assert.match(card(s, 'New One').textContent, WHY);
  await press(buttonNamed(s.root, 'Dining out: 3 payees · Show me'));
  for (const name of ['New One', 'New Two', 'New Three']) assert.match(box().textContent, new RegExp(name));
  assert.match(box().textContent, /3 entries of 3 payees will get “Dining out”/);
  assert.equal(await s.category('New One'), '');
  await tick(box().querySelectorAll('[name=suggested]')[0], false);
  assert.match(box().textContent, /2 entries of 2 payees/);
  await confirm();
  const got = [];
  for (const name of ['New One', 'New Two', 'New Three']) got.push(await s.category(name));
  assert.deepEqual(got.filter(Boolean), ['dine', 'dine']);
});

test('payees screen: the reason is shown, and one action applies only to entries with no category', async () => {
  const s = await page(seeded(PAST, ['New One', 'New Two']), '#payees');
  assert.match(card(s, 'New One').textContent, WHY);
  await press(buttonNamed(s.root, 'Dining out: 2 payees · Show me'));
  await confirm();
  for (const name of ['New One', 'New Two', 'Diner Ant']) assert.equal(await s.category(name), 'dine');
  assert.ok(!buttonNamed(s.root, 'Dining out: 2 payees · Show me'));
});

test('payees screen: one payee’s suggestion opens the same window', async () => {
  const s = await page(seeded(PAST, ['New One', 'New Two']), '#payees');
  await press(buttonNamed(card(s, 'New One'), 'Use Dining out…'));
  assert.match(box().textContent, /1 entry of 1 payee will get “Dining out”/);
  await confirm();
  assert.equal(await s.category('New One'), 'dine');
  assert.equal(await s.category('New Two'), '');
});

test('the ticked entries’ suggestion is offered in Set category, and only fills the box', async () => {
  const s = await page(seeded(PAST, ['New One', 'New Two']), '#payees');
  for (const name of ['New One', 'New Two']) await tick(card(s, name).querySelector('[name=payee]'));
  await press(buttonNamed(s.root.querySelector('.bulk-bar'), 'Set category…'));
  assert.match(box().textContent, WHY);
  await press(buttonNamed(box(), 'Use Dining out'));
  assert.equal(box().querySelector('[name=bulkCategory]').value, 'Dining out');
  assert.equal(await s.category('New One'), '');
  await confirm();
  assert.equal(await s.category('New One'), 'dine');
});

test('a new entry for a payee whose bank category is known is offered the category, not given it', async () => {
  const s = await page(seeded(PAST, ['New One']), '#a/a1');
  await press(s.root.querySelector('.new-entry') ?? document.querySelector('.new-entry'));
  type(box().querySelector('[name=payee]'), 'New One');
  await settle();
  assert.match(box().textContent, WHY);
  assert.equal(box().querySelector('[name=category]').value, '');
  await press(buttonNamed(box(), 'Use Dining out'));
  assert.equal(box().querySelector('[name=category]').value, 'Dining out');
});

test('editing an imported entry with no category offers one', async () => {
  const s = await page(seeded(PAST, ['New One']), '#a/a1');
  const row = s.root.querySelectorAll('.row').find(li => li.textContent.includes('New One'));
  await press(row.querySelector('[data-action=edit]'));
  const form = s.root.querySelector('.editing');
  assert.match(form.textContent, WHY);
  await press(buttonNamed(form, 'Use Dining out'));
  assert.equal(form.querySelector('[name=category]').value, 'Dining out');
  assert.equal(await s.category('New One'), '');
});

test('import preview: the bank preview shows the register vote before import', async () => {
  const s = await page(seeded(PAST, []), '');
  await s.go('#import');
  type(named('institution'), 'Invented Bank');
  named('accountId').value = 'a1';
  named('accountId').fire('change');
  await settle();
  const csv = 'Date,Description,Amount,Category\n03/15/2026,Invented Cafe,-4.50,Restaurants\n'
    + '03/16/2026,Invented Bar,-6.00,Restaurants\n';
  const bytes = new TextEncoder().encode(csv);
  named('bankFile').files = [{ name: 'invented.csv', size: bytes.length, arrayBuffer: async () => bytes.buffer }];
  named('bankFile').fire('change');
  await settle();
  const row = name => s.root.querySelectorAll('.import-row').find(li => li.textContent.includes(name));
  assert.match(s.root.textContent, /from your entries/);
  assert.ok(!(await s.data()).entries.some(r => r.payee === 'Invented Cafe'));
  assert.match(row('Invented Cafe').textContent, /Category: Dining out/);
  await press(s.root.querySelector('[data-action=import]'));
  assert.equal(await s.category('Invented Cafe'), 'dine');
  assert.equal(await s.category('Invented Bar'), 'dine');
});

test('bank labels offer a name match without changing the payee cards', async () => {
  const s = await page(seeded(PAST, ['Invented Oyster', 'Invented Lemon']), '#setup');
  await press(named('step-payees'));
  assert.match(s.root.querySelector('.bank-label').textContent, /→ Dining out.*from your entries/);
  await press(s.root.querySelector('.bank-label'));
  assert.ok(buttonNamed(document, 'Same name: Restaurants'));
  assert.ok(card(s, 'Invented Oyster'));
  await press(buttonNamed(document, 'Same name: Restaurants'));
  assert.ok(buttonNamed(s.root, 'Preview changes'));
  assert.equal(await s.category('Invented Oyster'), '');
});
