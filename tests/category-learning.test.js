// Category suggestions learned from the user's own choices. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { deleteRecord } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import { batches, payeeBank, reasonText, suggester } from '../app/js/learned.js';

const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const category = (id, name, more = {}) => S.makeCategory({ name, ...more }, t(1), id);
let made = 0;
const entry = (payee, categoryId, more = {}) => {
  made += 1;
  return S.makeEntry({
    accountId: 'a1', date: '2026-02-01', amountCents: -1000, payee, bankCategory: 'Restaurants',
    ...(categoryId && { splits: [{ categoryId, amountCents: more.amountCents ?? -1000, memo: '' }] }), ...more,
  }, t(2 + made), `e${String(made).padStart(5, '0')}`);
};
const register = (entries, categories = [category('dine', 'Dining out'), category('rest', 'Restaurants'),
  category('fun', 'Fun')]) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [S.makeAccount({ name: 'Example Checking', type: 'checking', openingBalanceCents: 0,
    openingDate: '2026-01-01' }, t(1), 'a1')],
  categories, entries,
});
const ask = (data, payee = 'New Diner', more = {}, staged) => suggester(data, staged)(
  { payee, bankCategory: 'Restaurants', direction: 'out', ...more });
const diners = (n, categoryId = 'dine') => Array.from({ length: n },
  (_, i) => entry(`Diner ${'ABCDEFGHIJKLMNOP'[i]}`, categoryId));

test('the bank’s name is followed until three payees say otherwise', () => {
  assert.deepEqual(ask(register(diners(2))), { categoryId: 'rest', source: 'bank', count: 0, bankName: 'Restaurants' });
  assert.deepEqual(ask(register(diners(3))),
    { categoryId: 'dine', source: 'learned', count: 3, bankName: 'Restaurants' });
});

test('payees are counted, not entries, and store numbers are one payee', () => {
  const busy = Array.from({ length: 50 }, () => entry('Busy Cafe', 'dine'));
  assert.equal(ask(register(busy)).source, 'bank');
  const stores = [1, 22, 333, 4444].map(n => entry(`EXAMPLE MART #${n}`, 'dine'));
  assert.equal(ask(register(stores)).source, 'bank');
});

test('a clear majority is needed: a tie or a bare majority gives nothing new', () => {
  const tie = [...diners(3), entry('Arcade', 'fun'), entry('Bowl', 'fun'), entry('Cinema', 'fun')];
  assert.equal(ask(register(tie)).source, 'bank');
  const bare = [...diners(3), entry('Arcade', 'fun'), entry('Bowl', 'fun')];
  assert.equal(ask(register(bare)).source, 'bank');
  const clear = [...diners(4), entry('Arcade', 'fun'), entry('Bowl', 'fun')];
  assert.equal(ask(register(clear)).categoryId, 'dine');
});

test('the latest choice for a payee is its vote', () => {
  const data = register([...diners(3), entry('Diner A', 'fun', { date: '2026-03-01' })]);
  assert.equal(ask(data).source, 'bank');
});

test('this payee’s own history comes first, and is not counted as another payee', () => {
  const data = register([...diners(5), entry('New Diner', 'fun')]);
  assert.deepEqual(ask(data), { categoryId: 'fun', source: 'payee', count: 0, bankName: 'Restaurants' });
  assert.equal(ask(register(diners(3)), 'Diner A').source, 'payee');
  // Its history is a split: no single category is suggested in its place.
  const split = entry('Split Place', null, { splits: [{ categoryId: 'dine', amountCents: -500, memo: '' },
    { categoryId: 'fun', amountCents: -500, memo: '' }] });
  assert.equal(ask(register([...diners(5), split]), 'Split Place'), null);
});

