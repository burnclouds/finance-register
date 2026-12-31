// Bank category planning, signed splits and device choices. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setMark, deleteRecord } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import { canonical } from '../app/kit/records.js';
const { manifest } = S;
const spec = manifest.collections.entries;
const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const NOW = t(100_000);

const account = id => S.makeAccount(
  { name: `Account ${id}`, type: 'checking', openingBalanceCents: 0, openingDate: '2026-01-01' }, t(1), id,
);
const category = (id, over = {}) => S.makeCategory({ name: `Category ${id}`, ...over }, t(1), id);
const entry = (id, over = {}) => S.makeEntry(
  { accountId: 'a1', date: '2026-02-01', payee: 'Example Grocer', amountCents: -2500, ...over }, t(2), id,
);
const whole = (categoryId, amountCents) => [{ categoryId, amountCents, memo: '' }];
const register = (over = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('a1'), account('a2'), account('a3')],
  categories: [category('c1'), category('c2'), category('i1', { kind: 'income' })],
  ...over,
});
import { previewBank, applyBank, saveBank, importBank, undoBank } from '../app/js/bankcategories.js';

test('one label across payees, signs and accounts, protected rows and stale review', () => {
  const data = register({ entries: [
    entry('a', { bankCategory: ' Food ' }),
    entry('b', { bankCategory: 'FOOD', accountId: 'a2', payee: '', amountCents: 120 }),
    entry('c', { bankCategory: 'Food', splits: whole('c2', -2500) }),
    entry('d', { bankCategory: 'Payment' }),
    setMark(entry('e', { bankCategory: 'Food' }), spec, 'status', 'reconciled', t(3)),
    entry('f', { bankCategory: 'Food', paycheckId: 'p' }),
    entry('g'),
  ] });
  const input = { year: 2026, rules: { '["food"]': 'c1', '["payment"]': 'c2' } };
  const plan = previewBank(data, input);
  assert.deepEqual(plan.items.map(i => i.ids), [['a', 'b']]);
  assert.deepEqual(plan.transfers, ['d']);
  assert.equal(plan.blank, 1);
  const result = applyBank(data, { ...input, review: plan }, NOW);
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.entries[1].splits, whole('c1', 120));
  assert.deepEqual(result.data.entries.slice(2), data.entries.slice(2));
  assert.equal(applyBank({ ...data, entries: data.entries.slice(1) }, { ...input, review: plan }, NOW).ok, false);
  assert.equal(previewBank(data, { rules: { '["food"]': 'gone' } }).items.length, 0);
  assert.equal(previewBank(data, { rules: { ...input.rules, '["food","a2"]': 'payee' } }).items[0].ids.length, 1);
});

test('device updates refuse concurrent changes', async () => {
  const rules = { '["food"]': 'c1' };
  let held = null;
  const device = { updateDevice: async (key, fn) => {
    held = fn(held);
    return { ok: true };
  } };
  assert.equal(await saveBank(device, 'file', {}, rules), true);
  assert.equal(await saveBank(device, 'file', {}, { '["food"]': 'c2' }), false);
  assert.equal(await saveBank(device, 'file', rules, {}), true);
});

test('mapped additions honour row choices, defer history, and hold payments on either side', () => {
  const rows = ['Food', 'Food', 'Food', 'Food', 'Card payment', 'Transfer', 'Food'].map((bankCategory, index) => ({
    index, default: 'add', splits: whole('c2', -80), row: { date: '2026-03-01', cents: index === 4 ? 80 : -80,
      payee: 'Example Market', bankCategory },
  }));
  const plan = { accountId: 'a1', items: rows };
  const choices = { 1: { categoryId: null }, 2: { categoryId: 'c2' }, 3: { action: 'skip' }, 6: { action: 'match' } };
  const rules = { '["food"]': 'c1' };
  const found = importBank(register(), plan, choices, { rules });
  assert.deepEqual(found.mapped, { 0: 'c1', 4: null, 5: null });
  assert.equal(found.rows.length, 5);
  assert.deepEqual(importBank(register(), plan, choices, { rules: { '["food"]': 'payee' } }).mapped,
    { 0: null, 4: null, 5: null });
  assert.deepEqual(importBank(register(), plan, choices, { rules: {} }).mapped, { 4: null, 5: null });
});

