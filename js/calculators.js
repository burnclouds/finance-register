// What the calculator windows work out from what is typed, the figures History gives the predictor, what "Create
// Account" fills in, and the entries kept on this device. No DOM. The math is calc.js.

import {
  amortization, compareLoans, emergencyPredictor, extraPayments, loanPayment, MAX_MONTHS, payoffTime, savingsGoal,
  savingsGrowth,
} from './calc.js';
import { liveIds } from '../kit/merge.js';
import { parseRate, plain } from './forms.js';
import { filled, historyRecords, monthRange } from './history.js';
import { formatCents, parseCents } from './money.js';
import { manifest } from './schema.js';

export const MAX_COMPARED = 4;
const blank = text => String(text ?? '').trim() === '';

// ---------------------------------------------------------------- reading what is typed

// A percentage as basis points, to five decimals of a percent: finer is refused, never rounded.
export function readRate(text) {
  const found = /^\s*(?:(\d{1,4})(?:\.(\d{0,5}))?|\.(\d{1,5}))\s*%?\s*$/.exec(text);
  if (!found) return { ok: false, reason: 'Enter a rate such as 6.25, with at most five decimal places.' };
  const [, whole = '0', after, bare] = found;
  return { ok: true, value: (Number(whole) * 100_000 + Number((after ?? bare ?? '').padEnd(5, '0'))) / 1000 };
}

function readMoney(text) {
  const found = parseCents(text);
  if (!found.ok) return found;
  return found.cents < 0 ? { ok: false, reason: 'This cannot be less than zero.' } : { ok: true, value: found.cents };
}

function readMonths(text) {
  const value = Number(text.trim());
  return /^\s*\d+\s*$/.test(text) && value >= 1 && value <= MAX_MONTHS ? { ok: true, value }
    : { ok: false, reason: `Enter a whole number of months from 1 to ${MAX_MONTHS}.` };
}

const READERS = { money: readMoney, rate: readRate, months: readMonths };

// The visible boxes of a calculator: {input: {name: value}} for those filled in, or {message} saying what is wanted.
function read(fields, values) {
  const input = {};
  const wanted = [];
  for (const field of fields) {
    if (!READERS[field.kind]) continue;
    const text = values[field.name] ?? '';
    const label = field.group ? `${field.group}: ${field.label}` : field.label;
    if (blank(text)) {
      if (!field.optional) wanted.push(label);
      continue;
    }
    const found = READERS[field.kind](text);
    if (!found.ok) return { message: `${label}: ${found.reason}` };
    input[field.name] = found.value;
  }
  return wanted.length ? { input, message: `Fill in: ${wanted.join(', ')}.` } : { input };
}

// ---------------------------------------------------------------- saying figures

export function span(months) {
  const count = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (months < 12) return count(months, 'month');
  const rest = months % 12;
  return `${count(months, 'month')} (${count(Math.floor(months / 12), 'year')}${rest ? ` ${count(rest, 'month')}` : ''})`;
}

// With `rows`, the plan is one with extras: the payment is named as without them, and the last month is what it pays.
const loanFigures = (plan, rows) => [
  [rows ? 'Monthly payment, before extra' : 'Monthly payment', formatCents(plan.paymentCents)],
  rows ? ['Paid in the last month', formatCents(rows.at(-1).paymentCents + rows.at(-1).extraCents)]
    : ['Last payment', formatCents(plan.finalPaymentCents)],
  ['Paid off in', span(plan.months)],
  ['Total interest', formatCents(plan.totalInterestCents)],
  ['Total paid', formatCents(plan.totalPaidCents)],
];

const earlyNote = (plan, term) => (term !== undefined && plan.months < term
  ? [`Rounding to whole cents repays it in ${span(plan.months)}, not ${span(term)}.`] : []);

// ---------------------------------------------------------------- what "Create Account" fills in

