// Slice 2 screens: the logic between the forms and the commands. No DOM. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { openStore, memoryBackend } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as V from '../app/js/view.js';
import * as F from '../app/js/forms.js';
import * as W from '../app/js/wording.js';
import { openDrafts } from '../app/js/drafts.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function basics() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const load = async () => (await store.load()).data;
  const account = async over => (await ok(R.addAccount, {
    type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01', ...over,
  })).id;
  const checking = await account({ name: 'Example Checking' });
  const savings = await account({ name: 'Example Savings', type: 'savings', openingBalanceCents: 0 });
  const category = async over => (await ok(R.addCategory, over)).id;
  const food = await category({ name: 'Food' });
  const groceries = await category({ name: 'Groceries', parentId: food });
  const fees = await category({ name: 'Fees' });
  const rowOf = async (accountId, id) => V.registerView(await load(), accountId).rows.find(r => r.id === id);
  const formOf = async (accountId, id) => F.formFromRow(await rowOf(accountId, id), accountId, V.categoryLabels(await load()));
  return { store, ok, load, checking, savings, food, groceries, fees, rowOf, formOf };
}

const form = (accountId, over) => ({ ...F.blankForm({ accountId, date: '2026-02-01' }), ...over });

test('rates are read as digits, never as fractions', () => {
  assert.deepEqual(F.parseRate('6.25'), { ok: true, bps: 625 });
  assert.deepEqual(F.parseRate(' 6.5 % '), { ok: true, bps: 650 });
  assert.deepEqual(F.parseRate('19.99%'), { ok: true, bps: 1999 });
  assert.deepEqual(F.parseRate(''), { ok: true, bps: null });
  assert.equal(F.parseRate('6.255').ok, false);
  assert.equal(F.parseRate('-1').ok, false);
  assert.equal(F.formatRate(625), '6.25');
  assert.equal(F.formatRate(undefined), '');
});

test('typed text picks a category or account only when it names exactly one', () => {
  const list = [
    { id: 'a', name: 'Groceries', label: 'Food: Groceries' },
    { id: 'b', name: 'Other', label: 'Food: Other' },
    { id: 'c', name: 'Other', label: 'Car: Other' },
  ];
  assert.equal(F.resolveName(list, ' food: groceries '), 'a');
  assert.equal(F.resolveName(list, 'groceries'), 'a');
  assert.equal(F.resolveName(list, 'other'), '');
  assert.equal(F.resolveName(list, 'gro'), '');
  assert.equal(F.resolveName(list, ''), '');
});