test('money in and out are learned apart, and each bank category on its own', () => {
  const data = register(diners(5));
  assert.equal(ask(data, 'New Diner', { direction: 'in' }).source, 'bank');
  assert.equal(ask(data, 'New Diner', { bankCategory: 'Groceries' }), null);
  assert.equal(ask(data, 'New Diner', { bankCategory: ' restaurants ' }).categoryId, 'dine');
  assert.equal(ask(data, 'New Diner', { bankCategory: undefined }), null);
});

test('deleted entries, splits, transfers and archived categories do not vote', () => {
  const data = register(diners(3));
  const gone = { ...data, entries: [deleteRecord(data.entries[0], S.manifest.collections.entries, t(999)),
    ...data.entries.slice(1)] };
  assert.equal(ask(gone).source, 'bank');
  const archived = register(diners(3), [category('dine', 'Dining out', { archived: true }),
    category('rest', 'Restaurants')]);
  assert.equal(ask(archived).categoryId, 'rest');
});

test('choices not yet written count too, without changing the data', () => {
  const data = register([entry('Diner A'), entry('Diner B'), entry('Diner C'), entry('New Diner')]);
  const staged = data.entries.slice(0, 3).map(r => ({ ids: [r.id], categoryId: 'dine' }));
  assert.equal(ask(data).source, 'bank');
  assert.deepEqual(ask(data, 'New Diner', {}, staged),
    { categoryId: 'dine', source: 'learned', count: 3, bankName: 'Restaurants' });
  assert.equal(ask(data).source, 'bank');
});

test('the reason says why', () => {
  const data = register(diners(10));
  const labels = new Map([['dine', 'Dining out']]);
  assert.equal(reasonText(ask(data), labels), 'You put 10 other Restaurants payees in Dining out.');
});

test('a payee’s bank category, and suggestions put together by category', () => {
  const data = register([entry('Corner', null), entry('Corner', null), entry('Corner', null,
    { bankCategory: 'Fuel' })]);
  assert.equal(payeeBank(data, 'corner'), 'Restaurants');
  const found = batches([
    { key: 'a', suggestion: { categoryId: 'dine' } }, { key: 'b', suggestion: null },
    { key: 'c', suggestion: { categoryId: 'fun' } }, { key: 'd', suggestion: { categoryId: 'dine' } },
  ]);
  assert.deepEqual(found.map(one => [one.categoryId, one.items.map(i => i.key)]), [['dine', ['a', 'd']], ['fun', ['c']]]);
});

test('1,500 entries are learned from quickly', () => {
  const data = register(Array.from({ length: 1500 }, (_, i) => entry(`Shop ${i % 300} x${'abcdefghij'[i % 10]}`,
    i % 2 ? 'dine' : null)));
  const start = performance.now();
  const suggest = suggester(data);
  for (let i = 0; i < 300; i += 1) suggest({ payee: `Other ${i}`, bankCategory: 'Restaurants', direction: 'out' });
  assert.ok(performance.now() - start < 1500);
});

test('a payee’s own choice holds across its store numbers, whatever others did', () => {
  const data = register([...diners(5), entry('EXAMPLE MART #1', 'fun', { bankCategory: undefined })]);
  assert.deepEqual(ask(data, 'EXAMPLE MART #22'),
    { categoryId: 'fun', source: 'payee', count: 0, bankName: 'Restaurants' });
});

test('hundreds of payees falling back to the bank’s name are answered quickly', () => {
  const data = register(Array.from({ length: 1500 }, (_, i) => entry(`Shop ${'abcdefghij'[i % 10]}${'abcdefghij'[(i / 10 | 0) % 10]}${'abc'[(i / 100 | 0) % 3]}`, null)));
  const suggest = suggester(data);
  const start = performance.now();
  for (let round = 0; round < 5; round += 1) {
    for (let i = 0; i < 300; i += 1) suggest({ payee: `Other ${i}`, bankCategory: 'Restaurants', direction: 'out' });
  }
  assert.ok(performance.now() - start < 500, `${performance.now() - start}`);
});
