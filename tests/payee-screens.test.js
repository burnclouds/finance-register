// The payee screen and the budget line windows. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as C from '../app/js/categorymanage.js';
import * as P from '../app/js/payeegroups.js';
import * as PC from '../app/js/paycheckcommands.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function page(hash) {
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
  const fun = (await ok(R.addCategory, { name: 'Sample Fun' })).id;
  for (const payee of ['Pat Doe Bill', 'Pat Doe Bill G Xyz']) {
    await ok(R.addEntry, { accountId: account, date: '2026-02-01', amountCents: -100, payee });
  }
  await ok(R.addEntry, { accountId: account, date: '2026-02-02', amountCents: -100, payee: 'Other Shop', categoryId: food });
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
  return { root, data, food, fun, account, ok };
}
const box = name => document.querySelector('dialog').querySelector(`[name=${name}]`);
const choose = (node, value) => {
  node.value = value;
  node.fire('change');
};
const tick = node => {
  node.checked = true;
  node.fire('change');
};
const rows = s => s.root.querySelectorAll('.budget-row');
const named = (s, name) => rows(s).find(r => r.getAttribute('data-name') === name);

test('payees are ticked, given one name, a category and a rule', async () => {
  const s = await page('#payees');
  assert.equal(rows(s).length, 3);
  type(s.root.querySelector('[name=search]'), 'xyz');
  assert.equal(rows(s).length, 1);
  type(s.root.querySelector('[name=search]'), '');
  tick(named(s, 'Pat Doe Bill').querySelector('[name=payee]'));
  tick(named(s, 'Pat Doe Bill G Xyz').querySelector('[name=payee]'));
  click(buttonNamed(s.root, 'Name and categorise (2 ticked)'));
  await settle(() => document.querySelector('dialog'));
  assert.equal(box('ruleText').value, 'Pat Doe Bill');
  type(box('name'), 'Pat Doe');
  choose(box('categoryId'), s.fun);
  choose(box('match'), 'starts');
  assert.match(document.querySelector('dialog').textContent, /2 entries with no category will get this one/);
  click(buttonNamed(document.querySelector('dialog'), 'Save'));
  await settle(() => !document.querySelector('dialog'));
  assert.equal(rows(s).length, 2);
  assert.ok(named(s, 'Pat Doe'));
  click(buttonNamed(named(s, 'Pat Doe'), 'Edit group'));
  await settle(() => document.querySelector('dialog'));
  // A text only the rule caught can be taken out; the rule's own words are removed as the rule.
  const members = document.querySelector('dialog').querySelectorAll('.check');
  assert.equal(members.length, 2);
  tick(members.find(m => m.textContent === 'Pat Doe Bill G Xyz').querySelector('input'));
  click(buttonNamed(document.querySelector('dialog'), 'Take out ticked'));
  await settle(() => !document.querySelector('dialog'));
  assert.equal(rows(s).length, 3);
  click(buttonNamed(named(s, 'Pat Doe'), 'Edit group'));
  await settle(() => document.querySelector('dialog'));
  click(buttonNamed(document.querySelector('dialog'), 'Remove the group'));
  await settle(() => /Remove the group Pat Doe\?/.test(document.querySelector('dialog')?.textContent ?? ''));
  click(buttonNamed(document.querySelector('dialog'), 'Remove'));
  await settle(() => !document.querySelector('dialog'));
  assert.equal(rows(s).length, 3);
});

test('a budget line is moved and then deleted from its Edit window', async () => {
  const s = await page('#budget');
  const row = id => rows(s).find(r => r.getAttribute('data-id') === id);
  assert.ok(s.root.querySelectorAll('a').some(a => a.getAttribute('href') === '#payees'));
  click(buttonNamed(row(s.fun), 'Edit'));
  await settle(() => document.querySelector('dialog'));
  choose(box('parentId'), s.food);
  click(buttonNamed(document.querySelector('dialog'), 'Update'));
  await settle(() => !document.querySelector('dialog'));
  assert.equal((await s.data()).categories.find(c => c.id === s.fun).parentId, s.food);
  click(buttonNamed(row(s.food), 'Edit'));
  await settle(() => document.querySelector('dialog'));
  click(buttonNamed(document.querySelector('dialog'), 'Delete…'));
  await settle(() => document.querySelector('dialog')?.querySelector('[name=to]'));
  click(buttonNamed(document.querySelector('dialog'), 'Delete'));
  await settle();
  assert.match(document.querySelector('dialog').textContent, /Choose where these go/);
  choose(box('to'), s.fun);
  click(buttonNamed(document.querySelector('dialog'), 'Delete'));
  await settle(() => !document.querySelector('dialog'));
  assert.equal(row(s.food), undefined);
  assert.ok(row(s.fun));
});

