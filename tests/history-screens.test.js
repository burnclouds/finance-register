// The history screen. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { today } from '../app/js/draft.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, press, settle } from './dom-stub.js';
import { money } from '../app/js/wording.js';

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
  return { root, screen, heading, keyed, account, ok, store, env };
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

// A second page on the same store.
async function secondPage(s) {
  const root = document.createElement('div');
  document.body.append(root);
  globalThis.location.hash = '#history';
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store: s.store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const screen = () => root.querySelector('.history');
  const keyed = key => screen().querySelectorAll('[data-key]').find(n => n.getAttribute('data-key') === key);
  return { root, env, screen, keyed };
}

// ---- charts

const marks = s => s.screen().querySelectorAll('.mark');
const said = node => node.getAttribute('aria-label');

test('chart bars say the card figures, skip empty periods, and open by keyboard', async () => {
  const s = await page();
  click(s.keyed(`year:${lastYear}-01-01`));
  const key = `chart:months:spending:${lastYear}-03-01`;
  assert.equal(said(s.keyed(key)), `March ${lastYear}, spending: ${money(2600)}`);
  assert.equal(said(s.keyed(`month:${lastYear}-03-01:spending`)), `Spending, March ${lastYear}: ${money(2600)}`);
  assert.equal(s.keyed(`chart:months:spending:${lastYear}-01-01`), undefined);
  // One tab stop in the chart; the arrows move.
  assert.equal(marks(s).filter(m => m.getAttribute('tabindex') === '0').length, 1);
  s.keyed(key).focus();
  press('ArrowRight');
  assert.equal(document.activeElement.getAttribute('data-key'), `chart:months:income:${lastYear}-03-01`);
  press('Home');
  assert.equal(document.activeElement.getAttribute('data-key'), key);
  for (const enter of ['Enter', ' ']) {
    s.keyed(key).focus();
    press(enter);
    assert.equal(s.heading(), `Spending, March ${lastYear}`);
    assert.match(s.screen().textContent, /2 entries, spending \$26\.00/);
    click(buttonNamed(s.screen(), `‹ ${lastYear}`));
    assert.equal(document.activeElement.getAttribute('data-key'), key);
  }
});

test('a category and a payee are charted by month, net refunds below zero', async () => {
  const s = await page();
  const fuel = await s.ok(R.addCategory, { name: 'Sample Fuel' });
  await s.ok(R.addEntry,
    { accountId: s.account, date: `${lastYear}-05-02`, amountCents: 700, categoryId: fuel, payee: 'Sample Pump' });
  await s.ok(R.addEntry,
    { accountId: s.account, date: `${lastYear}-06-02`, amountCents: -900, categoryId: fuel, payee: 'Sample Pump' });
  // Added behind the page's back: a fresh one reads it.
  const root = document.createElement('div');
  document.body.append(root);
  await startApp({ root, store: s.store, env: { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} },
    folder: '/t/', save: () => {} }).started;
  await settle();
  const keyed = key => root.querySelectorAll('[data-key]').find(n => n.getAttribute('data-key') === key);
  click(keyed(`year:${lastYear}-01-01`));
  click(keyed(`category:spending:${fuel}`));
  assert.match(root.querySelector('.history').textContent, new RegExp(`Sample Fuel by month, ${lastYear}`));
  const may = keyed(`chart:month:${lastYear}-05`);
  assert.equal(said(may), `May ${lastYear}, Sample Fuel: ${money(-700)}`);
  const top = key => Number(keyed(key).querySelector('.bar').getAttribute('y'));
  assert.ok(top(`chart:month:${lastYear}-05`) > top(`chart:month:${lastYear}-06`));
  assert.equal(keyed(`chart:month:${lastYear}-07`), undefined);
  click(may);
  assert.equal(root.querySelector('.history h2').textContent, `Spending: Sample Fuel, May ${lastYear}`);
});

