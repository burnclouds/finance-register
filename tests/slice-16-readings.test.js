// Slice 16 task 2: a paycheck's figures, the Take-home and Gross readings of the budget and history, the Saved section
// and the year report. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { serialize } from '../app/kit/envelopes.js';
import { deleteRecord, editRecord, merge } from '../app/kit/merge.js';
import { budgetView, categoryYear, coverSources, coversOf, monthAmounts, overCovered, savedView, yearReview } from '../app/js/budget.js';
import { predictorHistory } from '../app/js/calculators.js';
import { budgetYearCsv, monthlyCsv, payYearCsv } from '../app/js/csv.js';
import { figuresOf, historyRecords, monthRange, monthsOfYear, within } from '../app/js/history.js';
import { paycheckFigures, paycheckProblems, payYear } from '../app/js/paychecks.js';
import * as S from '../app/js/schema.js';

const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const account = (id, type = 'checking', more = {}) => S.makeAccount(
  { name: `Example ${id}`, type, openingBalanceCents: 0, openingDate: '2025-01-01', ...more }, t(1), id,
);
const category = (id, more = {}) => S.makeCategory({ name: `Example ${id}`, ...more }, t(1), id);
const entry = (id, accountId, amountCents, more = {}) => S.makeEntry(
  { accountId, date: '2026-03-13', payee: 'Example Employer', amountCents, ...more }, t(2), id,
);
const transfer = (id, fromAccountId, toAccountId, amountCents, more = {}) => S.makeTransfer(
  { fromAccountId, toAccountId, amountCents, date: '2026-03-20', ...more }, t(2), id,
);
const line = (kind, amountCents, categoryId, label = kind) => ({ kind, label, amountCents, ...(categoryId && { categoryId }) });
const paycheck = (id, lines, date = '2026-03-13', more = {}) => S.makePaycheck(
  { date, employer: 'Example Employer', lines, ...more }, t(2), id,
);
const gone = (collection, record) => deleteRecord(record, S.manifest.collections[collection], t(50));
const data = (more = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('chk'), account('sav', 'savings'), account('tsp', 'tsp'), account('ira', 'ira'), account('card', 'credit')],
  categories: [category('pay', { kind: 'income' }), category('tax'), category('food'), category('health')],
  ...more,
});
const gross = d => ({ ...d, settings: { ...d.settings, budgetReading: 'gross' } });
const rowOf = (view, id) => [...view.expense.rows, ...view.income.rows].find(r => r.id === id);
const net = records => figuresOf(records).netCents ?? 0;
const viewNet = view => view.income.totals.spentCents - view.expense.totals.spentCents;

const PAY = 'pay:2026-03-13:example employer:1';
const LINES = [
  line('earning', 300000, 'pay', 'Salary'), line('tax', 40000, 'tax', 'Federal'), line('pretax', 10000, 'health', 'Health'),
  line('posttax', 5000, null, 'Allotment fee'), line('retirement', 15000, null, 'TSP'), line('employer', 7500, null, 'Match'),
];
// Held 550.00, own contribution 150.00 on the paycheck and 100.00 linked, so 2,200.00 of deposits comes to zero.
const linked = (cents = 180000) => [
  entry('d1', 'chk', cents, { paycheckId: PAY }),
  entry('d2', 'sav', 40000, { paycheckId: PAY }),
  entry('c1', 'tsp', 10000, { flow: 'employee', paycheckId: PAY }),
  entry('m1', 'tsp', 2500, { flow: 'match', paycheckId: PAY }),
  entry('s1', 'chk', -2000, { payee: 'Example Shop', splits: [{ categoryId: 'food', amountCents: -2000 }] }),
];

// ---------------------------------------------------------------- figures

test('a paycheck comes to zero, over or under, and employer money is in no other sum', () => {
  for (const [cents, unallocated] of [[190000, -10000 + 0], [180000, 0], [170000, 10000]]) {
    const d = data({ paychecks: [paycheck(PAY, LINES)], entries: linked(cents) });
    const found = paycheckFigures(d, d.paychecks[0]);
    assert.deepEqual(
      [found.grossCents, found.withheldCents, found.contributedCents, found.depositedCents, found.employerCents, found.unallocatedCents],
      [300000, 55000, 25000, cents + 40000, 10000, unallocated],
    );
    assert.deepEqual(found.deposits.map(r => r.id), ['d1', 'd2']);
    assert.deepEqual(paycheckProblems(d), {
      off: unallocated ? [{ paycheckId: PAY, cents: unallocated }] : [], loose: [],
    });
  }
});

