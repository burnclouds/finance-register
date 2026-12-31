// The budget chart, the CSV buttons and printing, on the screens. Invented data only.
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
const thisYear = thisMonth.slice(0, 4);

async function page({ hash = '#budget', many = 0 } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  await store.create(S.createRegister({ fileId: 'file-1' }));
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result.id;
  };
  const account = await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2020-01-01' });
  const food = await ok(R.addCategory, { name: 'Sample Food' });
  const snacks = await ok(R.addCategory, { name: 'Snacks', parentId: food });
  await ok(R.addEntry, { accountId: account, date: `${thisMonth}-01`, amountCents: -2500, categoryId: food, payee: 'Sample Market' });
  await ok(R.addEntry, { accountId: account, date: `${thisMonth}-01`, amountCents: -300, categoryId: snacks, payee: 'Sample Kiosk' });
  await ok(R.setMonthBudget, { categoryId: food, month: thisMonth, cents: 4000 });
  if (many) {
    const data = (await store.load()).data;
    const one = data.entries[0];
    for (let i = 0; i < many; i += 1) data.entries.push({ ...one, id: `many-${i}`, payee: `Payee ${i}` });
    assert.ok((await store.change(() => data)).ok);
  }
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash: hash === '#account' ? `#a/${account}` : hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const saved = [];
  const printed = [];
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  env.print = () => {
    env.onbeforeprint?.();
    printed.push(document.body.querySelector('.print-sheet'));
  };
  await startApp({ root, store, env, folder: '/t/', save: (...args) => saved.push(args) }).started;
  await settle();
  const screen = name => root.querySelector(`.${name}`);
  const keyed = key => root.querySelectorAll('[data-key]').find(n => n.getAttribute('data-key') === key);
  return { root, env, saved, printed, screen, keyed, account, food, snacks, store, ok };
}

const cells = row => row.children.map(c => c.textContent);
const bodyRows = node => node.querySelectorAll('tbody tr').map(cells);
const dialogBox = () => document.querySelector('dialog');
const press = async (root, label) => {
  click(buttonNamed(root, label));
  await settle();
};

test('a budget line opens its year as a chart and a table, and a month opens its entries', async () => {
  const s = await page();
  click(s.keyed(`chart:${s.food}`));
  const budget = s.screen('budget');
  assert.match(budget.querySelector('.month-nav h2').textContent, new RegExp(thisYear));
  assert.ok(budget.querySelector('svg.chart'));
  const month = Number(thisMonth.slice(5)) - 1;
  assert.deepEqual(bodyRows(budget)[month].slice(1), ['$40.00', '$25.00', '$15.00']);
  assert.equal(bodyRows(budget).length, 12);
  click(s.keyed(`month:${thisMonth}`));
  assert.match(budget.textContent, /Sample Market/);
  assert.doesNotMatch(budget.textContent, /Sample Kiosk/);
  assert.match(budget.textContent, /spent \$25\.00/);
  await press(budget, '‹ Year chart');
  assert.ok(budget.querySelector('svg.chart'));
  await press(budget, '‹ Budget');
  assert.ok(budget.querySelector('.budget-row'));
  assert.equal(document.activeElement.getAttribute('data-key'), `chart:${s.food}`);
});

test('a parent opens its total too, with the entries of all under it, and the year can be changed', async () => {
  const s = await page();
  click(s.keyed(`chart-total:${s.food}`));
  const budget = s.screen('budget');
  const month = Number(thisMonth.slice(5)) - 1;
  assert.equal(bodyRows(budget)[month][2], '$28.00');
  click(s.keyed(`month:${thisMonth}`));
  assert.match(budget.textContent, /Sample Kiosk/);
  await press(budget, '‹ Year chart');
  await press(budget, '‹ Previous');
  assert.equal(budget.querySelector('.month-nav h2').textContent, String(Number(thisYear) - 1));
  assert.equal(bodyRows(budget)[month][2], '$0.00');
});

