// Slice 13: opening or current balance, payment-app accounts and schema version 3. Invented data only. The version 2
// files in fixtures/ were made by the committed version 2 code before any of the schema was changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parse, serialize } from '../app/kit/envelopes.js';
import { effectiveMark, liveIds, merge } from '../app/kit/merge.js';
import { shapeOf } from '../app/kit/records.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import * as budget from '../app/js/budget.js';
import { balanceThrough, importQuestion, importShift } from '../app/js/balance.js';
import { accountValues, addAccountCommand, blankAccount, editAccountCommand, retypeAccount } from '../app/js/forms.js';
import { importWithAccounts } from '../app/js/importaccount.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { reconcileView, tickedShown } from '../app/js/reconcile.js';
import * as R from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { TYPE_NAMES, balanceText } from '../app/js/wording.js';
import { figuresOf } from './fixtures/slice-9-figures.js';

const { manifest } = S;
const read = name => readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8');
const figures = data => JSON.parse(JSON.stringify(figuresOf(data, { budget, schema: S, merge: { liveIds, effectiveMark } })));
const t = n => new Date(Date.UTC(2026, 8, 1, 0, 0, n)).toISOString();
let clock = Date.UTC(2026, 4, 1);
const now = () => new Date(clock += 1000);

// ---------------------------------------------------------------- the upgrade

test('the schema version and the shape of the data are pinned together', () => {
  assert.deepEqual([S.SCHEMA_VERSION, shapeOf(manifest)], [4, '4d9b67417d01d59c']);
});

const strip = text => ({ ...JSON.parse(text), schemaVersion: undefined, kitVersion: undefined });

test('a version 2 file opens as version 4 with only the four empty lists added, the same every time', () => {
  for (const name of ['slice-13-v2', 'slice-13-v2-a', 'slice-13-v2-b']) {
    const found = parse(read(name), manifest);
    assert.equal(found.ok, true, found.message);
    assert.deepEqual([found.upgradedFrom, found.data.schemaVersion, found.warnings], [2, 4, []]);
    assert.equal(serialize(found.data), serialize(parse(read(name), manifest).data));
    assert.deepEqual({ ...found.data, schemaVersion: undefined, kitVersion: undefined },
      { ...strip(read(name)), paychecks: [], notTransfers: [], employers: [], yearLimits: [] });
  }
  const expected = JSON.parse(read('slice-13-v2-expected'));
  assert.deepEqual(figures(parse(read('slice-13-v2'), manifest).data), expected.figures);
  const [a, b] = ['a', 'b'].map(one => parse(read(`slice-13-v2-${one}`), manifest).data);
  const merged = merge(a, b, manifest, { now: t(1) });
  assert.deepEqual(merged.report.conflicts, []);
  assert.deepEqual(figures(merged.result), expected.merged);
});

test('a version 1 file opens as version 4 with every budget, balance and mark as before', () => {
  for (const label of ['4738db7', 'tree']) {
    const found = parse(read(`slice-9-v1-${label}`), manifest);
    assert.equal(found.ok, true, found.message);
    assert.deepEqual([found.upgradedFrom, found.data.schemaVersion], [1, 4]);
    assert.deepEqual(figures(found.data), JSON.parse(read(`slice-9-v1-${label}-expected`)).figures);
  }
});

test('the version 2 manifest refuses a version 3 file', () => {
  const data = S.createRegister({ fileId: 'f' });
  const found = parse(serialize(data), { ...manifest, schemaVersion: 2, upgrades: { 1: manifest.upgrades[1] } });
  assert.equal(found.code, 'newer-version');
});

// ---------------------------------------------------------------- a register