// A fresh page over the same data, for what was added behind the first one's back.
async function again(s) {
  const root = document.createElement('div');
  document.body.append(root);
  globalThis.location.hash = '#history';
  await startApp({ root, store: s.store, env: { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} },
    folder: '/t/', save: () => {} }).started;
  await settle();
  const keyed = key => root.querySelectorAll('[data-key]').find(n => n.getAttribute('data-key') === key);
  return { root, keyed, heading: () => root.querySelector('.history h2').textContent };
}

test('this year against last has a list, and trends say when there is not enough', async () => {
  const first = await page();
  // On 1 January too there is something to draw.
  await first.ok(R.addEntry, { accountId: first.account, date: `${lastYear}-01-01`, amountCents: -300 });
  const s = await again(first);
  const screen = s.root.querySelector('.history');
  const last = screen.querySelectorAll('.mark').filter(m => m.getAttribute('data-key').startsWith('chart:ytd:1:')).at(-1);
  const key = last.getAttribute('data-key').replace('chart:', 'list:');
  const to = key.split(':').at(-1);
  assert.ok(said(last).startsWith(`${lastYear}-01-01 to ${to}, spending: $`));
  assert.match(screen.textContent, /Not enough yet: this needs 12 complete months/);
  assert.match(screen.textContent, /No complete year yet to average/);
  assert.equal(s.keyed(key).textContent, said(last));
  click(s.keyed(key));
  assert.equal(s.heading(), `Spending, ${lastYear}-01-01 to ${to}`);
});

test('unfinished periods and part weeks are marked', async () => {
  const first = await page();
  await first.ok(R.addEntry, { accountId: first.account, date: today(), amountCents: -100 });
  const s = await again(first);
  assert.match(said(s.keyed(`chart:years:spending:${thisYear}-01-01`)), /\(so far\)/);
  click(s.keyed(`year:${thisYear}-01-01`));
  const month = today().slice(0, 7);
  assert.match(said(s.keyed(`chart:months:spending:${month}-01`)), /\(so far\)/);
  click(buttonNamed(s.root, '‹ History'));
  // 1 March is cut from its week unless it is a Sunday.
  click(s.keyed(`year:${lastYear}-01-01`));
  click(s.keyed(`month:${lastYear}-03-01`));
  // The entries of 10 and 11 March are in a whole week.
  assert.equal(s.root.querySelectorAll('.mark').filter(m => said(m).includes('(part week)')).length, 0);
  await first.ok(R.addEntry, { accountId: first.account, date: `${lastYear}-03-31`, amountCents: -100 });
  const t = await again(first);
  click(t.keyed(`year:${lastYear}-01-01`));
  click(t.keyed(`month:${lastYear}-03-01`));
  const end = new Date(`${lastYear}-03-31T00:00:00Z`).getUTCDay();
  const marked = t.root.querySelectorAll('.mark').filter(m => said(m).includes('(part week)')).length;
  assert.equal(marked, end === 6 ? 0 : 2);
});

test('a category from a week across two months is charted over its year', async () => {
  const first = await page();
  const fuel = await first.ok(R.addCategory, { name: 'Sample Fuel' });
  // The week (from Sunday) that runs over the first month end it can, April on.
  let start = '';
  for (let month = 4; !start; month += 1) {
    const end = new Date(Date.UTC(Number(lastYear), month, 0));
    if (end.getUTCDay() === 6) continue;
    end.setUTCDate(end.getUTCDate() - end.getUTCDay());
    start = end.toISOString().slice(0, 10);
  }
  await first.ok(R.addEntry, { accountId: first.account, date: start, amountCents: -900, categoryId: fuel });
  const s = await again(first);
  click(s.keyed(`year:${lastYear}-01-01`));
  click(s.keyed(`week:${start}`));
  click(s.keyed(`category:spending:${fuel}`));
  assert.match(s.root.querySelector('.history').textContent, new RegExp(`Sample Fuel by month, ${lastYear}`));
});

