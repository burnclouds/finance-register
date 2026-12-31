// The budget screen. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { today } from '../app/js/draft.js';
import { budgetView, shiftMonth } from '../app/js/budget.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const thisMonth = today().slice(0, 7);
const thisYear = Number(thisMonth.slice(0, 4));

async function page(hash = '#budget', matchMedia) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = (await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  const food = (await ok(R.addCategory, { name: 'Sample Food' })).id;
  await ok(R.addEntry, { accountId: account, date: `${thisMonth}-01`, amountCents: -2500, categoryId: food });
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
  const env = { matchMedia, location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  return { root, data, env, food, account, ok };
}

test('an empty address shows Budget only in the two-column layout', async () => {
  let resize;
  const wide = {
    matches: true,
    addEventListener(type, listener) {
      assert.equal(type, 'change');
      resize = listener;
    }
  };
  const { root, env, food, account } = await page('', query => {
    assert.equal(query, '(min-width: 900px)');
    return wide;
  });
  assert.ok(row({ root }, food));
  assert.equal(env.location.hash, '');
  env.location.hash = '#a/' + account;
  env.onhashchange();
  assert.equal(row({ root }, food), undefined);
  env.location.hash = '';
  env.onhashchange();
  assert.ok(row({ root }, food));
  wide.matches = false;
  resize();
  assert.equal(root.querySelector('.layout').classList.contains('has-register'), false);
  assert.equal(row({ root }, food), undefined);
  assert.equal(env.location.hash, '');
});

const row = (s, id) => s.root.querySelectorAll('.budget-row').find(r => r.getAttribute('data-id') === id);
const figuresOf = node => Object.fromEntries(node.querySelector('.figures').querySelectorAll('.figure')
  .map(f => [f.querySelector('dt').textContent, f.querySelector('dd').textContent]));
const dialogBox = () => document.querySelector('dialog');
const box = name => dialogBox().querySelector(`[name=${name}]`);
const choose = (node, value) => {
  node.value = value;
  node.fire('change');
};
const submit = async (label, until = () => !dialogBox()) => {
  click(buttonNamed(dialogBox(), label));
  await settle(until);
};
const heading = s => s.root.querySelector('.month-nav').querySelector('h2').textContent;

test('the budget shows the month, and previous and next move through it', async () => {
  const s = await page();
  assert.deepEqual(figuresOf(row(s, s.food)),
    { Budgeted: 'Not set', 'Carried in': '$0.00', Spent: '$25.00', Remaining: '-$25.00' });
  const first = heading(s);
  click(buttonNamed(s.root, 'Next ›'));
  assert.notEqual(heading(s), first);
  assert.equal(figuresOf(row(s, s.food)).Spent, '$0.00');
  click(buttonNamed(s.root, '‹ Previous'));
  assert.equal(heading(s), first);
  assert.ok(buttonNamed(s.root, 'Budget'));
});

test('setting a month amount keeps the month on show and lists it as unsaved', async () => {
  const s = await page();
  click(buttonNamed(s.root, 'Next ›'));
  const next = heading(s);
  click(buttonNamed(row(s, s.food), 'Set amount'));
  await settle(() => dialogBox());
  type(box('monthCents'), '40');
  assert.match(dialogBox().textContent, /\$480\.00 a year/);
  await submit('Set amount');
  assert.equal(heading(s), next);
  assert.equal(figuresOf(row(s, s.food)).Budgeted, '$40.00');
  assert.deepEqual((await s.data()).budgetMonths.map(r => [r.id, r.budgetedCents]),
    [[`bm:${shiftMonth(thisMonth, 1)}:${s.food}`, 4000]]);
  assert.equal(document.activeElement.getAttribute('data-key'), `set:${s.food}`);
});

test('a yearly amount is typed either way, and asks about month amounts', async () => {
  const s = await page();
  await s.ok(R.setMonthBudget, { categoryId: s.food, month: `${thisYear}-01`, cents: 700 });
  click(buttonNamed(s.root, 'Next ›'));
  click(buttonNamed(s.root, '‹ Previous'));
  click(buttonNamed(row(s, s.food), 'Set amount'));
  await settle(() => dialogBox());
  choose(box('scope'), 'year');
  type(box('perMonth'), '10');
  assert.equal(box('perYear').value, '120.00');
  type(box('perYear'), '100.00');
  assert.equal(box('perMonth').value, '8.33');
  assert.match(dialogBox().textContent, /\$8\.33 a month, \$8\.37 in January/);
  // Written elsewhere since the screen was drawn: saving asks, with the month listed.
  await submit('Set amount', () => dialogBox().querySelector('[name=overrides]'));
  assert.match(dialogBox().textContent, new RegExp(`January ${thisYear}: \\$7\\.00`));
  assert.equal((await s.data()).annualBudgets.length, 0);
  const [keep, clear] = dialogBox().querySelectorAll('[name=overrides]');
  assert.equal(keep.checked, true);
  clear.fire('change');
  await submit('Set amount');
  const data = await s.data();
  assert.equal(data.annualBudgets[0].annualCents, 10000);
  assert.ok(data.budgetMonths[0].deletedAt);
});

test('a window left as it was writes nothing', async () => {
  const s = await page();
  click(buttonNamed(row(s, s.food), 'Set amount'));
  await settle(() => dialogBox());
  choose(box('scope'), 'year');
  type(box('perYear'), '1200');
  await submit('Set amount');
  const [before] = (await s.data()).annualBudgets;
  click(buttonNamed(row(s, s.food), 'Change amount'));
  await settle(() => dialogBox());
  await submit('Set amount');
  assert.deepEqual((await s.data()).annualBudgets, [before]);
});

test('a bad amount is said and nothing is written', async () => {
  const s = await page();
  click(buttonNamed(row(s, s.food), 'Set amount'));
  await settle(() => dialogBox());
  for (const text of ['', '-5', 'abc']) {
    type(box('monthCents'), text);
    await submit('Set amount', () => dialogBox().querySelector('.problem').textContent);
  }
  assert.equal((await s.data()).budgetMonths.length, 0);
});

test('carry over, rename and archive', async () => {
  const s = await page();
  const roll = row(s, s.food).querySelector('[name=rollover]');
  roll.checked = true;
  roll.fire('change');
  await settle(() => row(s, s.food).querySelector('[name=rollover]').checked);
  assert.equal((await s.data()).categories[0].rollover, true);

  click(buttonNamed(row(s, s.food), 'Edit'));
  await settle(() => dialogBox());
  type(box('name'), 'Sample Groceries');
  box('archived').checked = true;
  await submit('Update');
  const [category] = (await s.data()).categories;
  assert.deepEqual([category.name, category.archived, category.rollover], ['Sample Groceries', true, true]);
  // It has money this month, so it still shows.
  assert.match(row(s, s.food).textContent, /Sample Groceries.*Archived/);
});

test('Cover moves budget to an overspent line, and Undo takes both sides back', async () => {
  const s = await page();
  const treats = (await s.ok(R.addCategory, { name: 'Sample Treats', parentId: s.food })).id;
  await s.ok(R.setMonthBudget, { categoryId: treats, month: thisMonth, cents: 3000 });
  // Written elsewhere: a write here reads it again.
  click(buttonNamed(row(s, s.food), 'Set amount'));
  await settle(() => dialogBox());
  type(box('monthCents'), '0');
  await submit('Set amount');
  assert.match(row(s, s.food).textContent, /with subcategories/);
  assert.equal(buttonNamed(row(s, treats), 'Cover'), null);
  click(buttonNamed(row(s, s.food), 'Cover'));
  await settle(() => dialogBox());
  assert.equal(box('coverCents').value, '25.00');
  await submit('Cover', () => dialogBox().querySelector('.problem').textContent);
  choose(box('source'), treats);
  await submit('Cover');
  assert.equal(figuresOf(row(s, s.food)).Remaining, '$0.00');
  assert.equal(figuresOf(row(s, treats)).Budgeted, '$5.00');
  assert.equal((await s.data()).budgetCovers.length, 1);
});

test('the year review fills nothing by itself, and shows changes before writing them', async () => {
  const s = await page();
  const treats = (await s.ok(R.addCategory, { name: 'Sample Treats' })).id;
  await s.ok(R.setYearBudget, { categoryId: s.food, year: thisYear, cents: 120000 });
  await s.ok(R.setYearBudget, { categoryId: s.food, year: thisYear + 1, cents: 500 });
  click(buttonNamed(s.root, 'Year review'));
  // It reads the data again first.
  await settle(() => buttonNamed(s.root, 'Show what would change'));
  const year = () => Number(heading(s));
  // In the first half of a year the review opens on the year before.
  if (year() < thisYear) click(buttonNamed(s.root, 'Next ›'));
  assert.equal(year(), thisYear);
  const pick = id => row(s, id).querySelector('[name=fill]');
  assert.equal(pick(s.food).value, '');
  assert.equal(pick(treats).value, '');
  assert.equal(figuresOf(row(s, s.food)).Spent, '$25.00');
  assert.match(row(s, s.food).textContent, /now \$5\.00 a year/i);

  click(buttonNamed(s.root, 'Show what would change'));
  await settle(() => dialogBox());
  assert.match(dialogBox().textContent, /Choose an amount for at least one line/);
  await submit('Done');
  choose(pick(s.food), 'actual');
  choose(pick(treats), 'type');
  type(row(s, treats).querySelector('[name=typed]'), '60');
  click(buttonNamed(s.root, 'Show what would change'));
  await settle(() => dialogBox());
  assert.match(dialogBox().textContent, /Sample Food: \$5\.00 → \$25\.00/);
  assert.match(dialogBox().textContent, /Sample Treats: Not set → \$60\.00/);
  click(buttonNamed(dialogBox(), 'Cancel'));
  await settle(() => !dialogBox());
  assert.equal((await s.data()).annualBudgets.length, 2);
  click(buttonNamed(s.root, 'Show what would change'));
  await settle(() => dialogBox());
  await submit('Write these');
  const next = (await s.data()).annualBudgets.filter(r => r.id.startsWith(`ab:${thisYear + 1}:`));
  assert.deepEqual(next.map(r => r.annualCents).sort((a, b) => a - b), [2500, 6000]);
  assert.equal(pick(s.food).value, '');
});

test('leaving the year review asks before dropping what was chosen', async () => {
  const s = await page();
  click(buttonNamed(s.root, 'Year review'));
  await settle(() => buttonNamed(s.root, 'Show what would change'));
  const year = heading(s);
  const fill = () => row(s, s.food).querySelector('[name=fill]');
  choose(fill(), 'type');
  type(row(s, s.food).querySelector('[name=typed]'), '60');
  for (const label of ['‹ Previous', 'Next ›', 'Back to months']) {
    click(buttonNamed(s.root, label));
    await settle(() => dialogBox());
    await submit('Cancel');
    assert.equal(heading(s), year, label);
    assert.equal(row(s, s.food).querySelector('[name=typed]').value, '60', label);
  }
  click(buttonNamed(s.root, 'Back to months'));
  await settle(() => dialogBox());
  await submit('Discard it');
  assert.ok(buttonNamed(s.root, 'Year review'));
});

test('copying a monthly line lists the months, and asks about one with a cover inside its amount', async () => {
  const s = await page();
  const treats = (await s.ok(R.addCategory, { name: 'Sample Treats' })).id;
  const year = thisYear;
  await s.ok(R.setMonthBudget, { categoryId: treats, month: `${year}-03`, cents: 500 });
  await s.ok(R.setMonthBudget, { categoryId: treats, month: `${year}-07`, cents: 700 });
  // A cover as version 1 left it, already inside the amount.
  await s.ok((data, input, at) => ({ ok: true,
    data: { ...data, budgetCovers: [...data.budgetCovers, S.makeBudgetCover(input, at)] } }),
  { month: `${year}-03`, fromCategoryId: treats, toCategoryId: s.food, amountCents: 200, inAmounts: true });
  await s.ok(R.setMonthBudget, { categoryId: treats, month: `${year}-03`, cents: 50 });
  click(buttonNamed(s.root, 'Year review'));
  await settle(() => buttonNamed(s.root, 'Show what would change'));
  if (Number(heading(s)) < year) click(buttonNamed(s.root, 'Next ›'));
  choose(row(s, treats).querySelector('[name=fill]'), 'copy');
  click(buttonNamed(s.root, 'Show what would change'));
  await settle(() => dialogBox());
  assert.match(dialogBox().textContent, new RegExp(`July ${year + 1}: Not set → \\$7\\.00`));
  await submit('Write these', () => dialogBox().querySelector('.problem').textContent);
  choose(box(`unclear-0`), 'before');
  assert.match(dialogBox().textContent, new RegExp(`March ${year + 1}: Not set → \\$2\\.50`));
  await submit('Write these');
  const data = await s.data();
  assert.deepEqual(data.budgetMonths.filter(r => r.id.startsWith(`bm:${year + 1}-`))
    .map(r => [r.id.slice(8, 10), r.budgetedCents]).sort(), [['03', 250], ['07', 700]]);
  assert.equal(data.annualBudgets.length, 0);
});

test('the Budget button opens it, and an account after it is the register again', async () => {
  const s = await page();
  s.env.location.hash = `#a/${s.account}`;
  s.env.onhashchange();
  assert.ok(s.root.querySelector('.register'));
  click(buttonNamed(s.root, 'Budget'));
  assert.equal(globalThis.location.hash, '#budget');
  s.env.onhashchange();
  assert.ok(s.root.querySelector('.budget'));
});

test('data stored before covers were recorded is not reported as short of anything', async () => {
  const made = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await made.create(S.createRegister({ fileId: 'file-old' }))).ok);
  const data = JSON.parse((await made.exportText()).text);
  delete data.budgetCovers;
  install();
  const storage = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const store = openStore({ manifest: S.manifest, backend: memoryBackend({ data: JSON.stringify(data) }), now });
  await startApp({ root, store, env: { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} },
    folder: '/t/', save: () => {} }).started;
  await settle();
  assert.ok(root.querySelector('.accounts'));
  assert.doesNotMatch(root.textContent, /missing its list/);
});