test('quick-add: an entry, a split, a transfer, and what blocks each', async () => {
  const s = await basics();
  const simple = F.addCommand(form(s.checking, { payee: 'Example Grocer', outflow: '20-0.5', categoryId: s.groceries, categoryText: 'Food: Groceries' }));
  assert.deepEqual(simple, { ok: true, command: 'addEntry', input: {
    accountId: s.checking, date: '2026-02-01', payee: 'Example Grocer', memo: '', amountCents: -1950, categoryId: s.groceries,
  } });
  // Typed text that names no category blocks; it never goes in as uncategorised.
  const unknown = F.addCommand(form(s.checking, { outflow: '1', categoryText: 'Grocries' }));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.field, 'category');
  assert.equal(F.addCommand(form(s.checking, {})).field, 'outflow');
  assert.equal(F.addCommand(form(s.checking, { outflow: '1', inflow: '1' })).ok, false);
  assert.equal(F.addCommand(form(s.checking, { outflow: '1', date: '' })).field, 'date');

  const splits = [
    { categoryId: s.groceries, categoryText: 'Food: Groceries', memo: 'a', amountText: '30' },
    { categoryId: s.fees, categoryText: 'Fees', memo: '', amountText: '-5' },
  ];
  const split = F.addCommand(form(s.checking, { outflow: '25', splits }));
  assert.deepEqual(split.input.splits, [
    { categoryId: s.groceries, amountCents: -3000, memo: 'a' }, { categoryId: s.fees, amountCents: 500, memo: '' },
  ]);
  assert.equal(split.input.categoryId, undefined);
  // The same raw text follows the direction of the entry.
  assert.equal(F.addCommand(form(s.checking, { inflow: '25', splits })).input.splits[0].amountCents, 3000);
  const short = F.addCommand(form(s.checking, { outflow: '40', splits }));
  assert.equal(short.ok, false);
  assert.match(short.message, /\$15\.00/);
  assert.equal(F.addCommand(form(s.checking, { outflow: '25', splits: [{ ...splits[0], amountText: '' }, splits[1]] })).ok, false);
  assert.equal(F.addCommand(form(s.checking, { outflow: '25', splits: [{ ...splits[0], categoryId: '' }, splits[1]] })).ok, false);

  const transfer = F.addCommand(form(s.checking, { otherAccountId: s.savings, outflow: '50', memo: 'm' }));
  assert.deepEqual(transfer, { ok: true, command: 'addTransfer', input: {
    fromAccountId: s.checking, toAccountId: s.savings, amountCents: 5000, chargeCents: 0, date: '2026-02-01', memo: 'm',
  } });
  const incoming = F.addCommand(form(s.checking, {
    otherAccountId: s.savings, inflow: '50', chargeText: '2', chargeCategoryId: s.fees, chargeCategoryText: 'Fees',
  }));
  assert.equal(incoming.input.amountCents, 5200);
  assert.equal(incoming.input.fromAccountId, s.savings);
  assert.equal(incoming.input.chargeCategoryId, s.fees);
  assert.equal(F.addCommand(form(s.checking, { otherAccountId: s.savings, outflow: '50', chargeText: '2' })).field, 'chargeCategory');
  assert.equal(F.addCommand(form(s.checking, { otherAccountId: s.savings, outflow: '0' })).ok, false);
});

test('the split remainder is shown in the direction of the entry and can be assigned', () => {
  const splits = [{ amountText: '10' }, { amountText: '' }];
  assert.equal(F.splitRemaining(form('a', { outflow: '25', splits })), 1500);
  assert.equal(F.splitRemaining(form('a', { inflow: '25', splits })), 1500);
  assert.equal(F.splitRemaining(form('a', { splits })), null);
  assert.equal(F.splitRemaining(form('a', { outflow: 'x', splits })), null);
  assert.deepEqual(F.assignSplitRemainder(form('a', { outflow: '25', splits })).splits.map(s => s.amountText), ['10', '15.00']);
  assert.deepEqual(F.assignSplitRemainder(form('a', { outflow: '5', splits })).splits.map(s => s.amountText), ['10', '-5.00']);
});

test('autofill goes into the form, in the direction of the entry', () => {
  const labels = new Map([['g', 'Food: Groceries'], ['f', 'Fees']]);
  const one = F.applyFill(form('a', {}), { categoryId: 'g' }, labels);
  assert.equal(one.categoryText, 'Food: Groceries');
  const many = F.applyFill(form('a', { outflow: '30' }), {
    splits: [{ categoryId: 'g', memo: '', amountCents: -2500 }, { categoryId: 'f', memo: 'x', amountCents: null }],
  }, labels);
  assert.deepEqual(many.splits.map(s => s.amountText), ['25.00', '']);
  const unknownAmount = F.applyFill(form('a', {}), {
    splits: [{ categoryId: 'g', memo: '', amountCents: -2500 }, { categoryId: 'f', memo: '', amountCents: 500 }],
  }, labels);
  assert.deepEqual(unknownAmount.splits.map(s => s.amountText), ['25.00', '-5.00']);
  const cleared = F.applyFill(many, {}, labels);
  assert.deepEqual([cleared.categoryId, cleared.categoryText, cleared.splits], ['', '', []]);
});