function device(data = S.createRegister({ fileId: 'file-13' })) {
  const d = { data };
  d.run = (command, input) => command(d.data, input, now());
  d.ok = (command, input) => {
    const result = d.run(command, input);
    assert.equal(result.ok, true, `${command.name}: ${result.code} ${result.message}`);
    d.data = result.data;
    return result;
  };
  d.account = (name, more = {}) => d.ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents: 100000, openingDate: '2026-03-01', ...more }).id;
  d.get = id => d.data.accounts.find(a => a.id === id);
  d.opening = id => {
    const a = d.get(id);
    return [a.openingBalanceCents, a.openingDate, a.balanceDate];
  };
  d.entry = (accountId, date, amountCents) => d.ok(R.addEntry, { accountId, date, payee: 'Invented', amountCents }).id;
  return d;
}

// ---------------------------------------------------------------- payment-app accounts

test('a payment app or store balance is an account type that holds money', () => {
  const d = device();
  const id = d.account('Example App', { type: 'wallet', openingBalanceCents: 0 });
  const bank = d.account('Example Bank');
  d.ok(R.addTransfer, { fromAccountId: bank, toAccountId: id, amountCents: 500, date: '2026-03-02' });
  assert.equal(S.accountBalanceCents(d.data, id), 500);
  assert.equal(TYPE_NAMES.wallet, 'Payment app or store balance');
  assert.equal(balanceText('wallet', 500), '$5.00');
  assert.equal(d.run(R.addAccount, { name: 'x', type: 'wallet', owedCents: 1, openingDate: '2026-03-01' }).ok, false);
});

// ---------------------------------------------------------------- current balance

test('a current balance with nothing entered is stored as typed, with the day it was true', () => {
  const d = device();
  const id = d.ok(R.addAccount, { name: 'A', type: 'checking', openingBalanceCents: 50000, balanceDate: '2026-04-10' }).id;
  assert.deepEqual(d.opening(id), [50000, '2026-04-10', '2026-04-10']);
  const card = d.ok(R.addAccount, { name: 'C', type: 'credit', owedCents: 12000, balanceDate: '2026-04-10' }).id;
  assert.deepEqual(d.opening(card), [-12000, '2026-04-10', '2026-04-10']);
});

test('editing to a current balance works the starting figure out from the entries up to that day', () => {
  const d = device();
  const id = d.account('A');
  d.entry(id, '2026-02-10', -1000);
  d.entry(id, '2026-03-05', -2000);
  d.entry(id, '2026-04-10', 700);
  d.entry(id, '2026-04-11', -9999);
  d.ok(R.editAccount, { id, openingBalanceCents: 80000, balanceDate: '2026-04-10' });
  // 800.00 = opening - 10 - 20 + 7; the entry dated later is not in it.
  assert.deepEqual(d.opening(id), [82300, '2026-02-10', '2026-04-10']);
  assert.equal(balanceThrough(d.data, id, '2026-04-10'), 80000);
  assert.equal(S.accountBalanceCents(d.data, id), 70001);
});

test('a current amount owed on a card or loan', () => {
  for (const type of ['credit', 'loan']) {
    const d = device();
    const id = d.account('A', { type, openingBalanceCents: 0 });
    d.entry(id, '2026-03-05', -2000);
    d.ok(R.editAccount, { id, owedCents: 50000, balanceDate: '2026-04-01' });
    assert.deepEqual(d.opening(id), [-48000, '2026-03-01', '2026-04-01']);
    assert.equal(balanceThrough(d.data, id, '2026-04-01'), -50000);
  }
});

test('a shown starting figure that no longer holds is refused', () => {
  const d = device();
  const id = d.account('A');
  d.entry(id, '2026-03-05', -2000);
  const result = d.run(R.editAccount, { id, openingBalanceCents: 80000, balanceDate: '2026-04-10', shownOpeningCents: 80000 });
  assert.equal(result.code, 'balance-changed');
});

test('an opening balance typed afterwards drops the day; a rename keeps everything', () => {
  const d = device();
  const id = d.ok(R.addAccount, { name: 'A', type: 'checking', openingBalanceCents: 50000, balanceDate: '2026-04-10' }).id;
  const was = d.get(id);
  d.ok(R.editAccount, { id, name: 'B' });
  assert.equal(d.get(id).openingUpdatedAt, was.openingUpdatedAt);
  assert.deepEqual(d.opening(id), [50000, '2026-04-10', '2026-04-10']);
  d.ok(R.editAccount, { id, openingBalanceCents: 60000 });
  assert.deepEqual(d.opening(id), [60000, '2026-04-10', undefined]);
});

