// Searching for a transfer in the payee box of a new entry. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as F from '../app/js/forms.js';
import * as G from '../app/js/suggest.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, press, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function basics({ extra = [] } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const load = async () => (await store.load()).data;
  const account = async name => (await ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' })).id;
  const checking = await account('Checking');
  const rainy = await account('Rainy Day Savings');
  const savingsB = await account('Savings B');
  const savingsA = await account('Savings A');
  const old = await account('Savings Old');
  await ok(R.closeAccount, { id: old, closedDate: '2026-02-01', override: true, balanceCents: 100000 });
  for (const name of extra) await account(name);
  const spend = payee => ok(R.addEntry, { accountId: checking, date: '2026-02-01', payee, amountCents: -500 });
  const entries = async () => (await load()).entries.filter(e => !e.deletedAt);
  return { store, ok, load, spend, entries, checking, rainy, savingsA, savingsB, old };
}

const dialogNamed = title => document.querySelectorAll('dialog[open]')
  .find(d => d.querySelector('h2').textContent === title) ?? null;

async function page(s, { account = s.checking, session } = {}) {
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash: account ? `#a/${account}` : '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = session ?? storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store: s.store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  click(root.querySelector('.new-entry'));
  await settle(() => dialogNamed('New entry'));
  const box = dialogNamed('New entry');
  const field = name => box.querySelector(`[name=${name}]`);
  const list = () => field('payee').parentElement.querySelectorAll('li').map(li => li.textContent);
  const rows = () => list().filter(text => text !== 'Keep typing to narrow.');
  const transfer = () => box.querySelector('.field.transfer')?.textContent ?? null;
  const said = () => field('payee')?.parentElement.querySelector('.field-problem')?.textContent ?? '';
  const add = async () => {
    click(buttonNamed(box, 'Add entry'));
    await settle();
    await settle(() => !document.body.querySelectorAll('.busy').length);
  };
  return { root, box, field, list, rows, transfer, said, add };
}

const ALL = ['Transfer: Rainy Day Savings', 'Transfer: Savings A', 'Transfer: Savings B'];

test('the prefix is read with or without colon and space, and only as a whole word', () => {
  for (const text of ['transfer', 'TRANSFER', 'Transfer:', 'Transfer: ', ' transfer : ']) {
    assert.equal(G.transferText(text)?.rest, '', text);
  }
  for (const text of ['Transfer:sav', 'transfer sav', 'Transfer : sav', 'Transfer: sav']) {
    assert.equal(G.transferText(text)?.rest, 'sav', text);
  }
  assert.equal(G.transferText('transfer sav').colon, false);
  assert.equal(G.transferText('Transfer:').colon, true);
  for (const text of ['Transferwise', 'Wire transfer', 'sav', '']) assert.equal(G.transferText(text), null, text);
});

test('"Transfer" lists every other open account, and text after it narrows', async () => {
  const s = await basics();
  const p = await page(s);
  for (const typed of ['transfer', 'Transfer:', 'TRANSFER: ']) {
    type(p.field('payee'), typed);
    assert.deepEqual(p.rows(), ALL, typed);
  }
  type(p.field('payee'), 'Transfer: rainy');
  assert.deepEqual(p.rows(), ['Transfer: Rainy Day Savings']);
  type(p.field('payee'), 'transfer savings b');
  assert.deepEqual(p.rows(), ['Transfer: Savings B']);
});

test('part of an account name lists its transfers above payees, names that start with it first', async () => {
  const s = await basics();
  await s.spend('Savings Club');
  const p = await page(s);
  type(p.field('payee'), 'sav');
  assert.deepEqual(p.rows(),
    ['Transfer: Savings A', 'Transfer: Savings B', 'Transfer: Rainy Day Savings', 'Savings Club']);
});

test('a past payee with "transfer" in it is still listed, picked and typed', async () => {
  const s = await basics();
  await s.spend('Bank Transfer Fee');
  await s.spend('Transferwise');
  const p = await page(s);
  for (const typed of ['transfer', 'Transfer:']) {
    type(p.field('payee'), typed);
    assert.deepEqual(p.rows().slice(0, 3), ALL, typed);
    assert.deepEqual(p.rows().slice(3).sort(), ['Bank Transfer Fee', 'Transferwise'], typed);
  }
  for (const payee of ['Transfer to Bob', 'Transferwise']) {
    type(p.field('payee'), payee);
    type(p.field('outflow'), '2');
    await p.add();
    assert.ok((await s.entries()).some(e => e.payee === payee && e.amountCents === -200), payee);
  }
});

test('many accounts neither cut off the transfers nor push out the payees', async () => {
  const extra = Array.from({ length: 15 }, (_, i) => `Pot ${String(i).padStart(2, '0')}`);
  const s = await basics({ extra });
  await s.spend('Transfer fee');
  const p = await page(s);
  type(p.field('payee'), 'transfer');
  assert.equal(p.rows().length, 3 + 15 + 1);
  assert.equal(p.rows().at(-1), 'Transfer fee');
});