test('lines below zero count with their sign', () => {
  const d = data({
    paychecks: [paycheck(PAY, [line('earning', 1000), line('earning', -300), line('tax', -50), line('retirement', -20), line('employer', -5)])],
    entries: [entry('d1', 'chk', 770, { paycheckId: PAY })],
  });
  const found = paycheckFigures(d, d.paychecks[0]);
  assert.deepEqual([found.grossCents, found.withheldCents, found.contributedCents, found.employerCents, found.unallocatedCents],
    [700, -50, -20, -5, 0]);
});

test('a deleted deposit is missing, but not one the bank listed again, and a taken-off one is not', () => {
  const first = gone('entries', entry('old', 'chk', 180000, { paycheckId: PAY }));
  const again = entry('new', 'chk', 180000, { paycheckId: PAY, reimportedFrom: 'old' });
  const figures = entries => paycheckFigures(data({ paychecks: [paycheck(PAY, LINES)], entries }), paycheck(PAY, LINES));
  assert.deepEqual(figures([first]).missing.map(r => r.id), ['old']);
  assert.deepEqual(figures([first, again]).missing, []);
  assert.equal(figures([first, again]).depositedCents, 180000);
  // Listed again and then deleted: said once, by the newest.
  assert.deepEqual(figures([first, gone('entries', again)]).missing.map(r => r.id), ['new']);
  assert.deepEqual(figures([gone('entries', entry('off', 'chk', 5))]).missing, []);
});

test('a deposit of a deleted paycheck is loose and otherwise an ordinary entry', () => {
  const d = data({ paychecks: [gone('paychecks', paycheck(PAY, LINES))], entries: [entry('d1', 'sav', 500, { paycheckId: PAY })] });
  assert.deepEqual(paycheckProblems(d), { off: [], loose: [{ entryId: 'd1', paycheckId: PAY }] });
  assert.deepEqual(historyRecords(gross(d)).map(r => r.id), ['d1']);
  assert.equal(savedView(d, '2026-03').totals.contributedCents, 0);
});

// ---------------------------------------------------------------- the two readings

const budgets = () => ({
  annualBudgets: [S.makeAnnualBudget({ year: 2026, categoryId: 'food', annualCents: 1200000 }, t(3))],
  budgetMonths: [S.makeBudgetMonth({ month: '2026-03', categoryId: 'pay', budgetedCents: 220000 }, t(3))],
});

test('Take-home with paychecks is the same as the data without them', () => {
  const entries = linked(170000);
  const d = data({ ...budgets(), paychecks: [paycheck(PAY, LINES)], entries });
  const without = data({
    ...budgets(), paychecks: [],
    entries: entries.map(({ paycheckId, payUpdatedAt, ...rest }) => rest),
  });
  for (const month of monthsOfYear('2026')) assert.deepEqual(budgetView(d, month), budgetView(without, month));
  for (const id of ['pay', 'food', 'tax']) assert.deepEqual(categoryYear(d, id, 2026), categoryYear(without, id, 2026));
  assert.deepEqual(yearReview(d, 2026), yearReview(without, 2026));
  assert.deepEqual(historyRecords(d), historyRecords(without));
  assert.equal(monthlyCsv(d, '2026'), monthlyCsv(without, '2026'));
  assert.equal(budgetYearCsv(d, 2026), budgetYearCsv(without, 2026));
});

test('Gross counts the paycheck lines in place of its deposits', () => {
  const d = gross(data({ paychecks: [paycheck(PAY, LINES)], entries: linked(170000) }));
  const view = budgetView(d, '2026-03');
  assert.deepEqual([rowOf(view, 'pay').line.spentCents, rowOf(view, 'tax').line.spentCents, rowOf(view, 'health').line.spentCents],
    [300000, 40000, 10000]);
  // The post-tax line and the 100.00 unallocated, in no category.
  assert.deepEqual(view.uncategorised, { outCents: 15000, inCents: 0 });
  const record = historyRecords(d).find(r => r.paycheckId === PAY);
  assert.deepEqual([record.id, record.date, record.accountId, record.payee, record.payeeKey, record.amountCents],
    [PAY, '2026-03-13', null, 'Example Employer', 'example employer', 235000]);
  assert.deepEqual(historyRecords(d).map(r => r.id), [PAY, 's1']);
  assert.equal(net(historyRecords(d)), net(historyRecords(d, 'takeHome')) + 25000);
});