// ---------------------------------------------------------------- the form

test('the form sends each kind, and only what changed', () => {
  const values = { ...blankAccount('2026-04-10'), name: 'C', type: 'credit', amount: '120' };
  assert.equal(values.balanceKind, 'opening');
  assert.deepEqual(addAccountCommand(values).input,
    { name: 'C', type: 'credit', openingDate: '2026-04-10', owedCents: 12000 });
  assert.deepEqual(addAccountCommand({ ...values, balanceKind: 'current' }).input,
    { name: 'C', type: 'credit', balanceDate: '2026-04-10', owedCents: 12000 });

  const d = device();
  const id = d.account('A');
  d.entry(id, '2026-03-05', -2000);
  const opened = accountValues(d.get(id), d.data, '2026-04-10');
  assert.deepEqual([opened.balanceKind, opened.amount, opened.openingDate], ['opening', '1,000.00', '2026-03-01']);
  assert.equal(editAccountCommand(opened, { ...opened }, id).unchanged, true);
  const current = { ...opened, balanceKind: 'current', amount: '980.00', openingDate: '2026-04-10' };
  d.ok(R.editAccount, editAccountCommand(opened, current, id).input);
  assert.deepEqual(d.opening(id), [100000, '2026-03-01', '2026-04-10']);
  const again = accountValues(d.get(id), d.data, '2026-05-01');
  assert.deepEqual([again.balanceKind, again.amount, again.openingDate], ['current', '980.00', '2026-04-10']);
  assert.equal(editAccountCommand(again, { ...again }, id).unchanged, true);
  d.ok(R.editAccount, editAccountCommand(again, { ...again, balanceKind: 'opening', amount: '1000.00', openingDate: '2026-03-01' }, id).input);
  assert.deepEqual(d.opening(id), [100000, '2026-03-01', undefined]);
});

test('changing the type keeps a current balance, turned round for a debt, with no minus zero', () => {
  const d = device();
  const id = d.ok(R.addAccount, { name: 'A', type: 'checking', openingBalanceCents: -500, balanceDate: '2026-04-10' }).id;
  const opened = accountValues(d.get(id), d.data, '2026-04-10');
  const turned = retypeAccount(opened, 'credit', true);
  assert.equal(turned.amount, '5.00');
  d.ok(R.editAccount, editAccountCommand(opened, turned, id).input);
  assert.deepEqual([d.get(id).type, ...d.opening(id)], ['credit', -500, '2026-04-10', '2026-04-10']);
  const zero = device();
  const none = zero.ok(R.addAccount, { name: 'Z', type: 'loan', owedCents: 0, balanceDate: '2026-04-10' }).id;
  assert.ok(Object.is(zero.get(none).openingBalanceCents, 0));
});

// ---------------------------------------------------------------- history imported after the balance was typed

const row = (date, cents, id) => ({ date, cents, payee: `Invented ${id}`, fitid: id });
const added = rows => rows.map(one => ({ date: one.date, cents: one.cents }));

// An import of `rows` into an account, with the answer to the question ('no', 'before', 'all' or none).
function imports(d, accountId, rows, answer, more = {}) {
  const plan = planImport(d.data, accountId, rows);
  assert.equal(plan.ok, true, plan.message);
  const account = d.get(accountId);
  const shown = answer && answer !== 'no' ? importShift(account, added(rows), answer) : undefined;
  return d.run(importWithAccounts, {
    plan, choices: {}, importId: more.importId ?? `imp-${rows[0].fitid}`,
    ...(answer && { includes: { [accountId]: { answer, ...shown?.changes } } }),
  });
}
const imported = (...args) => {
  const result = imports(...args);
  assert.equal(result.ok, true, `${result.code} ${result.message}`);
  args[0].data = result.data;
  return result;
};

