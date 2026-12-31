// The active register is this tax year: which years show, the starting balance, and ticking through a date. Invented
// data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as V from '../app/js/view.js';
import { reconcileView, statementsOf } from '../app/js/reconcile.js';
import { registerCsv } from '../app/js/csv.js';
import { taxYears } from '../app/js/taxyear.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function basics({ openingDate = '2024-01-01', openingBalanceCents = 100000 } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result.id;
  };
  const load = async () => (await store.load()).data;
  const checking = await ok(R.addAccount, { name: 'Example Checking', type: 'checking', openingBalanceCents, openingDate });
  const savings = await ok(R.addAccount,
    { name: 'Example Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2024-01-01' });
  const entry = (date, amountCents, accountId = checking) => ok(R.addEntry, { accountId, date, amountCents, payee: `P ${date}` });
  const mark = (id, value = 'reconciled', accountId = checking) => ok(R.setStatus, { id, accountId, value });
  const years = async (thisYear, accountId = checking) => {
    const data = await load();
    return taxYears(V.registerView(data, accountId), statementsOf(data, accountId), thisYear);
  };
  return { store, ok, load, checking, savings, entry, mark, years };
}

const open = found => [...found.open].map(([year, left]) => [year, left]);

test('the turn of the year: a reconciled year leaves the active register, an unreconciled one does not', async () => {
  const s = await basics();
  const a = await s.entry('2026-12-31', -500);
  const before = await s.years('2026');
  assert.deepEqual([before.closed, open(before)], [[], []]);
  assert.equal(before.inScope('2026'), true);
  assert.deepEqual(before.start, { label: 'Starting balance, 1 January 2026', cents: 100000, before: '2026-01-01' });

  const unreconciled = await s.years('2027');
  assert.deepEqual(open(unreconciled), [['2026', 1]]);
  assert.equal(unreconciled.inScope('2026'), true);
  assert.deepEqual(unreconciled.start, { label: 'Starting balance, 1 January 2026', cents: 100000, before: '2026-01-01' });

  await s.mark(a, 'cleared');
  assert.deepEqual(open(await s.years('2027')), [['2026', 1]]);

  await s.mark(a);
  const closed = await s.years('2027');
  assert.deepEqual(closed.closed, [{ year: '2026', startCents: 100000, endCents: 99500 }]);
  assert.equal(closed.inScope('2026'), false);
  assert.equal(closed.inScope('2027'), true);
  assert.deepEqual(closed.start, { label: 'Starting balance, 1 January 2027', cents: 99500, before: '2027-01-01' });
});

test('1 January and 31 December fall in their own years; dates after this year stay active', async () => {
  const s = await basics();
  await s.mark(await s.entry('2025-12-31', -100));
  await s.entry('2026-01-01', -200);
  await s.entry('2027-03-01', -300);
  const found = await s.years('2026');
  assert.deepEqual(found.closed.map(y => y.year), ['2025']);
  assert.equal(found.inScope('2027'), true);
  assert.deepEqual(found.start, { label: 'Starting balance, 1 January 2026', cents: 99900, before: '2026-01-01' });
});

test('an open year older than a closed one: the line sits after the last closed year', async () => {
  const s = await basics();
  await s.entry('2024-05-01', -100);
  await s.mark(await s.entry('2025-05-01', -200));
  const found = await s.years('2027');
  assert.deepEqual(open(found), [['2024', 1]]);
  assert.deepEqual(found.closed.map(y => y.year), ['2025']);
  assert.deepEqual(found.start, { label: 'Starting balance, 1 January 2027', cents: 99700, before: '2027-01-01' });
  await s.entry('2026-02-01', -10);
  assert.deepEqual((await s.years('2027')).start,
    { label: 'Starting balance, 1 January 2026', cents: 99700, before: '2026-01-01' });
});

test('an account opened part way through the year starts from its opening date', async () => {
  const s = await basics({ openingDate: '2027-05-10' });
  await s.entry('2027-06-01', -100);
  assert.deepEqual((await s.years('2027')).start,
    { label: 'Opening balance, 2027-05-10', cents: 100000, before: '2027-01-01' });
  assert.deepEqual((await s.years('2028')).start,
    { label: 'Opening balance, 2027-05-10', cents: 100000, before: '2027-01-01' });
});