test('lines of zero make no row and no record', () => {
  const d = gross(data({ paychecks: [paycheck(PAY, [line('earning', 0, 'pay'), line('tax', 0, 'tax')])] }));
  d.categories = [category('pay', { kind: 'income' }), category('tax', { onlyIn: 'takeHome' })];
  assert.equal(rowOf(budgetView(d, '2026-03'), 'tax'), undefined);
  assert.deepEqual(historyRecords(d), []);
});

// A small deterministic generator, so that a failure can be run again.
function random(seed) {
  let x = seed;
  return n => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return Math.floor(x / 65536) % n;
  };
}

test('on any data Gross net is Take-home net plus own contributions, and every report agrees', () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const pick = random(seed);
    const date = () => `${2025 + pick(2)}-${String(1 + pick(12)).padStart(2, '0')}-1${pick(9)}`;
    const cents = () => pick(2000) - 500;
    const ids = [null, 'pay', 'tax', 'health'];
    const paychecks = [];
    const entries = [];
    let own = 0;
    for (let p = 0; p < 1 + pick(5); p += 1) {
      const id = `p${p}`;
      const dead = pick(6) === 0;
      const lines = Array.from({ length: 1 + pick(7) }, () => {
        const kind = S.LINE_KINDS[pick(S.LINE_KINDS.length)];
        const amount = cents();
        if (kind === 'retirement' && !dead) own += amount;
        return line(kind, amount, ['earning', 'tax', 'pretax', 'posttax'].includes(kind) ? ids[pick(4)] : null);
      });
      const made = paycheck(id, lines, date());
      paychecks.push(dead ? gone('paychecks', made) : made);
      for (let e = 0; e < pick(4); e += 1) {
        const flow = [undefined, undefined, 'employee', 'match', 'value'][pick(5)];
        const amount = cents();
        const deleted = pick(7) === 0;
        if (flow === 'employee' && !dead && !deleted) own += amount;
        const one = entry(`${id}-${e}`, flow ? 'tsp' : 'chk', amount, { date: date(), paycheckId: id, ...(flow && { flow }) });
        entries.push(deleted ? gone('entries', one) : one);
      }
    }
    for (let e = 0; e < pick(8); e += 1) entries.push(entry(`x${e}`, 'chk', cents(), { date: date(), payee: 'Example Shop' }));
    const d = data({ paychecks, entries });
    const take = historyRecords(d, 'takeHome');
    const whole = historyRecords(d, 'gross');
    assert.equal(net(whole), net(take) + own, `seed ${seed}`);
    for (const reading of S.BUDGET_READINGS) {
      const read = { ...d, settings: { ...d.settings, budgetReading: reading } };
      for (const year of ['2025', '2026']) {
        const rows = monthlyCsv(read, year).split('\r\n').map(row => row.split(','));
        const totals = name => rows.find(row => row[1] === name).slice(2, 14).map(Number);
        const [spent, received] = [totals('Total spending'), totals('Total income')];
        monthsOfYear(year).forEach((month, i) => {
          const expected = net(within(historyRecords(read), monthRange(month)));
          assert.equal(viewNet(budgetView(read, month)), expected, `seed ${seed} ${reading} ${month}`);
          assert.equal(Math.round((received[i] - spent[i]) * 100), expected, `seed ${seed} ${reading} ${month} csv`);
        });
      }
    }
  }
});

test('a paycheck too large to add up is still counted in full', () => {
  const huge = Number.MAX_SAFE_INTEGER;
  const d = data({ paychecks: [paycheck(PAY, [line('tax', huge), line('tax', huge)])] });
  assert.equal(paycheckFigures(d, d.paychecks[0]).unallocatedCents, null);
  assert.deepEqual(paycheckProblems(d).off, [{ paycheckId: PAY, cents: null }]);
  assert.equal(historyRecords(d, 'gross')[0].parts.reduce((all, p) => all + BigInt(p.cents), 0n), 0n);
});