const EARLY = [row('2026-01-05', -1000, 'e1'), row('2026-02-20', 3000, 'e2')];
const current = () => {
  const d = device();
  const id = d.ok(R.addAccount, { name: 'A', type: 'checking', openingBalanceCents: 50000, balanceDate: '2026-04-10' }).id;
  return { d, id };
};

test('history dated by the balance day is asked about, with yes the answer for a current balance', () => {
  const { d, id } = current();
  const question = importQuestion(d.get(id), added([...EARLY, row('2026-04-10', -5, 'e3'), row('2026-04-11', -7, 'e4')]));
  assert.deepEqual([question.choices, question.default, question.rows.length, question.date],
    [['no', 'all'], 'all', 3, '2026-04-10']);
  assert.equal(importQuestion(d.get(id), added([row('2026-04-11', -7, 'e4')])), null);
  assert.equal(imports(d, id, EARLY).code, 'include-unanswered');
});

test('yes: the opening figure and date move back and the balance stays; a second file is asked too', () => {
  const { d, id } = current();
  imported(d, id, [...EARLY, row('2026-04-11', -7, 'e4')], 'all');
  assert.deepEqual(d.opening(id), [48000, '2026-01-05', '2026-04-10']);
  assert.equal(balanceThrough(d.data, id, '2026-04-10'), 50000);
  assert.equal(S.accountBalanceCents(d.data, id), 49993);
  const later = [row('2026-03-15', -400, 'f1')];
  assert.equal(importQuestion(d.get(id), added(later)).default, 'all');
  imported(d, id, later, 'all');
  assert.equal(balanceThrough(d.data, id, '2026-04-10'), 50000);
});

test('no: the rows count on top and the opening figure stays', () => {
  const { d, id } = current();
  imported(d, id, EARLY, 'no');
  assert.deepEqual(d.opening(id), [50000, '2026-04-10', '2026-04-10']);
  assert.equal(S.accountBalanceCents(d.data, id), 52000);
});

test('an unmarked account has no default, and the opening day itself is a separate answer', () => {
  const d = device();
  const id = d.account('A');
  const rows = [row('2026-02-20', 3000, 'u1'), row('2026-03-01', -500, 'u2'), row('2026-03-02', -1, 'u3')];
  const question = importQuestion(d.get(id), added(rows));
  assert.deepEqual([question.choices, question.default], [['no', 'before', 'all'], null]);
  assert.deepEqual(importQuestion(d.get(id), added([rows[0]])).choices, ['no', 'before']);
  assert.deepEqual(importQuestion(d.get(id), added([rows[1]])).choices, ['no', 'all']);
  const before = device(d.data);
  imported(before, id, rows, 'before');
  assert.deepEqual(before.opening(id), [97000, '2026-02-20', '2026-02-28']);
  assert.equal(balanceThrough(before.data, id, '2026-02-28'), 100000);
  const all = device(d.data);
  imported(all, id, rows, 'all');
  assert.deepEqual(all.opening(id), [97500, '2026-02-20', '2026-03-01']);
  assert.equal(balanceThrough(all.data, id, '2026-03-01'), 100000);
});

test('an answer given about other figures is refused, and nothing is written', () => {
  const { d, id } = current();
  const plan = planImport(d.data, id, EARLY);
  const result = d.run(importWithAccounts, { plan, choices: {}, includes: { [id]: {
    answer: 'all', openingBalanceCents: 1, openingDate: '2026-01-05', balanceDate: '2026-04-10' } } });
  assert.equal(result.code, 'changed');
});

test('a card keeps the amount owed', () => {
  const d = device();
  const id = d.ok(R.addAccount, { name: 'C', type: 'credit', owedCents: 20000, balanceDate: '2026-04-10' }).id;
  imported(d, id, [row('2026-03-02', -5000, 'c1')], 'all');
  assert.deepEqual(d.opening(id), [-15000, '2026-03-02', '2026-04-10']);
  assert.equal(balanceThrough(d.data, id, '2026-04-10'), -20000);
});

