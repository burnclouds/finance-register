// Slice 16 task 2b: HSA and FSA accounts, TSP tags, the match warning, yearly limits, a TSP loan and the FSA date.
// Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { parse, serialize } from '../app/kit/envelopes.js';
import { deleteRecord, editRecord, effectiveMark, liveIds, merge, setMark } from '../app/kit/merge.js';
import { budgetView, savedView } from '../app/js/budget.js';
import { predictorHistory } from '../app/js/calculators.js';
import { accountFieldsFor } from '../app/js/forms.js';
import { historyRecords } from '../app/js/history.js';
import { planImport } from '../app/js/importing.js';
import { fsaStatus, limitProgress, matchCheck, matchWarnings } from '../app/js/limits.js';
import { paycheckFigures, payYear } from '../app/js/paychecks.js';
import { addEntry } from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { TYPE_NAMES } from '../app/js/wording.js';
import { accountGroups, accountList } from '../app/js/view.js';

const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const account = (id, type = 'checking', more = {}) => S.makeAccount(
  { name: `Example ${id}`, type, openingBalanceCents: 0, openingDate: '2025-01-01', ...more }, t(1), id,
);
const entry = (id, accountId, amountCents, more = {}) => S.makeEntry(
  { accountId, date: '2026-03-13', payee: 'Example Employer', amountCents, ...more }, t(2), id,
);
const transfer = (id, fromAccountId, toAccountId, amountCents, more = {}) => S.makeTransfer(
  { fromAccountId, toAccountId, amountCents, date: '2026-03-20', ...more }, t(2), id,
);
const line = (kind, amountCents, more = {}) => ({ kind, label: kind, amountCents, ...more });
const paycheck = (id, lines, date = '2026-03-13', more = {}) => S.makePaycheck(
  { date, employer: 'Example Employer', lines, ...more }, t(2), id,
);
const employer = (more = {}) => S.makeEmployer({ name: 'Example Employer', ...more }, t(3));
const limit = (kind, limitCents, year = 2026) => S.makeYearLimit({ year, kind, limitCents }, t(3));
const data = (more = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [
    account('chk'), account('sav', 'savings'), account('hsa', 'hsa'), account('hsa2', 'hsa'), account('tsp', 'tsp'),
    account('k', '401k'), account('ira', 'ira'), account('loan', 'loan', { openingBalanceCents: -100000 }),
  ],
  ...more,
});
const net = records => records.reduce((all, r) => all + r.amountCents, 0);
const progress = (d, kind, today = '2026-03-20', year = 2026) => limitProgress(d, year, today).find(p => p.kind === kind);

// ---------------------------------------------------------------- the account types

test('HSA and FSA are everyday account types: they take ordinary entries and bank files', () => {
  assert.equal(S.SCHEMA_VERSION, 4);
  for (const type of ['hsa', 'fsa']) {
    assert.ok(S.MONEY_TYPES.includes(type));
    assert.ok(!S.INVESTMENT_TYPES.includes(type));
    assert.ok(TYPE_NAMES[type]);
    const d = data({ accounts: [account('a', type)] });
    const added = addEntry(d, { accountId: 'a', date: '2026-03-13', payee: 'Example Doctor', amountCents: -500 }, t(5));
    assert.equal(added.ok, true, added.message);
    assert.equal(planImport(d, 'a', [{ date: '2026-03-13', payee: 'Example Doctor', cents: -500 }]).ok, true);
    assert.deepEqual(accountGroups(accountList(d)).map(g => g.id), ['health']);
  }
  assert.deepEqual(accountFieldsFor({ type: 'hsa' }), ['apyPercent', 'target']);
});

