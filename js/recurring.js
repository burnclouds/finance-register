// Repeating entries: which dates a rule gives, and which of them still wait. Pure: nothing here writes.
//
// What is due is worked out from the rule and the IDs already there, never by moving a date on in the rule, so that
// two devices cannot lose an occurrence to each other. An occurrence is named by its scheduled date, before any
// weekend shift: `rec:<ruleId>:<date>`. A record under that ID, live or deleted, means it has been dealt with; so does a
// live entry whose `answers` names it: one typed or imported that the user said is that time.

import { effectiveMark, liveIds, selfLive } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { validateSplits } from './money.js';
import { payeeGroupKey } from './payees.js';
import { isDate, lineage, manifest, normalizePayee, recurringEntryId, INVESTMENT_TYPES, balanceOnly } from './schema.js';
import { namer } from './suggest.js';

export const FREQUENCIES = ['weekly', 'monthlyDate', 'monthlyWeekday', 'yearly', 'days'];
export const WEEKENDS = ['keep', 'before', 'after'];
export const NTHS = [1, 2, 3, 4, 'last'];
// How far ahead the Upcoming list looks, in days.
export const AHEAD = 30;
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];
// A weekend shift moves a date by two days at most; this much more is worked out so that none is missed.
const MARGIN = 3;
// How many days from its date an entry may be and still be offered as a time of a rule.
export const NEAR = 10;

// ---------------------------------------------------------------- dates, as days since 1970-01-01

const DAY_MS = 86400000;
const dayOf = (year, month, day) => {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return Math.round(date.getTime() / DAY_MS);
};
const toDay = text => dayOf(...text.split('-').map(Number));
const toText = day => new Date(day * DAY_MS).toISOString().slice(0, 10);
const weekday = day => (((day + 4) % 7) + 7) % 7;
const monthLength = (year, month) => dayOf(year, month + 1, 1) - dayOf(year, month, 1);
export const addDays = (text, days) => toText(toDay(text) + days);

// ---------------------------------------------------------------- the pattern

const count = v => Number.isSafeInteger(v) && v > 0;
const listOf = (v, test) => Array.isArray(v) && v.length > 0 && v.every(test);
const whole = (from, to) => v => Number.isInteger(v) && v >= from && v <= to;

// Why a pattern cannot be read or used, or ''. A rule it refuses gives no dates: none are guessed.
export function patternProblem(p) {
  if (!p || typeof p !== 'object' || !FREQUENCIES.includes(p.frequency)) return 'This pattern is not one this app reads.';
  if (!count(p.interval) || p.interval > 1000) return '“Every” must be a whole number from 1 to 1000.';
  if (!isDate(p.anchorDate) || p.anchorDate < '1900-01-01') return 'Give a first date, 1900 or later.';
  if (p.frequency === 'weekly' && !listOf(p.weekdays, whole(0, 6))) return 'Choose at least one weekday.';
  if (p.frequency === 'monthlyDate' && !listOf(p.days, v => v === 'last' || whole(1, 31)(v))) {
    return 'Give days of the month, 1 to 31, or “last”.';
  }
  if (p.frequency === 'monthlyWeekday' && !(listOf(p.nths, v => NTHS.includes(v)) && listOf(p.weekdays, whole(0, 6)))) {
    return 'Choose which week and which weekday.';
  }
  if (p.frequency === 'yearly' && !listOf(p.dates, d => whole(1, 12)(d?.month) && whole(1, 31)(d?.day)
    && d.day <= monthLength(2024, d.month))) {
    return 'Give dates as month-day, such as 04-15.';
  }
  if (p.months !== undefined && !listOf(p.months, whole(1, 12))) return 'Choose at least one month.';
  if (!WEEKENDS.includes(p.weekend)) return 'This weekend rule is not one this app reads.';
  const end = p.endRule;
  const good = end?.type === 'never' || (end?.type === 'date' && isDate(end.date))
    || (end?.type === 'count' && count(end.count));
  if (!good) return 'Say when it ends: never, on a date, or after a number of times.';
  if (p.from !== undefined && !isDate(p.from)) return 'This pattern is not one this app reads.';
  if (p.used !== undefined && !(Number.isSafeInteger(p.used) && p.used >= 0)) return 'This pattern is not one this app reads.';
  return '';
}

