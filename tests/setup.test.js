// Slice 7 task 1: the guided budget setup, pure logic. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { deleteRecord, editRecord, effectiveMark, liveIds, merge, setMark } from '../app/kit/merge.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import { run } from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { mapRows, parseCsv, suggestProfile } from '../app/js/bankfile.js';
import { startingProfile } from '../app/js/importpreview.js';
import { applyImport, planImport, saveProfile } from '../app/js/importing.js';
import { accountList } from '../app/js/view.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { undoQuestion } from '../app/js/savewording.js';
import * as G from '../app/js/setup.js';
import { payeeGroupKey } from '../app/js/payees.js';
import { queue } from '../app/js/recurring.js';
import { acceptItem, ruleToken } from '../app/js/recurringcommands.js';

const { manifest } = S;
const spec = manifest.collections.entries;
const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const NOW = t(100_000);
const LATER = t(200_000);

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
const live = data => data.entries.filter(r => liveIds(data, manifest).get('entries').has(r.id));
const ok = result => {
  assert.equal(result.ok, true, result.message);
  return result;
};
const balance = data => accountList(data).map(a => a.balanceCents);
const imported = (data, accountId, rows, id = `i-${accountId}`) => {
  const plan = ok(planImport(data, accountId, rows));
  return ok(applyImport(data, plan, {}, t(50), { importId: id })).data;
};
const row = (over = {}) => ({ line: 2, date: '2026-03-01', payee: 'To savings', memo: '', cents: -10_000, ...over });
const classes = (data, accountId, rows) => planImport(data, accountId, rows).items.map(i => i.class);

// Out of a1 and into a2 five days later, once with each kind of ID and once with none from the bank.
const OUT = [row({ fitid: 'F-out' }), row({ cents: -20_000, txId: 'T-out' }), row({ cents: -30_000 })];
const IN = [row({ date: '2026-03-06', payee: 'From checking', cents: 10_000, fitid: 'F-in' }),
  row({ date: '2026-03-06', payee: 'From checking', cents: 20_000, txId: 'T-in' }),
  row({ date: '2026-03-06', payee: 'From checking', cents: 30_000 })];
const both = () => imported(imported(register(), 'a1', OUT), 'a2', IN);
const pairUp = data => ok(G.applyPairs(data, { pairs: G.transferPairs(data).pairs }, NOW));

test('pairs: opposite cents, other account, within five days, each entry once', () => {
  const data = register({ entries: [
    entry('o1', { amountCents: -500 }), entry('i1', { accountId: 'a2', amountCents: 500, date: '2026-02-06' }),
    entry('o2', { amountCents: -700 }), entry('i2', { accountId: 'a2', amountCents: 700, date: '2026-02-07' }),
    entry('o3', { amountCents: -900 }), entry('i3', { amountCents: 900 }),
    entry('o4', { amountCents: -100 }), entry('i4', { accountId: 'a2', amountCents: 100 }),
    entry('i5', { accountId: 'a3', amountCents: 100, date: '2026-02-02' }),
    entry('o6', { amountCents: -300, splits: whole('c1', -300) }), entry('i6', { accountId: 'a2', amountCents: 300 }),
  ] });
  const { pairs } = G.transferPairs(data);
  assert.deepEqual(pairs.map(p => [p.outId, p.inId, p.ambiguous, p.preselect]),
    [['o1', 'i1', false, true], ['o4', 'i4', true, false], ['o6', 'i6', false, false]]);
  assert.deepEqual(pairs[1].otherIns, ['i5']);
  assert.equal(pairs[2].categorised, true);
});

