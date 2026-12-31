// Card payments on setup step 3: they are transfers, so no category is offered. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle } from './dom-stub.js';
import { cardMatches, looksLikeCardPayment } from '../app/js/cardpayments.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const t = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString();

// `past` diners already in "Dining out", and `open` more payees with no category, all of the bank's "Restaurants".
function seeded(past, open) {
  let n = 0;
  const entry = (payee, categoryId) => {
    n += 1;
    return S.makeEntry({ accountId: 'a1', date: '2026-02-01', amountCents: -1000 - n, payee, bankCategory: 'Restaurants',
      ...(categoryId && { splits: [{ categoryId, amountCents: -1000 - n, memo: '' }] }) }, t(n), `e${n}`);
  };
  return {
    ...S.createRegister({ fileId: 'file-1' }),
    accounts: [S.makeAccount({ name: 'Example Checking', type: 'checking', openingBalanceCents: 100000,
      openingDate: '2025-01-01' }, t(1), 'a1')],
    categories: [S.makeCategory({ name: 'Dining out' }, t(1), 'dine'),
      S.makeCategory({ name: 'Restaurants' }, t(1), 'rest')],
    entries: [...past.map(p => entry(p, 'dine')), ...open.map(p => entry(p))],
  };
}

const storage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k) };
};

async function page(register, hash) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(register)).ok);
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const category = async payee => (await data()).entries.find(r => r.payee === payee).splits?.[0]?.categoryId ?? '';
  const go = async next => {
    env.location.hash = next;
    env.onhashchange();
    await settle();
  };
  return { root, data, category, go };
}

const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const named = name => document.querySelector(`[name=${name}]`);
const box = () => document.querySelector('dialog[open]');
const card = (s, words) => s.root.querySelectorAll('.budget-row').find(li => li.textContent.includes(words));
const tick = async (node, on = true) => {
  node.checked = on;
  node.fire('change');
  await settle();
};
const confirm = async () => {
  box().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const account = (id, name, type) => S.makeAccount({ name, type, openingBalanceCents: 100000, openingDate: '2025-01-01' }, t(1), id);
let n = 0;
const entry = (accountId, payee, amountCents, more = {}) => {
  n += 1;
  return S.makeEntry({ accountId, date: '2026-03-05', amountCents, payee, ...more }, t(n + 10), `c${n}`);
};
const register = ({ card = true, entries }) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('a1', 'Example Checking', 'checking'), ...(card ? [account('cc', 'Acme Visa', 'credit')] : [])],
  categories: [S.makeCategory({ name: 'Bills' }, t(1), 'bills')],
  entries,
});
const PAY = () => entry('a1', 'ACME VISA AUTOPAY PAYMENT', -50000);
const setupPayees = async data => {
  const s = await page(data, '#setup');
  await press(named('step-payees'));
  return s;
};

test('what is and is not taken for a card payment', () => {
  const data = register({ entries: [] });
  const is = (payee, more = {}, cents = -100, accountId = 'a1') => looksLikeCardPayment(data)([entry(accountId, payee, cents, more)]);
  assert.ok(is('ACME VISA AUTOPAY PAYMENT'));
  assert.ok(is('ACME CREDIT CRD EPAY'));
  assert.ok(is('CREDIT CARD PMT 00000'));
  assert.ok(is('Some Bank', { bankCategory: 'Credit Card Payment' }));
  for (const text of ['VISA DEBIT INVENTED SHOP', 'DEBIT CARD PURCHASE ACME MARKET', 'ACME VISA DEBIT PAYMENT',
    'POS VISA INVENTED PAYMENTS', 'ACME MORTGAGE PAYMENT', 'Acme Hardware', 'Electric payment']) {
    assert.ok(!is(text), text);
  }
  assert.ok(!is('Shop', { bankCategory: 'Debit Card Payment' }));
  // Money in, and anything on the card itself (interest, fees, purchases), is none.
  assert.ok(!is('ACME VISA AUTOPAY PAYMENT', {}, 100));
  assert.ok(!is('CREDIT CARD PAYMENT FEE', {}, -100, 'cc'));
});

test('a card payment is offered no category, and is left out of batches and Select all shown', async () => {
  const past = entry('a1', 'Acme Water', -900, { bankCategory: 'Credit Card Payment', splits: [{ categoryId: 'bills', amountCents: -900, memo: '' }] });
  const s = await setupPayees(register({ entries: [past,
    entry('a1', 'Card One', -100, { bankCategory: 'Credit Card Payment' }), entry('a1', 'Card Two', -200, { bankCategory: 'Credit Card Payment' }),
    entry('a1', 'Invented Shop', -300)] }));
  const one = card(s, 'Card One');
  assert.match(one.textContent, /looks like a card payment/);
  assert.equal(one.querySelector('.category-open'), null);
  assert.equal(one.querySelector('[data-pick=group]'), null);
  assert.equal(buttonNamed(one, 'Use Bills'), null);
  assert.equal(s.root.querySelector('.setup-body').querySelectorAll('button').filter(b => /Show me$/.test(b.textContent)).length, 0);
  await press(buttonNamed(s.root, 'Select all shown'));
  assert.equal(s.root.querySelector('.setup-body').querySelectorAll('[data-pick=group]').filter(b => b.checked).length, 1);
});