test('an empty box lists payees first and then accounts, cut off as before', async () => {
  const s = await basics();
  for (let i = 0; i < 10; i += 1) await s.spend(`Shop ${i}`);
  const p = await page(s);
  type(p.field('payee'), '');
  assert.equal(p.rows().length, 12);
  assert.match(p.rows()[0], /^Shop/);
  assert.deepEqual(p.rows().slice(10), ALL.slice(0, 2));
  assert.equal(p.list().at(-1), 'Keep typing to narrow.');
});

test('a partial name chooses nothing on Enter or Tab', async () => {
  const s = await basics();
  const p = await page(s);
  for (const typed of ['Transfer: Sav', 'transfer', 'Savings']) {
    for (const key of ['Tab', 'Enter']) {
      type(p.field('payee'), typed);
      press(key);
      await settle();
      assert.equal(p.transfer(), null, `${typed} ${key}`);
      assert.equal(p.field('payee').value, typed);
    }
  }
  assert.equal((await s.entries()).length, 0);
});

test('the full "Transfer: name" selects the account on leaving, Tab and Enter', async () => {
  const s = await basics();
  const p = await page(s);
  const leave = {
    blur: () => p.field('memo').focus(), Tab: () => press('Tab'), Enter: () => press('Enter'),
  };
  for (const [how, go] of Object.entries(leave)) {
    for (const typed of ['Transfer: Savings A', 'transfer:savings a', 'Transfer Savings A']) {
      type(p.field('payee'), typed);
      go();
      assert.match(p.transfer() ?? '', /^PayeeSavings A/, `${typed} ${how}`);
      click(buttonNamed(p.box, 'Not a transfer'));
    }
  }
});

test('choosing a row makes the transfer, and it is added as one', async () => {
  const s = await basics();
  const p = await page(s);
  type(p.field('payee'), 'transfer');
  press('ArrowDown');
  press('Enter');
  assert.match(p.transfer(), /^PayeeRainy Day Savings/);
  type(p.field('outflow'), '5');
  await p.add();
  assert.deepEqual((await s.entries()).map(e => [e.type, e.toAccountId]), [['transfer', s.rainy]]);
});

test('"Transfer:" with no such account is refused by the field', async () => {
  const s = await basics();
  const p = await page(s);
  type(p.field('outflow'), '5');
  for (const typed of ['Transfer: Nowhere', 'Transfer:', 'transfer: sav', 'Transfer: Checking', 'Transfer: Savings Old']) {
    type(p.field('payee'), typed);
    await p.add();
    assert.match(p.said(), /Choose/, typed);
    assert.equal(p.field('payee').getAttribute('aria-invalid'), 'true', typed);
    assert.equal(document.activeElement, p.field('payee'), typed);
    assert.equal((await s.entries()).length, 0, typed);
  }
  type(p.field('payee'), 'Transfer: N');
  assert.equal(p.said(), '');
});

test('a past payee written exactly that way is saved as a payee', async () => {
  const s = await basics();
  await s.spend('Transfer: Grandma');
  const p = await page(s);
  type(p.field('payee'), 'transfer: grandma');
  type(p.field('outflow'), '2');
  await p.add();
  assert.equal((await s.entries()).filter(e => e.amountCents === -200).length, 1);
});

test('a past payee that reads like a transfer: typed it is the account, picked it stays the payee', async () => {
  const s = await basics();
  await s.spend('Transfer: Savings A');
  const p = await page(s);
  type(p.field('payee'), 'Transfer: Savings A');
  p.field('memo').focus();
  assert.match(p.transfer(), /^PayeeSavings A/);
  click(buttonNamed(p.box, 'Not a transfer'));
  type(p.field('payee'), 'transfer');
  // The transfer row and, after it, the past payee of the same text.
  const same = p.field('payee').parentElement.querySelectorAll('li').filter(li => li.textContent === 'Transfer: Savings A');
  assert.equal(same.length, 2);
  click(same.at(-1));
  p.field('outflow').focus();
  assert.equal(p.transfer(), null);
  type(p.field('outflow'), '2');
  await p.add();
  assert.equal((await s.entries()).filter(e => e.type === 'entry' && e.amountCents === -200).length, 1);
});

test('the account chosen afterwards still reads "Transfer: name"', async () => {
  const s = await basics();
  const p = await page(s, { account: null });
  p.field('payee').value = '';
  type(p.field('payee'), 'Transfer: Savings A');
  p.field('accountId').value = s.checking;
  p.field('accountId').fire('change');
  assert.match(p.transfer() ?? '', /^PayeeSavings A/);
});

