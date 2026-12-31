// The TSP match warning, the yearly limits and the FSA date, read from the data. Nothing here writes, and no yearly limit
// is built in. A paycheck line moves no money, so where there is an account the figure is the entry's: both are read.

import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { paycheckIndex } from './paychecks.js';
import { payeeGroupKey } from './payees.js';
import { INVESTMENT_TYPES, LIMIT_KINDS, accountBalanceCents, balanceOnly, manifest, mayCountToward, yearLimitId }
  from './schema.js';

export const DEFAULT_MATCH_BPS = 500;
// An FSA's date this near is said to be soon.
const SOON_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;
// The accounts whose own contributions are of one limit, and that a match is for.
const DEFERRAL_TYPES = ['tsp', '401k'];

const exact = big => (Number.isSafeInteger(Number(big)) ? Number(big) : null);
const sum = items => items.reduce((all, one) => all + one.cents, 0n);
const liveOf = (data, name, live) => (data[name] ?? []).filter(record => live.get(name).has(record.id));
const typesOf = (data, live) => new Map(liveOf(data, 'accounts', live).map(a => [a.id, a.type]));

// {matchBps, payFrequency} of an employer, by the name as payees are compared. Of two records, the later one.
export function employerSettings(data, name, live = liveIds(data, manifest)) {
  const key = payeeGroupKey(name);
  const [found] = liveOf(data, 'employers', live).filter(e => payeeGroupKey(e.name) === key)
    .sort((a, b) => compare(b.updatedAt, a.updatedAt) || compare(a.id, b.id));
  return { matchBps: found?.matchBps ?? DEFAULT_MATCH_BPS, payFrequency: found?.payFrequency ?? null };
}

// ---------------------------------------------------------------- the match

// Whether one paycheck's own contribution reaches the match: {baseCents, ownCents, requiredCents, shortCents, matchBps},
// or null where it cannot be said (no line marked as base pay) or the employer matches nothing.
// `bps` is a percentage typed and not yet saved.
export function matchCheck(data, paycheck, index = paycheckIndex(data), live = liveIds(data, manifest), bps) {
  const matchBps = bps ?? employerSettings(data, paycheck.employer, live).matchBps;
  const lines = (test) => paycheck.lines.filter(test).reduce((all, l) => all + BigInt(l.amountCents), 0n);
  const base = lines(l => l.kind === 'earning' && l.base === true);
  if (base <= 0n || !matchBps) return null;
  const types = typesOf(data, live);
  const own = lines(l => l.kind === 'retirement') + (index.held.get(paycheck.id)?.contributions ?? [])
    .filter(r => DEFERRAL_TYPES.includes(types.get(r.accountId)))
    .reduce((all, r) => all + BigInt(r.amountCents), 0n);
  // Rounded down to a cent, so that payroll rounding is not warned of.
  const required = (base * BigInt(matchBps)) / 10000n;
  return {
    baseCents: exact(base), ownCents: exact(own), requiredCents: exact(required),
    shortCents: exact(own < required ? required - own : 0n), matchBps,
  };
}

// The paychecks whose own contribution is under the match: [{paycheckId, ...matchCheck}], by date.
export function matchWarnings(data) {
  const live = liveIds(data, manifest);
  const index = paycheckIndex(data, live);
  return index.paychecks.flatMap(p => {
    const found = matchCheck(data, p, index, live);
    return found && found.shortCents !== 0 ? [{ paycheckId: p.id, ...found }] : [];
  });
}

// ---------------------------------------------------------------- what was put in