test('an edit sends only what the user changed, so another tab keeps its change', async () => {
  const s = await basics();
  const id = (await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-02-01', payee: 'Example Grocer', amountCents: -2500, categoryId: s.groceries,
  })).id;
  const row = await s.rowOf(s.checking, id);
  const opened = await s.formOf(s.checking, id);
  assert.equal(opened.outflow, '25.00');
  assert.equal(opened.categoryText, 'Food: Groceries');

  assert.deepEqual(F.editCommand(opened, opened, row), { ok: true, command: 'editEntry', input: { id }, unchanged: true });
  assert.deepEqual(F.editCommand(opened, { ...opened, outflow: '25' }, row).input, { id });
  // Meanwhile elsewhere.
  await s.ok(R.editEntry, { id, payee: 'Other Tab Payee' });
  const memo = F.editCommand(opened, { ...opened, memo: 'note' }, row);
  assert.deepEqual(memo.input, { id, memo: 'note' });
  await s.ok(R.editEntry, memo.input);
  assert.equal((await s.rowOf(s.checking, id)).payee, 'Other Tab Payee');

  // A new amount carries the category, which the command needs.
  assert.deepEqual(F.editCommand(opened, { ...opened, outflow: '30' }, row).input, { id, amountCents: -3000, categoryId: s.groceries });
  assert.deepEqual(F.editCommand(opened, { ...opened, categoryId: '', categoryText: '' }, row).input, { id, categoryId: '' });
  assert.deepEqual(F.editCommand(opened, { ...opened, accountId: s.savings }, row).input, { id, accountId: s.savings });
  assert.equal(F.editCommand(opened, { ...opened, categoryId: '', categoryText: 'zzz' }, row).ok, false);
  assert.equal(F.editCommand(opened, { ...opened, outflow: 'abc' }, row).field, 'outflow');
});

test('editing splits: more than one split is sent as splits, down to one or none too', async () => {
  const s = await basics();
  const id = (await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-02-01', payee: 'p', amountCents: -2500,
    splits: [{ categoryId: s.groceries, amountCents: -2000, memo: '' }, { categoryId: s.fees, amountCents: -500, memo: '' }],
  })).id;
  const row = await s.rowOf(s.checking, id);
  const opened = await s.formOf(s.checking, id);
  assert.deepEqual(opened.splits.map(x => x.amountText), ['20.00', '5.00']);
  assert.deepEqual(F.editCommand(opened, { ...opened, memo: 'm' }, row).input, { id, memo: 'm' });
  const single = { ...opened, splits: [], categoryId: s.fees, categoryText: 'Fees' };
  const sent = F.editCommand(opened, single, row);
  assert.deepEqual(sent.input.splits, [{ categoryId: s.fees, amountCents: -2500, memo: '' }]);
  await s.ok(R.editEntry, sent.input);
  const bigger = F.editCommand(opened, { ...opened, outflow: '30', splits: [opened.splits[0], { ...opened.splits[1], amountText: '10' }] }, row);
  assert.equal(bigger.input.amountCents, -3000);
  assert.equal(bigger.input.splits[1].amountCents, -1000);
});

test('editing a transfer from either side keeps the charge and sends only the changes', async () => {
  const s = await basics();
  const id = (await s.ok(R.addTransfer, {
    fromAccountId: s.checking, toAccountId: s.savings, amountCents: 5000, chargeCents: 200, chargeCategoryId: s.fees,
    date: '2026-02-02',
  })).id;
  const toRow = await s.rowOf(s.savings, id);
  const opened = await s.formOf(s.savings, id);
  assert.equal(opened.inflow, '48.00');
  assert.equal(opened.otherAccountId, s.checking);
  assert.equal(opened.chargeText, '2.00');
  assert.deepEqual(F.editCommand(opened, { ...opened, date: '2026-02-03' }, toRow), {
    ok: true, command: 'editTransfer', input: { id, date: '2026-02-03' },
  });
  // What arrives stays, the charge grows: what was sent grows.
  assert.deepEqual(F.editCommand(opened, { ...opened, chargeText: '3' }, toRow).input, { id, amountCents: 5100, chargeCents: 300 });
  const fromRow = await s.rowOf(s.checking, id);
  const from = await s.formOf(s.checking, id);
  assert.equal(from.outflow, '50.00');
  assert.deepEqual(F.editCommand(from, { ...from, outflow: '60' }, fromRow).input, { id, amountCents: 6000 });
  const turned = F.editCommand(from, { ...from, outflow: '', inflow: '50' }, fromRow);
  assert.equal(turned.input.fromAccountId, s.savings);
  assert.equal(turned.input.toAccountId, s.checking);
});