test('what was restored is not added silently: it is shown as a transfer, or refused', async () => {
  const s = await basics();
  const memory = new Map();
  const session = {
    getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k),
  };
  let p = await page(s, { session });
  type(p.field('outflow'), '5');
  type(p.field('payee'), 'Transfer: Savings A');
  p = await page(s, { session });
  await p.add();
  assert.equal((await s.entries()).length, 0);
  assert.match(p.transfer(), /^PayeeSavings A/);
  click(buttonNamed(p.box, 'Not a transfer'));
  type(p.field('payee'), 'Transfer: nope');
  p = await page(s, { session });
  await p.add();
  assert.equal((await s.entries()).length, 0);
  assert.match(p.said(), /Choose/);
});

test('the edit of an ordinary entry offers no transfers and takes any payee', async () => {
  const s = await basics();
  await s.spend('Shop');
  const [entry] = await s.entries();
  const p = await page(s);
  click(buttonNamed(p.box, 'Close'));
  await settle(() => !dialogNamed('New entry'));
  click(p.root.querySelector(`[data-id="${entry.id}"] [data-action=edit]`));
  await settle(() => p.root.querySelector('form.editing'));
  const form = p.root.querySelector('form.editing');
  const payee = form.querySelector('[name=payee]');
  type(payee, 'sav');
  assert.equal(payee.parentElement.querySelectorAll('li').length, 0);
  type(payee, 'Transfer: Nowhere');
  click(buttonNamed(form, 'Update'));
  await settle();
  await settle(() => !document.body.querySelectorAll('.busy').length);
  assert.equal((await s.entries())[0].payee, 'Transfer: Nowhere');
});

test('the full name resolves only to one open other account', () => {
  const accounts = [{ id: 'a', name: 'Savings' }, { id: 'b', name: 'Transfer Holding' }];
  assert.equal(F.namedAccount(accounts, 'Transfer Holding'), 'b');
  assert.equal(F.namedAccount(accounts, 'Transfer: Transfer Holding'), 'b');
  assert.equal(F.namedAccount(accounts, 'transfer savings'), 'a');
  assert.equal(F.namedAccount(accounts, 'Transfer: Sav'), '');
  assert.equal(F.namedAccount(accounts, 'Transfer:'), '');
});

test('after a refusal, the list reopens on the accounts and not on a long list of payees', async () => {
  const s = await basics();
  for (let i = 0; i < 12; i += 1) await s.spend(`Shop ${i}`);
  const p = await page(s);
  type(p.field('outflow'), '5');
  type(p.field('payee'), 'Transfer: nope');
  await p.add();
  press('ArrowDown');
  assert.deepEqual(p.rows(), ALL);
});

test('the edit form lists for "Transfer:" only what it did before', async () => {
  const s = await basics();
  await s.spend('Bank Transfer Fee');
  const [entry] = await s.entries();
  const p = await page(s);
  click(buttonNamed(p.box, 'Close'));
  await settle(() => !dialogNamed('New entry'));
  click(p.root.querySelector(`[data-id="${entry.id}"] [data-action=edit]`));
  await settle(() => p.root.querySelector('form.editing'));
  const payee = p.root.querySelector('form.editing').querySelector('[name=payee]');
  type(payee, 'Transfer:');
  assert.equal(payee.parentElement.querySelectorAll('li').length, 0);
});

test('a picked payee that is another name for an earlier one is not refused', async () => {
  const s = await basics();
  await s.spend('Old Name');
  await s.store.change(data => ({
    ...data, aliases: [S.makeAlias({ name: 'Old Name', sameAs: 'Transfer: Grandma' }, now())],
  }));
  const p = await page(s);
  type(p.field('payee'), 'old');
  click(p.field('payee').parentElement.querySelectorAll('li').find(li => li.textContent === 'Transfer: Grandma'));
  type(p.field('outflow'), '2');
  await p.add();
  assert.equal((await s.entries()).filter(e => e.amountCents === -200).length, 1);
});

test('a picked payee with the very name of an account stays the payee', async () => {
  for (const after of ['leave', 'Tab', 'account']) {
    const s = await basics();
    await s.spend('Savings A');
    const p = await page(s);
    type(p.field('outflow'), '2');
    type(p.field('payee'), 'Savings A');
    // Not `click`: a press in the list leaves the focus in the box.
    p.field('payee').parentElement.querySelectorAll('li').find(li => li.textContent === 'Savings A').fire('click');
    if (after === 'leave') p.field('payee').fire('blur');
    else if (after === 'Tab') {
      p.field('payee').focus();
      press('Tab');
    } else {
      p.field('accountId').value = s.rainy;
      p.field('accountId').fire('change');
    }
    assert.equal(p.transfer(), null, after);
    await p.add();
    assert.equal((await s.entries()).filter(e => e.type === 'entry' && e.amountCents === -200).length, 1, after);
  }
});