// The scheduled dates of each period (week, month, year or step) from the first, in turn: [firstDayOfPeriod, days].
function* periods(p) {
  const anchor = toDay(p.anchorDate);
  const [year, month] = p.anchorDate.split('-').map(Number);
  for (let i = 0; ; i += p.interval) {
    if (p.frequency === 'days') {
      yield [anchor + i, [anchor + i]];
    } else if (p.frequency === 'weekly') {
      // Weeks start on Sunday whatever the settings say: a setting must not move dates already given.
      const start = anchor - weekday(anchor) + 7 * i;
      yield [start, p.weekdays.map(w => start + w)];
    } else if (p.frequency === 'yearly') {
      const y = year + i;
      yield [dayOf(y, 1, 1), p.dates.map(d => dayOf(y, d.month, Math.min(d.day, monthLength(y, d.month))))];
    } else {
      const y = year + Math.floor((month - 1 + i) / 12);
      const m = ((month - 1 + i) % 12) + 1;
      const first = dayOf(y, m, 1);
      const length = monthLength(y, m);
      let days;
      if (p.frequency === 'monthlyDate') {
        days = p.days.map(d => first + (d === 'last' ? length : Math.min(d, length)) - 1);
      } else {
        days = p.weekdays.flatMap(w => {
          const one = first + ((w - weekday(first) + 7) % 7);
          return p.nths.map(n => (n === 'last' ? one + 7 * Math.floor((first + length - 1 - one) / 7) : one + 7 * (n - 1)));
        });
      }
      yield [first, days];
    }
  }
}

const shifted = (day, weekend) => {
  const w = weekday(day);
  if (weekend === 'keep' || (w !== 0 && w !== 6)) return day;
  if (weekend === 'before') return day - (w === 6 ? 1 : 2);
  return day + (w === 6 ? 2 : 1);
};

// The times a pattern gives whose scheduled date is `until` or earlier, oldest first: [{key, keys, date}]. `key` is the
// scheduled date that names it, `keys` all the scheduled dates that fell on the one `date`.
export function occurrences(p, until) {
  if (patternProblem(p)) return [];
  const end = p.endRule;
  const last = toDay(end.type === 'date' && end.date < until ? end.date : until);
  const start = toDay(p.from !== undefined && p.from > p.anchorDate ? p.from : p.anchorDate);
  const most = end.type === 'count' ? end.count - (p.used ?? 0) : Infinity;
  const found = [];
  for (const [first, days] of periods(p)) {
    if (first > last || found.length > most) break;
    for (const day of [...new Set(days)].sort((a, b) => a - b)) {
      if (day < start || day > last) continue;
      const key = toText(day);
      if (p.months && !p.months.includes(Number(key.slice(5, 7)))) continue;
      const date = toText(shifted(day, p.weekend));
      const before = found.at(-1);
      if (before?.date === date) before.keys.push(key);
      else found.push({ key, keys: [key], date });
    }
  }
  return most === Infinity ? found : found.slice(0, Math.max(0, most));
}

// ---------------------------------------------------------------- the template

const cents = v => Number.isSafeInteger(v);

// Why nothing can be posted from a template, or ''. Stricter than the file's own check, which must go on opening old
// files.
export function templateProblem(t) {
  if (!t || (t.type !== 'entry' && t.type !== 'transfer')) return 'It does not say whether it is an entry or a transfer.';
  if (!cents(t.amountCents)) return 'It has no amount.';
  if (t.type === 'transfer') {
    if (!t.fromAccountId || !t.toAccountId) return 'A transfer needs both accounts.';
    if (t.fromAccountId === t.toAccountId) return 'A transfer needs two different accounts.';
    if (t.amountCents <= 0) return 'A transfer needs an amount above zero.';
    const charge = t.chargeCents ?? 0;
    if (!cents(charge) || charge < 0) return 'A charge cannot be below zero.';
    if (charge > t.amountCents) return 'The charge is more than the amount.';
    return charge > 0 && !t.chargeCategoryId ? 'A charge needs a category.' : '';
  }
  if (!t.accountId) return 'It has no account.';
  if (t.splits?.length && !validateSplits(t.amountCents, t.splits).ok) return 'The split amounts do not add up.';
  return '';
}