test('paying a bill from an HSA is spending; money going in is not, and shows under Saved', () => {
  const d = data({
    paychecks: [paycheck('p', [line('earning', 1000), line('employer', 100, { hsa: true })])],
    entries: [
      entry('dep', 'hsa', 300, { paycheckId: 'p' }),
      entry('doc', 'hsa', -900, { payee: 'Example Doctor' }),
      entry('boss', 'hsa', 200, { flow: 'match' }),
      entry('mine', 'hsa', 40, { flow: 'employee' }),
      entry('int', 'hsa', 5, { payee: 'Interest' }),
      transfer('t', 'chk', 'hsa', 1000),
    ],
  });
  const view = budgetView(d, '2026-03');
  assert.equal(view.uncategorised.outCents, 900);
  const spent = historyRecords(d).filter(r => r.accountId === 'hsa' && r.amountCents < 0);
  assert.equal(net(spent), -900);
  const row = savedView(d, '2026-03').rows.find(r => r.accountId === 'hsa');
  assert.deepEqual([row.contributedCents, row.employerCents, row.takenOutCents], [1340, 200, 0]);
});

test('money put into an HSA or FSA is not counted as emergency saving; bills paid from it are still expenses', () => {
  const entries = [
    entry('pay', 'chk', 5000, { date: '2026-01-01' }),
    entry('food', 'chk', -1000, { date: '2026-01-02', payee: 'Example Shop' }),
  ];
  const paid = [
    entry('in', 'hsa', 700, { date: '2026-01-03' }),
    entry('doc', 'hsa', -200, { date: '2026-01-04', payee: 'Example Doctor' }),
  ];
  const [month] = predictorHistory(data({ entries: [...entries, ...paid] }), '2026-02-10');
  assert.deepEqual([month.netCents, month.expenseCents, month.count], [4000, 1200, 4]);
});

test('money transferred to an HSA or FSA is not saved for emergencies, and money taken back is', () => {
  const pay = entry('pay', 'chk', 5000, { date: '2026-01-01' });
  const net = (...more) => predictorHistory(data({ entries: [pay, ...more] }), '2026-02-10')[0];
  const move = (from, to, extra = {}) => transfer(`${from}-${to}`, from, to, 500, { date: '2026-01-05', ...extra });
  assert.equal(net(move('chk', 'hsa')).netCents, 4500);
  assert.equal(net(move('hsa', 'chk')).netCents, 5500);
  assert.equal(net(move('hsa', 'hsa2')).netCents, 5000);
  const fee = { chargeCents: 10, chargeCategoryId: 'x' };
  assert.deepEqual([net(move('chk', 'hsa', fee)).netCents, net(move('chk', 'hsa', fee)).expenseCents], [4500, 10]);
  assert.deepEqual([net(move('hsa', 'chk', fee)).netCents, net(move('hsa', 'chk', fee)).expenseCents], [5490, 10]);
});

// ---------------------------------------------------------------- stored fields

test('the new fields are checked', () => {
  const spec = name => S.manifest.collections[name];
  const pay = paycheck('p', [line('earning', 1, { base: true }), line('retirement', 1, { taxTreatment: 'roth' }),
    line('pretax', 1, { hsa: true }), line('employer', 1, { hsa: true })]);
  assert.deepEqual(spec('paychecks').validate(pay), []);
  for (const bad of [
    line('tax', 1, { base: true }), line('earning', 1, { base: 'yes' }), line('earning', 1, { taxTreatment: 'roth' }),
    line('retirement', 1, { taxTreatment: 'other' }), line('tax', 1, { hsa: true }), line('pretax', 1, { hsa: 1 }),
  ]) assert.notDeepEqual(spec('paychecks').validate({ ...pay, lines: [bad] }), [], JSON.stringify(bad));
  assert.throws(() => entry('e', 'tsp', 1, { flow: 'employee', taxTreatment: 'x' }));
  assert.throws(() => account('f', 'fsa', { spendByDate: '2026-13-01' }));
  assert.deepEqual(spec('employers').validate(employer({ matchBps: 0, payFrequency: 'biweekly' })), []);
  for (const bad of [{ matchBps: -1 }, { matchBps: 10001 }, { matchBps: 1.5 }, { payFrequency: 'daily' }, { name: ' ' }]) {
    assert.notDeepEqual(spec('employers').validate({ ...employer(), ...bad }), [], JSON.stringify(bad));
  }
  assert.deepEqual(spec('yearLimits').validate(limit('hsa', 0)), []);
  assert.equal(limit('hsa', 1).id, 'limit:2026:hsa');
  assert.equal(employer().id, 'employer:example employer');
  assert.notDeepEqual(spec('yearLimits').validate({ ...limit('hsa', 1), id: 'limit:2026:other' }), []);
  assert.notDeepEqual(spec('yearLimits').validate({ ...limit('hsa', 1), limitCents: -1 }), []);
  assert.throws(() => limit('other', 1));
});