test('the register exports this account or all, with the filters, and changes no save state', async () => {
  const s = await page({ hash: '#account' });
  type(s.screen('register').querySelector('[name=search]'), 'kiosk');
  const before = s.root.querySelector('.savebar').textContent;
  await press(s.screen('register'), 'Export CSV');
  assert.match(dialogBox().textContent, /kiosk/);
  click(buttonNamed(dialogBox(), 'Download'));
  await settle(() => !dialogBox());
  const [text, name, kind] = s.saved[0];
  assert.match(name, /^register-.*\.csv$/);
  assert.match(kind, /^text\/csv/);
  assert.equal(text.split('\r\n').length, 3);
  assert.match(text, /Sample Kiosk/);
  assert.equal(s.root.querySelector('.savebar').textContent, before);
});

test('printing the register has every row that passes, with what and which in the title, and is taken down after', async () => {
  const s = await page({ hash: '#account', many: 250 });
  assert.equal(s.screen('register').querySelectorAll('.rows .row').length, 200);
  await press(s.screen('register'), 'Print');
  const [sheet] = s.printed;
  assert.equal(sheet.querySelector('h1').textContent, 'Example Checking: register');
  assert.match(sheet.textContent, /All dates/);
  assert.match(sheet.textContent, /No search or filters/);
  assert.equal(bodyRows(sheet).length, 252);
  assert.ok(sheet.querySelector('thead'));
  assert.equal(sheet.querySelectorAll('button').length, 0);
  assert.ok(document.body.classList.contains('has-print'));
  assert.equal(document.body.querySelectorAll('.print-sheet').length, 1);
  s.env.onafterprint();
  assert.equal(document.body.querySelector('.print-sheet'), null);
  assert.ok(!document.body.classList.contains('has-print'));
  // With a window open, the browser's Print is left to the page: the window is what is being looked at.
  const open = document.createElement('dialog');
  open.setAttribute('open', '');
  document.body.append(open);
  s.env.onbeforeprint();
  assert.equal(document.body.querySelector('.print-sheet'), null);
  open.remove();
  // The browser's own Print command gets the same sheet.
  type(s.screen('register').querySelector('[name=search]'), 'kiosk');
  s.env.onbeforeprint();
  assert.equal(bodyRows(document.body.querySelector('.print-sheet')).length, 1);
  assert.match(document.body.querySelector('.print-sheet').textContent, /Search “kiosk”/);
});

test('budget month, budget year and the chart print as tables', async () => {
  const s = await page();
  const budget = s.screen('budget');
  await press(budget, 'Print');
  assert.match(s.printed[0].querySelector('h1').textContent, /^Budget, /);
  assert.match(s.printed[0].textContent, /Sample Food with subcategories/);
  s.env.onafterprint();
  await press(budget, 'Year review');
  await press(budget, 'Print');
  assert.equal(s.printed[1].querySelector('h1').textContent, `Budget year ${budget.querySelector('.month-nav h2').textContent}`);
  s.env.onafterprint();
  await press(budget, 'Export year (CSV)');
  await press(budget, 'Export by month (CSV)');
  assert.match(s.saved[0][1], /^budget-year-\d{4}\.csv$/);
  assert.match(s.saved[1][1], /^category-by-month-\d{4}\.csv$/);
  await press(budget, 'Back to months');
  click(s.keyed(`chart:${s.food}`));
  await press(budget, 'Print');
  assert.equal(bodyRows(s.printed[2]).length, 12);
});

test('history prints a year with every payee and exports it by month', async () => {
  const s = await page({ hash: '#history', many: 12 });
  const history = s.screen('history');
  await press(history, 'Print');
  assert.equal(s.printed[0].querySelector('h1').textContent, 'History: all years');
  s.env.onafterprint();
  click(s.keyed(`year:${thisYear}-01-01`));
  await press(history, 'Print');
  assert.match(s.printed[1].querySelector('h1').textContent, new RegExp(`History: ${thisYear}`));
  assert.match(s.printed[1].textContent, /Payee 11/);
  s.env.onafterprint();
  await press(history, 'Export CSV');
  assert.equal(s.saved[0][1], `category-by-month-${thisYear}.csv`);
});