test('an existing Bitcoin account on the other side of the transfers is asked about and kept', () => {
  const { d, id } = current();
  const coin = d.ok(R.addAccount, { name: 'X - Bitcoin', type: 'bitcoin', openingSats: 5000, openingBalanceCents: 30000,
    balanceDate: '2026-04-10' }).id;
  const rows = [{ ...row('2026-03-02', -10000, 'b1'), bitcoin: true, sats: 1000 }];
  const plan = planImport(d.data, id, rows);
  const input = { plan, choices: {}, transferTo: coin };
  assert.equal(d.run(importWithAccounts, input).code, 'include-unanswered');
  d.ok(importWithAccounts, { ...input, includes: {
    [id]: { answer: 'all', ...importShift(d.get(id), added(rows), 'all').changes },
    [coin]: { answer: 'all', ...importShift(d.get(coin), [{ date: '2026-03-02', cents: 10000, sats: 1000 }], 'all').changes },
  } });
  assert.equal(balanceThrough(d.data, id, '2026-04-10'), 50000);
  assert.equal(balanceThrough(d.data, coin, '2026-04-10'), 30000);
});

test('an account made by the import with a current balance comes to that figure', () => {
  const d = device();
  const rows = [row('2026-03-02', -1000, 'n1'), row('2026-04-20', 250, 'n2')];
  const stand = S.makeAccount({ name: 'n', type: 'checking', openingBalanceCents: 0, openingDate: '1900-01-01' }, now(), 'new-1');
  const plan = planImport({ ...d.data, accounts: [stand] }, 'new-1', rows);
  d.ok(importWithAccounts, { plan, choices: {}, account: {
    id: 'new-1', name: 'N', type: 'checking', openingBalanceCents: 40000, balanceDate: '2026-04-10' } });
  assert.deepEqual(d.opening('new-1'), [41000, '2026-03-02', '2026-04-10']);
  assert.equal(S.accountBalanceCents(d.data, 'new-1'), 40250);
});

test('a finished statement reads short until the imported rows are ticked', () => {
  const d = device();
  const id = d.ok(R.addAccount, { name: 'A', type: 'checking', openingBalanceCents: 50000, balanceDate: '2026-04-10' }).id;
  d.ok(R.finishReconcile, { accountId: id, statementDate: '2026-04-10', endingBalanceCents: 50000,
    ticked: tickedShown(reconcileView(d.data, id, 50000)) });
  imported(d, id, EARLY, 'all');
  d.ok(R.tickThrough, { accountId: id, through: '2026-04-10', expected: R.throughDate(reconcileView(d.data, id), '2026-04-10') });
  assert.equal(reconcileView(d.data, id, 50000).differenceCents, 0);
});

// ---------------------------------------------------------------- Undo

// The unsaved line of one record, undone.
function undo(d, saved, find) {
  const line = changeLines(d.data, saved).find(find);
  assert.ok(line, 'no such line');
  const result = undoLine(d.data, saved, line);
  if (result.ok) d.data = result.data;
  return result;
}
const entryOf = fitid => l => l.collection === 'entries' && l.now?.fitid === fitid;
const accountLine = id => l => l.collection === 'accounts' && l.id === id;
const lines = (d, saved) => changeLines(d.data, saved).filter(l => l.collection !== 'importProfiles').map(l => l.collection);

test('Undo of the import takes the rows and the move back together', () => {
  const { d, id } = current();
  const saved = d.data;
  imported(d, id, EARLY, 'all');
  assert.equal(undo(d, saved, accountLine(id)).code, 'import-first');
  assert.equal(undo(d, saved, entryOf('e1')).ok, true);
  assert.deepEqual(d.get(id), saved.accounts[0]);
  assert.deepEqual(d.data.entries, []);
  assert.deepEqual(lines(d, saved), []);
});