test('a file with the new records reads back as written', () => {
  const d = data({
    employers: [employer({ matchBps: 400, payFrequency: 'monthly' })], yearLimits: [limit('ira', 5)],
    entries: [entry('e', 'tsp', 100, { flow: 'employee', taxTreatment: 'roth' })],
    accounts: [account('tsp', 'tsp'), account('f', 'fsa', { spendByDate: '2026-12-31' })],
  });
  const found = parse(serialize(d), S.manifest);
  assert.equal(found.ok, true, found.message);
  assert.deepEqual([found.warnings, found.data.employers, found.data.entries[0].taxTreatment],
    [[], d.employers, 'roth']);
});

test('tagging keeps a reconciled mark and does not bring a deleted entry back', () => {
  const spec = S.manifest.collections.entries;
  const made = setMark(entry('e', 'tsp', 100, { flow: 'employee' }), spec, 'status', 'reconciled', t(3));
  const tagged = editRecord(made, { taxTreatment: 'roth' }, spec, t(10));
  assert.equal(effectiveMark(tagged, spec, 'status'), 'reconciled');
  const of = record => data({ entries: [record] });
  const dead = of(deleteRecord(made, spec, t(5)));
  for (const [a, b] of [[dead, of(tagged)], [of(tagged), dead]]) {
    const { result } = merge(a, b, S.manifest, { now: t(30) });
    assert.equal(liveIds(result, S.manifest).get('entries').has('e'), false);
  }
});

test('a deposit the bank lists again keeps its tax tag', () => {
  const spec = S.manifest.collections.entries;
  const first = S.attachBankId(entry('e', 'chk', 100, { taxTreatment: 'roth' }),
    { fitid: 'F1', cents: 100, accountId: 'chk' }, t(3));
  const dead = deleteRecord(first, spec, t(4));
  const listed = S.attachBankId(dead, { txId: 'F2', cents: 100, accountId: 'chk' }, t(9));
  const [made] = S.reimports(data({ entries: [listed] }));
  assert.equal(made.record.taxTreatment, 'roth');
});

test('a line mark that a merge does not keep is named', () => {
  const spec = S.manifest.collections.paychecks;
  for (const [kind, mark] of [['earning', { base: true }], ['retirement', { taxTreatment: 'roth' }], ['pretax', { hsa: true }]]) {
    const start = paycheck('p', [line(kind, 100)]);
    const of = record => data({ paychecks: [record] });
    const one = of(editRecord(start, { lines: [line(kind, 100, mark)] }, spec, t(10)));
    const two = of(editRecord(start, { memo: 'later' }, spec, t(11)));
    const { result } = merge(one, two, S.manifest, { now: t(30) });
    const lost = S.droppedAmounts(one, two, result, serialize(of(start)));
    assert.deepEqual(lost.map(f => [f.collection, f.field]), [['paychecks', 'lines']], kind);
  }
});

test('a limit that a merge does not keep is named', () => {
  const one = data({ yearLimits: [limit('hsa', 100)] });
  const two = data({ yearLimits: [S.makeYearLimit({ year: 2026, kind: 'hsa', limitCents: 200 }, t(9))] });
  const { result } = merge(one, two, S.manifest, { now: t(30) });
  const lost = S.droppedAmounts(one, two, result, serialize(data({ yearLimits: [limit('hsa', 50)] })));
  assert.deepEqual(lost.map(f => [f.collection, f.field]), [['yearLimits', 'limitCents']]);
});

// ---------------------------------------------------------------- the match warning

const earned = (own, more = []) => [
  line('earning', 200000, { base: true }), line('earning', 50000), line('retirement', own), ...more,
];