test('pairs: applying keeps balances and both bank IDs, and each file reads as imported', () => {
  const data = both();
  const before = balance(data);
  const result = pairUp(data);
  assert.equal(result.paired, 3);
  assert.deepEqual(balance(result.data), before);
  assert.equal(live(result.data).length, 3);
  for (const record of live(result.data)) {
    assert.equal(record.type, 'transfer');
    assert.equal(effectiveMark(record, spec, 'from'), 'cleared');
    assert.equal(effectiveMark(record, spec, 'to'), 'cleared');
    assert.deepEqual(spec.validate(record), []);
  }
  assert.deepEqual(classes(result.data, 'a1', OUT), ['imported', 'imported', 'imported']);
  assert.deepEqual(classes(result.data, 'a2', IN), ['imported', 'imported', 'imported']);
  assert.deepEqual(S.doubleCounted(result.data), []);
  assert.deepEqual(S.duplicateBankIds(result.data), []);
  assert.deepEqual(S.reimports(result.data), []);
  assert.ok(result.dropped.some(d => d.field === 'payee' && d.side === 'to'));
  assert.equal(G.transferPairs(result.data).pairs.length, 0);
});

test('pairs: a row ID that a bank ID replaced is still remembered', () => {
  const csv = [row({ date: '2026-03-06', payee: 'From checking', cents: 10_000 })];
  const qfx = [{ ...csv[0], fitid: 'F-late' }];
  let data = imported(imported(register(), 'a1', [OUT[0]]), 'a2', csv);
  const plan = planImport(data, 'a2', qfx);
  data = ok(applyImport(data, plan, { 0: 'match' }, t(60), { importId: 'again' })).data;
  const paired = pairUp(data).data;
  assert.deepEqual(classes(paired, 'a2', csv), ['imported']);
  assert.deepEqual(classes(paired, 'a2', qfx), ['imported']);
});

test('pairs: a hand-typed far side is still offered to its bank row', () => {
  const data = register({ entries: [entry('o', { amountCents: -500, date: '2026-02-01' }),
    entry('i', { accountId: 'a2', amountCents: 500, date: '2026-02-06' })] });
  const paired = pairUp(data).data;
  assert.deepEqual(classes(paired, 'a2', [row({ date: '2026-02-06', cents: 500, fitid: 'x' })]), ['maybe']);
});

test('pairs: all or none, and a reconciled or changed entry stops it', () => {
  const data = both();
  const { pairs } = G.transferPairs(data);
  const gone = { ...data, entries: data.entries.map(r => (r.id === pairs[2].inId ? deleteRecord(r, spec, t(60)) : r)) };
  assert.equal(G.applyPairs(gone, { pairs }, NOW).code, 'changed');
  const marked = { ...data, entries: data.entries.map(r => (r.id === pairs[0].outId
    ? setMark(r, spec, 'status', 'reconciled', t(60)) : r)) };
  assert.equal(G.applyPairs(marked, { pairs }, NOW).ok, false);
  assert.equal(G.transferPairs(marked).pairs.length, 2);
  assert.equal(G.transferPairs(marked).reconciledLeftOut, 1);
  assert.equal(G.applyPairs(data, { pairs: [pairs[0], pairs[0]] }, NOW).code, 'twice');
});

const undoAll = (data, saved) => {
  const lines = changeLines(data, saved);
  const line = lines.find(l => l.collection === 'entries' && l.now?.type === 'transfer' && l.kind === 'added');
  return { lines, line, result: ok(undoLine(data, saved, line)) };
};

test('pairs: one Undo takes back the whole apply, after a save', () => {
  const saved = both();
  const data = pairUp(saved).data;
  const { line, result } = undoAll(data, saved);
  assert.equal(line.together.length, 9);
  assert.equal(live(result.data).length, 6);
  assert.deepEqual(balance(result.data), balance(saved));
  assert.deepEqual(changeLines(result.data, saved).filter(l => l.collection === 'entries'), []);
  // And it can be applied again.
  assert.equal(pairUp(result.data).paired, 3);
});

test('pairs: Undo with the imports not yet saved brings the entries back', () => {
  const saved = register();
  const before = both();
  const data = pairUp(before).data;
  const { lines, line, result } = undoAll(data, saved);
  assert.equal(line.together.length, 3);
  assert.equal(live(result.data).length, 6);
  assert.deepEqual(balance(result.data), balance(before));
  const said = undoQuestion({ lines, data, saved }, line).join(' ');
  assert.match(said, /come back/);
  assert.doesNotMatch(said, /neither record/);
  assert.deepEqual(classes(result.data, 'a1', OUT), ['imported', 'imported', 'imported']);
});