// Everything that counts towards a limit: [{kind, date, year, cents: BigInt, employer, treatment, paycheckId}], and the
// HSA deposits that could not be told: [{year, cents}]. Money dated by its paycheck where it has one, else by itself.
// `year` is that of the date, but for an IRA or HSA contribution said to count toward the one before.
function putIn(data, live, index) {
  const types = typesOf(data, live);
  const items = [];
  const unmarked = [];
  const put = (kind, date, cents, { employer = false, treatment = null, paycheckId = null, limitYear } = {}) => {
    const told = kind !== 'retirement' && mayCountToward(limitYear, date);
    const year = told ? limitYear : Number(date.slice(0, 4));
    items.push({ kind, date, year, cents: BigInt(cents), employer, treatment, paycheckId });
  };
  const paidIn = new Map(index.paychecks.map(p => [p.id, p.date]));
  for (const record of liveOf(data, 'entries', live)) {
    if (record.type === 'transfer') {
      const [from, to] = [types.get(record.fromAccountId), types.get(record.toAccountId)];
      const cents = record.amountCents - (record.chargeCents ?? 0);
      // Out of a retirement account it is a rollover. Into TSP or a 401(k) a transfer can only be one.
      const { limitYear } = record;
      if (to === 'ira' && !INVESTMENT_TYPES.includes(from)) put('ira', record.date, cents, { limitYear });
      if (to === 'hsa' && from !== 'hsa') put('hsa', record.date, cents, { limitYear });
      continue;
    }
    const type = types.get(record.accountId);
    const paycheckId = paidIn.has(record.paycheckId) ? record.paycheckId : null;
    const date = paidIn.get(record.paycheckId) ?? record.date;
    const { limitYear } = record;
    const at = { paycheckId, limitYear };
    const own = { ...at, treatment: record.taxTreatment ?? null };
    if (DEFERRAL_TYPES.includes(type) && record.flow === 'employee') put('retirement', date, record.amountCents, own);
    else if (type === 'ira' && record.flow === 'employee') put('ira', date, record.amountCents, at);
    else if (type === 'hsa') {
      if (record.flow === 'employee') put('hsa', date, record.amountCents, at);
      else if (record.flow === 'match') put('hsa', date, record.amountCents, { ...at, employer: true });
      else if (!balanceOnly(record) && paycheckId) put('hsa', date, record.amountCents, at);
      // Interest, a refund or employer money: nothing says which.
      else if (!balanceOnly(record) && record.amountCents > 0) {
        const year = mayCountToward(limitYear, date) ? limitYear : Number(date.slice(0, 4));
        unmarked.push({ year, cents: BigInt(record.amountCents) });
      }
    }
  }
  for (const paycheck of index.paychecks) {
    for (const line of paycheck.lines) {
      const at = { paycheckId: paycheck.id };
      if (line.kind === 'retirement') {
        put('retirement', paycheck.date, line.amountCents, { ...at, treatment: line.taxTreatment ?? null });
      } else if (line.hsa === true) {
        const { limitYear } = line;
        put('hsa', paycheck.date, line.amountCents, { ...at, limitYear, employer: line.kind === 'employer' });
      }
    }
  }
  return { items, unmarked };
}

// ---------------------------------------------------------------- the pace