// The typed rate without a % sign or trailing zeros. Nothing is rounded.
const rateText = text => {
  const bare = text.replace(/[%\s]/g, '').replace(/^\./, '0.');
  return bare.includes('.') ? bare.replace(/0+$/, '').replace(/\.$/, '') : bare;
};

function withRate(values, name, text, notes) {
  if (blank(text)) return;
  values[name] = rateText(text);
  if (!parseRate(values[name]).ok) {
    notes.push(`An account keeps a rate to two decimal places. The calculator used ${values[name]}%, which is not `
      + 'rounded for you: change the rate here, or empty the box.');
  }
}

function loanAccount({ principalCents, aprText, months, derived }) {
  const notes = [];
  const values = { type: 'loan', amount: plain(principalCents) };
  withRate(values, 'aprPercent', aprText, notes);
  if (months === null) notes.push('No term is filled in: the payment alone never repays the loan.');
  else {
    values.termMonths = String(months);
    if (derived) notes.push(`The term is the ${span(months)} that the payment takes.`);
  }
  return { values, notes };
}

// The monthly figure a payment rule would start from. With a monthly extra it is what is paid each month.
function withMonthly(account, paymentCents, extraCents = 0) {
  account.monthlyCents = paymentCents + extraCents;
  if (extraCents > 0) account.monthlyNote = 'The amount is the monthly payment with the monthly extra added.';
  return account;
}

function savingsAccount({ startText, targetCents, apyText, monthlyCents }) {
  const notes = [];
  const values = { type: 'savings' };
  if (!blank(startText)) values.amount = plain(parseCents(startText).cents);
  if (targetCents !== undefined) values.target = plain(targetCents);
  withRate(values, 'apyPercent', apyText, notes);
  return { values, notes, ...(monthlyCents > 0 && { monthlyCents }) };
}

// ---------------------------------------------------------------- the calculators

const money = (name, label, more) => ({ name, label, kind: 'money', ...more });
const optional = { optional: true };
const choice = (name, label, options) => ({ name, label, kind: 'choice', options });

const byChoice = choice('by', 'Work from', [['term', 'The term'], ['payment', 'A monthly payment']]);
const loanFields = values => [
  money('amount', 'Loan amount'),
  { name: 'apr', label: 'Interest rate (APR %)', kind: 'rate' },
  byChoice,
  values.by === 'payment' ? money('payment', 'Monthly payment') : { name: 'term', label: 'Term (months)', kind: 'months' },
];
const extraFields = values => [
  ...loanFields(values),
  money('extraMonthly', 'Extra each month (empty is none)', optional),
  money('oneTime', 'One-time extra (empty is none)', optional),
  { name: 'oneTimeMonth', label: 'Month of the one-time extra (empty is 1)', kind: 'months', ...optional },
];

const loanInput = (values, input) => ({
  principalCents: input.amount, aprBps: input.apr,
  ...(values.by === 'payment' ? { paymentCents: input.payment } : { months: input.term }),
});
const extraInput = (values, input) => ({
  ...loanInput(values, input),
  extraMonthlyCents: input.extraMonthly ?? 0, oneTimeCents: input.oneTime ?? 0,
  oneTimeMonth: input.oneTimeMonth ?? 1,
});
// `plan` is the loan without extras, or null where the payment alone never repays it.
const accountFor = (values, input, plan) => loanAccount({
  principalCents: input.amount, aprText: values.apr,
  months: values.by === 'payment' ? plan?.months ?? null : input.term, derived: values.by === 'payment',
});

// A one-time extra larger than what was left is only partly used.
function clippedNotes(rows, { extraMonthlyCents, oneTimeCents, oneTimeMonth }) {
  const row = oneTimeCents > 0 ? rows[oneTimeMonth - 1] : null;
  return row && row.extraCents < extraMonthlyCents + oneTimeCents
    ? [`In month ${row.month} only ${formatCents(row.extraCents)} of extra was needed.`] : [];
}

