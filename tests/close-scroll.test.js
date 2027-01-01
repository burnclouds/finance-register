// "Close anyway" against a balance that moved, the scroll position of each account, and two screen guards: the
// write an edit makes, and the storage notice on the page. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as V from '../app/js/view.js';
import { openDrafts, openFailed } from '../app/js/drafts.js';
import { openFilters } from '../app/js/filters.js';
import { createGateway } from '../app/js/ui/gateway.js';
import { registerScreen } from '../app/js/ui/register.js';
import { closeDialog } from '../app/js/ui/accounts.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

const memoryStorage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
};

async function basics() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const load = async () => (await store.load()).data;
  const account = async (name, openingBalanceCents) => (await ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents, openingDate: '2026-01-01' })).id;
  const checking = await account('Example Checking', 100000);
  const savings = await account('Example Savings', 0);
  const category = async name => (await ok(R.addCategory, { name })).id;
  return { store, ok, load, account, checking, savings, groceries: await category('Groceries'), home: await category('Home') };
}

const dialogNamed = title => document.querySelectorAll('dialog[open]')
  .find(d => d.querySelector('h2').textContent === title) ?? null;

// The screens' surroundings, without start.js: nothing reloads unless a write or a test does it.
async function screen(s, accountId = s.checking) {
  install();
  let data = await s.load();
  const storage = memoryStorage();
  const app = {
    data: () => data,
    accountId: () => accountId,
    drafts: openDrafts({ folder: '/t/', storage }),
    failed: openFailed({ folder: '/t/', storage }),
    filters: openFilters({ folder: '/t/', storage }),
    refresh: () => {},
    reload: async () => { data = await s.load(); app.refresh(); },
  };
  app.gateway = createGateway({
    store: s.store, onData: next => { data = next; app.refresh(); }, onReadOnly: () => {}, onWarnings: () => {},
  });
  return app;
}
const idle = app => settle(() => !app.gateway.busy());

// ---------------------------------------------------------------- closing anyway

test('closing anyway is refused unless the balance is the one that was shown', async () => {
  const s = await basics();
  const request = { id: s.checking, closedDate: '2026-03-01', override: true };
  for (const balanceCents of [undefined, 99999, 0]) {
    const result = await R.run(s.store, R.closeAccount, { ...request, balanceCents }, now());
    assert.equal(result.code, 'balance-changed', String(balanceCents));
    assert.equal(result.balanceCents, 100000);
  }
  assert.equal((await s.load()).accounts.find(a => a.id === s.checking).status === 'closed', false);
  await s.ok(R.closeAccount, { ...request, balanceCents: 100000 });
});

test('"Close anyway" says the balance changed, and closes only on a second press', async () => {
  for (const [spent, shownAfter] of [[-500, /\$995\.00/], [-100000, /\$0\.00/]]) {
    const s = await basics();
    const app = await screen(s);
    closeDialog(app, { id: s.checking, name: 'Example Checking', type: 'checking' });
    await settle(() => dialogNamed('Close Example Checking?'));
    click(buttonNamed(dialogNamed('Close Example Checking?'), 'Close account'));
    await settle(() => dialogNamed('The account still has a balance'));
    const box = dialogNamed('The account still has a balance');
    const radio = box.querySelectorAll('[name=how]').find(r => r.getAttribute('value') === 'anyway');
    radio.checked = true;
    radio.fire('change');
    await s.ok(R.addEntry, { accountId: s.checking, date: '2026-02-01', amountCents: spent });
    const before = (await s.store.exportText()).text;
    click(buttonNamed(box, 'Close account'));
    await idle(app);
    await settle();
    assert.equal((await s.store.exportText()).text, before);
    assert.ok(box.hasAttribute('open'));
    assert.match(box.querySelector('.problem').textContent, /balance changed/i);
    assert.match(box.textContent, shownAfter);
    click(buttonNamed(box, 'Close account'));
    await settle(() => !document.querySelector('dialog[open]'));
    const data = await s.load();
    assert.equal(data.accounts.find(a => a.id === s.checking).status, 'closed');
    assert.equal(V.balances(data).get(s.checking), 100000 + spent);
  }
});

// ---------------------------------------------------------------- what an open edit writes

// The register of one account with the edit of `id` open. The page does not hear of changes made after this.
async function editing(s, accountId, id) {
  const app = await screen(s, accountId);
  const register = registerScreen(app, accountId);
  app.refresh = () => register.refresh();
  document.body.append(register.node);
  app.refresh();
  click(register.node.querySelector(`[data-id="${id}"] [data-action=edit]`));
  await settle(() => register.node.querySelector('form.editing'));
  const form = register.node.querySelector('form.editing');
  const update = async () => {
    click(buttonNamed(form, 'Update'));
    await idle(app);
    await settle();
  };
  return { form, update };
}