export const accountsOf = t => (t?.type === 'transfer' ? [t.fromAccountId, t.toAccountId] : [t?.accountId]).filter(Boolean);
export const categoriesOf = t => (t?.type === 'transfer' ? [(t.chargeCents ?? 0) > 0 && t.chargeCategoryId]
  : (t?.splits ?? []).map(s => s.categoryId)).filter(Boolean);

// Why an entry of this shape must not be posted now, or ''. Accounts and categories are judged by their own marks: a
// rule that names one keeps it "live" to the merge, deleted or not.
export function referenceProblem(data, shape) {
  for (const id of accountsOf(shape)) {
    const account = data.accounts.find(a => a.id === id);
    if (!account || !selfLive(account, manifest.collections.accounts)) return 'Its account is not there.';
    if (account.type === 'bitcoin') return 'A Bitcoin account takes no repeating item: each movement needs its quantity.';
    if (shape.type !== 'transfer' && INVESTMENT_TYPES.includes(account.type)) {
      return 'An investment account takes a repeating transfer only. Record its value and contributions on its register.';
    }
    if (account.status === 'closed') return `The account ${account.name} is closed.`;
  }
  for (const id of categoriesOf(shape)) {
    const category = data.categories.find(c => c.id === id);
    if (!category || !selfLive(category, manifest.collections.categories)) return 'Its category is gone.';
    if (category.archived) return `The category ${category.name} is archived.`;
  }
  return '';
}

export function ruleProblem(data, rule) {
  if (!rule.pattern) return 'Its schedule is not one this app reads. Edit it to set one.';
  return patternProblem(rule.pattern) || templateProblem(rule.template) || referenceProblem(data, rule.template);
}

// ---------------------------------------------------------------- what waits

export function liveRules(data) {
  const live = liveIds(data, manifest).get('recurringRules');
  return (data.recurringRules ?? []).filter(r => live.has(r.id));
}

export function handledIds(data) {
  const live = liveIds(data, manifest).get('entries');
  return new Set(data.entries.flatMap(r => (r.answers !== undefined && live.has(r.id) ? [r.id, r.answers] : [r.id])));
}

// The times of one rule that wait, shown on or before `through`. `records` is `handledIds`.
export function openItems(rule, records, through) {
  if (rule.active !== true) return [];
  return occurrences(rule.pattern, addDays(through, MARGIN))
    .filter(one => one.date <= through && !one.keys.some(key => records.has(recurringEntryId(rule.id, key))));
}

const order = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

// Half the usual gap between a pattern's dates, but no more than NEAR: so that for a weekly rule last week's payment
// is not offered for this week.
function nearDays(p) {
  if (patternProblem(p)) return NEAR;
  const length = { days: 1, weekly: 7, monthlyDate: 30, monthlyWeekday: 30, yearly: 365 }[p.frequency];
  const each = { weekly: p.weekdays?.length, monthlyDate: p.days?.length, yearly: p.dates?.length,
    monthlyWeekday: (p.nths?.length ?? 0) * (p.weekdays?.length ?? 0) }[p.frequency] ?? 1;
  return Math.min(NEAR, Math.floor((p.interval * length / each - 1) / 2));
}

// The rule of a time's ID, `rec:<ruleId>:<date>`.
const ruleIdOf = id => id.slice(4, -11);