test('Undo works where the account was never saved', () => {
  const d = device();
  const saved = d.data;
  const id = d.ok(R.addAccount, { name: 'A', type: 'checking', openingBalanceCents: 50000, balanceDate: '2026-04-10' }).id;
  imported(d, id, EARLY, 'all');
  assert.equal(undo(d, saved, entryOf('e1')).ok, true);
  assert.deepEqual(d.opening(id), [50000, '2026-04-10', '2026-04-10']);
  assert.deepEqual(d.data.entries, []);
});

test('two backdated imports are undone in either order, a rename between them kept', () => {
  for (const order of [['e1', 'g1'], ['g1', 'e1']]) {
    const d = device();
    const id = d.account('A');
    const saved = d.data;
    imported(d, id, EARLY, 'before');
    d.ok(R.editAccount, { id, name: 'Renamed' });
    imported(d, id, [row('2025-12-05', -250, 'g1')], 'all');
    assert.deepEqual(d.opening(id), [98250, '2025-12-05', '2026-02-28']);
    assert.equal(undo(d, saved, entryOf(order[0])).ok, true);
    assert.equal(balanceThrough(d.data, id, '2026-02-28'), 100000);
    assert.equal(d.opening(id)[1], order[0] === 'e1' ? '2025-12-05' : '2026-01-05');
    assert.equal(undo(d, saved, entryOf(order[1])).ok, true);
    assert.deepEqual(d.opening(id), [100000, '2026-03-01', undefined]);
    assert.equal(d.get(id).name, 'Renamed');
    assert.equal(d.get(id).openingUpdatedAt, saved.accounts[0].openingUpdatedAt);
  }
});

test('Undo of the second import leaves the first, already saved, and its move', () => {
  const d = device();
  const id = d.account('A');
  imported(d, id, EARLY, 'before');
  const saved = d.data;
  imported(d, id, [row('2025-12-05', -250, 'g1')], 'all');
  assert.equal(undo(d, saved, entryOf('g1')).ok, true);
  assert.deepEqual(d.get(id), saved.accounts[0]);
});

test('an opening balance typed after the import stands when the import is undone', () => {
  const { d, id } = current();
  const saved = d.data;
  imported(d, id, EARLY, 'all');
  d.ok(R.editAccount, { id, openingBalanceCents: 12345 });
  assert.equal(undo(d, saved, entryOf('e1')).ok, true);
  assert.equal(d.get(id).openingBalanceCents, 12345);
});

test('an imported row since turned into a transfer is still taken back with its share of the move', () => {
  const { d, id } = current();
  const other = d.account('B');
  const saved = d.data;
  imported(d, id, EARLY, 'all');
  const entry = d.data.entries.find(r => r.fitid === 'e1');
  const asked = d.run(R.toTransfer, { id: entry.id, otherAccountId: other });
  d.ok(R.toTransfer, { id: entry.id, otherAccountId: other, confirm: asked.confirm });
  assert.equal(undo(d, saved, l => l.collection === 'entries' && l.now?.type === 'transfer').ok, true);
  // The other row of the import is still there, and the balance on the day is still the one typed.
  assert.ok(d.data.entries.some(r => r.fitid === 'e2' && !r.deletedAt));
  assert.equal(balanceThrough(d.data, id, '2026-04-10'), 50000);
  assert.equal(undo(d, saved, entryOf('e2')).ok, true);
  assert.deepEqual(d.opening(id), [50000, '2026-04-10', '2026-04-10']);
});

test('two devices importing different history: the copies differ in the opening balance and it is named', () => {
  const { d, id } = current();
  const base = d.data;
  const [a, b] = [device(base), device(base)];
  imported(a, id, EARLY, 'all');
  imported(b, id, [row('2026-03-15', -400, 'f1')], 'all');
  const { result } = merge(a.data, b.data, manifest, { now: t(5) });
  const found = S.droppedAmounts(a.data, b.data, result, serialize(base));
  assert.ok(found.some(one => one.collection === 'accounts' && one.field === 'openingBalanceCents'));
});

test('applyImport on its own never moves an opening balance', () => {
  const { d, id } = current();
  const result = applyImport(d.data, planImport(d.data, id, EARLY), {}, now());
  assert.deepEqual(result.data.accounts, d.data.accounts);
});