test('account forms: debts are typed as amount owed, and edits send only the changes', () => {
  const values = over => ({ ...F.blankAccount('2026-01-01'), name: 'A', amount: '500', ...over });
  assert.deepEqual(F.addAccountCommand(values({})).input, {
    name: 'A', type: 'checking', openingDate: '2026-01-01', openingBalanceCents: 50000,
  });
  const loan = F.addAccountCommand(values({ type: 'loan', aprPercent: '6.25', termMonths: '48', dueDay: '5' })).input;
  assert.deepEqual(loan, { name: 'A', type: 'loan', openingDate: '2026-01-01', owedCents: 50000, aprBps: 625, termMonths: 48, dueDay: 5 });
  assert.equal(F.addAccountCommand(values({ amount: '' })).field, 'amount');
  assert.equal(F.addAccountCommand(values({ name: ' ' })).field, 'name');
  assert.equal(F.addAccountCommand(values({ openingDate: '' })).field, 'openingDate');
  assert.equal(F.addAccountCommand(values({ type: 'loan', termMonths: '1.5' })).field, 'termMonths');
  assert.equal(F.addAccountCommand(values({ type: 'credit', dueDay: '32' })).field, 'dueDay');
  assert.equal(F.addAccountCommand(values({ type: 'credit', creditLimit: '-1' })).field, 'creditLimit');

  const opened = F.accountValues({
    name: 'Card', type: 'credit', openingDate: '2026-01-01', openingBalanceCents: -12345, creditLimitCents: 100000,
  });
  assert.equal(opened.amount, '123.45');
  assert.equal(opened.creditLimit, '1,000.00');
  assert.deepEqual(F.editAccountCommand(opened, opened, 'x').input, { id: 'x' });
  assert.deepEqual(F.editAccountCommand(opened, { ...opened, name: 'New' }, 'x').input, { id: 'x', name: 'New' });
  assert.deepEqual(F.editAccountCommand(opened, { ...opened, creditLimit: '' }, 'x').input, { id: 'x', creditLimitCents: null });
  assert.deepEqual(F.editAccountCommand(opened, { ...opened, amount: '200' }, 'x').input, { id: 'x', owedCents: 20000 });
  // Changing the kind does not turn the balance round by itself.
  const retyped = F.retypeAccount(opened, 'checking', true);
  assert.equal(retyped.amount, '-123.45');
  assert.deepEqual(F.editAccountCommand(opened, retyped, 'x').input, { id: 'x', type: 'checking' });
  assert.equal(F.retypeAccount(opened, 'loan', true).amount, '123.45');
  assert.equal(F.retypeAccount(values({}), 'loan', false).amount, '500');
  // A value that the new kind has no box for is still shown.
  assert.ok(F.accountFieldsFor({ ...retyped }).includes('creditLimit'));
});

test('drafts are kept per account and folder, and dropped when empty', () => {
  const held = new Map();
  const storage = {
    getItem: k => held.get(k) ?? null, setItem: (k, v) => held.set(k, v), removeItem: k => held.delete(k),
  };
  const drafts = openDrafts({ folder: '/app/', storage });
  drafts.set('a', form('a', { payee: 'Half typed' }));
  assert.equal(openDrafts({ folder: '/app/', storage }).get('a').payee, 'Half typed');
  assert.equal(openDrafts({ folder: '/other/', storage }).get('a'), null);
  assert.equal(drafts.get('b'), null);
  drafts.set('a', form('a', {}));
  assert.equal(held.size, 0);
  const broken = openDrafts({ folder: '/app/', storage: { getItem: () => '{', setItem: () => { throw new Error('full'); } } });
  assert.equal(broken.get('a'), null);
  broken.set('a', form('a', { memo: 'm' }));
  assert.throws(() => openDrafts({}));
});