test('own contribution under the match share of base pay is warned of', () => {
  const check = (lines, more = {}) => {
    const d = data({ paychecks: [paycheck('p', lines)], ...more });
    return matchCheck(d, d.paychecks[0]);
  };
  assert.deepEqual(check(earned(9999)),
    { baseCents: 200000, ownCents: 9999, requiredCents: 10000, shortCents: 1, matchBps: 500 });
  assert.equal(check(earned(10000)).shortCents, 0);
  assert.equal(check(earned(0, [line('employer', 90000)])).shortCents, 10000);
  assert.equal(check(earned(10000), { employers: [employer({ matchBps: 600 })] }).shortCents, 2000);
  assert.equal(check(earned(0), { employers: [employer({ matchBps: 0 })] }), null);
  assert.equal(check([line('earning', 200000), line('retirement', 0)]), null);
  // Rounded down to a cent, so that payroll rounding is not warned of.
  assert.equal(check([line('earning', 200019, { base: true }), line('retirement', 10000)]).shortCents, 0);
});

test('a linked TSP or 401(k) contribution counts towards the match; an IRA one and the agency do not', () => {
  const lines = earned(1000);
  const d = data({
    paychecks: [paycheck('p', lines)],
    entries: [
      entry('a', 'tsp', 4000, { flow: 'employee', paycheckId: 'p', taxTreatment: 'roth' }),
      entry('b', 'k', 1000, { flow: 'employee', paycheckId: 'p' }),
      entry('c', 'ira', 9000, { flow: 'employee', paycheckId: 'p' }),
      entry('d', 'tsp', 9000, { flow: 'match', paycheckId: 'p' }),
    ],
  });
  assert.equal(matchCheck(d, d.paychecks[0]).ownCents, 6000);
  assert.deepEqual(matchWarnings(d).map(w => [w.paycheckId, w.shortCents]), [['p', 4000]]);
});

// ---------------------------------------------------------------- yearly limits

test('TSP and 401(k) count own money only, by tag, and by pay date', () => {
  const d = data({
    yearLimits: [limit('retirement', 100000)],
    paychecks: [
      paycheck('p', [line('retirement', 1000, { taxTreatment: 'traditional' }), line('employer', 500)], '2026-01-02'),
    ],
    entries: [
      entry('a', 'tsp', 2000, { date: '2025-12-31', flow: 'employee', paycheckId: 'p', taxTreatment: 'roth' }),
      entry('b', 'k', 300, { flow: 'employee' }),
      entry('c', 'tsp', 900, { flow: 'match' }),
      entry('v', 'tsp', 900, { flow: 'value' }),
      entry('old', 'tsp', 900, { date: '2025-06-01', flow: 'employee' }),
      transfer('roll', 'ira', 'k', 7000),
    ],
  });
  const found = progress(d, 'retirement');
  assert.deepEqual([found.countedCents, found.traditionalCents, found.rothCents, found.employerCents, found.leftCents,
    found.state], [3300, 1000, 2000, 0, 96700, 'under']);
});

test('an IRA counts money from everyday accounts, not rollovers', () => {
  const d = data({
    entries: [
      transfer('a', 'sav', 'ira', 1000, { chargeCents: 10, chargeCategoryId: 'x' }),
      transfer('b', 'k', 'ira', 5000),
      transfer('c', 'ira', 'sav', 400),
      entry('own', 'ira', 200, { flow: 'employee' }),
      entry('m', 'ira', 900, { flow: 'match' }),
    ],
  });
  const found = progress(d, 'ira');
  assert.deepEqual([found.countedCents, found.limitCents, found.leftCents, found.state], [1190, null, null, 'no-limit']);
});

test('an HSA counts own and employer money, and says which deposits it could not tell', () => {
  const d = data({
    yearLimits: [limit('hsa', 1000)],
    paychecks: [paycheck('p', [line('pretax', 100, { hsa: true }), line('employer', 50, { hsa: true }),
      line('employer', 999), line('pretax', 999)])],
    entries: [
      entry('dep', 'hsa', 300, { paycheckId: 'p' }),
      entry('boss', 'hsa', 200, { flow: 'match' }),
      entry('mine', 'hsa', 40, { flow: 'employee' }),
      entry('int', 'hsa', 5, { payee: 'Interest' }),
      entry('doc', 'hsa', -900, { payee: 'Example Doctor' }),
      transfer('t', 'chk', 'hsa', 1000),
      transfer('within', 'hsa', 'hsa2', 800),
    ],
  });
  const found = progress(d, 'hsa');
  assert.deepEqual([found.ownCents, found.employerCents, found.countedCents, found.leftCents, found.state],
    [1440, 250, 1690, -690, 'over']);
  assert.deepEqual(found.unmarked, { count: 1, cents: 5 });
});

