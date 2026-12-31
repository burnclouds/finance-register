// Calculator math. Expected figures were worked separately with Python's decimal module.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MONTHS, loanPayment, payoffTime, amortization, extraPayments, compareLoans,
  savingsGrowth, savingsGoal, emergencyPredictor,
} from '../app/js/calc.js';

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const refused = (result, pattern) => {
  assert.equal(result.ok, false);
  assert.match(result.reason, pattern);
};

function checkSchedule(plan, principal) {
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(sum(plan.rows, 'principalCents'), principal);
  assert.equal(plan.totalPaidCents, principal + plan.totalInterestCents);
  assert.equal(sum(plan.rows, 'paymentCents') + sum(plan.rows, 'extraCents'), plan.totalPaidCents);
  assert.equal(plan.rows.at(-1).balanceCents, 0);
  assert.equal(plan.rows.length, plan.months);
}

test('loan payment: a 30-year loan, with the last payment taking the remainder', () => {
  const input = { principalCents: 20_000_000, aprBps: 600, months: 360 };
  const result = loanPayment(input);
  assert.deepEqual(result, {
    ok: true, paymentCents: 119_910, finalPaymentCents: 120_014, months: 360,
    totalInterestCents: 23_167_704, totalPaidCents: 43_167_704,
  });
  const table = amortization(input);
  checkSchedule(table, 20_000_000);
  assert.equal(table.rows[0].interestCents, 100_000);
  assert.equal(table.rows[0].principalCents, 19_910);
});

test('loan payment: short terms, 0% and a fractional rate', () => {
  const short = loanPayment({ principalCents: 100_000, aprBps: 1200, months: 12 });
  assert.equal(short.paymentCents, 8885);
  assert.equal(short.finalPaymentCents, 8884);
  assert.equal(short.totalInterestCents, 6619);
  const free = loanPayment({ principalCents: 100_000, aprBps: 0, months: 3 });
  assert.deepEqual([free.paymentCents, free.finalPaymentCents, free.totalInterestCents], [33_333, 33_334, 0]);
  const fine = loanPayment({ principalCents: 20_000_000, aprBps: 612.5, months: 360 });
  assert.deepEqual([fine.paymentCents, fine.totalInterestCents], [121_522, 23_748_040]);
});

test('loan payment: a huge term never leaves a balloon', () => {
  const input = { principalCents: 100_000, aprBps: 3000, months: MAX_MONTHS };
  const result = loanPayment(input);
  assert.deepEqual([result.paymentCents, result.months, result.finalPaymentCents], [2501, 321, 850]);
  checkSchedule(amortization(input), 100_000);
  const tiny = loanPayment({ principalCents: 1, aprBps: 0, months: 360 });
  assert.deepEqual([tiny.ok, tiny.paymentCents, tiny.months], [true, 1, 1]);
});

test('loan payment: rounding never compounds into a balloon', () => {
  const check = (principalCents, aprBps, months) => {
    const result = loanPayment({ principalCents, aprBps, months });
    assert.equal(result.ok, true, result.reason);
    assert.ok(result.finalPaymentCents <= 2 * result.paymentCents, `${principalCents} ${aprBps} ${months}`);
    assert.ok(result.months <= months);
  };
  check(100_000, 3000, 303);
  check(500, 0, 360);
  for (const principal of [500, 100_000, 20_000_000]) {
    for (const bps of [0, 600, 3000, 10_000]) {
      for (let months = 1; months <= MAX_MONTHS; months += 13) check(principal, bps, months);
      check(principal, bps, MAX_MONTHS);
    }
  }
});

test('payoff time for a payment', () => {
  const result = payoffTime({ principalCents: 100_000, aprBps: 1200, paymentCents: 10_000 });
  assert.deepEqual([result.months, result.finalPaymentCents, result.totalInterestCents], [11, 5898, 5898]);
});

test('payoff: a payment that does not cover the interest, or takes too long', () => {
  const loan = { principalCents: 100_000, aprBps: 1200 };
  refused(payoffTime({ ...loan, paymentCents: 1000 }), /\$10\.00 does not cover .*\$10\.00/);
  refused(payoffTime({ ...loan, paymentCents: 999 }), /never be paid off/);
  assert.equal(payoffTime({ ...loan, paymentCents: 1001 }).ok, true);
  refused(payoffTime({ principalCents: 100_000, aprBps: 0, paymentCents: 1 }), /more than 100 years/);
  assert.equal(payoffTime({ principalCents: 1200, aprBps: 0, paymentCents: 1 }).months, MAX_MONTHS);
});

