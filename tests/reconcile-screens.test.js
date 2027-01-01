// The reconcile screen and the register's marks. Invented data only.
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

async function page({ kind = 'checking', opening = 10000, kept = new Map() } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = (await ok(R.addAccount,
    { name: 'Example Checking', type: kind, openingBalanceCents: opening, openingDate: '2025-01-01' })).id;
  const rent = (await ok(R.addEntry,
    { accountId: account, date: '2026-01-05', amountCents: -2500, payee: 'Invented Landlord' })).id;
  const later = (await ok(R.addEntry,
    { accountId: account, date: '2026-02-05', amountCents: -100, payee: 'Invented Cafe' })).id;
  install();
  const storage = memory => ({
    getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k),
    key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; },
  });
  globalThis.location = { hash: `#r/${account}`, pathname: '/t/', search: '' };
  globalThis.localStorage = storage(new Map());
  globalThis.sessionStorage = storage(kept);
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
  return { root, store, data, env, go, account, rent, later, kept, ok };
}

const named = (s, name) => s.root.querySelector(`[name=${name}]`);
const boxOf = (s, id) => s.root.querySelector(`input[data-id=${id}]`);
const tickBox = async (s, id, on = true) => {
  const box = boxOf(s, id);
  box.focus();
  box.checked = on;
  box.fire('change');
  await settle();
};
const totals = s => Object.fromEntries(s.root.querySelector('.statement-totals').querySelectorAll('.figure')
  .map(f => [f.querySelector('dt').textContent, f.querySelector('dd').textContent]));
const action = (s, name) => s.root.querySelector(`[data-action=${name}]`);
const fill = async (s, date, amount) => {
  type(named(s, 'statementDate'), date);
  type(named(s, 'statementBalance'), amount);
  await settle();
};
const dialogBox = () => document.querySelector('dialog');

test('ticking is saved at once; Done records a dated line that shows in the register in date order', async () => {
  const s = await page();
  assert.equal(named(s, 'statementDate').value, today());
  assert.match(s.root.textContent, /Type the balance the bank shows/);
  await fill(s, '2026-01-31', '75');
  assert.match(s.root.textContent, /Balance the bank shows on 2026-01-31/);
  assert.match(s.root.textContent, /The difference is not zero/);
  assert.deepEqual(totals(s),
    { 'Bank balance': '$75.00', 'Reconciled and ticked': '$100.00', Difference: '-$25.00' });
  assert.equal(action(s, 'finish').disabled, true);
  assert.equal(s.root.querySelector('details.statement-later'), null);
  assert.ok(boxOf(s, s.later));
  await tickBox(s, s.rent);
  assert.equal((await s.data()).entries.find(r => r.id === s.rent).status, 'cleared');
  assert.equal(document.activeElement.getAttribute('data-id'), s.rent);
  await s.go(`#a/${s.account}`);
  assert.match(s.root.textContent, /✓ cleared/);
  await s.go(`#r/${s.account}`);
  assert.equal(named(s, 'statementBalance').value, '75');
  click(action(s, 'finish'));
  await settle();
  assert.equal((await s.data()).statementCheckpoints.length, 1);
  assert.match(s.root.textContent, /Reconciled 1 entry\./);
  assert.equal(named(s, 'statementBalance').value, '');
  await s.go(`#a/${s.account}`);
  assert.match(s.root.textContent, /✓✓ reconciled/);
  // Not the year headings and the starting balance.
  const rows = s.root.querySelector('.rows').children.filter(r => r.hasAttribute('data-id'));
  assert.deepEqual(rows.map(r => r.querySelector('.r-date').textContent), ['2026-02-05', '2026-01-31', '2026-01-05']);
  const line = rows[1];
  assert.match(line.textContent, /Statement reconciled/);
  assert.equal(line.querySelector('.r-amount'), null);
  assert.doesNotMatch(line.textContent, /\$/);
});

test('the date of a line is edited and the line deleted from the register, leaving entries reconciled', async () => {
  const s = await page();
  await tickBox(s, s.rent);
  await fill(s, '2026-01-31', '75');
  click(action(s, 'finish'));
  await settle();
  await s.go(`#a/${s.account}`);
  const line = () => s.root.querySelector('.statement-line');
  click(buttonNamed(line(), 'Edit date'));
  await settle(() => dialogBox());
  type(dialogBox().querySelector('[name=statementDate]'), '2030-01-01');
  click(buttonNamed(dialogBox(), 'Change date'));
  await settle(() => !dialogBox());
  assert.equal(s.root.querySelector('.rows').children[0].querySelector('.r-date').textContent, '2030-01-01');
  click(buttonNamed(line(), 'Delete'));
  await settle(() => dialogBox());
  assert.match(dialogBox().textContent, /stay reconciled/);
  click(buttonNamed(dialogBox(), 'Delete'));
  await settle(() => !dialogBox());
  assert.equal(line(), null);
  assert.match(s.root.textContent, /✓✓ reconciled/);
});

test('what was typed outlasts a reload', async () => {
  const kept = new Map();
  const s = await page({ kept });
  await fill(s, '2026-01-31', '75');
  assert.ok([...kept.values()].some(v => v.includes('"75"')));
});

test('an adjustment shows the amount and asks for a reason', async () => {
  const s = await page();
  await fill(s, '2026-01-31', '99');
  click(action(s, 'adjust'));
  await settle(() => dialogBox());
  assert.match(dialogBox().textContent, /\$1\.00 out of Example Checking/);
  click(buttonNamed(dialogBox(), 'Add adjustment'));
  await settle();
  assert.equal((await s.data()).entries.length, 2);
  type(dialogBox().querySelector('[name=reason]'), 'Sample fee');
  click(buttonNamed(dialogBox(), 'Add adjustment'));
  await settle(() => !dialogBox());
  assert.equal((await s.data()).entries.length, 3);
  assert.equal(totals(s).Difference, '$0.00');
  assert.equal((await s.data()).statementCheckpoints.length, 0);
});

test('a card asks for the amount owed', async () => {
  const s = await page({ kind: 'credit', opening: -5000 });
  await tickBox(s, s.rent);
  await fill(s, '2026-01-31', '75');
  assert.match(s.root.textContent, /Amount owed the bank shows/);
  assert.equal(totals(s).Difference, '$0.00');
  assert.equal(totals(s)['Bank balance'], 'Owed $75.00');
});

test('unreconciling asks first, and nothing is then said about the statement', async () => {
  const s = await page();
  await tickBox(s, s.rent);
  await fill(s, '2026-01-31', '75');
  click(action(s, 'finish'));
  await settle();
  await s.go(`#a/${s.account}`);
  click(buttonNamed(s.root, 'Unreconcile'));
  await settle(() => dialogBox());
  click(buttonNamed(dialogBox(), 'Unreconcile'));
  await settle(() => !dialogBox());
  assert.doesNotMatch(s.root.textContent, /adds up/);
});

test('deleting a reconciled entry asks first', async () => {
  const s = await page();
  await tickBox(s, s.rent);
  await fill(s, '2026-01-31', '75');
  click(action(s, 'finish'));
  await settle();
  await s.go(`#a/${s.account}`);
  click(s.root.querySelector(`li[data-id=${s.rent}]`).querySelector('.danger'));
  await settle(() => dialogBox());
  assert.match(dialogBox().textContent, /reconciled/i);
  click(buttonNamed(dialogBox(), 'Cancel'));
  await settle(() => !dialogBox());
  assert.equal((await s.data()).entries.find(r => r.id === s.rent).deletedAt, undefined);
});