test('pairs: two devices pairing the same entries make one set of transfers', () => {
  const data = both();
  const one = pairUp(data).data;
  const two = ok(G.applyPairs(data, { pairs: G.transferPairs(data).pairs }, LATER)).data;
  const { result } = merge(one, two, manifest, { now: t(900_000) });
  assert.equal(live(result).length, 3);
  assert.deepEqual(balance(result), balance(data));
});

test('pairs: the far entry changed elsewhere and kept live is reported as counted twice', () => {
  const data = both();
  const paired = pairUp(data).data;
  const inId = G.transferPairs(data).pairs[0].inId;
  const other = { ...data, entries: data.entries.map(r => (r.id === inId
    ? editRecord(r, { memo: 'kept' }, spec, LATER) : r)) };
  const { result } = merge(paired, other, manifest, { now: t(900_000) });
  assert.ok(S.doubleCounted(result).some(one => one.oldId === inId));
});

test('payee keys ignore numbering and keep unlike payees apart', () => {
  const key = payeeGroupKey;
  assert.equal(key('EXAMPLE MART #0423 REF 9A8B7C'), key('Example Mart 1188 ref 1Q2W3E'));
  assert.equal(key('POS PURCHASE EXAMPLE MART 07/12'), 'example mart');
  assert.equal(key('SQ *CORNER CAFE'), 'corner cafe');
  assert.equal(key('7-Eleven 34012'), '7-eleven');
  assert.equal(key('7-11 #22'), '7-11');
  assert.notEqual(key('CHECK 101'), key('CHECK 102'));
  assert.notEqual(key('ATM WITHDRAWAL 0001'), key('ATM WITHDRAWAL 0002'));
  assert.notEqual(key('Zelle payment to Sam'), key('Zelle payment to Alex'));
});

test('payee groups: biggest first, money in apart, one category for the group, splits never replaced', () => {
  const data = register({ entries: [
    entry('g1', { payee: 'EXAMPLE MART #1', amountCents: -1000, bankCategory: 'Category c1' }),
    entry('g2', { payee: 'EXAMPLE MART #22', amountCents: -2000 }),
    entry('g3', { payee: 'EXAMPLE MART #3', amountCents: 500 }),
    entry('g4', { payee: 'EXAMPLE MART #4', amountCents: -300, splits: whole('c2', -300) }),
    entry('p1', { payee: 'Payroll', amountCents: 90_000, bankCategory: 'Transfer' }),
  ] });
  const { groups } = G.payeeGroups(data);
  assert.deepEqual(groups.map(g => [g.direction, g.count, g.totalCents]),
    [['in', 1, 90_000], ['out', 2, -3000], ['in', 1, 500]]);
  assert.equal(groups[0].bankCategory, null);
  assert.deepEqual(groups[1].bankCategory, { name: 'Category c1', count: 1, categoryId: 'c1' });
  assert.equal(groups[1].lastCategoryId, null);
  const result = ok(G.applyCategory(data, { ids: [...groups[1].ids, 'g4', 'nothing'], categoryId: 'c1' }, NOW));
  assert.equal(result.categorised, 2);
  assert.deepEqual(result.skipped, { categorised: 1, reconciled: 0, gone: 1 });
  assert.deepEqual(result.data.entries.find(r => r.id === 'g4').splits, whole('c2', -300));
  assert.deepEqual(result.data.entries.find(r => r.id === 'g1').payee, 'EXAMPLE MART #1');
  assert.deepEqual(result.data.entries.find(r => r.id === 'g2').splits, whole('c1', -2000));
});