function payment(values) {
  const { input, message } = read(loanFields(values), values);
  if (message) return { message };
  const plan = (values.by === 'payment' ? payoffTime : loanPayment)(loanInput(values, input));
  if (!plan.ok) return { message: plan.reason };
  return {
    groups: [{
      figures: loanFigures(plan), notes: earlyNote(plan, input.term),
      account: withMonthly(accountFor(values, input, plan), plan.paymentCents),
    }],
  };
}

function extra(values) {
  const { input, message } = read(extraFields(values), values);
  if (message) return { message };
  if (!input.extraMonthly && !input.oneTime) return { message: 'Enter a monthly extra or a one-time extra.' };
  const sent = extraInput(values, input);
  const found = extraPayments(sent);
  if (!found.ok) return { message: found.reason };
  const { base, withExtra } = found;
  const { rows } = amortization(sent);
  const saved = base ? [{
    title: 'Saved by the extra',
    figures: [['Time saved', span(found.monthsSaved)], ['Interest saved', formatCents(found.interestSavedCents)]],
  }] : [];
  return {
    groups: [
      ...saved,
      {
        title: 'With the extra', figures: loanFigures(withExtra, rows),
        notes: clippedNotes(rows, sent),
        account: withMonthly(accountFor(values, input, base), withExtra.paymentCents, sent.extraMonthlyCents),
      },
      base ? { title: 'Without the extra', figures: loanFigures(base), notes: earlyNote(base, input.term) }
        : { title: 'Without the extra', figures: [], notes: [found.savingsReason] },
    ],
  };
}

function schedule(values) {
  const { input, message } = read(extraFields(values), values);
  if (message) return { message };
  const sent = extraInput(values, input);
  const plan = amortization(sent);
  if (!plan.ok) return { message: plan.reason };
  const extras = sent.extraMonthlyCents > 0 || sent.oneTimeCents > 0;
  // With extras the loan's own term is what an account keeps.
  const own = values.by === 'payment' && extras ? amortization(loanInput(values, input)) : plan;
  return {
    groups: [{
      figures: loanFigures(plan, extras ? plan.rows : undefined),
      notes: [...(extras ? [] : earlyNote(plan, input.term)), ...clippedNotes(plan.rows, sent)],
      account: withMonthly(accountFor(values, input, own.ok ? own : null), plan.paymentCents, sent.extraMonthlyCents),
    }],
    table: {
      title: 'Month by month',
      columns: ['Month', 'Payment', 'Extra', 'Interest', 'Principal', 'Balance'],
      count: plan.rows.length,
      cells: i => {
        const row = plan.rows[i];
        return [String(row.month), ...[row.paymentCents, row.extraCents, row.interestCents, row.principalCents,
          row.balanceCents].map(formatCents)];
      },
    },
  };
}

const comparedCount = values => Math.min(MAX_COMPARED, Math.max(2, Number(values.count) || 2));
const compareFields = values => Array.from({ length: comparedCount(values) }, (_, i) => {
  const group = `Loan ${i + 1}`;
  return [
    money(`amount${i}`, 'Loan amount', { group }),
    { name: `apr${i}`, label: 'Interest rate (APR %)', kind: 'rate', group },
    { name: `term${i}`, label: 'Term (months)', kind: 'months', group },
    money(`fee${i}`, 'Fees (empty is none)', { group, optional: true }),
  ];
}).flat();

