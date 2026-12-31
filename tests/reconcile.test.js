// Reconciliation: the difference, the commands, statement lines, Undo and merges. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { serializeCopy } from '../app/kit/envelopes.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { reconcileView, statementsOf, tickedShown } from '../app/js/reconcile.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { lineTitle, undoQuestion } from '../app/js/savewording.js';
import { registerView } from '../app/js/view.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function setup({ type = 'checking', opening = 10000 } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const run = (command, input) => R.run(store, command, input, now());
  const data = async () => (await store.load()).data;
  const accountId = (await ok(R.addAccount,
    { name: 'Example Checking', type, openingBalanceCents: opening, openingDate: '2025-01-01' })).id;
  const otherId = (await ok(R.addAccount,
    { name: 'Sample Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  const add = async (amountCents, date, more) => (await ok(R.addEntry, { accountId, date, amountCents, ...more })).id;
  const tick = (id, value = 'cleared', account = accountId) => ok(R.setStatus, { id, accountId: account, value });
  const asked = async (statementDate, endingBalanceCents, account = accountId) => ({
    accountId: account, statementDate, endingBalanceCents,
    ticked: tickedShown(reconcileView(await data(), account, endingBalanceCents)),
  });
  const finish = async (date, cents, account) => ok(R.finishReconcile, await asked(date, cents, account));
  const view = async (cents, account = accountId) => reconcileView(await data(), account, cents);
  const status = async (id, account = accountId) => registerView(await data(), account).rows.find(r => r.id === id).status;
  const lines = async (account = accountId) => statementsOf(await data(), account);
  return { store, ok, run, data, accountId, otherId, add, tick, asked, finish, view, status, lines };
}

test('the difference counts the opening balance, reconciled and ticked, whatever the dates', async () => {
  const s = await setup();
  const a = await s.add(-2500, '2026-01-05');
  const open = await s.add(-100, '2026-01-06');
  const later = await s.add(700, '2099-02-03');
  await s.tick(a);
  await s.tick(later);
  const view = await s.view(8000);
  assert.equal(view.countedCents, 10000 - 2500 + 700);
  assert.equal(view.differenceCents, 8000 - 8200);
  assert.deepEqual(view.rows.map(r => r.id), [a, open, later]);
  assert.equal((await s.view(null)).differenceCents, null);
});

test('transfers and charges are taken per side, and one side never marks the other', async () => {
  const s = await setup();
  const category = (await s.ok(R.addCategory, { name: 'Sample Fees' })).id;
  const t = (await s.ok(R.addTransfer, {
    fromAccountId: s.accountId, toAccountId: s.otherId, amountCents: 3000, date: '2026-01-10',
    chargeCents: 200, chargeCategoryId: category,
  })).id;
  await s.tick(t, 'cleared', s.otherId);
  await s.finish('2026-01-31', 2800, s.otherId);
  assert.equal(await s.status(t, s.otherId), 'reconciled');
  assert.equal(await s.status(t), 'unreconciled');
  await s.tick(t);
  await s.finish('2026-01-31', 7000);
  assert.equal(await s.status(t), 'reconciled');
});

test('a debt is stored negative', async () => {
  const s = await setup({ type: 'credit', opening: -5000 });
  await s.tick(await s.add(-1500, '2026-01-03'));
  await s.finish('2026-01-31', S.openingFromOwed(6500));
  assert.equal((await s.lines()).length, 1);
});

test('done is refused unless the difference is zero and what was shown still holds', async () => {
  const s = await setup();
  const a = await s.add(-2500, '2026-01-05');
  await s.tick(a);
  const before = await s.data();
  assert.equal((await s.run(R.finishReconcile, await s.asked('2026-01-31', 7000))).code, 'difference');
  const asked = await s.asked('2026-01-31', 7500);
  assert.equal((await s.run(R.finishReconcile, { ...asked, ticked: [] })).code, 'changed-elsewhere');
  assert.equal((await s.run(R.finishReconcile, { ...asked, statementDate: '' })).code, 'invalid');
  assert.deepEqual(await s.data(), before);
});

test('done marks and records a line in one change, in any order of dates', async () => {
  const s = await setup();
  const a = await s.add(-2500, '2026-01-05');
  await s.tick(a);
  let writes = 0;
  const change = s.store.change;
  s.store.change = edit => { writes += 1; return change(edit); };
  await s.finish('2026-01-31', 7500);
  assert.equal(writes, 1);
  const [line] = await s.lines();
  assert.deepEqual([line.entryIds, line.statementDate], [[a], '2026-01-31']);
  assert.ok(line.reconciledAt);
  assert.equal(await s.status(a), 'reconciled');
  // An earlier date, after a later one.
  await s.finish('2025-12-31', 7500);
  assert.deepEqual((await s.lines()).map(l => l.statementDate), ['2025-12-31', '2026-01-31']);
});

test('the line has no part in any balance', async () => {
  const s = await setup();
  await s.tick(await s.add(-2500, '2026-01-05'));
  const before = registerView(await s.data(), s.accountId);
  await s.finish('2026-01-31', 7500);
  const after = registerView(await s.data(), s.accountId);
  assert.equal(after.balanceCents, before.balanceCents);
  assert.equal(after.rows.length, before.rows.length);
});

test('the date of a line can be changed to anything, and deleting it leaves entries reconciled', async () => {
  const s = await setup();
  const a = await s.add(-2500, '2026-01-05');
  await s.tick(a);
  await s.finish('2026-01-31', 7500);
  const [{ id }] = await s.lines();
  assert.equal((await s.run(R.setStatementDate, { id, statementDate: '2026-13-01' })).code, 'invalid');
  await s.ok(R.setStatementDate, { id, statementDate: '1999-01-01' });
  assert.equal((await s.lines())[0].statementDate, '1999-01-01');
  await s.ok(R.deleteStatement, { id });
  assert.deepEqual(await s.lines(), []);
  assert.equal(await s.status(a), 'reconciled');
  assert.equal((await s.run(R.setStatementDate, { id, statementDate: '2026-01-01' })).code, 'not-found');
});

test('editing, deleting and unticking a reconciled entry still ask first', async () => {
  const s = await setup();
  const a = await s.add(-100, '2026-01-10');
  await s.tick(a);
  await s.finish('2026-01-31', 9900);
  for (const [command, input] of [[R.editEntry, { id: a, memo: 'x' }], [R.deleteEntry, { id: a }],
    [R.setStatus, { id: a, accountId: s.accountId, value: 'unreconciled' }]]) {
    assert.equal((await s.run(command, input)).code, 'needs-confirmation');
  }
});

test('an adjustment is added ticked, with its reason, and finishes nothing', async () => {
  const s = await setup();
  const input = { accountId: s.accountId, statementDate: '2026-01-31', endingBalanceCents: 9950, differenceCents: -50 };
  assert.equal((await s.run(R.addAdjustment, { ...input, reason: ' ' })).code, 'invalid');
  assert.equal((await s.run(R.addAdjustment, { ...input, differenceCents: -40, reason: 'x' })).code, 'changed-elsewhere');
  const { id } = await s.ok(R.addAdjustment, { ...input, reason: 'Sample fee' });
  const data = await s.data();
  const [entry] = data.entries;
  assert.deepEqual([entry.id, entry.amountCents, entry.memo, entry.date], [id, -50, 'Sample fee', '2026-01-31']);
  assert.equal(await s.status(id), 'cleared');
  assert.equal(data.statementCheckpoints.length, 0);
  assert.equal((await s.view(9950)).differenceCents, 0);
});

const lineFor = (data, saved, collection, id) => changeLines(data, saved)
  .find(l => l.collection === collection && (!id || l.id === id));

// An Undo's result is written with the saved copy it goes back to.
const write = async (s, result, saved) => {
  assert.ok(result.ok, result.message);
  assert.ok((await s.store.change(() => result.data, { saved })).ok);
};

test('the line is in the unsaved list without its balance, and undoing it returns the marks too', async () => {
  const s = await setup();
  const saved = await s.data();
  const a = await s.add(-100, '2026-01-10');
  await s.tick(a);
  await s.finish('2026-01-31', 9900);
  const data = await s.data();
  const listed = { lines: changeLines(data, saved), data, saved };
  const line = lineFor(data, saved, 'statementCheckpoints');
  assert.match(lineTitle(listed, line), /Statement of Example Checking.*2026-01-31/);
  assert.doesNotMatch(lineTitle(listed, line), /\$/);
  assert.match(undoQuestion(listed, line).join(' '), /go back to ticked/);
  await write(s, undoLine(data, saved, line), saved);
  assert.equal(await s.status(a), 'cleared');
  assert.deepEqual(await s.lines(), []);
  assert.equal((await s.data()).entries.length, 1);
});

test('either of two new lines can be undone, and a mark a later Done made stays', async () => {
  const s = await setup();
  const saved = await s.data();
  const a = await s.add(-100, '2026-01-10');
  await s.tick(a);
  await s.finish('2026-01-31', 9900);
  const asked = await s.run(R.editEntry, { id: a, memo: 'changed' });
  await s.ok(R.editEntry, { id: a, memo: 'changed', confirm: asked.confirm });
  const b = await s.add(-200, '2026-02-10');
  await s.tick(b);
  await s.finish('2026-02-28', 9700);
  const byDate = async date => {
    const data = await s.data();
    return undoLine(data, saved, changeLines(data, saved)
      .find(l => l.collection === 'statementCheckpoints' && l.now.statementDate === date));
  };
  await write(s, await byDate('2026-01-31'), saved);
  assert.deepEqual([await s.status(a), await s.status(b)], ['reconciled', 'reconciled']);
  await write(s, await byDate('2026-02-28'), saved);
  assert.deepEqual([await s.status(a), await s.status(b)], ['cleared', 'cleared']);
});

test('an entry added and reconciled since the save can still be undone by itself', async () => {
  const s = await setup();
  const saved = await s.data();
  const a = await s.add(-100, '2026-01-10');
  await s.tick(a);
  await s.finish('2026-01-31', 9900);
  const data = await s.data();
  await write(s, undoLine(data, saved, lineFor(data, saved, 'entries', a)), saved);
  assert.equal((await s.lines()).length, 1);
});

test('a changed date and a deleted line can be undone', async () => {
  const s = await setup();
  await s.finish('2026-01-31', 10000);
  const saved = await s.data();
  const [{ id }] = await s.lines();
  for (const [command, input] of [[R.setStatementDate, { id, statementDate: '2026-02-01' }], [R.deleteStatement, { id }]]) {
    await s.ok(command, input);
    const data = await s.data();
    await write(s, undoLine(data, saved, lineFor(data, saved, 'statementCheckpoints')), saved);
    assert.deepEqual((await s.lines()).map(l => l.statementDate), ['2026-01-31']);
  }
});

// ---------------------------------------------------------------- a second device

async function second(s) {
  const other = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await other.create(await s.data())).ok);
  return other;
}

