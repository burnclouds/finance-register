// Closed accounts: below a divider, and tagged "Closed" wherever they stand beside open ones. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function setup() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = async (name, cents = 0) => (await ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents: cents, openingDate: '2026-01-01' })).id;
  const close = (id, over) => ok(R.closeAccount, { id, closedDate: '2026-03-01', ...over });
  return { store, ok, account, close };
}

// Two open accounts, and two closed ones whose names sort before and between them.
async function mixed() {
  const s = await setup();
  const beta = await s.account('Example Beta', 200);
  const delta = await s.account('Example Delta', 400);
  const gamma = await s.account('Example Gamma');
  const alpha = await s.account('Example Alpha', 100);
  await s.close(alpha, { override: true, balanceCents: 100 });
  await s.close(gamma);
  return { ...s, alpha, beta, gamma, delta };
}

async function page(s, hash = '') {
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
  await startApp({ root, store: s.store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  return root;
}

const showClosed = (root, on = true) => {
  const box = root.querySelector('[name=showClosed]');
  box.checked = on;
  box.fire('change');
};
const pane = root => root.querySelector('.accounts');
const lists = root => pane(root).querySelectorAll('.account-list')
  .map(list => list.querySelectorAll('.account-name').map(n => n.textContent));
const balancesShown = root => Object.fromEntries([...pane(root).querySelectorAll('a')].filter(a => a.querySelector('.account-name'))
  .map(a => [a.querySelector('.account-name').textContent, a.querySelector('.account-balance').textContent]));

test('closed accounts come after a divider and a "Closed" heading, each tagged with its date', async () => {
  const s = await mixed();
  const root = await page(s);
  assert.equal(root.querySelector('[name=showClosed]').checked, false);
  assert.deepEqual(lists(root), [['Example Beta', 'Example Delta']]);
  assert.equal(pane(root).querySelector('hr'), null);
  const before = balancesShown(root);

  showClosed(root);
  assert.deepEqual(lists(root), [['Example Beta', 'Example Delta'], ['Example Alpha', 'Example Gamma']]);
  assert.equal(pane(root).querySelectorAll('hr').length, 1);
  assert.equal(pane(root).querySelectorAll('h3').at(-1).textContent, 'Closed');
  const [open, closed] = pane(root).querySelectorAll('.account-list');
  assert.equal(open.querySelector('.closed-tag'), null);
  assert.deepEqual(closed.querySelectorAll('.closed-tag').map(t => t.textContent), ['Closed', 'Closed']);
  assert.match(closed.querySelector('a').textContent, /Closed.*2026-03-01/);
  const after = balancesShown(root);
  assert.deepEqual([after['Example Beta'], after['Example Delta']], [before['Example Beta'], before['Example Delta']]);
  assert.match(after['Example Alpha'], /1\.00/);

  showClosed(root, false);
  assert.equal(pane(root).querySelector('hr'), null);
  assert.equal(pane(root).querySelectorAll('h3').some(h => h.textContent === 'Closed'), false);
});

test('no divider without closed accounts; with only closed ones, the open list says so', async () => {
  const s = await setup();
  const only = await s.account('Example Only');
  const root = await page(s);
  showClosed(root);
  assert.equal(pane(root).querySelector('hr'), null);

  await s.close(only);
  const again = await page(s);
  showClosed(again);
  assert.match(pane(again).querySelector('.account-groups').textContent, /^No open accounts\.$/);
  assert.equal(pane(again).querySelectorAll('hr').length, 1);
  assert.deepEqual(lists(again), [['Example Only']]);
});

test('the register heading is tagged while the account is closed', async () => {
  const s = await mixed();
  const root = await page(s, `#a/${s.gamma}`);
  const head = () => root.querySelector('.register-head');
  assert.equal(head().querySelector('.title .closed-tag').textContent, 'Closed');
  click(buttonNamed(head(), 'Reopen'));
  await settle(() => !head().querySelector('.closed-tag'));
  assert.equal(head().querySelector('.closed-tag'), null);
});

test('the edit of a row labels a closed account in its choosers', async () => {
  const s = await setup();
  const from = await s.account('Example From', 1000);
  const to = await s.account('Example To');
  const entry = (await s.ok(R.addEntry, { accountId: from, date: '2026-02-01', amountCents: -100 })).id;
  const move = (await s.ok(R.addTransfer,
    { fromAccountId: from, toAccountId: to, amountCents: 900, date: '2026-02-02' })).id;
  await s.close(from);
  await s.close(to, { override: true, balanceCents: 900 });
  const root = await page(s, `#a/${from}`);
  const labels = select => select.querySelectorAll('option').map(o => o.textContent);
  const edit = async id => {
    click(root.querySelector(`[data-id="${id}"] [data-action=edit]`));
    await settle(() => root.querySelector('form.editing'));
    return root.querySelector('form.editing');
  };
  let form = await edit(entry);
  assert.deepEqual(labels(form.querySelector('[name=accountId]')), ['Example From (closed)']);
  click(buttonNamed(form, 'Cancel'));
  form = await edit(move);
  assert.deepEqual(labels(form.querySelector('[name=otherAccountId]')), ['Example To (closed)']);
});