function compare(values) {
  const fields = compareFields(values);
  const loans = Array.from({ length: comparedCount(values) }, (_, i) => {
    const title = `Loan ${i + 1}`;
    const { input, message } = read(fields.filter(f => f.group === title), values);
    if (message) return { title, message };
    const sent = { principalCents: input[`amount${i}`], aprBps: input[`apr${i}`], months: input[`term${i}`] };
    const plan = loanPayment(sent);
    return plan.ok ? { title, i, input, sent: { ...sent, feeCents: input[`fee${i}`] ?? 0 }, plan }
      : { title, message: plan.reason };
  });
  const good = loans.filter(one => one.plan);
  const found = good.length >= 2 ? compareLoans(good.map(one => one.sent)) : null;
  const lowest = key => {
    const least = Math.min(...found.loans.map(one => one[key]));
    return good.filter((_, i) => found.loans[i][key] === least);
  };
  const cheapest = found ? lowest('costCents') : [];
  const smallest = found ? lowest('paymentCents') : [];
  const names = list => list.map(one => one.title).join(' and ');
  return {
    groups: [
      { figures: [], notes: [found
        ? `${cheapest.length === good.length ? 'They cost the same.' : `Cheapest (interest and fees): ${names(cheapest)}.`} ${
          smallest.length === good.length ? 'The monthly payments are the same.'
            : `Lowest monthly payment: ${names(smallest)}.`}`
        : 'Fill in at least two loans to compare.'] },
      ...loans.map(one => (one.plan ? {
        title: one.title,
        figures: [...loanFigures(one.plan), ['Fees', formatCents(one.sent.feeCents)],
          ['Interest and fees', formatCents(one.plan.totalInterestCents + one.sent.feeCents)]],
        notes: earlyNote(one.plan, one.sent.months),
        account: withMonthly(loanAccount({
          principalCents: one.sent.principalCents, aprText: values[`apr${one.i}`], months: one.sent.months,
        }), one.plan.paymentCents),
      } : { title: one.title, figures: [], notes: [one.message] })),
    ],
  };
}

const savingsFields = values => {
  const find = values.find;
  const goal = find === 'time' || find === 'deposit';
  return [
    choice('find', 'Work out', [['grow', 'What savings grow to'], ['time', 'How long to reach a goal'],
      ['deposit', 'The monthly deposit for a goal']]),
    goal && money('target', 'Goal'),
    money('start', 'Starting balance (empty is none)', optional),
    find !== 'deposit' && money('monthly', 'Monthly deposit (empty is none)', optional),
    { name: 'apy', label: 'Yield (APY %, 0 if none)', kind: 'rate' },
    find !== 'time' && { name: 'months', label: 'Time (months)', kind: 'months' },
  ].filter(Boolean);
};

function savings(values) {
  const { input, message } = read(savingsFields(values), values);
  if (message) return { message };
  const find = values.find;
  const given = { startCents: input.start ?? 0, apyBps: input.apy };
  const found = find === 'time'
    ? savingsGoal({ ...given, targetCents: input.target, monthlyCents: input.monthly ?? 0 })
    : find === 'deposit' ? savingsGoal({ ...given, targetCents: input.target, months: input.months })
      : savingsGrowth({ ...given, monthlyCents: input.monthly ?? 0, months: input.months });
  if (!found.ok) return { message: found.reason };
  const reached = find !== 'grow' && given.startCents >= input.target;
  return {
    groups: [{
      figures: reached ? [] : [
        ...(find === 'deposit' ? [['Deposit each month', formatCents(found.monthlyCents)]] : []),
        ...(find === 'time' ? [['Goal reached in', span(found.months)]] : []),
        ['Balance then', formatCents(found.balanceCents)],
        ['Deposits', formatCents(found.depositedCents)],
        ['Interest', formatCents(found.interestCents)],
      ],
      notes: reached ? ['The starting balance already reaches the goal.']
        : find === 'deposit' && found.months < input.months
          ? [`The goal is reached in ${span(found.months)}, sooner than asked; the figures are as of then.`] : [],
      account: savingsAccount({
        startText: values.start ?? '', targetCents: find === 'grow' ? undefined : input.target, apyText: values.apy,
        monthlyCents: reached ? 0 : find === 'deposit' ? found.monthlyCents : input.monthly ?? 0,
      }),
    }],
  };
}