const biweekly = (limitCents, more = {}) => data({
  employers: [employer({ payFrequency: 'biweekly' })],
  yearLimits: [limit('retirement', limitCents)],
  paychecks: [paycheck('p', [line('retirement', 1000)], '2026-01-09')],
  ...more,
});

test('the pace warns only where the limit is reached before the last pay date', () => {
  // 2026-01-09 and every second Friday to 2026-12-25: 26 pay dates.
  const even = progress(biweekly(26000), 'retirement', '2026-01-10').pace;
  assert.deepEqual(even, { projectedCents: 26000, reachedOn: '2026-12-25', lastPayDate: '2026-12-25', early: false });
  const early = progress(biweekly(25000), 'retirement', '2026-01-10').pace;
  assert.deepEqual([early.reachedOn, early.early], ['2026-12-11', true]);
  const never = progress(biweekly(90000), 'retirement', '2026-01-10').pace;
  assert.deepEqual([never.reachedOn, never.early], [null, false]);
  // Reached already, with pay dates left.
  const done = progress(biweekly(500), 'retirement', '2026-01-10');
  assert.deepEqual([done.state, done.pace.reachedOn, done.pace.early], ['over', '2026-01-09', true]);
});

test('the pace follows the pay frequency of the employer', () => {
  const count = (payFrequency, dates) => progress(data({
    employers: [employer({ payFrequency })], yearLimits: [limit('retirement', 1e9)],
    paychecks: dates.map((date, i) => paycheck(`p${i}`, [line('retirement', 1)], date)),
  }), 'retirement', dates.at(-1)).pace;
  assert.equal(count('weekly', ['2026-12-04']).projectedCents, 4);
  assert.equal(count('monthly', ['2026-01-31']).projectedCents, 12);
  assert.equal(count('monthly', ['2026-01-31']).lastPayDate, '2026-12-31');
  assert.equal(count('semimonthly', ['2026-01-01', '2026-01-15']).projectedCents, 24);
  assert.equal(count('semimonthly', ['2026-01-15', '2026-01-30']).projectedCents, 24);
  assert.equal(count('semimonthly', ['2026-01-15']).projectedCents, 24);
});

test('with no frequency, no paycheck or a past year there is progress and no pace', () => {
  assert.equal(progress(biweekly(100, { employers: [] }), 'retirement', '2026-01-10').pace, null);
  assert.equal(progress(biweekly(100, { paychecks: [] }), 'retirement', '2026-01-10').pace, null);
  assert.equal(progress(biweekly(100), 'retirement', '2027-01-10').pace, null);
  // A job that stopped is not projected.
  assert.equal(progress(biweekly(100000), 'retirement', '2026-06-01').pace, null);
});

// ---------------------------------------------------------------- TSP loan, FSA

test('a paycheck deposit into a loan account reduces what is owed, and is no contribution', () => {
  const d = data({
    paychecks: [paycheck('p', [line('earning', 1000, { base: true }), line('retirement', 50)])],
    entries: [entry('l', 'loan', 250, { paycheckId: 'p' }), entry('n', 'chk', 700, { paycheckId: 'p' })],
  });
  assert.equal(accountList(d).find(a => a.id === 'loan').balanceCents, -99750);
  assert.equal(paycheckFigures(d, d.paychecks[0]).unallocatedCents, 0);
  assert.equal(matchCheck(d, d.paychecks[0]).ownCents, 50);
  assert.equal(progress(d, 'retirement').countedCents, 50);
  assert.equal(savedView(d, '2026-03').rows.some(r => r.accountId === 'loan'), false);
  assert.equal(payYear(d, 2026).totals.depositedCents, 950);
});