const pad = (n, size = 2) => String(n).padStart(size, '0');
const dayOf = (year, month, day) => {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(day, last))}`;
};
const PERIOD_DAYS = { weekly: 7, biweekly: 14, semimonthly: 16, monthly: 31 };

// The pay dates of the year after the latest one in `dates` (one employer's, in order).
function datesAfter(dates, frequency) {
  const last = dates.at(-1);
  const [year, month, day] = last.split('-').map(Number);
  const found = [];
  if (frequency === 'weekly' || frequency === 'biweekly') {
    for (let at = Date.parse(last) + PERIOD_DAYS[frequency] * DAY; ; at += PERIOD_DAYS[frequency] * DAY) {
      const date = new Date(at).toISOString().slice(0, 10);
      if (Number(date.slice(0, 4)) !== year) return found;
      found.push(date);
    }
  }
  // Twice a month: the day of the latest and of the one before it; with one only, half a month from it.
  const other = dates.slice(0, -1).map(d => Number(d.slice(8))).reverse().find(d => Math.abs(d - day) >= 8)
    ?? (day <= 15 ? day + 15 : day - 15);
  const days = frequency === 'monthly' ? [day] : [day, other].sort((a, b) => a - b);
  for (let m = month; m <= 12; m += 1) {
    for (const d of days) if (m > month || d > day) found.push(dayOf(year, m, d));
  }
  return found;
}

// What one paycheck itself put into a limit.
const sharesOf = (items, paycheckId) => sum(items.filter(one => one.paycheckId === paycheckId));

// {projectedCents, reachedOn, lastPayDate, early}: where the year ends if each employer goes on as in its latest
// paycheck. `early`: the limit is reached with a pay date still to come. Null where that cannot be said.
function paceOf(data, live, index, year, today, items, limitCents) {
  const prefix = `${pad(year, 4)}-`;
  if (today > `${prefix}12-31`) return null;
  const jobs = new Map();
  for (const paycheck of index.paychecks.filter(p => p.date.startsWith(prefix))) {
    const key = payeeGroupKey(paycheck.employer);
    jobs.set(key, [...(jobs.get(key) ?? []), paycheck]);
  }
  const coming = [];
  let projecting = false;
  for (const paychecks of jobs.values()) {
    const latest = paychecks.at(-1);
    const each = sharesOf(items, latest.id);
    if (each <= 0n) continue;
    const { payFrequency } = employerSettings(data, latest.employer, live);
    if (!payFrequency) return null;
    // Two pay dates gone by with no paycheck: the job has stopped, or this is not kept up.
    if (Date.parse(today) - Date.parse(latest.date) > 2 * PERIOD_DAYS[payFrequency] * DAY) continue;
    projecting = true;
    for (const date of datesAfter(paychecks.map(p => p.date), payFrequency)) coming.push({ date, cents: each });
  }
  if (!projecting) return null;
  coming.sort((a, b) => compare(a.date, b.date));
  const paid = index.paychecks.filter(p => p.date.startsWith(prefix));
  const lastPayDate = coming.at(-1)?.date ?? paid.at(-1).date;
  let total = sum(items);
  let reachedOn = null;
  if (limitCents !== null) {
    if (total >= BigInt(limitCents)) {
      let running = 0n;
      const inOrder = [...items].sort((a, b) => compare(a.date, b.date));
      reachedOn = inOrder.find(one => (running += one.cents) >= BigInt(limitCents))?.date ?? null;
    }
    for (const one of coming) {
      total += one.cents;
      if (reachedOn === null && total >= BigInt(limitCents)) reachedOn = one.date;
    }
  }
  return {
    projectedCents: exact(sum(items) + sum(coming)), reachedOn, lastPayDate,
    early: reachedOn !== null && reachedOn < lastPayDate,
  };
}

// The three limits of one year, `today` given: [{kind, limitCents, countedCents, ownCents, employerCents,
// traditionalCents, rothCents, leftCents, state, pace, unmarked?}]. `state`: 'no-limit' | 'under' | 'reached' | 'over'.
// TSP and 401(k) count own money only; the HSA the employer's too, and `unmarked` is the deposits into it left out.
export function limitProgress(data, year, today) {
  const live = liveIds(data, manifest);
  const index = paycheckIndex(data, live);
  const prefix = `${pad(year, 4)}-`;
  const { items, unmarked } = putIn(data, live, index);
  const limits = new Map(liveOf(data, 'yearLimits', live).map(r => [r.id, r.limitCents]));
  return LIMIT_KINDS.map(kind => {
    const mine = items.filter(one => one.kind === kind && one.year === Number(year));
    const limitCents = limits.get(yearLimitId(pad(year, 4), kind)) ?? null;
    const counted = sum(mine);
    const part = test => exact(sum(mine.filter(test)));
    const left = unmarked.filter(one => one.year === Number(year));
    return {
      kind, limitCents, countedCents: exact(counted),
      ownCents: part(one => !one.employer), employerCents: part(one => one.employer),
      traditionalCents: part(one => one.treatment === 'traditional'), rothCents: part(one => one.treatment === 'roth'),
      leftCents: limitCents === null ? null : exact(BigInt(limitCents) - counted),
      state: limitCents === null ? 'no-limit' : counted > BigInt(limitCents) ? 'over'
        : counted === BigInt(limitCents) ? 'reached' : 'under',
      pace: paceOf(data, live, index, year, today, mine, limitCents),
      ...(kind === 'hsa' && { unmarked: { count: left.length, cents: exact(sum(left)) } }),
    };
  });
}

// ---------------------------------------------------------------- FSA

// Each open FSA: [{accountId, name, balanceCents, spendByDate, daysLeft, state}], by name. `state`: 'spent' (nothing
// left), 'no-date', 'passed', 'soon' or 'ok'.
export function fsaStatus(data, today) {
  const live = liveIds(data, manifest);
  return liveOf(data, 'accounts', live).filter(a => a.type === 'fsa' && a.status !== 'closed')
    .sort((a, b) => a.name.localeCompare(b.name) || compare(a.id, b.id))
    .map(a => {
      const balanceCents = accountBalanceCents(data, a.id);
      const daysLeft = a.spendByDate ? Math.round((Date.parse(a.spendByDate) - Date.parse(today)) / DAY) : null;
      const state = balanceCents !== null && balanceCents <= 0 ? 'spent' : daysLeft === null ? 'no-date'
        : daysLeft < 0 ? 'passed' : daysLeft <= SOON_DAYS ? 'soon' : 'ok';
      return { accountId: a.id, name: a.name, balanceCents, spendByDate: a.spendByDate ?? null, daysLeft, state };
    });
}