test('extra payments save time and interest', () => {
  const input = { principalCents: 20_000_000, aprBps: 600, months: 360, extraMonthlyCents: 10_000 };
  const result = extraPayments(input);
  assert.equal(result.withExtra.months, 295);
  assert.equal(result.withExtra.totalInterestCents, 18_253_819);
  assert.equal(result.monthsSaved, 65);
  assert.equal(result.interestSavedCents, 23_167_704 - 18_253_819);
  checkSchedule(amortization(input), 20_000_000);
});

test('extra payments: one time, clipped to the balance', () => {
  const input = { principalCents: 100_000, aprBps: 1200, months: 12, oneTimeCents: 500_000, oneTimeMonth: 2 };
  const table = amortization(input);
  checkSchedule(table, 100_000);
  assert.equal(table.months, 2);
  assert.equal(table.rows[0].extraCents, 0);
  assert.equal(table.rows[1].balanceCents, 0);
});

test('extra payments: a one-time extra after the payoff is reported, not dropped', () => {
  const input = { principalCents: 100_000, aprBps: 1200, months: 12, oneTimeCents: 1000, oneTimeMonth: 24 };
  refused(amortization(input), /paid off before month 24/);
  refused(extraPayments(input), /paid off before month 24/);
});

test('extra payments: when only the extra pays the loan off', () => {
  const loan = { principalCents: 100_000, aprBps: 1200, paymentCents: 900 };
  const result = extraPayments({ ...loan, extraMonthlyCents: 5000 });
  assert.equal(result.ok, true);
  assert.equal(result.base, null);
  assert.equal(result.interestSavedCents, null);
  assert.equal(result.monthsSaved, null);
  assert.match(result.savingsReason, /never be paid off/);
  refused(extraPayments({ ...loan, extraMonthlyCents: 50 }), /never be paid off/);
  checkSchedule(amortization({ ...loan, oneTimeCents: 50_000, oneTimeMonth: 6 }), 100_000);
});

test('comparison keeps a bad loan apart from the others', () => {
  const result = compareLoans([
    { principalCents: 1_000_000, aprBps: 600, months: 12 },
    { principalCents: 1_000_000, aprBps: -1, months: 12 },
    { principalCents: 1_000_000, aprBps: 0, months: 60, feeCents: 40_000 },
  ]);
  assert.equal(result.loans[0].costCents, 32_796);
  assert.equal(result.loans[1].ok, false);
  assert.equal(result.loans[2].costCents, 40_000);
  assert.equal(result.cheapestIndex, 0);
  assert.equal(result.lowestPaymentIndex, 2);
  refused(compareLoans([{}]), /two loans/);
});

test('savings: one year at 5% APY yields 5%', () => {
  const result = savingsGrowth({ startCents: 1_000_000, apyBps: 500, months: 12 });
  assert.equal(result.balanceCents, 1_050_000);
  assert.equal(result.interestCents, 50_000);
  const monthly = savingsGrowth({ monthlyCents: 10_000, apyBps: 500, months: 12 });
  assert.equal(monthly.balanceCents, 122_727);
  assert.equal(monthly.depositedCents + monthly.interestCents, monthly.balanceCents);
  assert.equal(monthly.rows[0].interestCents, 0);
});

test('savings goal: months for a deposit, and the smallest deposit for a time', () => {
  const need = savingsGoal({ targetCents: 1_000_000, apyBps: 500, months: 12 });
  assert.deepEqual([need.monthlyCents, need.balanceCents], [81_483, 1_000_005]);
  const time = savingsGoal({ targetCents: 1_000_000, apyBps: 500, monthlyCents: 81_483 });
  assert.equal(time.months, 12);
  assert.equal(savingsGoal({ targetCents: 100, monthlyCents: 30 }).months, 4);
  assert.equal(savingsGoal({ targetCents: 100, startCents: 100, monthlyCents: 0 }).months, 0);
  assert.equal(savingsGoal({ targetCents: 100, startCents: 200, months: 5 }).monthlyCents, 0);
  refused(savingsGoal({ targetCents: 100, monthlyCents: 0 }), /never grows/);
  refused(savingsGoal({ targetCents: 1_000_000, monthlyCents: 1 }), /more than 100 years/);
  refused(savingsGoal({ targetCents: 100 }), /either/);
});

test('savings too large to hold are refused', () => {
  refused(savingsGrowth({ startCents: 1_000_000_000_000, apyBps: 100_000, months: 1200 }), /too large/);
});