test('money that cannot be worked out is "unknown", and refusals are worded for people', () => {
  assert.equal(W.money(null), 'unknown');
  assert.equal(W.money(undefined), 'unknown');
  assert.equal(W.money(-5), '-$0.05');
  assert.equal(W.balanceText('loan', -5000), 'Owed $50.00');
  assert.equal(W.balanceText('loan', 5000), 'In credit $50.00');
  assert.equal(W.balanceText('checking', null), 'unknown');
  assert.equal(W.refusal({ code: 'invalid', message: 'name is missing or not valid; aprBps is not valid' }),
    'Name is missing or not valid. Interest rate is not valid.');
  assert.match(W.refusal({ code: 'cannot-reverse', message: 'x' }), /x/);
  assert.equal(W.refusal({ code: 'read-only', message: 'why' }), 'why');
});

test('dropped fields and lost marks are listed in words', async () => {
  const s = await basics();
  const data = await s.load();
  const lines = W.droppedLines([
    { field: 'payee', value: 'Example Grocer', why: 'a transfer has no payee' },
    { field: 'splits', value: [{ categoryId: s.groceries, amountCents: -2500, memo: 'x' }], why: 'a transfer has no splits' },
    { field: 'chargeCents', value: 200, why: 'w' },
    { field: 'chargeCategoryId', value: s.fees, why: 'w' },
    { field: 'toAccountId', value: s.savings, why: 'w' },
    { field: 'fromStatus', value: 'reconciled', why: 'marks start over' },
    { field: 'somethingElse', value: { a: 1 }, why: 'w' },
  ], data);
  assert.equal(lines[0], 'Payee "Example Grocer": a transfer has no payee');
  assert.equal(lines[1], 'Categories Food: Groceries -$25.00 (x): a transfer has no splits');
  assert.equal(lines[2], 'Transfer charge $2.00: w');
  assert.equal(lines[3], 'Charge category Fees: w');
  assert.equal(lines[4], 'To account Example Savings: w');
  assert.equal(lines[5], 'Mark in the "from" account reconciled: marks start over');
  assert.equal(lines[6], 'somethingElse {"a":1}: w');
  assert.match(W.markLines([{ type: 'markInvalidated', field: 'status', stored: 'reconciled', reads: 'cleared' }])[0], /cleared/);
});

test('a split memo is shown and kept, also where there is only one split', async () => {
  const s = await basics();
  const id = (await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-02-01', payee: 'p', amountCents: -2500,
    splits: [{ categoryId: s.groceries, amountCents: -2500, memo: 'kept words' }],
  })).id;
  const opened = await s.formOf(s.checking, id);
  assert.deepEqual(opened.splits.map(x => [x.memo, x.amountText]), [['kept words', '25.00']]);
  const two = { ...opened, splits: [{ ...opened.splits[0], amountText: '20' },
    { categoryId: s.fees, categoryText: 'Fees', memo: '', amountText: '5' }] };
  assert.equal(F.editCommand(opened, two, await s.rowOf(s.checking, id)).input.splits[0].memo, 'kept words');
});

test('a new amount takes the category as it now is, unless the user chose another', async () => {
  const s = await basics();
  const id = (await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-02-01', payee: 'p', amountCents: -2500, categoryId: s.groceries,
  })).id;
  const row = await s.rowOf(s.checking, id);
  const opened = await s.formOf(s.checking, id);
  await s.ok(R.editEntry, { id, categoryId: s.fees });
  const latest = await s.rowOf(s.checking, id);
  assert.deepEqual(F.editCommand(opened, { ...opened, outflow: '30' }, row, latest).input,
    { id, amountCents: -3000, categoryId: s.fees });
  assert.equal(F.editCommand(opened, { ...opened, outflow: '30', categoryId: s.food, categoryText: 'Food' }, row, latest)
    .input.categoryId, s.food);
});