test('payee groups: a reconciled entry is left alone and counted', () => {
  const marked = setMark(entry('r'), spec, 'status', 'reconciled', t(3));
  const data = register({ entries: [marked] });
  assert.equal(G.payeeGroups(data).groups.length, 0);
  assert.equal(G.payeeGroups(data).reconciledLeftOut, 1);
  const result = ok(G.applyCategory(data, { ids: ['r'], categoryId: 'c1' }, NOW));
  assert.equal(result.skipped.reconciled, 1);
  assert.equal(result.data, data);
});

test('starter categories: only when asked, existing names skipped, no Transfer', () => {
  const data = register({ categories: [category('c1', { name: 'groceries', archived: true })] });
  const result = ok(G.addStarterCategories(data, {}, NOW));
  assert.deepEqual(result.skipped, ['Groceries']);
  assert.equal(result.data.categories.length, G.STARTER_CATEGORIES.length);
  assert.ok(!result.added.some(name => /transfer/i.test(name)));
  assert.equal(ok(G.addStarterCategories(result.data, {}, NOW)).added.length, 0);
  assert.deepEqual(ok(G.addStarterCategories(register(), { names: ['Fuel'] }, NOW)).added, ['Fuel']);
});

const months = (n, make) => Array.from({ length: n }, (_, i) => make(String(i + 1).padStart(2, '0')));
const spend = (categoryId, mm, cents, accountId = 'a1') => entry(`${categoryId}-${mm}`, {
  date: `2026-${mm}-10`, amountCents: -cents, splits: whole(categoryId, -cents), accountId,
});
const year = () => register({ entries: [
  ...months(8, mm => spend('c1', mm, 1001)),
  ...months(7, mm => spend('c2', mm, 500)),
  entry('dec', { date: '2026-12-01', amountCents: -77 }),
] });

test('proposals: monthly where two thirds of the months have it, else the yearly total', () => {
  const got = G.proposals(year(), 2027);
  assert.equal(got.coveredMonths, 12);
  assert.deepEqual(got.uncategorised, { outCents: 77, inCents: 0 });
  const [a, b] = got.lines;
  assert.deepEqual([a.categoryId, a.how, a.actualCents, a.monthlyCents, a.yearlyCents, a.scaledCents, a.roundingCents],
    ['c1', 'month', 8008, 667, 8004, 8008, -4]);
  assert.deepEqual([b.categoryId, b.how, b.actualCents, b.monthlyCents, b.yearlyCents, b.scaledCents],
    ['c2', 'year', 3500, null, 3500, 3500]);
});

test('proposals: short years are scaled on request, and refunds and transfers are handled', () => {
  const data = register({ entries: [
    ...months(6, mm => spend('c1', mm, 1000)),
    entry('back', { date: '2026-02-11', amountCents: 9000, splits: whole('c2', 9000) }),
    S.makeTransfer({ fromAccountId: 'a1', toAccountId: 'a2', amountCents: 5000, date: '2026-03-01' }, t(2), 'move'),
    entry('pay', { date: '2026-01-15', amountCents: 4000, splits: whole('i1', 4000) }),
  ] });
  const got = G.proposals(data, 2027);
  assert.equal(got.coveredMonths, 6);
  assert.deepEqual(got.lines.map(l => [l.categoryId, l.how, l.yearlyCents, l.scaledCents]),
    [['c1', 'month', 12_000, 12_000], ['i1', 'year', 4000, 8000]]);
  assert.deepEqual(got.leftOut.map(l => [l.categoryId, l.actualCents]), [['c2', -9000]]);
  assert.equal(G.proposals(register(), 2027).coveredMonths, 0);
});

test('proposals: at least two thirds of the months on record, and at least three, make a monthly line', () => {
  // `paid` months of c1 out of `covered`; c2 in every month says how long the record is.
  const how = (paid, covered) => {
    const data = register({ entries: [
      ...months(covered, mm => spend('c2', mm, 500)), ...months(paid, mm => spend('c1', mm, 100_000)),
    ] });
    const line = G.proposals(data, 2027).lines.find(l => l.categoryId === 'c1');
    return [line.how, line.monthlyCents];
  };
  assert.deepEqual(how(6, 6), ['month', 100_000]);
  assert.deepEqual(how(3, 3), ['month', 100_000]);
  assert.deepEqual(how(2, 2), ['year', null]);
  assert.deepEqual(how(2, 3), ['year', null]);
  assert.deepEqual(how(3, 4), ['month', 75_000]);
  assert.deepEqual(how(6, 9), ['month', 66_667]);
  assert.equal(how(5, 9)[0], 'year');
  assert.equal(how(8, 12)[0], 'month');
  assert.equal(how(7, 12)[0], 'year');
});