test('rolling and typical points open their entries once there is enough', async () => {
  const s = await page();
  const before = Number(thisYear) - 2;
  for (let year = before - 1; year <= before + 1; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      await s.ok(R.addEntry, { accountId: s.account, date: `${year}-${String(month).padStart(2, '0')}-01`,
        amountCents: -100, payee: 'Sample Rent' });
    }
  }
  const root = document.createElement('div');
  document.body.append(root);
  await startApp({ root, store: s.store, env: { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} },
    folder: '/t/', save: () => {} }).started;
  await settle();
  const keyed = key => root.querySelectorAll('[data-key]').find(n => n.getAttribute('data-key') === key);
  const heading = () => root.querySelector('.history h2').textContent;
  click(keyed(`chart:rolling:0:${before}-12-31`));
  assert.equal(heading(), `Spending, 12 months to Dec ${before}`);
  assert.match(root.querySelector('.history').textContent, /12 entries, spending \$12\.00/);
  click(buttonNamed(root, '‹ History'));
  click(keyed('chart:typical:03'));
  assert.equal(heading(), 'Typical March');
  assert.ok(keyed(`typical:${before}:spending`));
});

test('the Edit of a transfer charge opens the account that paid it', async () => {
  const s = await page();
  const fees = await s.ok(R.addCategory, { name: 'Sample Interest' });
  const loan = await s.ok(R.addAccount,
    { name: 'Example Loan', type: 'loan', openingBalanceCents: -100000, openingDate: '2020-01-01' });
  await s.ok(R.addTransfer, { fromAccountId: s.account, toAccountId: loan, date: `${lastYear}-05-01`,
    amountCents: 40000, chargeCents: 5000, chargeCategoryId: fees });
  // Added behind the page's back: a fresh one reads it.
  const t = await secondPage(s);
  click(t.keyed(`year:${lastYear}-01-01`));
  click(t.keyed('payee:spending:\u0000charges'));
  click(buttonNamed(t.screen(), 'Edit'));
  await settle(() => t.root.querySelector('.row.editing'));
  assert.equal(globalThis.location.hash, `#a/${s.account}`);
});

test('a week across New Year charts both of its years', async () => {
  const s = await page();
  const fuel = await s.ok(R.addCategory, { name: 'Sample Fuel' });
  for (const [date, amountCents] of [['2025-06-10', -700], ['2025-12-30', -1000], ['2026-01-02', -5000]]) {
    await s.ok(R.addEntry, { accountId: s.account, date, amountCents, categoryId: fuel, payee: 'Sample Pump' });
  }
  const t = await secondPage(s);
  click(t.keyed('year:2025-01-01'));
  click(t.keyed('week:2025-12-28'));
  click(t.keyed(`category:spending:${fuel}`));
  assert.equal(said(t.keyed('chart:month:2026-01')), `January 2026, Sample Fuel: ${money(5000)}`);
  assert.ok(t.keyed('chart:month:2025-12'));
  assert.ok(t.keyed('chart:month:2025-06'));
});

test('browser Back from Edit returns the focus to that Edit button', async () => {
  const s = await page();
  click(s.keyed(`year:${lastYear}-01-01`));
  click(s.keyed('payee:spending:sample market'));
  const edit = () => buttonNamed(s.screen(), 'Edit');
  const key = edit().getAttribute('data-key');
  click(edit());
  await settle(() => s.root.querySelector('.row.editing'));
  globalThis.location.hash = '#history';
  s.env.onhashchange();
  assert.equal(document.activeElement.getAttribute('data-key'), key);
  // Another visit, from a control elsewhere, leaves the focus there.
  globalThis.location.hash = `#a/${s.account}`;
  s.env.onhashchange();
  const elsewhere = buttonNamed(s.root, 'History');
  elsewhere.focus();
  globalThis.location.hash = '#history';
  s.env.onhashchange();
  assert.equal(document.activeElement, elsewhere);
});