test('a pay date and its deposit in two years', () => {
  const d = data({
    paychecks: [paycheck(PAY, [line('earning', 1000, 'pay'), line('tax', 200, 'tax')], '2026-01-02')],
    entries: [entry('d1', 'chk', 800, { paycheckId: PAY, date: '2025-12-31' })],
  });
  assert.equal(paycheckFigures(d, d.paychecks[0]).unallocatedCents, 0);
  assert.equal(yearReview(d, 2025).uncategorised.inCents, 800);
  assert.equal(yearReview(d, 2026).income.totals.spentCents, 0);
  assert.equal(yearReview(gross(d), 2025).uncategorised.inCents, 0);
  assert.equal(rowOf(yearReview(gross(d), 2026), 'pay').line.spentCents, 1000);
  assert.equal(payYear(d, 2025).columns.length, 0);
  assert.equal(payYear(d, 2026).totals.grossCents, 1000);
});

// ---------------------------------------------------------------- onlyIn

const only = (entries = []) => data({
  categories: [category('food', { rollover: true }), category('tax', { rollover: true, onlyIn: 'gross' })],
  annualBudgets: [S.makeAnnualBudget({ year: 2026, categoryId: 'tax', annualCents: 120000 }, t(3))],
  budgetMonths: [
    S.makeBudgetMonth({ month: '2026-03', categoryId: 'tax', budgetedCents: 9000 }, t(3)),
    S.makeBudgetMonth({ month: '2026-03', categoryId: 'food', budgetedCents: 5000 }, t(3)),
    S.makeBudgetMonth({ month: '2027-01', categoryId: 'tax', budgetedCents: 100 }, t(3)),
  ],
  budgetCovers: [
    S.makeBudgetCover({ month: '2026-03', fromCategoryId: 'tax', toCategoryId: 'food', amountCents: 1000 }, t(4), 'v1'),
  ],
  entries,
});

test('a Gross-only budget changes nothing in Take-home', () => {
  const take = only();
  const bare = data({ categories: take.categories.slice(0, 1), budgetMonths: [take.budgetMonths[1]] });
  for (const month of ['2026-03', '2026-04']) {
    assert.deepEqual(budgetView(take, month), budgetView(bare, month));
    assert.deepEqual(budgetView(take, month, { showArchived: true }), budgetView(bare, month));
  }
  assert.equal(monthAmounts(take, 'tax', '2026-03').budgetedCents, null);
  assert.equal(monthAmounts(take, 'food', '2026-03').budgetedCents, 5000);
  assert.deepEqual([coversOf(take, 'food', '2026-03'), overCovered(take)], [[], []]);
  const review = yearReview(take, 2026);
  assert.equal(rowOf(review, 'tax'), undefined);
  assert.deepEqual([rowOf(review, 'food').line.coveredByCents, review.expense.totals.budgetedCents, review.notCopied],
    [0, 5000, ['tax']]);
  // The same data in Gross has all of it.
  const full = budgetView(gross(take), '2026-04');
  assert.equal(rowOf(full, 'tax').line.budgetedCents, 10000);
  assert.equal(rowOf(full, 'tax').line.carriedCents > 0, true);
  assert.equal(coversOf(gross(take), 'food', '2026-03').length, 1);
  assert.equal(yearReview(gross(take), 2026).notCopied, undefined);
  assert.equal(rowOf(yearReview(gross(take), 2026), 'tax').copy.shape, 'year');
});

test('real money in a category of the other reading still shows, with no amounts, and cannot be covered', () => {
  const take = only([entry('s1', 'chk', -700, { splits: [{ categoryId: 'tax', amountCents: -700 }] })]);
  const row = rowOf(budgetView(take, '2026-03'), 'tax');
  assert.deepEqual([row.line.spentCents, row.line.budgetedCents, row.line.carriedCents, row.annualCents, row.otherReading],
    [700, null, 0, null, true]);
  assert.deepEqual(coverSources(budgetView(take, '2026-03'), 'tax'), []);
  const source = coverSources(budgetView(take, '2026-03'), 'food').find(one => one.id === 'tax');
  assert.deepEqual([source.maxCents, source.why], [0, 'its budget counts in the other reading only']);
  const year = rowOf(yearReview(take, 2026), 'tax');
  assert.deepEqual([year.line.spentCents, year.line.budgetedCents, year.line.coveredForCents], [700, null, 0]);
  assert.deepEqual([year.copy.shape, year.copy.months, year.next.months, year.next.annualCents], [null, [], [], null]);
});