test('a line used only by a paycheck says so, and asks where its lines go', async () => {
  const s = await page('#budget');
  const tax = (await s.ok(R.addCategory, { name: 'Sample Tax' })).id;
  const pay = (await s.ok(R.addCategory, { name: 'Sample Pay', kind: 'income' })).id;
  await s.ok(PC.savePaycheck, {
    date: '2026-02-13', employer: 'Example Co', deposits: [], lines: [
      { kind: 'earning', label: 'Salary', amountCents: 100, categoryId: pay },
      { kind: 'tax', label: 'Tax', amountCents: 100, categoryId: tax },
    ],
  });
  // Drawn again, so that the categories just added are listed.
  click(buttonNamed(rows(s).find(r => r.getAttribute('data-id') === s.food), 'Edit'));
  await settle(() => document.querySelector('dialog'));
  click(buttonNamed(document.querySelector('dialog'), 'Update'));
  await settle(() => !document.querySelector('dialog'));
  click(buttonNamed(rows(s).find(r => r.getAttribute('data-id') === tax), 'Edit'));
  await settle(() => document.querySelector('dialog'));
  click(buttonNamed(document.querySelector('dialog'), 'Delete…'));
  await settle(() => document.querySelector('dialog')?.querySelector('[name=to]'));
  assert.match(document.querySelector('dialog').textContent, /It has 1 paycheck\./);
  click(buttonNamed(document.querySelector('dialog'), 'Delete'));
  await settle();
  assert.match(document.querySelector('dialog').textContent, /Choose where these go/);
  choose(box('to'), s.food);
  click(buttonNamed(document.querySelector('dialog'), 'Delete'));
  await settle(() => !document.querySelector('dialog'));
  assert.equal((await s.data()).paychecks[0].lines[1].categoryId, s.food);
});

// Through the store, which refuses writes the logic alone would take.
test('the store takes every group change and a full deletion', async () => {
  const s = await page('#budget');
  const rule = { match: 'starts', text: 'Pat Doe Bill' };
  await s.ok(P.saveGroup, { texts: ['Pat Doe Bill', 'Pat Doe Bill G Xyz'], rules: [rule], name: 'Pat', categoryId: s.fun });
  await s.ok(P.removeFromGroup, { name: 'Pat', texts: ['Pat Doe Bill G Xyz'] });
  await s.ok(P.saveGroup, { texts: ['Pat Doe Bill G Xyz'], name: 'Pat' });
  await s.ok(P.removeFromGroup, { name: 'Pat', rules: [rule], texts: ['Pat Doe Bill'] });
  await s.ok(P.removeGroup, { name: 'Pat' });
  await s.ok(P.saveGroup, { texts: ['Pat Doe Bill'], rules: [rule], name: 'Pat', categoryId: s.fun });
  const month = '2026-02';
  await s.ok(R.setYearBudget, { year: 2026, categoryId: s.fun, cents: 1200 });
  await s.ok(R.setMonthBudget, { month, categoryId: s.fun, cents: 10 });
  await s.ok(R.setMonthBudget, { month, categoryId: s.food, cents: 5000 });
  await s.ok(R.coverOverspend, { month, targetId: s.fun, sourceId: s.food, cents: 190, shortfallCents: 190 });
  await s.ok(C.deleteCategory, { id: s.fun, to: s.food, amounts: 'add' });
  assert.equal((await s.data()).categories.filter(c => !c.deletedAt).length, 1);
});