// A function of a waiting time {rule, date} giving the entries already there that may be it, nearest first: the same
// account, payee (or one of its group, payees.js: `loose`) and direction (for a transfer, the same two accounts),
// whatever the amount. An entry that stands for a time of a rule still there, accepted from it or said to be it, is
// left out.
function finder(data) {
  const live = liveIds(data, manifest);
  const name = namer(data, live);
  const keys = new Map();
  const key = text => {
    if (!keys.has(text)) {
      const said = name(text ?? '');
      keys.set(text, { exact: normalizePayee(said), group: payeeGroupKey(said) });
    }
    return keys.get(text);
  };
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const rules = live.get('recurringRules');
  const ofRule = id => id?.startsWith('rec:') && rules.has(ruleIdOf(id));
  // By account, or for a transfer its two, so that each time looks only where it could be. Days and payee names are
  // worked out once: a long list of overdue times looks at the same entries again and again.
  const placeOf = r => JSON.stringify(r.type === 'transfer' ? [r.fromAccountId, r.toAccountId] : [r.accountId]);
  const places = new Map();
  for (const record of data.entries) {
    if (!live.get('entries').has(record.id) || balanceOnly(record) || record.fromSats !== undefined
      || record.toSats !== undefined || ofRule(record.answers) || lineage(byId, record).some(ofRule)) continue;
    const place = placeOf(record);
    if (!places.has(place)) places.set(place, []);
    places.get(place).push({ record, day: toDay(record.date) });
  }
  return ({ rule, date }) => {
    const t = rule.template;
    const payee = t?.type === 'entry' && key(t.payee);
    if (t?.type !== 'transfer' && !payee.exact) return [];
    const same = one => (t.type === 'transfer' ? one.record.type === 'transfer'
      : one.record.type === 'entry' && Math.sign(one.record.amountCents) === Math.sign(t.amountCents)
        && (one.payee ??= key(one.record.payee)).group === payee.group);
    const most = nearDays(rule.pattern);
    const day = toDay(date);
    return (places.get(placeOf(t)) ?? [])
      .map(one => Object.assign(one, { days: Math.abs(one.day - day) }))
      .filter(one => one.days <= most && same(one))
      .map(({ record, days, payee: own }) => ({
        record, days, loose: Number(t.type !== 'transfer' && own.exact !== payee.exact),
      }))
      .sort((a, b) => a.loose - b.loose || a.days - b.days || compare(a.record.id, b.record.id));
  };
}

// Sets `match` on the items that may already be there. Entries are shared out first, one each: waiting items before
// skipped ones, the same amount before another, the payee as written before one of its group, then the nearest. An item left without is shown its best all the same,
// shared with another: a question too many is better than money counted twice unasked.
function offer(data, items) {
  const found = finder(data);
  const pairs = items.flatMap((item, at) => found(item).map(one => ({
    ...one, item, at, skipped: Number(Boolean(item.record)),
    off: Math.abs(one.record.amountCents - item.rule.template.amountCents),
  })));
  pairs.sort((a, b) => a.skipped - b.skipped || Number(a.off !== 0) - Number(b.off !== 0) || a.loose - b.loose
    || a.days - b.days || a.off - b.off || a.at - b.at || compare(a.record.id, b.record.id));
  const taken = new Set();
  for (const { item, record } of pairs) {
    if (item.match || taken.has(record.id)) continue;
    item.match = record;
    item.fulfilled = record.imports?.length && record.date === item.date
      && record.type === 'entry' && record.amountCents === item.rule.template.amountCents
      && normalizePayee(record.payee) === normalizePayee(item.rule.template.payee);
    taken.add(record.id);
  }
  for (const { item, record } of pairs) item.match ??= record;
}

// Whether that entry may be the time `item` of a rule.
export const mayBe = (data, item, entryId) => finder(data)(item).some(one => one.record.id === entryId);

export const isReconciled = record => (record.type === 'transfer' ? ['from', 'to'] : ['status'])
  .some(group => effectiveMark(record, manifest.collections.entries, group) === 'reconciled');