test('writing: twelve even months, and existing amounts are kept unless replaced', () => {
  const data = { ...year(), annualBudgets: [S.makeAnnualBudget({ year: 2027, categoryId: 'c2', annualCents: 42 }, t(3))],
    budgetMonths: [S.makeBudgetMonth({ month: '2027-03', categoryId: 'c2', budgetedCents: 9 }, t(3))] };
  const { lines } = G.proposals(data, 2027);
  const items = lines.map(l => ({
    categoryId: l.categoryId, how: l.how, cents: l.how === 'month' ? l.monthlyCents : l.yearlyCents,
    existing: l.existing,
  }));
  const first = ok(G.writeProposals(data, { year: 2027, items }, NOW));
  assert.deepEqual([first.set, first.kept], [['c1'], ['c2']]);
  assert.equal(first.data.annualBudgets.find(r => r.id === 'ab:2027:c1').annualCents, 8004);
  assert.equal(first.data.annualBudgets.find(r => r.id === 'ab:2027:c2').annualCents, 42);
  const second = ok(G.writeProposals(data,
    { year: 2027, items: items.map(i => ({ ...i, replace: true })) }, NOW));
  assert.equal(second.data.annualBudgets.find(r => r.id === 'ab:2027:c2').annualCents, 3500);
  assert.ok(second.data.budgetMonths[0].deletedAt);
  // What was shown is no longer what is there.
  const moved = { ...data, budgetMonths: [] };
  assert.equal(G.writeProposals(moved, { year: 2027, items: items.map(i => ({ ...i, replace: true })) }, NOW).code,
    'changed-elsewhere');
});

const CSV = 'Date,Description,Amount,Category\n2026-01-05,Example Grocer,-12.00,Food\n';

test('the bank’s category: suggested, saved in the layout, kept on the entry', () => {
  const table = parseCsv(CSV);
  assert.equal(suggestProfile(table.header).categoryCol, 'Category');
  const { profile } = startingProfile(register(), 'Bank', table);
  const { rows } = mapRows(table, profile);
  assert.equal(rows[0].bankCategory, 'Food');
  const saved = ok(saveProfile(register(), { institution: 'Bank', header: table.header, mapping: profile }, t(5))).data;
  assert.equal(saved.importProfiles[0].categoryCol, 'Category');
  // A layout saved without it still picks it up.
  const old = ok(saveProfile(register(), { institution: 'Bank', header: table.header,
    mapping: { ...profile, categoryCol: undefined } }, t(5))).data;
  assert.equal(startingProfile(old, 'Bank', table).profile.categoryCol, 'Category');
  const [record] = imported(register(), 'a1', rows).entries;
  assert.equal(record.bankCategory, 'Food');
  assert.deepEqual(spec.validate(record), []);
});

test('the bank’s category never restores a deleted entry or breaks a mark, and Undo takes it off', () => {
  const rows = [row({ fitid: 'F', bankCategory: 'Food', cents: -2500, date: '2026-02-01', payee: 'Example Grocer' })];
  const held = setMark(entry('e'), spec, 'status', 'reconciled', t(3));
  const saved = register({ entries: [held] });
  const plan = planImport(saved, 'a1', rows);
  const data = ok(applyImport(saved, plan, { 0: 'match' }, NOW, { importId: 'm' })).data;
  assert.equal(data.entries[0].bankCategory, 'Food');
  assert.equal(effectiveMark(data.entries[0], spec, 'status'), 'reconciled');
  const gone = { ...saved, entries: [deleteRecord(held, spec, t(4))] };
  const { result } = merge(data, gone, manifest, { now: t(900_000) });
  assert.equal(live(result).length, 0);
  const [line] = changeLines(data, saved).filter(l => l.collection === 'entries');
  const undone = ok(undoLine(data, saved, line)).data;
  assert.equal(undone.entries[0].bankCategory, undefined);
});