test('the store takes every such Undo as a way back to the saved copy', async () => {
  const unsavedAccount = () => {
    const d = device();
    const saved = d.data;
    const id = d.ok(R.addAccount, { name: 'N', type: 'checking', openingBalanceCents: 1, balanceDate: '2026-04-10' }).id;
    imported(d, id, EARLY, 'all');
    return { d, saved };
  };
  const twoImports = () => {
    const d = device();
    const id = d.account('A');
    const saved = d.data;
    imported(d, id, EARLY, 'before');
    d.ok(R.editAccount, { id, name: 'Renamed' });
    imported(d, id, [row('2025-12-05', -250, 'g1')], 'all');
    return { d, saved };
  };
  for (const made of [unsavedAccount, twoImports]) {
    const { d, saved } = made();
    const store = openStore({ manifest, backend: memoryBackend(), now });
    assert.equal((await store.create(d.data)).ok, true);
    assert.equal(undo(d, saved, entryOf('e1')).ok, true);
    const written = await store.change(() => d.data, { saved });
    assert.equal(written.ok, true, written.message);
  }
});

// ---------------------------------------------------------------- Undo after another device's copy was merged in

// Device A imports, then merges B's saved file, `later` saying whose import was made second. A undoes its own import.
function mergedUndo(rowsA, rowsB, later) {
  const { d, id } = current();
  const [a, b] = [device(d.data), device(d.data)];
  const runA = () => imported(a, id, rowsA, 'all', { importId: 'imp-a' });
  const runB = () => imported(b, id, rowsB, 'all', { importId: 'imp-b' });
  if (later === 'a') { runB(); runA(); } else { runA(); runB(); }
  const saved = b.data;
  a.data = merge(a.data, saved, manifest, { now: new Date(clock += 1000).toISOString() }).result;
  const merged = a.get(id);
  const line = changeLines(a.data, saved).find(l => l.collection === 'entries' && l.together
    && (l.now.imports ?? []).some(note => note.id === 'imp-a'));
  assert.ok(line);
  const result = undoLine(a.data, saved, line);
  assert.equal(result.ok, true, result.message);
  a.data = result.data;
  return { a, id, saved, merged };
}
const liveRows = d => d.data.entries.filter(r => !r.deletedAt).map(r => r.fitid).sort();

test('the same file on two devices: Undo of one import leaves the rows and the move of the other', () => {
  for (const later of ['a', 'b']) {
    const { a, id, saved } = mergedUndo(EARLY, EARLY, later);
    assert.deepEqual(liveRows(a), ['e1', 'e2']);
    assert.deepEqual(a.opening(id), [48000, '2026-01-05', '2026-04-10'], later);
    // Where this device's time was the later, it stays; nothing of the account is left unsaved.
    assert.deepEqual(changeLines(a.data, saved).filter(l => l.collection === 'accounts'), []);
    assert.equal(balanceThrough(a.data, id, '2026-04-10'), 50000);
  }
});

const OTHER = [row('2026-03-15', -400, 'f1')];

test('different files, the other device’s opening balance kept: Undo does not add this move to it', () => {
  const { a, id, saved } = mergedUndo(EARLY, OTHER, 'b');
  assert.deepEqual(liveRows(a), ['f1']);
  assert.deepEqual(a.get(id), saved.accounts[0]);
  assert.equal(balanceThrough(a.data, id, '2026-04-10'), 50000);
});

// The documented limit: the merge already lost the other move, so its rows count on top of this one's.
test('different files, this device’s opening balance kept: Undo takes its own move back', () => {
  const { a, id, merged } = mergedUndo(EARLY, OTHER, 'a');
  assert.equal(merged.openingBalanceCents, 48000);
  assert.deepEqual(liveRows(a), ['f1']);
  assert.equal(a.get(id).openingBalanceCents, 50000);
  assert.equal(balanceThrough(a.data, id, '2026-04-10'), 49600);
});
