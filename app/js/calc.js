// Loan, savings and emergency-fund calculators. Money is whole cents; periods are months; no dates, no DOM.
// Rates are basis points (650 is 6.5%), as on an account. Every function returns {ok: true, …} or {ok: false, reason}.

import { formatCents } from './money.js';

export const MAX_MONTHS = 1200;
const MAX_INPUT_CENTS = 1_000_000_000_000; // $10,000,000,000
const MAX_BPS = 100_000; // 1000%

const invalid = reason => ({ ok: false, reason });
const tooLong = `This would take more than ${MAX_MONTHS / 12} years.`;
const tooLarge = 'The result is too large to show.';

const amountProblem = (value, label, { min = 0 } = {}) => {
  if (!Number.isSafeInteger(value)) return `${label} must be an amount in whole cents.`;
  if (value < min) return min > 0 ? `${label} must be more than zero.` : `${label} cannot be negative.`;
  if (value > MAX_INPUT_CENTS) return `${label} is too large.`;
  return null;
};

const monthsProblem = (value, label = 'The term') => (
  Number.isInteger(value) && value >= 1 && value <= MAX_MONTHS
    ? null : `${label} must be a whole number of months from 1 to ${MAX_MONTHS}.`);

// Rates may carry up to three decimals of a basis point (612.5 is 6.125%); finer ones are refused, not rounded.
const rateProblem = (bps, label) => {
  if (!Number.isFinite(bps) || bps < 0 || bps > MAX_BPS) return `${label} must be from 0% to ${MAX_BPS / 100}%.`;
  return Math.abs(bps * 1000 - Math.round(bps * 1000)) > 1e-6 ? `${label} has too many decimal places.` : null;
};

const first = (...problems) => problems.find(Boolean) ?? null;

// balance × APR / 12, exactly, rounded half up to the cent.
export const loanInterest = (balance, bps) => Number(
  (BigInt(balance) * BigInt(Math.round(bps * 1000)) + 60_000_000n) / 120_000_000n);

// The formula's payment to the nearest cent, at least a cent more than the first month's interest.
function roundedPayment(principal, bps, months) {
  const rate = bps / 120_000;
  const exact = rate === 0 ? principal / months : principal * rate / -Math.expm1(-months * Math.log1p(rate));
  return Math.max(Math.round(exact), loanInterest(principal, bps) + 1);
}

// The one schedule every loan figure comes from. With `term`, that month takes whatever is left.
function schedule({ principal, bps, payment, term, extraMonthly = 0, oneTime = 0, oneTimeMonth = 0 }) {
  const interestOnly = loanInterest(principal, bps);
  if (!term && payment <= interestOnly && extraMonthly === 0 && oneTime === 0) {
    return invalid(`A payment of ${formatCents(payment)} does not cover the first month's interest of ${
      formatCents(interestOnly)}, so the loan would never be paid off.`);
  }
  const rows = [];
  let balance = principal;
  let totalInterest = 0;
  let totalPaid = 0;
  for (let month = 1; balance > 0; month += 1) {
    if (month > MAX_MONTHS) return invalid(tooLong);
    const interest = loanInterest(balance, bps);
    const due = balance + interest;
    const paid = month === term ? due : Math.min(payment, due);
    const extra = Math.min(extraMonthly + (month === oneTimeMonth ? oneTime : 0), due - paid);
    balance = due - paid - extra;
    totalInterest += interest;
    totalPaid += paid + extra;
    if (![balance, totalInterest, totalPaid].every(Number.isSafeInteger)) return invalid(tooLarge);
    // A balance that has not fallen, with no one-time extra still to come, never will.
    if (!term && balance >= principal && month >= oneTimeMonth) {
      return invalid('These payments do not cover the interest, so the loan would never be paid off.');
    }
    rows.push({
      month, paymentCents: paid, extraCents: extra, interestCents: interest,
      principalCents: paid + extra - interest, balanceCents: balance,
    });
  }
  return {
    ok: true,
    paymentCents: payment,
    finalPaymentCents: rows.at(-1).paymentCents,
    months: rows.length,
    totalInterestCents: totalInterest,
    totalPaidCents: totalPaid,
    rows,
  };
}