test('the store takes each command, and the Undo, as one change', async () => {
  const store = openStore({ manifest, backend: memoryBackend() });
  assert.equal((await store.create(both())).ok, true);
  const saved = (await store.load()).data;
  const applied = ok(await run(store, G.applyPairs, { pairs: G.transferPairs(saved).pairs }, new Date(NOW)));
  assert.equal(applied.paired, 3);
  const now = (await store.load()).data;
  const line = changeLines(now, saved).find(l => l.now?.type === 'transfer');
  let result;
  const written = await store.change(held => {
    result = undoLine(held, saved, line);
    return result.ok ? result.data : null;
  }, { saved });
  assert.equal(written.ok, true, written.message);
  assert.equal(live((await store.load()).data).length, 6);
  ok(await run(store, G.addStarterCategories, {}, new Date(NOW)));
  const [group] = G.payeeGroups((await store.load()).data).groups;
  assert.equal(ok(await run(store, G.applyCategory, { ids: group.ids, categoryId: 'c1' }, new Date(LATER))).categorised,
    group.count);
});

// Charges on the given dates.
const charges = (payee, dates, cents = -999, over = {}) => dates.map((date, i) => entry(`${payee}-${cents}-${i}`, {
  payee, date, amountCents: Array.isArray(cents) ? cents[i] : cents, ...over,
}));
const monthly = (day, n = 6) => months(n, mm => `2026-${mm}-${day}`);
const found = entries => G.recurringPayments(register({ entries }));

test('recurring: intervals, next date after the last one, steady, changed and varying amounts', () => {
  const list = found([
    ...charges('Stream', ['2026-01-15', '2026-02-16', '2026-03-15', '2026-04-15', '2026-05-15', '2026-06-15'],
      [-999, -999, -999, -1299, -1299, -1299]),
    ...charges('Power', monthly('03'), [-5000, -9000, -7000, -4000, -6000, -8000]),
    ...charges('Gym', ['2026-05-25', '2026-06-01', '2026-06-08', '2026-06-15']),
    ...charges('Cleaner', ['2026-05-04', '2026-05-18', '2026-06-01', '2026-06-15']),
    ...charges('Water', ['2026-01-10', '2026-04-10', '2026-07-09']),
    ...charges('Domain', ['2025-06-20', '2026-06-20']),
    ...charges('Payroll', ['2026-04-15', '2026-04-30', '2026-05-15', '2026-05-29', '2026-06-15', '2026-06-30'], 150_000),
    ...charges('Twice', ['2026-01-05', '2026-02-05']),
    ...charges('Grocer', monthly('07', 4), [-100, -9000, -300, -2000]),
  ]);
  const by = Object.fromEntries(list.map(one => [one.payee, one]));
  assert.deepEqual(Object.keys(by).sort(),
    ['Cleaner', 'Domain', 'Gym', 'Payroll', 'Power', 'Stream', 'Water']);
  assert.deepEqual([by.Stream.frequency, by.Stream.amount.kind, by.Stream.amount.cents, by.Stream.nextDate],
    ['monthly', 'price-changed', 1299, '2026-07-15']);
  assert.deepEqual([by.Power.amount.kind, by.Power.amount.cents], ['varying', 6000]);
  assert.deepEqual([by.Gym.frequency, by.Gym.nextDate], ['weekly', '2026-06-22']);
  assert.deepEqual([by.Cleaner.frequency, by.Cleaner.nextDate], ['every two weeks', '2026-06-29']);
  assert.deepEqual([by.Water.frequency, by.Water.nextDate], ['quarterly', '2026-10-10']);
  assert.deepEqual([by.Domain.frequency, by.Domain.certain, by.Domain.preselect, by.Domain.nextDate],
    ['yearly', false, false, '2027-06-20']);
  assert.deepEqual([by.Payroll.frequency, by.Payroll.direction, by.Payroll.pattern.days, by.Payroll.nextDate],
    ['twice a month', 'in', [15, 'last'], '2026-07-15']);
  assert.equal(by.Stream.yearlyCents, 15_588);
});