test('Mark as transfer shows both sides and writes only when confirmed', async () => {
  const s = await setupPayees(register({ entries: [PAY(), entry('cc', 'PAYMENT THANK YOU', 50000),
    entry('a1', 'ACME VISA AUTOPAY PAYMENT', -777)] }));
  const li = () => card(s, 'ACME VISA');
  assert.match(li().textContent, /-\$7\.77 [^:]*: no matching entry on a card account/);
  await press(buttonNamed(li(), 'Mark as transfer…'));
  assert.match(box().textContent, /Example Checking/);
  assert.match(box().textContent, /PAYMENT THANK YOU · Acme Visa/);
  assert.equal((await s.data()).entries.filter(r => r.type === 'transfer').length, 0);
  await confirm();
  assert.equal((await s.data()).entries.filter(r => r.type === 'transfer' && !r.deletedAt).length, 1);
  assert.match(li().textContent, /no matching entry/);
});

test('with no card account it says to import the card first', async () => {
  const s = await setupPayees(register({ card: false, entries: [entry('a1', 'CREDIT CARD PAYMENT', -100)] }));
  const li = card(s, 'CREDIT CARD');
  assert.match(li.textContent, /Import the card’s bank file first/);
  assert.equal(buttonNamed(li, 'Mark as transfer…'), null);
  await press(buttonNamed(li, 'Import the card'));
  assert.equal(globalThis.location.hash, '#import');
});

test('“This isn’t a card payment” brings back the category choice', async () => {
  const s = await setupPayees(register({ entries: [PAY()] }));
  await press(buttonNamed(card(s, 'ACME VISA'), 'This isn’t a card payment'));
  assert.ok(card(s, 'ACME VISA').querySelector('.category-open'));
  assert.ok(card(s, 'ACME VISA').querySelector('[data-pick=group]'));
  await press(buttonNamed(card(s, 'ACME VISA'), 'Treat as a card payment'));
  assert.equal(card(s, 'ACME VISA').querySelector('.category-open'), null);
});

test('wallet payments and a card with a common name do not catch purchases', () => {
  for (const [name, text] of [['Visa', 'VISA APPLE PAY INVENTED SHOP'], ['Visa', 'VISA PAYMENT INVENTED SHOP'],
    ['Amazon', 'AMAZON PAY INVENTED SHOP'], ['Amazon Card', 'AMAZON PAYMENTS'], ['Acme Visa', 'ACME GOOGLE PAY SHOP']]) {
    const data = { ...register({ card: false, entries: [] }), accounts: [account('a1', 'Example Checking', 'checking'), account('cc', name, 'credit')] };
    assert.ok(!looksLikeCardPayment(data)([entry('a1', text, -100)]), `${name}: ${text}`);
  }
});

const marks = s => s.root.querySelector('.setup-body').querySelectorAll('button').filter(b => b.textContent === 'Mark as transfer…');

test('one card credit claimed by two payees is offered to neither', async () => {
  const s = await setupPayees(register({ entries: [PAY(), entry('a1', 'CREDIT CARD PAYMENT', -50000),
    entry('cc', 'PAYMENT THANK YOU', 50000)] }));
  assert.equal(marks(s).length, 0);
  assert.match(card(s, 'ACME VISA').textContent, /more than one could match/);
});

test('a pair said not to be a transfer is not offered again', async () => {
  const data = register({ entries: [PAY(), entry('cc', 'PAYMENT THANK YOU', 50000)] });
  const [out, into] = data.entries.map(r => r.id);
  assert.equal(cardMatches(data, [out]).pairs.length, 1);
  for (const aside of [{ refused: [JSON.stringify([out, into])] }, { dismissed: [out] }, { dismissed: [into] }]) {
    assert.equal(cardMatches(data, [out], aside).pairs.length, 0);
  }
  const s = await setupPayees(data);
  await press(named('step-transfers'));
  await press(buttonNamed(s.root, 'Not a transfer'));
  await press(named('step-payees'));
  assert.equal(marks(s).length, 0);
});

test('a card account with nothing imported says to import the card first', async () => {
  const s = await setupPayees(register({ entries: [PAY()] }));
  assert.match(card(s, 'ACME VISA').textContent, /Import the card’s bank file first/);
});