async function mergeFrom(s, other) {
  const review = await s.store.previewMerge(serializeCopy((await other.load()).data, { at: now() }));
  assert.ok(review.ok, review.message);
  assert.ok((await s.store.applyMerge(review)).ok);
}

test('two devices making the same Done keep one line after a merge', async () => {
  const s = await setup();
  const a = await s.add(-100, '2026-01-10');
  await s.tick(a);
  const other = await second(s);
  const asked = await s.asked('2026-01-31', 9900);
  await s.finish('2026-01-31', 9900);
  assert.ok((await R.run(other, R.finishReconcile, asked, now())).ok);
  await mergeFrom(s, other);
  assert.equal((await s.lines()).length, 1);
  assert.equal(await s.status(a), 'reconciled');
});

test('undoing a statement does not bring back an entry or a transfer deleted since', async () => {
  for (const transfer of [false, true]) {
    const s = await setup();
    const saved = await s.data();
    const id = transfer ? (await s.ok(R.addTransfer,
      { fromAccountId: s.accountId, toAccountId: s.otherId, amountCents: 100, date: '2026-01-10' })).id
      : await s.add(-100, '2026-01-10');
    await s.tick(id);
    await s.finish('2026-01-31', 9900);
    const asked = await s.run(R.deleteEntry, { id });
    await s.ok(R.deleteEntry, { id, confirm: asked.confirm });
    const data = await s.data();
    const undone = undoLine(data, saved, lineFor(data, saved, 'statementCheckpoints'));
    assert.ok(undone.ok, undone.message);
    assert.ok((await s.store.change(() => undone.data, { saved })).ok);
    assert.equal(registerView(await s.data(), s.accountId).rows.length, 0);
    assert.deepEqual(await s.lines(), []);
  }
});