test('an FSA says what is left and whether its date is near or gone', () => {
  const fsa = (id, more = {}) => account(id, 'fsa', { openingBalanceCents: 500, ...more });
  const d = data({
    accounts: [
      fsa('far', { spendByDate: '2026-12-31' }), fsa('near', { spendByDate: '2026-03-31' }),
      fsa('gone', { spendByDate: '2026-02-28' }), fsa('empty', { spendByDate: '2026-02-28' }), fsa('none'),
    ],
    entries: [entry('e', 'empty', -500, { payee: 'Example Doctor' })],
  });
  assert.deepEqual(fsaStatus(d, '2026-03-01').map(f => [f.accountId, f.balanceCents, f.daysLeft, f.state]), [
    ['empty', 0, -1, 'spent'], ['far', 500, 305, 'ok'], ['gone', 500, -1, 'passed'], ['near', 500, 30, 'soon'],
    ['none', 500, null, 'no-date'],
  ]);
});

// ---------------------------------------------------------------- the year a contribution counts toward

test('an IRA or HSA contribution can count toward the year before; anything else is the year made', () => {
  const made = { date: '2026-02-10' };
  const d = data({
    entries: [
      entry('a', 'ira', 1000, { ...made, flow: 'employee', limitYear: 2025 }),
      transfer('b', 'chk', 'ira', 200, { ...made, limitYear: 2025 }),
      entry('c', 'ira', 30, { ...made, flow: 'employee' }),
      entry('d', 'hsa', 500, { ...made, flow: 'match', limitYear: 2025 }),
      entry('e', 'hsa', 60, { ...made, flow: 'employee', limitYear: 2026 }),
      // Two years back cannot be: the year made is used.
      entry('f', 'hsa', 7, { ...made, flow: 'employee', limitYear: 2024 }),
      // TSP money has no such choice.
      entry('g', 'tsp', 900, { ...made, flow: 'employee', limitYear: 2025 }),
    ],
    paychecks: [paycheck('p', [line('earning', 1000), line('pretax', 40, { hsa: true, limitYear: 2025 })], '2026-01-09')],
  });
  const counted = (kind, year) => progress(d, kind, '2026-03-20', year).countedCents;
  assert.deepEqual([counted('ira', 2025), counted('ira', 2026)], [1200, 30]);
  assert.deepEqual([counted('hsa', 2025), counted('hsa', 2026)], [540, 67]);
  assert.deepEqual([counted('retirement', 2025), counted('retirement', 2026)], [0, 900]);
});

test('a linked HSA deposit counts toward the year before its pay date where it says so', () => {
  const d = data({
    paychecks: [paycheck('p', [line('earning', 300)], '2026-01-09')],
    entries: [entry('dep', 'hsa', 300, { date: '2026-01-09', paycheckId: 'p', limitYear: 2025 })],
  });
  assert.equal(progress(d, 'hsa', '2026-03-20', 2025).countedCents, 300);
  assert.equal(progress(d, 'hsa', '2026-03-20', 2026).countedCents, 0);
});

test('the year counted toward is checked as a year only, and is outside the mark', () => {
  const { entries: spec, paychecks } = S.manifest.collections;
  const one = entry('a', 'ira', 1000, { flow: 'employee', limitYear: 2025 });
  assert.deepEqual(spec.validate(one), []);
  assert.equal(spec.validate({ ...one, limitYear: '2025' }).length, 1);
  const p = paycheck('p', [line('pretax', 40, { hsa: true, limitYear: 2025 })]);
  assert.deepEqual(paychecks.validate(p), []);
  assert.equal(paychecks.validate({ ...p, lines: [line('pretax', 40, { limitYear: 2025 })] }).length, 1);
  // Outside the mark: setting it does not break a reconciled one.
  const marked = setMark(entry('b', 'ira', 1, { flow: 'employee' }), spec, 'status', 'reconciled', t(8));
  const tagged = editRecord(marked, { limitYear: 2025 }, spec, t(9));
  assert.equal(effectiveMark(tagged, spec, 'status'), 'reconciled');
});