// Rounding down can compound into a balloon over a long term. A cent is added until the last payment is no
// more than twice the others. Extras are left out, so a loan has the same payment with and without them.
function levelPayment(principal, bps, months) {
  let payment = roundedPayment(principal, bps, months);
  while (schedule({ principal, bps, payment, term: months }).finalPaymentCents > 2 * payment) payment += 1;
  return payment;
}

const loanProblem = (principalCents, aprBps) => first(
  amountProblem(principalCents, 'The loan amount', { min: 1 }),
  rateProblem(aprBps, 'The APR'));

// A loan is given by its term (`months`) or by its payment (`paymentCents`), not both.
function planLoan({ principalCents, aprBps, months, paymentCents }, extras = {}) {
  const hasTerm = months !== undefined;
  if (hasTerm === (paymentCents !== undefined)) return invalid('Enter either a term or a payment.');
  const problem = first(
    loanProblem(principalCents, aprBps),
    hasTerm ? monthsProblem(months) : amountProblem(paymentCents, 'The payment', { min: 1 }));
  if (problem) return invalid(problem);
  const plan = schedule({
    principal: principalCents,
    bps: aprBps,
    payment: hasTerm ? levelPayment(principalCents, aprBps, months) : paymentCents,
    term: hasTerm ? months : undefined,
    ...extras,
  });
  if (plan.ok && plan.months < (extras.oneTimeMonth ?? 0)) {
    return invalid(`The loan is paid off before month ${extras.oneTimeMonth}, so the one-time extra is never paid.`);
  }
  return plan;
}

const withoutRows = ({ rows, ...summary }) => summary;

// The monthly payment for a term. `months` in the result can be less than asked, if rounding repays it early.
export function loanPayment({ principalCents, aprBps, months }) {
  if (months === undefined) return invalid(monthsProblem(months));
  const plan = planLoan({ principalCents, aprBps, months });
  return plan.ok ? withoutRows(plan) : plan;
}

// How long a chosen monthly payment takes.
export function payoffTime({ principalCents, aprBps, paymentCents }) {
  const plan = planLoan({ principalCents, aprBps, paymentCents });
  return plan.ok ? withoutRows(plan) : plan;
}

function extrasFrom({ extraMonthlyCents = 0, oneTimeCents = 0, oneTimeMonth = 1 }) {
  const problem = first(
    amountProblem(extraMonthlyCents, 'The monthly extra'),
    amountProblem(oneTimeCents, 'The one-time extra'),
    oneTimeCents === 0 ? null : monthsProblem(oneTimeMonth, 'The month of the one-time extra'));
  if (problem) return invalid(problem);
  return {
    ok: true,
    extras: {
      extraMonthly: extraMonthlyCents,
      oneTime: oneTimeCents,
      oneTimeMonth: oneTimeCents === 0 ? 0 : oneTimeMonth,
    },
  };
}

// Month-by-month rows. `principalCents` in a row includes any extra, so they add up to the loan.
export function amortization(input) {
  const read = extrasFrom(input);
  return read.ok ? planLoan(input, read.extras) : read;
}

// The same loan with and without extra payments. Savings are null if the loan alone is never paid off.
export function extraPayments(input) {
  const read = extrasFrom(input);
  if (!read.ok) return read;
  const faster = planLoan(input, read.extras);
  if (!faster.ok) return faster;
  const plain = planLoan(input);
  return {
    ok: true,
    base: plain.ok ? withoutRows(plain) : null,
    withExtra: withoutRows(faster),
    monthsSaved: plain.ok ? plain.months - faster.months : null,
    interestSavedCents: plain.ok ? plain.totalInterestCents - faster.totalInterestCents : null,
    savingsReason: plain.ok ? null : plain.reason,
  };
}