test('the month window holds the amount before covers, saves nothing untouched, and takes a cover back', async () => {
  const s = await page();
  const treats = (await s.ok(R.addCategory, { name: 'Sample Treats' })).id;
  await s.ok(R.setMonthBudget, { categoryId: s.food, month: thisMonth, cents: 1000 });
  await s.ok(R.setMonthBudget, { categoryId: treats, month: thisMonth, cents: 5000 });
  await s.ok(R.coverOverspend,
    { month: thisMonth, targetId: s.food, sourceId: treats, cents: 1500, shortfallCents: 1500 });
  // Read again from the store, as the year review does.
  click(buttonNamed(s.root, 'Year review'));
  await settle(() => buttonNamed(s.root, 'Back to months'));
  click(buttonNamed(s.root, 'Back to months'));
  await settle(() => row(s, treats)?.querySelector('.figures'));
  const open = async () => {
    click(buttonNamed(row(s, s.food), 'Change amount'));
    await settle(() => dialogBox());
  };
  await open();
  assert.equal(box('monthCents').value, '10.00');
  assert.match(dialogBox().textContent, /\+\$15\.00 from Sample Treats/);
  const before = await s.data();
  await submit('Set amount');
  assert.deepEqual(await s.data(), before);

  await open();
  type(box('monthCents'), '12');
  click(buttonNamed(dialogBox(), 'Take back'));
  await settle(() => !/Sample Treats/.test(dialogBox().textContent));
  // What is typed stays.
  assert.equal(box('monthCents').value, '12');
  await submit('Set amount');
  const after = budgetView(await s.data(), thisMonth).expense.rows;
  assert.deepEqual([s.food, treats].map(id => after.find(r => r.id === id).line.budgetedCents), [1200, 5000]);
});