test('a month with a cover inside its amount stays unclear where the other side is of the other reading', () => {
  const d = only();
  d.budgetCovers = [S.makeBudgetCover(
    { month: '2026-03', fromCategoryId: 'tax', toCategoryId: 'food', amountCents: 1000, inAmounts: true }, t(4), 'v1')];
  assert.deepEqual(rowOf(yearReview(d, 2026), 'food').copy.unclear.map(one => [one.mm, one.before]), [['03', 4000]]);
});

test('emergency savings are the same in both readings', () => {
  const d = data({
    paychecks: [paycheck(PAY, LINES)], entries: [...linked(), entry('jan', 'chk', -100, { date: '2026-01-01', payee: 'Example Shop' })],
  });
  assert.deepEqual(predictorHistory(gross(d), '2026-06-01'), predictorHistory(d, '2026-06-01'));
  assert.equal(predictorHistory(gross(d), '2026-06-01').length > 0, true);
});

// ---------------------------------------------------------------- saved

const saving = () => data({
  accounts: [
    account('chk'), account('sav', 'savings', { plannedSavingCents: 50000 }), account('tsp', 'tsp'),
    account('ira', 'ira', { plannedSavingCents: 0 }), account('btc', 'bitcoin', { openingSats: 0 }),
  ],
  paychecks: [paycheck(PAY, LINES)],
  entries: [
    ...linked(),
    transfer('t1', 'chk', 'sav', 20000, { chargeCents: 100, chargeCategoryId: 'food' }),
    transfer('t2', 'sav', 'chk', 3000),
    transfer('t3', 'sav', 'ira', 5000),
    // Spending from a savings account, and interest, are not saving.
    entry('int', 'sav', 25, { payee: 'Interest' }),
    entry('doc', 'sav', -900, { payee: 'Example Doctor' }),
    entry('val', 'tsp', 4000, { flow: 'value' }),
    entry('own', 'ira', 1500, { flow: 'employee' }),
    transfer('later', 'chk', 'sav', 77, { date: '2026-04-01' }),
  ],
});

test('Saved gives planned against put in for each account, apart from spending, the same in both readings', () => {
  const d = saving();
  const found = savedView(d, '2026-03');
  assert.deepEqual(found.rows.map(r => [r.accountId, r.name, r.plannedCents, r.contributedCents, r.takenOutCents, r.employerCents]), [
    ['ira', 'Example ira', 0, 6500, 0, 0],
    ['sav', 'Example sav', 50000, 59900, 8000, 0],
    ['tsp', 'Example tsp', null, 10000, 0, 2500],
    [null, 'Match', null, 0, 0, 7500],
    [null, 'TSP', null, 15000, 0, 0],
  ]);
  assert.deepEqual(found.totals, {
    plannedCents: 50000, contributedCents: 86400, takenOutCents: 3000, employerCents: 10000, movedWithinCents: 5000,
  });
  assert.deepEqual(savedView(gross(d), '2026-03'), found);
  // Outside the spending totals: a plan changes no budget figure.
  const bare = { ...d, accounts: d.accounts.map(({ plannedSavingCents, plannedUpdatedAt, ...rest }) => rest) };
  assert.deepEqual(budgetView(d, '2026-03'), budgetView(bare, '2026-03'));
});

test('a transfer between savings or retirement accounts shows on both rows and in neither total', () => {
  const d = data({
    accounts: [account('sav', 'savings'), account('hsa', 'savings'), account('ira', 'ira')],
    entries: [transfer('a', 'sav', 'hsa', 1000, { chargeCents: 10, chargeCategoryId: 'food' }), transfer('b', 'ira', 'sav', 400)],
  });
  const found = savedView(d, '2026-03');
  assert.deepEqual(found.rows.map(r => [r.accountId, r.contributedCents, r.takenOutCents]),
    [['hsa', 990, 0], ['ira', 0, 400], ['sav', 400, 1000]]);
  assert.deepEqual([found.totals.contributedCents, found.totals.takenOutCents, found.totals.movedWithinCents], [0, 0, 1400]);
});