test('a transfer edit takes what the user did not touch from the row as it now is', async () => {
  const s = await basics();
  const id = (await s.ok(R.addTransfer, {
    fromAccountId: s.checking, toAccountId: s.savings, amountCents: 5000, chargeCents: 200, chargeCategoryId: s.fees,
    date: '2026-02-02',
  })).id;
  const row = await s.rowOf(s.savings, id);
  const opened = await s.formOf(s.savings, id);
  await s.ok(R.editTransfer, { id, amountCents: 5300, chargeCents: 500 });
  const latest = await s.rowOf(s.savings, id);
  assert.deepEqual(F.editCommand(opened, { ...opened, inflow: '60' }, row, latest).input, { id, amountCents: 6500 });
  assert.deepEqual(F.editCommand(opened, { ...opened, chargeText: '3' }, row, latest).input,
    { id, amountCents: 5100, chargeCents: 300 });
  assert.deepEqual(F.editCommand(opened, { ...opened, memo: 'm' }, row, latest).input, { id, memo: 'm' });
});

test('an edit is refused where it cannot be laid over a change made elsewhere', async () => {
  const s = await basics();
  const splits = (a, b) => [{ categoryId: s.groceries, amountCents: a, memo: '' }, { categoryId: s.fees, amountCents: b, memo: '' }];
  const id = (await s.ok(R.addEntry, { accountId: s.checking, date: '2026-02-01', payee: 'p', splits: splits(-2000, -500), amountCents: -2500 })).id;
  const row = await s.rowOf(s.checking, id);
  const opened = await s.formOf(s.checking, id);
  await s.ok(R.editEntry, { id, splits: splits(-1000, -1500) });
  const latest = await s.rowOf(s.checking, id);
  const flip = F.editCommand(opened, { ...opened, outflow: '', inflow: '25' }, row, latest);
  assert.equal(flip.ok, false);
  assert.match(flip.message, /changed elsewhere/);
  assert.deepEqual(F.editCommand(opened, { ...opened, memo: 'm' }, row, latest).input, { id, memo: 'm' });
  // Gone from this account: only what needs nothing from the row can still be sent.
  assert.match(F.editCommand(opened, { ...opened, outflow: '30' }, row, null).message, /changed elsewhere/);
  assert.deepEqual(F.editCommand(opened, { ...opened, memo: 'm' }, row, null).input, { id, memo: 'm' });
});

test('years before 1900 are refused, with a message', () => {
  const entry = F.addCommand(form('a', { date: '0026-02-02', outflow: '1' }));
  assert.deepEqual([entry.ok, entry.field], [false, 'date']);
  assert.match(entry.message, /1900/);
  const row = { id: 'x', type: 'entry' };
  assert.match(F.editCommand(form('a', {}), form('a', { date: '1899-12-31' }), row).message, /1900/);
  assert.equal(F.addCommand(form('a', { date: '1900-01-01', outflow: '1' })).ok, true);
  const values = { ...F.blankAccount('0026-01-01'), name: 'A', amount: '1' };
  assert.equal(F.addAccountCommand(values).field, 'openingDate');
  assert.match(F.editAccountCommand(values, { ...values, name: 'B' }, 'x').message, /1900/);
  assert.match(F.badDate('0026-01-01'), /1900/);
  assert.equal(F.badDate('2026-01-01'), '');
});

test('the draft is this tab\'s own', () => {
  const tab = new Map();
  globalThis.sessionStorage = {
    getItem: k => tab.get(k) ?? null, setItem: (k, v) => tab.set(k, v), removeItem: k => tab.delete(k),
  };
  try {
    openDrafts({ folder: '/app/' }).set('a', form('a', { payee: 'mine' }));
    assert.equal(tab.size, 1);
  } finally {
    delete globalThis.sessionStorage;
  }
});
