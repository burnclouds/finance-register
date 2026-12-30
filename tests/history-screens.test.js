// The history screen. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { today } from '../app/js/draft.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const thisYear = today().slice(0, 4);
const lastYear = String(Number(thisYear) - 1);

async function page({ empty = false } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  await store.create(S.createRegister({ fileId: 'file-1' }));
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result.id;
  };
  const account = await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2020-01-01' });
  if (!empty) {
    const food = await ok(R.addCategory, { name: 'Sample Food' });
    await ok(R.addEntry,
      { accountId: account, date: `${lastYear}-03-10`, amountCents: -2500, categoryId: food, payee: 'Sample Market' });
    await ok(R.addEntry, { accountId: account, date: `${lastYear}-03-11`, amountCents: -100, payee: 'Sample Kiosk' });
  }
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash: '#history', pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const screen = () => root.querySelector('.history');
  const heading = () => screen().querySelector('h2').textContent;
  const keyed = key => screen().querySelectorAll('[data-key]').find(n => n.getAttribute('data-key') === key);
  return { root, screen, heading, keyed, account, ok, store };
}

test('with no entries it says so and shows no zeros', async () => {
  const s = await page({ empty: true });
  assert.match(s.screen().textContent, /Nothing to show yet/);
  assert.doesNotMatch(s.screen().textContent, /\$0/);
  assert.ok(buttonNamed(s.root, 'History'));
});

test('years, a year, a month and its entries, and back again', async () => {
  const s = await page();
  assert.equal(s.heading(), 'History');
  assert.match(s.screen().textContent, /This year to date/);
  click(s.keyed(`year:${lastYear}-01-01`));
  assert.equal(s.heading(), lastYear);
  // A month with nothing in it is blank.
  const january = s.screen().querySelectorAll('.budget-row').find(n => n.textContent.startsWith('January'));
  assert.match(january.textContent, /No entries.*Spending—Income—Net—/);
  click(s.keyed(`month:${lastYear}-03-01`));
  assert.equal(s.heading(), `March ${lastYear}`);
  click(s.keyed('total:spending'));
  assert.equal(s.heading(), `Spending, March ${lastYear}`);
  assert.match(s.screen().textContent, /2 entries, spending \$26\.00/);
  assert.doesNotMatch(s.screen().textContent, /Part of/);
  click(buttonNamed(s.screen(), `‹ March ${lastYear}`));
  assert.equal(document.activeElement.getAttribute('data-key'), 'total:spending');
  click(buttonNamed(s.screen(), `‹ ${lastYear}`));
  click(buttonNamed(s.screen(), '‹ History'));
  assert.equal(s.heading(), 'History');
});

test('a payee opens its entries, and Edit opens the register on that entry', async () => {
  const s = await page();
  click(s.keyed(`year:${lastYear}-01-01`));
  click(s.keyed('payee:spending:sample market'));
  assert.equal(s.heading(), `Spending: Sample Market, ${lastYear}`);
  assert.equal(s.screen().querySelectorAll('.budget-row').length, 1);
  click(buttonNamed(s.screen(), 'Edit'));
  await settle(() => s.root.querySelector('.row.editing'));
  assert.equal(globalThis.location.hash, `#a/${s.account}`);
  assert.equal(s.root.querySelector('.row.editing').querySelector('[name=payee]').value, 'Sample Market');
});

test('a split entry shows the part counted and the whole', async () => {
  const s = await page();
  const fuel = await s.ok(R.addCategory, { name: 'Sample Fuel' });
  const fees = await s.ok(R.addCategory, { name: 'Sample Fees' });
  await s.ok(R.addEntry, { accountId: s.account, date: `${lastYear}-04-01`, amountCents: -3000, payee: 'Sample Depot',
    splits: [{ categoryId: fuel, amountCents: -2000 }, { categoryId: fees, amountCents: -1000 }] });
  globalThis.location.hash = '#a/' + s.account;
  // Added behind the page's back: a fresh one reads it.
  const root = document.createElement('div');
  document.body.append(root);
  globalThis.location.hash = '#history';
  await startApp({ root, store: s.store, env: { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} },
    folder: '/t/', save: () => {} }).started;
  await settle();
  const keyed = key => root.querySelectorAll('[data-key]').find(n => n.getAttribute('data-key') === key);
  click(keyed(`year:${lastYear}-01-01`));
  click(keyed(`category:spending:${fuel}`));
  assert.match(root.querySelector('.history').textContent, /Sample Depot\$20\.00.*Part of an entry of \$30\.00/);
});