test('a planned amount is whole cents of zero or more', () => {
  assert.throws(() => account('a', 'savings', { plannedSavingCents: -1 }));
  assert.throws(() => account('a', 'savings', { plannedSavingCents: 1.5 }));
});

test('a merge keeps a new plan beside a rename, and says which of two plans it did not keep', () => {
  const spec = S.manifest.collections.accounts;
  const start = account('sav', 'savings', { plannedSavingCents: 500 });
  const of = record => data({ accounts: [record] });
  const renamed = editRecord(start, { name: 'Renamed' }, spec, t(20));
  for (const plan of [900, undefined]) {
    const changed = editRecord(start, { plannedSavingCents: plan }, spec, t(10));
    for (const [a, b] of [[renamed, changed], [changed, renamed]]) {
      const [kept] = merge(of(a), of(b), S.manifest, { now: t(30) }).result.accounts;
      assert.deepEqual([kept.name, kept.plannedSavingCents], ['Renamed', plan]);
    }
  }
  const one = of(editRecord(start, { plannedSavingCents: 900 }, spec, t(10)));
  const two = of(editRecord(start, { plannedSavingCents: 700 }, spec, t(11)));
  const { result } = merge(one, two, S.manifest, { now: t(30) });
  const lost = S.droppedAmounts(one, two, result, serialize(of(start))).filter(f => f.field === 'plannedSavingCents');
  assert.deepEqual(lost.map(f => [f.kept, f.dropped]), [[700, 900]]);
});

// ---------------------------------------------------------------- the year report

test('the year report adds up in every column and in the totals', () => {
  const second = 'pay:2026-03-27:example employer:1';
  const d = data({
    paychecks: [paycheck(second, LINES, '2026-03-27'), paycheck(PAY, LINES), gone('paychecks', paycheck('dead', LINES))],
    entries: [...linked(170000), entry('d3', 'chk', 180000, { paycheckId: second })],
  });
  const report = payYear(d, 2026);
  assert.deepEqual(report.columns.map(c => c.paycheckId), [PAY, second]);
  const parts = ['tax', 'pretax', 'posttax', 'contribution', 'deposit', 'unallocated'];
  report.columns.forEach((column, i) => {
    const sum = names => report.rows.filter(r => names.includes(r.part)).reduce((all, r) => all + r.cents[i], 0);
    assert.equal(sum(parts), sum(['earning']));
    assert.equal(sum(['unallocated']), [10000, 50000][i]);
  });
  const T = report.totals;
  assert.equal(T.grossCents, T.taxCents + T.deductionsCents + T.contributedCents + T.depositedCents + T.unallocatedCents);
  assert.deepEqual([T.grossCents, T.taxCents, T.deductionsCents, T.contributedCents, T.depositedCents, T.unallocatedCents, T.employerCents],
    [600000, 80000, 30000, 40000, 390000, 60000, 17500]);
  assert.deepEqual(report.rows.filter(r => r.part === 'deposit').map(r => [r.accountId, r.totalCents]),
    [['chk', 350000], ['sav', 40000]]);
  assert.deepEqual(report.rows.filter(r => r.part === 'contribution').map(r => [r.accountId, r.label, r.totalCents]),
    [[null, 'TSP', 30000], ['tsp', '', 10000]]);
  // Unallocated is shown even where it is zero.
  const even = payYear(data({ paychecks: [paycheck(PAY, LINES)], entries: linked() }), 2026);
  assert.deepEqual(even.rows.find(r => r.part === 'unallocated').cents, [0]);

  const csv = payYearCsv(d, 2026).split('\r\n');
  assert.equal(csv[0], 'Pay date,Employer,Part,Name,Amount');
  for (const row of [
    '2026-03-13,Example Employer,Earnings,Salary,3000.00', '2026-03-13,Example Employer,Tax,Example tax,400.00',
    '2026-03-13,Example Employer,Post-tax,Allotment fee,50.00', '2026-03-13,Example Employer,Contribution,TSP,150.00',
    '2026-03-13,Example Employer,Contribution,Example tsp,100.00', '2026-03-13,Example Employer,Deposit,Example sav,400.00',
    '2026-03-13,Example Employer,Unallocated,,100.00', '2026-03-13,Example Employer,Employer match,Match,75.00',
  ]) assert.ok(csv.includes(row), row);
});