test('a transfer counts by each account’s own side, across years', async () => {
  const s = await basics();
  const id = await s.ok(R.addTransfer,
    { fromAccountId: s.checking, toAccountId: s.savings, date: '2026-12-31', amountCents: 2500, chargeCents: 0 });
  await s.mark(id);
  const from = await s.years('2027');
  const to = await s.years('2027', s.savings);
  assert.deepEqual(from.closed, [{ year: '2026', startCents: 100000, endCents: 97500 }]);
  assert.deepEqual(open(to), [['2026', 1]]);
});

test('a late entry reopens its year, and a year with only a statement line can still be reached', async () => {
  const s = await basics();
  await s.mark(await s.entry('2026-03-01', -100));
  assert.deepEqual((await s.years('2027')).closed.map(y => y.year), ['2026']);
  await s.entry('2026-04-01', -100);
  const found = await s.years('2027');
  assert.deepEqual([found.closed, open(found)], [[], [['2026', 1]]]);
  await s.ok(R.finishReconcile, {
    accountId: s.savings, statementDate: '2025-01-31', endingBalanceCents: 0, ticked: [],
  });
  assert.deepEqual((await s.years('2027', s.savings)).closed, [{ year: '2025', startCents: 0, endCents: 0 }]);
});

test('a closed account’s reconciled years are closed, and balances are untouched by the view', async () => {
  const s = await basics();
  await s.mark(await s.entry('2025-03-01', -100000));
  await s.ok(R.closeAccount, { id: s.checking, closedDate: '2025-03-02' });
  const found = await s.years('2027');
  assert.equal(found.closed[0].endCents, 0);
  assert.deepEqual(found.start, { label: 'Starting balance, 1 January 2027', cents: 0, before: '2027-01-01' });

  const data = await s.load();
  const text = JSON.stringify(data);
  const before = [registerCsv(data, { accountId: '', filters: {} }).text, [...V.balances(data)],
    reconcileView(data, s.checking, 0).countedCents];
  taxYears(V.registerView(data, s.checking), statementsOf(data, s.checking), '2027');
  assert.equal(JSON.stringify(data), text);
  assert.deepEqual([registerCsv(data, { accountId: '', filters: {} }).text, [...V.balances(data)],
    reconcileView(data, s.checking, 0).countedCents], before);
});

test('tick all through a date: by posted date, this side only, in one write', async () => {
  const s = await basics();
  const one = await s.entry('2026-01-05', -100);
  const two = await s.entry('2026-12-31', -200);
  const later = await s.entry('2027-01-01', -400);
  const posted = await s.entry('2026-12-30', -800);
  const data = await s.load();
  Object.assign(data.entries.find(r => r.id === posted),
    { postedDate: '2027-01-02', postedUpdatedAt: now().toISOString() });
  const written = await s.store.change(() => data);
  assert.ok(written.ok, JSON.stringify(written));
  const transfer = await s.ok(R.addTransfer,
    { fromAccountId: s.checking, toAccountId: s.savings, date: '2026-06-01', amountCents: 1000, chargeCents: 0 });

  const view = reconcileView(await s.load(), s.checking);
  const expected = R.throughDate(view, '2026-12-31');
  assert.deepEqual([...expected].sort(), [one, two, transfer].sort());
  await s.ok(R.tickThrough, { accountId: s.checking, through: '2026-12-31', expected });
  const after = await s.load();
  const marks = accountId => new Map(V.registerView(after, accountId).rows.map(r => [r.id, r.status]));
  assert.deepEqual([one, two, transfer, later, posted].map(id => marks(s.checking).get(id)),
    ['cleared', 'cleared', 'cleared', 'unreconciled', 'unreconciled']);
  assert.equal(marks(s.savings).get(transfer), 'unreconciled');
  assert.equal(V.balances(after).get(s.checking), 100000 - 2500);

  // Nothing is finished while the difference is not zero.
  const refused = R.finishReconcile(after, {
    accountId: s.checking, statementDate: '2026-12-31', endingBalanceCents: 1,
    ticked: (await import('../app/js/reconcile.js')).tickedShown(reconcileView(after, s.checking)),
  }, now());
  assert.equal(refused.code, 'difference');
});

test('tick all through a date refuses a list that has changed, and a date that is none', async () => {
  const s = await basics();
  const one = await s.entry('2026-01-05', -100);
  const data = await s.load();
  assert.equal(R.tickThrough(data, { accountId: s.checking, through: '2026-12-31', expected: [] }, now()).code,
    'changed-elsewhere');
  assert.equal(R.tickThrough(data, { accountId: s.checking, through: 'x', expected: [one] }, now()).code, 'invalid');
});