// Each loan is {principalCents, aprBps, months, feeCents?} and gets its own result or reason.
// `costCents` is interest plus fee. The indexes are null if no loan could be worked out.
export function compareLoans(loans) {
  if (!Array.isArray(loans) || loans.length < 2) return invalid('Enter at least two loans to compare.');
  const results = loans.map(loan => {
    const { feeCents = 0 } = loan ?? {};
    const problem = amountProblem(feeCents, 'The fee');
    if (problem) return invalid(problem);
    const result = loanPayment(loan ?? {});
    return result.ok ? { ...result, feeCents, costCents: result.totalInterestCents + feeCents } : result;
  });
  const lowest = key => results.reduce(
    (best, one, i) => (one.ok && (best === null || one[key] < results[best][key]) ? i : best), null);
  return { ok: true, loans: results, cheapestIndex: lowest('costCents'), lowestPaymentIndex: lowest('paymentCents') };
}

// Savings earn APY compounded monthly: twelve monthly rates make exactly one year's APY.
const savingsRate = apyBps => Math.expm1(Math.log1p(apyBps / 10_000) / 12);

// Interest on the opening balance, rounded to the cent, then the deposit at the end of the month.
function saveMonth(balance, deposit, rate) {
  const interest = Math.round(balance * rate);
  return { interest, balance: balance + interest + deposit };
}

const savingsProblem = (startCents, apyBps) => first(
  amountProblem(startCents, 'The starting balance'),
  rateProblem(apyBps, 'The APY'));

function grow({ start, deposit, rate, months, target }) {
  const rows = [];
  let balance = start;
  let interestTotal = 0;
  for (let month = 1; month <= months && !(target !== undefined && balance >= target); month += 1) {
    const next = saveMonth(balance, deposit, rate);
    balance = next.balance;
    interestTotal += next.interest;
    if (!Number.isSafeInteger(balance)) return invalid(tooLarge);
    rows.push({ month, depositCents: deposit, interestCents: next.interest, balanceCents: balance });
  }
  return {
    ok: true,
    months: rows.length,
    balanceCents: balance,
    depositedCents: deposit * rows.length,
    interestCents: interestTotal,
    rows,
  };
}

// What savings come to after `months`.
export function savingsGrowth({ startCents = 0, monthlyCents = 0, apyBps = 0, months }) {
  const problem = first(
    savingsProblem(startCents, apyBps),
    amountProblem(monthlyCents, 'The monthly deposit'),
    monthsProblem(months, 'The time'));
  if (problem) return invalid(problem);
  return grow({ start: startCents, deposit: monthlyCents, rate: savingsRate(apyBps), months });
}

// Given `monthlyCents`, how long the target takes. Given `months`, the smallest deposit that reaches it in time.
export function savingsGoal({ targetCents, startCents = 0, apyBps = 0, monthlyCents, months }) {
  const byDeposit = monthlyCents !== undefined;
  if (byDeposit === (months !== undefined)) return invalid('Enter either a monthly deposit or a time.');
  const problem = first(
    amountProblem(targetCents, 'The goal', { min: 1 }),
    savingsProblem(startCents, apyBps),
    byDeposit ? amountProblem(monthlyCents, 'The monthly deposit') : monthsProblem(months, 'The time'));
  if (problem) return invalid(problem);
  const rate = savingsRate(apyBps);
  const run = (deposit, limit) => grow({ start: startCents, deposit, rate, months: limit, target: targetCents });

  if (byDeposit) {
    if (startCents < targetCents && monthlyCents === 0 && Math.round(startCents * rate) === 0) {
      return invalid('With no deposit and no interest the balance never grows.');
    }
    const result = run(monthlyCents, MAX_MONTHS);
    if (!result.ok) return result;
    if (result.balanceCents < targetCents) return invalid(tooLong);
    return { ...result, monthlyCents };
  }

  let low = 0;
  let high = Math.max(targetCents - startCents, 0);
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const result = run(middle, months);
    // Too large to add up means far past the target.
    if (!result.ok || result.balanceCents >= targetCents) high = middle;
    else low = middle + 1;
  }
  const result = run(low, months);
  return result.ok ? { ...result, monthlyCents: low } : result;
}