test('invalid input gets a plain reason', () => {
  const loan = { principalCents: 100_000, aprBps: 600, months: 12 };
  for (const bad of [NaN, -1, 1.5, '100', undefined, 0, Infinity]) {
    refused(loanPayment({ ...loan, principalCents: bad }), /loan amount/);
  }
  for (const bad of [0, 1.5, MAX_MONTHS + 1, '12', undefined]) refused(loanPayment({ ...loan, months: bad }), /term/);
  for (const bad of [NaN, -1, '6', 100_001]) refused(loanPayment({ ...loan, aprBps: bad }), /APR/);
  refused(loanPayment({ ...loan, aprBps: 600.00001 }), /decimal places/);
  refused(amortization({ ...loan, paymentCents: 100 }), /either/);
  refused(extraPayments({ ...loan, extraMonthlyCents: -5 }), /monthly extra/);
  refused(savingsGrowth({ startCents: -1, months: 1 }), /starting balance/);
});

const history = [
  { month: '2026-08', expenseCents: 900_000, netCents: 900_000 },
  { month: '2026-09', expenseCents: 200_000, netCents: 50_000 },
  { month: '2026-10', expenseCents: 300_000, netCents: 0 },
  { month: '2026-11', expenseCents: 100_001, netCents: 40_000 },
  { month: '2026-12', expenseCents: 999_999, netCents: 999_999 },
];
const ask = extra => emergencyPredictor({ targetMonths: 6, asOfMonth: '2026-12', history, ...extra });

test('emergency fund: averages the complete months before this one', () => {
  assert.deepEqual(ask(), {
    ok: true,
    baselineCents: 200_000, baselineSource: 'history',
    targetCents: 1_200_000, targetReason: null,
    depositCents: 30_000, depositSource: 'history',
    baselineMonths: ['2026-09', '2026-10', '2026-11'], depositMonths: ['2026-09', '2026-10', '2026-11'],
    monthsToGoal: 40, etaReason: null,
  });
});

test('emergency fund: fewer months than asked are averaged, and listed', () => {
  const short = ask({ window: 6 });
  // August to November: 1,500,001 / 4 and 990,000 / 4.
  assert.deepEqual([short.baselineCents, short.depositCents], [375_000, 247_500]);
  assert.deepEqual(short.baselineMonths, ['2026-08', '2026-09', '2026-10', '2026-11']);
  assert.equal(short.targetReason, null);
  const gap = ask({ history: history.filter(row => row.month !== '2026-10') });
  assert.deepEqual([gap.baselineCents, gap.baselineMonths], [150_001, ['2026-09', '2026-11']]);
  const one = ask({ window: 12, history: history.slice(3) });
  assert.deepEqual([one.baselineCents, one.depositCents, one.baselineMonths], [100_001, 40_000, ['2026-11']]);
});

test('emergency fund: no complete month is unknown, and typed figures stand in', () => {
  // The current month alone does not count.
  const none = ask({ history: history.slice(4) });
  assert.deepEqual([none.baselineCents, none.targetCents, none.monthsToGoal], [null, null, null]);
  assert.match(none.targetReason, /at least one complete month/);
  const typed = ask({ history: [], expenseCents: 100_000, depositCents: 100_000, savedCents: 50_000 });
  assert.deepEqual([typed.targetCents, typed.monthsToGoal, typed.baselineSource, typed.baselineMonths],
    [600_000, 6, 'typed', []]);
  const noDeposit = ask({ history: [], expenseCents: 100_000 });
  assert.equal(noDeposit.targetCents, 600_000);
  assert.equal(noDeposit.monthsToGoal, null);
  assert.match(noDeposit.etaReason, /complete month/);
});

test('emergency fund: nothing saved, quiet months and a goal already met', () => {
  assert.match(ask({ depositCents: 0 }).etaReason, /Nothing is being saved/);
  assert.equal(ask({ depositCents: 0, savedCents: 1_200_000 }).monthsToGoal, 0);
  const quiet = history.map(row => ({ ...row, expenseCents: 0, netCents: -100 }));
  const none = ask({ history: quiet });
  assert.equal(none.baselineCents, 0);
  assert.equal(none.targetCents, null);
  assert.match(none.targetReason, /not above zero/);
  refused(ask({ window: 4 }), /3, 6 or 12/);
  refused(ask({ asOfMonth: '2026-13' }), /month/);
  refused(ask({ history: [history[0], history[0]] }), /repeated/);
  refused(ask({ expenseCents: 1.5 }), /expenses/);
});