test('a new amount in an open edit keeps a transfer charge made elsewhere', async () => {
  const s = await basics();
  const id = (await s.ok(R.addTransfer,
    { fromAccountId: s.checking, toAccountId: s.savings, amountCents: 1000, date: '2026-01-05' })).id;
  const r = await editing(s, s.savings, id);
  await s.ok(R.editTransfer, { id, chargeCents: 100, chargeCategoryId: s.home });
  type(r.form.querySelector('[name=inflow]'), '20');
  await r.update();
  const [held] = (await s.load()).entries;
  assert.equal(held.chargeCents, 100);
  assert.equal(held.chargeCategoryId, s.home);
  // 20.00 arrives, so the charge is on top of it.
  assert.equal(held.amountCents, 2100);
});

test('splits typed over splits changed elsewhere do not replace them', async () => {
  const s = await basics();
  const splits = (a, b) => [{ categoryId: s.groceries, amountCents: a }, { categoryId: s.home, amountCents: b }];
  const id = (await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-01-05', payee: 'Example Store', amountCents: -1000, splits: splits(-700, -300),
  })).id;
  const r = await editing(s, s.checking, id);
  await s.ok(R.editEntry, { id, splits: splits(-500, -500) });
  const boxes = r.form.querySelectorAll('[name=split-amount]');
  type(boxes[0], '6');
  type(boxes[1], '4');
  await r.update();
  assert.deepEqual((await s.load()).entries[0].splits.map(p => p.amountCents), [-500, -500]);
});

// ---------------------------------------------------------------- the whole page

// The app on a store that has a register, with a window that scrolls.
async function page(s, hash = '') {
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = memoryStorage();
  globalThis.sessionStorage = memoryStorage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = {
    location: globalThis.location,
    history: { replaceState() {} },
    scrollY: 0,
    asked: [],
    scrollTo(x, y) {
      env.asked.push(y);
      env.scrollY = y;
    },
  };
  await startApp({ root, store: s.store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  // The user scrolls.
  const scroll = y => {
    env.scrollY = y;
    env.onscroll?.();
  };
  // As a browser does it: the address first, then for `#` the jump to the top, and only then `hashchange`.
  const go = async to => {
    env.location.hash = to;
    if (!to) scroll(0);
    env.onhashchange();
    await settle();
  };
  return { root, env, scroll, go };
}

test('the page says that the browser may discard the data', async () => {
  const s = await basics();
  const p = await page(s);
  const notice = p.root.querySelectorAll('.warnings').find(n => /may discard/.test(n.textContent));
  assert.ok(notice.classList.contains('keeping'));
  assert.equal(notice.hasAttribute('hidden'), false);
});

test('each account comes back where it was scrolled to, with its filter and rows shown', async () => {
  const s = await basics();
  const made = await s.store.change(data => {
    let next = data;
    for (let i = 0; i < 260; i += 1) {
      next = R.addEntry(next,
        { accountId: s.checking, date: '2026-02-01', payee: `Invented ${i}`, amountCents: -100 }, now()).data;
    }
    return next;
  });
  assert.ok(made.ok);
  const p = await page(s);
  const rows = () => p.root.querySelectorAll('.rows [data-id]').length;

  await p.go(`#a/${s.checking}`);
  click(buttonNamed(p.root, 'Show more'));
  type(p.root.querySelector('[name=search]'), 'Invented');
  click(buttonNamed(p.root, 'Show more'));
  assert.equal(rows(), 260);
  p.scroll(4000);

  await p.go('');
  p.scroll(30);
  await p.go(`#a/${s.checking}`);
  assert.equal(p.env.scrollY, 4000);
  assert.equal(rows(), 260);
  assert.equal(p.root.querySelector('[name=search]').value, 'Invented');

  // An account not seen before starts at the top, and does not lose the other's place.
  await p.go(`#a/${s.savings}`);
  assert.equal(p.env.scrollY, 0);
  p.scroll(120);
  await p.go(`#a/${s.checking}`);
  assert.equal(p.env.scrollY, 4000);
  await p.go(`#a/${s.savings}`);
  assert.equal(p.env.scrollY, 120);
});

test('the first account drawn leaves the scroll to the browser', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  assert.deepEqual(p.env.asked, []);
});