test('recurring: stopped, several under one name, transfers and month ends', () => {
  const list = found([
    ...charges('Old', monthly('05', 3)),
    ...charges('Store bill', monthly('02'), -299),
    ...charges('Store bill', monthly('20'), -1099),
    ...charges('Rent', ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']),
    S.makeTransfer({ fromAccountId: 'a1', toAccountId: 'a2', amountCents: 5000, date: '2026-01-01' }, t(2), 't1'),
    ...['02', '03'].map(mm => S.makeTransfer(
      { fromAccountId: 'a1', toAccountId: 'a2', amountCents: 5000, date: `2026-${mm}-01` }, t(2), `t${mm}`,
    )),
  ]);
  assert.deepEqual(list.map(one => [one.payee, one.amount.cents, one.stopped]).sort(), [
    ['Old', 999, true], ['Rent', 999, false], ['Store bill', 1099, false], ['Store bill', 299, false],
  ]);
  const rent = list.find(one => one.payee === 'Rent');
  assert.deepEqual([rent.pattern.days, rent.nextDate], [['last'], '2026-07-31']);
});

test('recurring: rules only for the confirmed ones, nothing imported comes due, covered ones skipped', () => {
  const data = register({ entries: [
    ...charges('Stream', monthly('15'), -999, { splits: whole('c1', -999) }), ...charges('Water', monthly('03')),
  ] });
  const [one, other] = G.recurringPayments(data);
  const items = [{ key: one.key, nextDate: one.nextDate }];
  const result = ok(G.addRecurringRules(data, { items, today: '2026-12-30' }, NOW));
  assert.equal(result.added.length, 1);
  const rule = result.data.recurringRules[0];
  assert.deepEqual(rule.template.splits, one.template.splits);
  const due = queue(result.data, '2026-07-31').due.map(item => item.date);
  assert.deepEqual(due, []);
  assert.equal(rule.anchorDate, '2027-01-15');
  const again = G.recurringPayments(result.data);
  assert.equal(again.find(x => x.key === one.key).coveredBy, rule.id);
  assert.equal(again.find(x => x.key === other.key).coveredBy, null);
  assert.deepEqual(ok(G.addRecurringRules(result.data, { items, today: '2026-12-30' }, NOW)).covered, [one.key]);
  assert.equal(G.addRecurringRules(data, { items: [{ key: one.key, nextDate: '2030-01-01' }] }, NOW).code, 'changed');
});

test('recurring and import: what a real charge does beside an accepted or a due item', () => {
  const data = register({ entries: charges('Stream', monthly('15')) });
  const [one] = G.recurringPayments(data);
  const ruled = ok(G.addRecurringRules(data, { items: [{ key: one.key, nextDate: one.nextDate }] }, NOW)).data;
  const [item] = queue(ruled, one.nextDate).due;
  const real = over => [row({ date: '2026-07-16', payee: 'Stream', cents: -999, fitid: 'real', ...over })];
  const accepted = ok(acceptItem(ruled, {
    ruleId: item.rule.id, key: item.key, date: item.date, shown: ruleToken(item.rule), today: one.nextDate,
  }, new Date(NOW))).data;
  // Same amount within three days: asked about, and matching it leaves one entry.
  const plan = planImport(accepted, 'a1', real());
  assert.deepEqual([plan.items[0].class, plan.items[0].default], ['possible', null]);
  const matched = ok(applyImport(accepted, plan, { 0: 'match' }, LATER, { importId: 'r' })).data;
  assert.equal(live(matched).length, live(accepted).length);
  // Another amount, or a date further off: asked about too.
  for (const over of [{ cents: -1099 }, { date: '2026-07-20' }]) {
    const [asked] = planImport(accepted, 'a1', real(over)).items;
    assert.deepEqual([asked.class, asked.default], ['repeating', null]);
  }
  // Imported while still due: the queue offers the entry for the item.
  const early = imported(ruled, 'a1', real(), 'early');
  assert.equal(queue(early, '2026-07-31').due[0].match.txId ?? queue(early, '2026-07-31').due[0].match.fitid, 'real');
});

test('proposals: recurring items shown, and a yearly charge is not scaled up', () => {
  const sub = { splits: whole('c1', -1000) };
  const data = register({ entries: [
    entry('y0', { payee: 'Club', date: '2025-03-10', amountCents: -12_000, splits: whole('c1', -12_000) }),
    entry('y1', { payee: 'Club', date: '2026-03-10', amountCents: -12_000, splits: whole('c1', -12_000) }),
    ...months(6, mm => entry(`s${mm}`, { payee: 'Stream', date: `2026-${mm}-15`, amountCents: -1000, ...sub })),
  ] });
  const full = G.proposals(data, 2027);
  assert.equal(full.coveredMonths, 6);
  const [line] = full.lines;
  // Six of 1000 doubled, and the 12000 once.
  assert.deepEqual([line.actualCents, line.scaledCents, line.recurringYearlyCents, line.yearlyCharge],
    [18_000, 24_000, 24_000, true]);
  assert.equal(line.recurring.length, 2);
});

test('recurring: a recent price change takes the new price', () => {
  const list = found([
    ...charges('Stream', monthly('15', 3), [-999, -999, -1299]),
    ...charges('Domain', ['2025-06-20', '2026-06-20'], [-12_000, -13_000]),
  ]);
  assert.deepEqual(list.map(one => [one.payee, one.amount.kind, one.amount.cents]),
    [['Stream', 'price-changed', 1299], ['Domain', 'varying', 13_000]]);
});

test('recurring: a chance equal pair in irregular shopping is not a yearly charge', () => {
  const dates = ['2025-03-04', '2025-03-09', '2025-08-21', '2026-01-02', '2026-03-05', '2026-07-30'];
  assert.deepEqual(found(charges('Fuel', dates, [-4000, -3100, -5200, -2500, -4000, -3900])), []);
});

test('recurring: the same payment listed twice is refused', () => {
  const data = register({ entries: charges('Stream', monthly('15')) });
  const [one] = G.recurringPayments(data);
  const item = { key: one.key, nextDate: one.nextDate };
  assert.equal(G.addRecurringRules(data, { items: [item, item] }, NOW).code, 'invalid');
});

test('pairs: Undo with one account saved and the other import not', () => {
  const saved = imported(register(), 'a1', OUT);
  const before = imported(saved, 'a2', IN);
  const data = pairUp(before).data;
  const { result } = undoAll(data, saved);
  assert.equal(live(result.data).length, 6);
  assert.deepEqual(balance(result.data), balance(before));
  assert.deepEqual(classes(result.data, 'a1', OUT), ['imported', 'imported', 'imported']);
  assert.deepEqual(classes(result.data, 'a2', IN), ['imported', 'imported', 'imported']);
});

test('rewards cannot pair even with equal money out', () => {
  const data = register({ entries: [entry('out'), entry('credit', {
    accountId: 'a2', amountCents: 2500, payee: 'Reward points redemption',
  })] });
  assert.deepEqual(G.transferPairs(data).pairs, []);
});

test('card purchases shown as credits and stale series require an explicit choice', () => {
  const data = register({ entries: charges('Example Cinema', monthly('10'), 4200) });
  data.accounts[0].type = 'credit';
  const [card] = G.recurringPayments(data, '2026-07-10');
  assert.equal(card.reversed, true);
  assert.equal(card.preselect, false);
  assert.equal(card.nextDate, '2026-07-10');
  const [old] = G.recurringPayments(data, '2026-12-31');
  assert.equal(old.stopped, true);
  assert.equal(old.preselect, false);
  assert.equal(old.nextDate, '2027-01-10');
});