test('stage a category only at confirmation and reject an archived target', () => {
  const data = register({ entries: [entry('fresh', { bankCategory: 'Snacks' })] });
  const drafts = [{ id: 'new-snacks', kind: 'expense', name: 'Snacks' }];
  const input = { rules: { '["snacks"]': 'new-snacks' }, drafts };
  const review = previewBank(data, input);
  const result = applyBank(data, { ...input, review }, NOW);
  assert.ok(result.ok, result.message);
  assert.equal(data.categories.length, 3);
  assert.equal(result.data.categories.at(-1).id, 'new-snacks');
  assert.equal(result.data.entries[0].splits[0].categoryId, 'new-snacks');
  const gone = register({ entries: data.entries, categories: [category('c1', { archived: true })] });
  assert.equal(previewBank(gone, { rules: { '["snacks"]': 'c1' } }).items.length, 0);
});

test('failed preference storage is reported and can retry independently', async () => {
  const bad = { updateDevice: async () => { throw new Error('No space'); } };
  assert.equal(await saveBank(bad, 'file', {}, { '["food"]': 'c1' }), false);
});

test('a removed entry and a payment in a mixed label cannot join a category write', () => {
  const data = register({ entries: [
    deleteRecord(entry('deleted', { bankCategory: 'Shared' }), spec, t(10)),
    entry('ordinary', { bankCategory: 'Shared' }),
    entry('card', { bankCategory: 'Shared', payee: 'Credit card payment' }),
  ] });
  const input = { rules: { '["shared"]': 'c1' } };
  const review = previewBank(data, input);
  assert.deepEqual(review.items, [{ categoryId: 'c1', ids: ['ordinary'] }]);
  assert.deepEqual(review.transfers, ['card']);
  const result = applyBank(data, { ...input, review }, NOW);
  const undo = { ids: ['ordinary'], after: canonical(result.data), added: [] };
  assert.equal(undoBank(data, undo, t(200000)).ok, false);
  assert.deepEqual(undoBank(result.data, undo, t(200000)).data.entries[1].splits, []);
});

test('two of three payees beat Fast Food, with an account exception', () => {
  const data = register({ categories: [category('c1'), category('c2', { name: 'Dining out' })],
    entries: ['A', 'B', 'C', 'C'].map((payee, i) => entry(String(i), {
      payee, bankCategory: 'Fast Food', splits: whole(i < 2 ? 'c1' : 'c2', -2500),
    })) });
  const rows = [entry('new', { bankCategory: 'Fast Food' })];
  const pick = rules => previewBank(data, { rows, rules }).groups[0].entries[0].categoryId;
  assert.equal(pick({}), 'c1');
  assert.equal(pick({ '["fast food"]': 'payee' }), null);
  assert.equal(pick({ '["fast food","a1"]': 'c2' }), 'c2');
  assert.equal(previewBank({ ...data, entries: [] }, { rows }).items[0].categoryId, 'c2');
});

test('dismissed bank wording, merchant payments and rewards can use an ordinary label rule', () => {
  const data = register({ entries: [
    entry('example', { payee: 'Bank Funds Transfer DB', bankCategory: 'Transfer' }),
    entry('shop', { payee: 'Cash App Transfer to Example Shop', bankCategory: 'Transfer' }),
    entry('bonus', { payee: 'Reward Points Redemption', amountCents: 2500, bankCategory: 'Transfer' }),
  ] });
  const rules = { '["transfer"]': 'c1' };
  assert.deepEqual(previewBank(data, { rules }).transfers, ['example']);
  const review = previewBank(data, { rules, dismissed: ['example'] });
  assert.deepEqual(review.transfers, []);
  assert.equal(review.items[0].ids.length, 3);
});