const monthNumber = text => {
  const found = typeof text === 'string' && /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
  return found ? Number(found[1]) * 12 + Number(found[2]) - 1 : null;
};

// The average of one figure over the complete months there are among the `window` before `asOfMonth`, rounded to the
// cent, and those months. With none it is unknown.
function average(byMonth, end, window, key) {
  let sum = 0n;
  const months = [];
  for (let n = end - window; n < end; n += 1) {
    const row = byMonth.get(n);
    if (Number.isSafeInteger(row?.[key])) {
      sum += BigInt(row[key]);
      months.push(row.month);
    }
  }
  if (!months.length) return { cents: null, months, reason: 'Needs at least one complete month of history.' };
  return { cents: Math.round(Number(sum) / months.length), months, reason: null };
}

// Emergency fund: `targetMonths` × monthly expenses, and the time to save it.
// `history` is [{month: 'YYYY-MM', expenseCents, netCents}]. A month left out is unknown; a quiet month is zeros.
// `asOfMonth` is the unfinished current month: it and later ones are not counted.
// An average uses the months of the window that are there; `baselineMonths` and `depositMonths` list them.
// A typed `expenseCents` or `depositCents` replaces the figure from history, and lists no months.
// A target or time that cannot be known is null, with a reason.
export function emergencyPredictor({
  targetMonths, window = 3, asOfMonth, history = [], savedCents = 0, expenseCents, depositCents,
}) {
  const end = monthNumber(asOfMonth);
  const problem = first(
    monthsProblem(targetMonths, 'The months to cover'),
    [3, 6, 12].includes(window) ? null : 'Average over 3, 6 or 12 months.',
    end === null ? 'The current month is not a month.' : null,
    Array.isArray(history) ? null : 'The history must be a list of months.',
    amountProblem(savedCents, 'The amount already saved'),
    expenseCents === undefined ? null : amountProblem(expenseCents, 'The monthly expenses', { min: 1 }),
    depositCents === undefined ? null : amountProblem(depositCents, 'The monthly deposit'));
  if (problem) return invalid(problem);
  const byMonth = new Map();
  for (const row of history) {
    const n = monthNumber(row?.month);
    if (n === null || byMonth.has(n)) return invalid('The history has a month that is unreadable or repeated.');
    byMonth.set(n, row);
  }

  const baseline = expenseCents === undefined
    ? { ...average(byMonth, end, window, 'expenseCents'), source: 'history' }
    : { cents: expenseCents, reason: null, source: 'typed' };
  const deposit = depositCents === undefined
    ? { ...average(byMonth, end, window, 'netCents'), source: 'history' }
    : { cents: depositCents, reason: null, source: 'typed' };

  let targetCents = null;
  let targetReason = baseline.reason;
  if (baseline.cents !== null) {
    const total = targetMonths * baseline.cents;
    if (baseline.cents <= 0) targetReason = 'Average monthly expenses are not above zero.';
    else if (!Number.isSafeInteger(total)) targetReason = tooLarge;
    else targetCents = total;
  }

  let monthsToGoal = null;
  let etaReason = null;
  if (targetCents === null) etaReason = 'The target is not known.';
  else if (savedCents >= targetCents) monthsToGoal = 0;
  else if (deposit.cents === null) etaReason = deposit.reason;
  else if (deposit.cents <= 0) etaReason = 'Nothing is being saved each month, so the target is not reached.';
  else {
    const needed = Math.ceil((targetCents - savedCents) / deposit.cents);
    if (needed > MAX_MONTHS) etaReason = tooLong;
    else monthsToGoal = needed;
  }

  return {
    ok: true,
    baselineCents: baseline.cents,
    baselineSource: baseline.source,
    baselineMonths: baseline.months ?? [],
    targetCents,
    targetReason,
    depositCents: deposit.cents,
    depositSource: deposit.source,
    depositMonths: deposit.months ?? [],
    monthsToGoal,
    etaReason,
  };
}