// {due, upcoming, skipped, answered}. Due: today and before. Upcoming: the next 30 days. Each may have `match`, an
// entry already there that may be it. Skipped: what was skipped, or accepted and then deleted, and can be brought back,
// newest first; `match` likewise. Answered: the times an entry was said to be, newest first, `twice` where the time
// was also accepted, or two entries were said to be it.
export function queue(data, today) {
  const rules = liveRules(data);
  const records = handledIds(data);
  const items = rules.flatMap(rule => openItems(rule, records, addDays(today, AHEAD))
    .map(one => ({ ...one, rule, problem: ruleProblem(data, rule) }))).sort(order);
  const live = liveIds(data, manifest).get('entries');
  // One that was converted, or added again by an import, lives on under another ID.
  const carried = new Set(data.entries.filter(r => live.has(r.id)).flatMap(r => [r.convertedFrom, r.reimportedFrom]));
  const stood = new Map();
  for (const r of data.entries) if (r.answers !== undefined && live.has(r.id)) stood.set(r.answers, (stood.get(r.answers) ?? 0) + 1);
  const ids = new Map(rules.map(r => [`rec:${r.id}`, r]));
  const ruleOf = id => ids.get(id.slice(0, -11));
  const skipped = data.entries.flatMap(record => {
    const rule = ruleOf(record.id);
    if (!rule || live.has(record.id) || record.convertedTo !== undefined || carried.has(record.id)
      || stood.has(record.id)) return [];
    return [{ key: record.id.slice(-10), date: record.date, rule, record }];
  }).sort((a, b) => -order(a, b));
  const answered = data.entries.flatMap(record => {
    const rule = record.answers !== undefined && live.has(record.id) && ruleOf(record.answers);
    if (!rule) return [];
    const twice = live.has(record.answers) || carried.has(record.answers) || stood.get(record.answers) > 1;
    return [{ key: record.answers.slice(-10), date: record.date, rule, record, twice }];
  }).sort((a, b) => Number(b.twice) - Number(a.twice) || -order(a, b));
  offer(data, [...items, ...skipped]);
  const waiting = items.filter(item => !item.fulfilled);
  return { due: waiting.filter(one => one.date <= today), upcoming: waiting.filter(one => one.date > today), skipped, answered };
}

// The next few dates from `from`, for a preview.
export function preview(pattern, from, most = 3) {
  if (patternProblem(pattern)) return [];
  // Far enough for a rule of every few years.
  const years = pattern.frequency === 'yearly' ? pattern.interval * most : 0;
  const reach = Math.min(Math.max(years * 366, pattern.interval * most * 31, 800), 40000);
  const start = from > pattern.anchorDate ? from : pattern.anchorDate;
  return occurrences(pattern, addDays(start, reach)).filter(one => one.date >= from).slice(0, most).map(one => one.date);
}

// ---------------------------------------------------------------- words

const list = items => items.join(', ');
const ordinal = n => (n === 'last' ? 'last' : ['first', 'second', 'third', 'fourth'][n - 1]);
const dayName = d => (d === 'last' ? 'the last day' : `day ${d}`);

export function describePattern(p) {
  if (patternProblem(p)) return 'A schedule this app does not read';
  const every = unit => (p.interval === 1 ? `Every ${unit}` : `Every ${p.interval} ${unit}s`);
  const weekdays = () => list([...p.weekdays].sort().map(w => DAY_NAMES[w]));
  const text = p.frequency === 'days' ? every('day')
    : p.frequency === 'weekly' ? `${every('week')} on ${weekdays()}`
      : p.frequency === 'monthlyDate' ? `${every('month')} on ${list(p.days.map(dayName))}`
        : p.frequency === 'monthlyWeekday' ? `${every('month')} on the ${list(p.nths.map(ordinal))} ${weekdays()}`
          : `${every('year')} on ${list(p.dates.map(d => `${MONTH_NAMES[d.month - 1]} ${d.day}`))}`;
  return [
    `${text}, from ${p.from !== undefined && p.from > p.anchorDate ? p.from : p.anchorDate}`,
    p.months ? `only in ${list([...p.months].sort((a, b) => a - b).map(m => MONTH_NAMES[m - 1]))}` : '',
    p.weekend === 'before' ? 'a weekend date moves to Friday' : p.weekend === 'after' ? 'a weekend date moves to Monday' : '',
    p.endRule.type === 'date' ? `until ${p.endRule.date}` : p.endRule.type === 'count' ? `${p.endRule.count} times in all` : '',
  ].filter(Boolean).join('; ');
}
