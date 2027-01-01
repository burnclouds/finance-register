// The balance choice, the payment-app type and the question on import, with the small DOM stub. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';
import { APP_CSV, OFX } from './account-fixtures.js';
import { changeLines } from '../app/js/unsaved.js';
import { undoQuestion } from '../app/js/savewording.js';

let clock = Date.UTC(2026, 2, 1);
const now = () => new Date(clock += 1000);

const storage = memory => ({
  getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: k => memory.delete(k),
  key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; },
});

async function page({ seed = true } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  if (seed) assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  install();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage(new Map());
  globalThis.sessionStorage = storage(new Map());
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const go = async hash => {
    env.location.hash = hash;
    env.onhashchange();
    await settle();
  };
  return { root, data, env, go };
}

const named = name => document.querySelector(`[name=${name}]`);
const change = async (box, value) => {
  box.value = value;
  box.fire('change');
  await settle();
};
const giveFile = async (text, name = 'invented.ofx') => {
  const bytes = new TextEncoder().encode(text);
  named('bankFile').files = [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer }];
  named('bankFile').fire('change');
  await settle();
};
const go = s => s.root.querySelector('[data-action=import]');
const why = s => s.root.querySelector('.why')?.textContent ?? '';
const fields = s => s.root.querySelector('.new-account');
const submit = async s => {
  click(go(s));
  await settle(() => !document.querySelector('.busy'));
  await settle();
};

const account = async (s, more) => {
  click(buttonNamed(s.root.querySelector('.accounts'), 'Add account'));
  await settle();
  const form = document.querySelector('dialog');
  if (more) await more(form);
  return form;
};
const press = async (form, name) => {
  click(buttonNamed(form, name));
  await settle();
};
const radios = s => s.root.querySelectorAll('.include-question input[type=radio]');
const answer = async (s, value) => {
  const radio = radios(s).find(one => one.getAttribute('value') === value);
  radio.checked = true;
  radio.fire('change');
  await settle();
};

test('Add account offers opening or current balance and shows the starting figure', async () => {
  const s = await page();
  const form = await account(s);
  assert.equal(named('balanceKind').value, 'opening');
  assert.match(form.textContent, /before the first transaction/);
  await change(named('balanceKind'), 'current');
  assert.match(form.textContent, /Balance date/);
  type(named('name'), 'Example App');
  await change(named('type'), 'wallet');
  type(named('amount'), '45');
  type(named('openingDate'), '2026-04-10');
  assert.match(form.textContent, /Starting balance worked out: \$45\.00 on 2026-04-10\. Nothing is entered up to 2026-04-10\./);
  await press(form, 'Add account');
  assert.deepEqual((await s.data()).accounts.map(a => [a.type, a.openingBalanceCents, a.openingDate, a.balanceDate]),
    [['wallet', 4500, '2026-04-10', '2026-04-10']]);
});

test('a CSV into a current-balance account asks, with yes chosen, shows old and new, and writes it', async () => {
  const s = await page();
  const form = await account(s);
  await change(named('balanceKind'), 'current');
  type(named('name'), 'Kept');
  type(named('amount'), '500');
  type(named('openingDate'), '2026-04-10');
  await press(form, 'Add account');
  await s.go('#import');
  await giveFile('Date,Description,Amount\n01/13/2026,Invented One,-25.00\n', 'i.csv');
  type(named('institution'), 'Invented Bank');
  named('institution').fire('blur');
  await settle();
  await change(named('accountId'), (await s.data()).accounts[0].id);
  assert.deepEqual(radios(s).map(one => [one.getAttribute('value'), one.checked]), [['no', false], ['all', true]]);
  const text = s.root.querySelector('.include-question').textContent;
  assert.match(text, /balance of “Kept” already include/);
  assert.match(text, /balance stays \$500\.00 on 2026-04-10\. The opening balance \$500\.00 on 2026-04-10 becomes \$525\.00 on 2026-01-13\./);
  assert.match(text, /becomes \$475\.00 \(now \$500\.00\)/);
  await submit(s);
  const data = await s.data();
  assert.deepEqual([data.accounts[0].openingBalanceCents, data.accounts[0].openingDate], [52500, '2026-01-13']);
});

test('an unmarked account has no default, Import waits, and Undo says the opening balance goes back', async () => {
  const s = await page();
  const form = await account(s);
  type(named('name'), 'Plain');
  type(named('amount'), '100');
  type(named('openingDate'), '2026-03-01');
  await press(form, 'Add account');
  const saved = await s.data();
  await s.go('#import');
  await giveFile('Date,Description,Amount\n02/13/2026,Invented One,-25.00\n03/01/2026,Invented Two,-5.00\n', 'i.csv');
  type(named('institution'), 'Invented Bank');
  named('institution').fire('blur');
  await settle();
  await change(named('accountId'), saved.accounts[0].id);
  assert.deepEqual(radios(s).map(one => [one.getAttribute('value'), one.checked]),
    [['no', false], ['before', false], ['all', false]]);
  assert.equal(go(s).disabled, true);
  assert.match(why(s), /already includes/);
  await answer(s, 'before');
  assert.equal(go(s).disabled, false);
  await submit(s);
  const data = await s.data();
  assert.deepEqual([data.accounts[0].openingBalanceCents, data.accounts[0].openingDate, data.accounts[0].balanceDate],
    [12500, '2026-02-13', '2026-02-28']);
  const lines = changeLines(data, saved);
  const listed = { data, saved, lines };
  const words = undoQuestion(listed, lines.find(one => one.collection === 'entries')).join(' ');
  assert.match(words, /opening balance of “Plain” goes back from \$125\.00 on 2026-02-13 to \$100\.00 on 2026-03-01/);
});

test('a new account on the import screen can be given its current balance', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX({ ledger: null }));
  assert.equal(named('newBalanceKind').value, 'opening');
  await change(named('newBalanceKind'), 'current');
  type(named('newDate'), '2026-02-28');
  type(named('newAmount'), '1000');
  assert.match(fields(s).textContent, /Starting balance worked out: \$900\.00 on 2026-01-10/);
  await submit(s);
  assert.deepEqual((await s.data()).accounts.map(a => [a.openingBalanceCents, a.openingDate, a.balanceDate]),
    [[90000, '2026-01-10', '2026-02-28']]);
});

test('a current balance takes the file’s figure and date where the file settles it', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX());
  await change(named('newBalanceKind'), 'current');
  assert.deepEqual([named('newAmount').value, named('newDate').value], ['1,000.00', '2026-02-28']);
});

test('the payment-app export suggests the payment-app type', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(APP_CSV, 'app.csv');
  type(named('institution'), 'Payment App');
  assert.equal(named('newType').value, 'wallet');
  assert.equal(named('newName').value, 'Payment App - Payment app');
});