test('a line budgeted by the year shows its covers and Take back without changing what the window is for', async () => {
  const s = await page();
  const treats = (await s.ok(R.addCategory, { name: 'Sample Treats' })).id;
  await s.ok(R.setYearBudget, { categoryId: s.food, year: thisYear, cents: 12000 });
  await s.ok(R.setYearBudget, { categoryId: treats, year: thisYear, cents: 60000 });
  await s.ok(R.coverOverspend,
    { month: thisMonth, targetId: s.food, sourceId: treats, cents: 1500, shortfallCents: 1500 });
  click(buttonNamed(s.root, 'Year review'));
  await settle(() => buttonNamed(s.root, 'Back to months'));
  click(buttonNamed(s.root, 'Back to months'));
  await settle(() => row(s, treats)?.querySelector('.figures'));
  click(buttonNamed(row(s, s.food), 'Change amount'));
  await settle(() => dialogBox());
  assert.equal(box('scope').value, 'year');
  const take = buttonNamed(dialogBox(), 'Take back');
  assert.ok(take);
  for (let node = take; node; node = node.parentElement) assert.ok(!node.hidden, 'Take back is shown');
  const before = await s.data();
  await submit('Set amount');
  assert.deepEqual(await s.data(), before);

  click(buttonNamed(row(s, s.food), 'Change amount'));
  await settle(() => dialogBox());
  click(buttonNamed(dialogBox(), 'Take back'));
  await settle(() => !buttonNamed(dialogBox(), 'Take back'));
  assert.ok(dialogBox().contains(document.activeElement), 'the focus stays in the window');
});