const predictorFields = () => [
  { name: 'cover', label: 'Months of expenses to cover', kind: 'months' },
  choice('window', 'Average over', [['3', 'The last 3 months'], ['6', 'The last 6 months'], ['12', 'The last 12 months']]),
  money('saved', 'Already saved (empty is none)', optional),
  money('expenses', 'Monthly expenses (empty: from history)', optional),
  money('deposit', 'Monthly deposit (empty: from history)', optional),
];

const counted = n => `${n} month${n === 1 ? '' : 's'}`;

const shiftMonth = (month, by) => {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`;
};

// Up to twelve months, oldest first, ending with the last complete month that has entries:
// [{month, expenseCents, netCents, count}]. A quiet month before that end is zeros. A month before the records start is left out, as is the first one unless they start on its first day.
export function predictorHistory(data, today) {
  // Take-home whatever the budget shows: tax held from pay is not an expense to save for.
  const records = historyRecords(data, 'takeHome');
  if (!records.length) return [];
  const first = records[records.length - 1].date;
  const current = today.slice(0, 7);
  const starts = first.slice(8) === '01' ? first.slice(0, 7) : shiftMonth(first.slice(0, 7), 1);
  const latest = records.find(record => record.date.slice(0, 7) < current);
  if (!latest) return [];
  const end = shiftMonth(latest.date.slice(0, 7), 1);
  const earliest = shiftMonth(end, -12);
  const periods = [];
  for (let month = starts > earliest ? starts : earliest; month < end; month = shiftMonth(month, 1)) {
    periods.push({ month, ...monthRange(month) });
  }
  // Money in an HSA or FSA is not emergency savings, so what goes into one is not saved for that. Bills paid from it
  // are still expenses.
  const health = new Set((data.accounts ?? []).filter(a => a.type === 'hsa' || a.type === 'fsa').map(a => a.id));
  const rest = filled(records.filter(record => !health.has(record.accountId)), periods);
  // A transfer counts nothing but its charge, so what one moved into or out of them is taken off or put back.
  const live = liveIds(data, manifest).get('entries');
  const moved = new Map();
  for (const record of data.entries ?? []) {
    if (record.type !== 'transfer' || !live.has(record.id)) continue;
    const way = Number(health.has(record.toAccountId)) - Number(health.has(record.fromAccountId));
    const month = record.date.slice(0, 7);
    moved.set(month, (moved.get(month) ?? 0) + way * (record.amountCents - (record.chargeCents ?? 0)));
  }
  return filled(records, periods).map((period, i) => ({
    month: period.month, count: period.count,
    expenseCents: period.count ? period.spendingCents : 0,
    netCents: (rest[i].count ? rest[i].netCents : 0) - (moved.get(period.month) ?? 0),
  }));
}

function predictor(values, { history, today }) {
  const { input, message } = read(predictorFields(), values);
  if (message) return { message };
  const window = Number(values.window) || 3;
  // The average ends with the last month of history, not with months that have no entries yet.
  const current = today.slice(0, 7);
  const asOfMonth = history.length ? shiftMonth(history.at(-1).month, 1) : current;
  const through = asOfMonth < current ? `Your entries go through ${history.at(-1).month}, so later months are not counted. ` : '';
  const found = emergencyPredictor({
    targetMonths: input.cover, window, asOfMonth, history, savedCents: input.saved ?? 0,
    expenseCents: input.expenses, depositCents: input.deposit,
  });
  if (!found.ok) return { message: found.reason };
  const figure = (cents, source, months) => (cents === null ? 'Unknown'
    : `${formatCents(cents)} (${source === 'typed' ? 'typed' : `average of ${counted(months.length)}`})`);
  // Both figures from history come from the same rows.
  const used = found.baselineMonths.length ? found.baselineMonths : found.depositMonths;
  const basis = used.length && `Based on ${counted(used.length)}, ${used[0]}${
    used.length > 1 ? ` to ${used.at(-1)}` : ''}; ${window} asked.`;
  const notes = [...new Set([basis, found.targetReason, found.etaReason].filter(Boolean))];
  const out = {
    groups: [{
      figures: [
        ['Monthly expenses', figure(found.baselineCents, found.baselineSource, found.baselineMonths)],
        [`Goal (${span(input.cover)} of expenses)`, found.targetCents === null ? 'Unknown' : formatCents(found.targetCents)],
        ['Already saved', formatCents(input.saved ?? 0)],
        ['Saved each month', figure(found.depositCents, found.depositSource, found.depositMonths)],
        ['Time to reach it', found.monthsToGoal === null ? 'Unknown'
          : found.monthsToGoal === 0 ? 'Already reached' : span(found.monthsToGoal)],
      ],
      notes,
    }],
  };
  if (found.baselineSource === 'typed' && found.depositSource === 'typed') return out;
  const byMonth = new Map(history.map(row => [row.month, row]));
  const months = Array.from({ length: window }, (_, i) => shiftMonth(asOfMonth, i - window));
  const say = cents => (Number.isSafeInteger(cents) ? formatCents(cents) : 'Unknown');
  out.table = {
    title: 'Months from history',
    note: through + 'Expenses are spending as History counts it, and saving is income less that spending. Money moved between '
      + 'your own accounts, loan principal and card payments included, is not counted; transfer charges are. Pay is counted '
      + 'as what reaches your accounts, so tax and deductions held from it are not expenses here.',
    columns: ['Month', 'Expenses', 'Income less spending', 'Entries'],
    count: months.length,
    cells: i => {
      const row = byMonth.get(months[i]);
      return row ? [row.month, say(row.expenseCents), say(row.netCents), String(row.count)]
        : [months[i], 'Not in records', 'Not in records', '—'];
    },
  };
  return out;
}

export const CALCULATORS = [
  { id: 'payment', title: 'Loan payment and payoff', defaults: { by: 'term' }, fields: loanFields, work: payment },
  { id: 'extra', title: 'Extra payments', defaults: { by: 'term' }, fields: extraFields, work: extra },
  { id: 'amortization', title: 'Amortization table', defaults: { by: 'term' }, fields: extraFields, work: schedule },
  { id: 'compare', title: 'Loan comparison', defaults: { count: '2' }, fields: compareFields, work: compare },
  { id: 'savings', title: 'Compound savings and goal', defaults: { find: 'grow' }, fields: savingsFields, work: savings },
  { id: 'predictor', title: 'Emergency savings', defaults: { cover: '6', window: '3' }, fields: predictorFields, work: predictor },
];

export const comparedLoans = comparedCount;

// ---------------------------------------------------------------- entries kept on this device

const keyOf = id => `calculatorState:${id}`;

// What is typed in each calculator, for the register `fileId`, as text: never in the data file. `setDevice` writes
// nothing where there is no data or another register's, so nothing lands after a removal or beside a register that
// took this one's place; an entry of another register is dropped.
export function openCalculatorState({ store, fileId }) {
  const held = new Map();
  let retired = false;
  let tail = Promise.resolve();
  const write = (id, value) => {
    // Storage that fails leaves the page holding what is typed.
    tail = tail.then(() => (retired ? null : store.setDevice(keyOf(id), value, { fileId }))).catch(() => {});
    return tail;
  };
  async function load(id) {
    try {
      const found = await store.getDevice(keyOf(id));
      if (!found) return;
      if (found.fileId === fileId) held.set(id, found.values);
      else await write(id, undefined);
    } catch {
      // It opens empty.
    }
  }
  return {
    ready: Promise.all([...CALCULATORS.map(one => load(one.id)), load('payoff')]),
    get: id => ({ ...held.get(id) }),
    set(id, values) {
      if (retired) return tail;
      held.set(id, { ...values });
      return write(id, { fileId, values: { ...values } });
    },
    clear(id) {
      if (retired) return tail;
      held.delete(id);
      return write(id, undefined);
    },
    retire() { retired = true; },
  };
}
