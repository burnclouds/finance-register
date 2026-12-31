// The guided first-time budget setup: pairing transfers, grouping uncategorised payees, starter categories, repeating
// payments, and a proposed budget from a year's actuals. Pure: no DOM or storage. The commands, (data, input, now), go through
// `run` of register.js, one change each.

import { editRecord, effectiveMark, liveIds, selfLive, setMark, unionOrder } from '../kit/merge.js';
import { canonical, compare } from '../kit/records.js';
import { budgetOverrides, budgetView, countedParts, countedRecords, readingOf } from './budget.js';
import { choosable, named } from './learned.js';
import { neverTransfer } from './nottransfers.js';
import { cardLook } from './carddirection.js';
import { addDays, liveRules, occurrences, preview } from './recurring.js';
import { saveRule } from './recurringcommands.js';
import { setYearBudget, setYearBudgets } from './register.js';
import { newProblems } from './review.js';
import { payeeGroupKey } from './payees.js';
import {
  PAIR_DAYS, annualBudgetId, balanceOnly, convertPairToTransfer, convertToTransfer, convertedId, joinEntryToTransfer,
  makeCategory, manifest, rememberedFacts, unmatchTransfer,
} from './schema.js';
import { latestSplits, namer } from './suggest.js';
import { categoryLabels, isReservedCategoryName, nameKey } from './view.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const spec = manifest.collections.entries;
const liveOf = (data, name, live) => (data[name] ?? []).filter(r => live.get(name).has(r.id));
const exact = big => (Number.isSafeInteger(Number(big)) ? Number(big) : null);
const inYear = (record, year) => year === undefined || record.date.startsWith(`${year}-`);
export const reconciled = record => effectiveMark(record, spec, 'status') === 'reconciled';

// ---------------------------------------------------------------- transfers

export { PAIR_DAYS };
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const sideOf = r => ({
  accountId: r.accountId, date: r.date, payee: r.payee ?? '', memo: r.memo ?? '', cents: r.amountCents,
  categoryIds: (r.splits ?? []).map(s => s.categoryId), status: effectiveMark(r, spec, 'status'),
});

// Entries that could be one end of a transfer. A paycheck's entry is none, unless asked for with `withLinked`.
export function ends(data, live, { withLinked = false } = {}) {
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const accounts = live.get('accounts');
  // Converted before, and the record it became is still there.
  const taken = r => [r.convertedTo, convertedId(r.id)]
    .some(id => byId.has(id) && selfLive(byId.get(id), spec));
  return liveOf(data, 'entries', live)
    .filter(r => r.type === 'entry' && !balanceOnly(r) && r.amountCents !== 0 && accounts.has(r.accountId) && !taken(r)
      && (withLinked || r.paycheckId === undefined));
}

export const reward = r => /\b(rewards?|cash\s*back)\b/i.test([r.payee, r.memo, r.bankCategory].join(' '));
export const merchantPayment = r => /\b(cash app|venmo|paypal)\b.*\btransfer to \S/i.test([r.payee, r.memo].join(' '));

const opposite = (out, into) => !reward(out) && !reward(into) && out.amountCents < 0 && into.amountCents === -out.amountCents
  && out.accountId !== into.accountId;
export const possiblePair = (out, into) => opposite(out, into) && daysApart(out.date, into.date) <= PAIR_DAYS;

// {pairs, reconciledLeftOut}. A pair is {outId, inId, out, in, days, ambiguous, categorised, preselect, otherIns,
// otherOuts}. Nearest dates are paired first, each entry once. `ambiguous` where either end could have gone elsewhere
// (`otherIns`, `otherOuts`). `categorised` where pairing would take a category off. `year` keeps pairs with an end in it.
export function transferPairs(data, { year } = {}) {
  const never = neverTransfer(data);
  const all = ends(data, liveIds(data, manifest)).filter(r => !never(r));
  const usable = all.filter(r => !reconciled(r));
  const insByCents = new Map();
  for (const r of usable) {
    if (r.amountCents > 0) insByCents.set(r.amountCents, [...(insByCents.get(r.amountCents) ?? []), r]);
  }
  const candidates = usable.filter(r => r.amountCents < 0).flatMap(out => (insByCents.get(-out.amountCents) ?? [])
    .filter(into => possiblePair(out, into) && (inYear(out, year) || inYear(into, year)))
    .map(into => ({ out, into, days: daysApart(out.date, into.date) })));
  candidates.sort((a, b) => a.days - b.days || compare(a.out.date, b.out.date) || compare(a.into.date, b.into.date)
    || compare(a.out.id, b.out.id) || compare(a.into.id, b.into.id));
  const ins = new Map();
  const outs = new Map();
  for (const { out, into } of candidates) {
    ins.set(out.id, [...(ins.get(out.id) ?? []), into.id]);
    outs.set(into.id, [...(outs.get(into.id) ?? []), out.id]);
  }
  const used = new Set();
  const pairs = [];
  for (const { out, into, days } of candidates) {
    if (used.has(out.id) || used.has(into.id)) continue;
    used.add(out.id);
    used.add(into.id);
    const otherIns = ins.get(out.id).filter(id => id !== into.id);
    const otherOuts = outs.get(into.id).filter(id => id !== out.id);
    const ambiguous = otherIns.length > 0 || otherOuts.length > 0;
    const categorised = Boolean(out.splits?.length || into.splits?.length);
    pairs.push({
      outId: out.id, inId: into.id, out: sideOf(out), in: sideOf(into), days, ambiguous, categorised,
      preselect: !ambiguous && !categorised, otherIns, otherOuts,
    });
  }
  pairs.sort((a, b) => compare(a.out.date, b.out.date) || compare(a.outId, b.outId));
  const held = all.filter(reconciled);
  const reconciledLeftOut = held.filter(r => inYear(r, year)
    && all.some(other => possiblePair(r, other) || possiblePair(other, r))).length;
  return { pairs, reconciledLeftOut };
}

// The confirmed pairs, [{outId, inId}], as transfers in one change: all, or none. {ok, data, id, paired, dropped}.
// `id` joins them for Undo. `dropped` is what each transfer does not hold: [{transferId, side, field, value, why}].
export function applyPairs(data, { pairs, noteId = crypto.randomUUID() }, now) {
  if (!Array.isArray(pairs) || !pairs.length) return refused('nothing', 'No pair was chosen.');
  const ids = pairs.flatMap(p => [p.outId, p.inId]);
  if (new Set(ids).size !== ids.length) return refused('twice', 'One entry is in two pairs.');
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const open = new Set(ends(data, liveIds(data, manifest)).map(r => r.id));
  // Each pair is converted on its own records alone, and all are put back at once: converting on the whole register
  // copies all of it for every pair.
  const slim = Object.fromEntries(Object.keys(manifest.collections).map(name => [name, []]));
  Object.assign(slim, { accounts: data.accounts, categories: data.categories });
  const never = neverTransfer(data);
  const changed = new Map();
  const made = [];
  const dropped = [];
  for (const { outId, inId, byHand } of pairs) {
    const [out, into] = [byId.get(outId), byId.get(inId)];
    // Two picked by hand may be any number of days apart.
    if (!open.has(outId) || !open.has(inId) || !(byHand ? opposite : possiblePair)(out, into)) {
      return refused('changed', 'An entry has changed since the pairs were listed. Look at them again.',
        { outId, inId });
    }
    if (never(out) || never(into)) {
      return refused('never-transfer', 'This payer is listed as never a transfer. Remove it from that list first.',
        { outId, inId });
    }
    const own = [out, into];
    for (let id = convertedId(outId); byId.has(id); id = convertedId(id)) own.push(byId.get(id));
    const result = convertPairToTransfer({ ...slim, entries: own }, { outId, inId, noteId }, now);
    if (!result.ok) return { ...result, outId, inId };
    for (const record of result.data.entries) if (record !== byId.get(record.id)) changed.set(record.id, record);
    made.push(result.id);
    dropped.push(...result.dropped.map(one => ({ transferId: result.id, ...one })));
  }
  const next = {
    ...data,
    entries: [
      ...data.entries.map(r => changed.get(r.id) ?? r),
      ...made.filter(id => !byId.has(id)).map(id => changed.get(id)),
    ],
  };
  const problems = newProblems(data, next);
  if (problems.doubleCounted.length || problems.duplicateBankIds.length || problems.closedWithBalance.length) {
    return refused('unsafe', 'Marking these would count money twice or move a balance. Nothing was changed.', problems);
  }
  return { ok: true, data: next, id: noteId, paired: made.length, dropped };
}

// ---------------------------------------------------------------- other half is not here

// Days within which an entry of the chosen account is said to be perhaps the other half after all.
const THERE_DAYS = 10;

// One entry as a transfer with `otherAccountId`, where the other half is not in the register: it adds that side, and
// so changes that account's balance. {ok, data, id, transferId, dropped}; `id` is for Undo. Refused with
// 'may-be-there' (`entryIds`) while that account holds such an amount, unless `anyway`.
export function addOtherHalf(data, { entryId, otherAccountId, anyway, noteId = crypto.randomUUID() }, now) {
  const live = liveIds(data, manifest);
  const open = ends(data, live);
  const own = open.find(r => r.id === entryId);
  if (!own) return refused('changed', 'That entry has changed since it was listed. Look again.');
  if (reconciled(own)) return refused('reconciled', 'A reconciled entry is left as it is. Convert it from the register.');
  const other = data.accounts.find(a => a.id === otherAccountId && live.get('accounts').has(a.id));
  if (!other || other.id === own.accountId || other.status === 'closed' || other.type === 'bitcoin') {
    return refused('bad-account', 'Choose another open account that holds money.');
  }
  // A paycheck's deposit is no end of a transfer, but it may well be this money.
  const there = ends(data, live, { withLinked: true }).filter(r => r.accountId === other.id && r.amountCents === -own.amountCents
    && daysApart(r.date, own.date) <= THERE_DAYS);
  if (there.length && !anyway) {
    return refused('may-be-there', `${other.name} already has an entry of this amount. It may be the other half.`,
      { entryIds: there.map(r => r.id) });
  }
  const converted = convertToTransfer(data, own.id, { otherAccountId: other.id }, now);
  if (!converted.ok) return converted;
  const [side, mine] = own.amountCents < 0 ? ['to', 'from'] : ['from', 'to'];
  const at = new Date(now).toISOString();
  const notes = [
    ...rememberedFacts(own).map(f => ({ id: noteId, made: true, at, side: mine, rowId: f.id, cents: f.cents, accountId: f.accountId })),
    { id: noteId, made: true, at, side },
  ];
  let made = editRecord(converted.data.entries.find(r => r.id === converted.id), { imports: unionOrder(notes) }, spec, now);
  if (effectiveMark(own, spec, 'status') === 'cleared') made = setMark(made, spec, mine, 'cleared', now);
  const next = { ...converted.data, entries: converted.data.entries.map(r => (r.id === made.id ? made : r)) };
  const problems = newProblems(data, next);
  if (problems.doubleCounted.length || problems.duplicateBankIds.length || problems.closedWithBalance.length) {
    return refused('unsafe', 'This would count money twice or move a closed account. Nothing was changed.', problems);
  }
  return {
    ok: true, data: next, id: noteId, transferId: made.id,
    dropped: converted.dropped.filter(one => one.field !== 'status')
      .map(one => ({ side: mine, transferId: made.id, ...one })),
  };
}

// The entry that turns out to be the added side of a transfer, joined to it (schema.js).
export function joinOtherHalf(data, { transferId, entryId }, now) {
  const result = joinEntryToTransfer(data, { transferId, entryId, noteId: crypto.randomUUID() }, now);
  if (!result.ok) return result;
  const problems = newProblems(data, result.data);
  return problems.doubleCounted.length || problems.duplicateBankIds.length || problems.closedWithBalance.length
    ? refused('unsafe', 'Joining these would leave money wrong. Nothing was changed.', problems) : result;
}

// A transfer that was marked here, taken apart again (schema.js). It needs no saved file.
export function unmarkTransfer(data, { transferId }, now) {
  const result = unmatchTransfer(data, transferId, now);
  if (!result.ok) return result;
  const problems = newProblems(data, result.data);
  return problems.doubleCounted.length || problems.duplicateBankIds.length || problems.closedWithBalance.length
    ? refused('unsafe', 'Unmarking this would leave money wrong. Nothing was changed.', problems) : result;
}

// ---------------------------------------------------------------- payee groups

// The most frequent of the values, the first met where two are alike.
function commonest(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = null;
  for (const [value, count] of counts) if (!best || count > best.count) best = { value, count };
  return best;
}

const uncategorised = (data, live) => liveOf(data, 'entries', live)
  .filter(r => r.type === 'entry' && !balanceOnly(r) && !r.splits?.length);

// {groups, reconciledLeftOut}, the largest total first. A group is {key, direction: 'out' | 'in', label, payees, ids,
// count, totalCents, bankCategory: {name, count, categoryId} | null, lastCategoryId}. Money in and out are apart.
export function payeeGroups(data, { year, omit } = {}) {
  const live = liveIds(data, manifest);
  const name = namer(data, live);
  const all = uncategorised(data, live).filter(r => inYear(r, year) && !omit?.has(r.id));
  const found = new Map();
  for (const record of all.filter(r => !reconciled(r))) {
    const payee = record.payee ?? '';
    // With no payee, the memo stands for it; with neither, the entry is on its own.
    const text = payee.trim() ? name(payee) : record.memo ?? '';
    const own = text.trim() ? payeeGroupKey(text) : record.id;
    const direction = record.amountCents > 0 ? 'in' : 'out';
    const key = JSON.stringify([direction, Boolean(payee.trim()), own]);
    const group = found.get(key) ?? { key, direction, records: [] };
    group.records.push(record);
    found.set(key, group);
  }
  const categories = choosable(data, live);
  const ok = new Set(categories.map(c => c.id));
  const labels = categoryLabels(data);
  const past = latestSplits(data);
  const groups = [...found.values()].map(({ key, direction, records }) => {
    const payees = [...new Set(records.map(r => r.payee ?? ''))].sort();
    const label = commonest(records.map(r => r.payee ?? '')).value;
    const bank = commonest(records.map(r => r.bankCategory)
      .filter(text => text && !isReservedCategoryName(text)));
    const splits = past(label);
    return {
      key, direction, label, payees, ids: records.map(r => r.id).sort(), count: records.length,
      totalCents: exact(records.reduce((sum, r) => sum + BigInt(r.amountCents), 0n)),
      bankCategory: bank && {
        name: bank.value, count: bank.count,
        categoryId: named(categories, labels, bank.value, direction === 'in' ? 'income' : 'expense'),
      },
      lastCategoryId: splits.length === 1 && ok.has(splits[0].categoryId) ? splits[0].categoryId : null,
    };
  });
  const size = g => (g.totalCents === null ? Infinity : Math.abs(g.totalCents));
  groups.sort((a, b) => size(b) - size(a) || b.count - a.count || compare(a.label, b.label) || compare(a.key, b.key));
  return { groups, reconciledLeftOut: all.filter(reconciled).length };
}

// One category for the whole amount of each of the entries shown, `ids`, that still has none. One that has splits, is
// reconciled or is gone is left as it is and counted. {ok, data, categorised, skipped: {categorised, reconciled, gone}}.
export function applyCategory(data, { ids, categoryId }, now) {
  const live = liveIds(data, manifest);
  if (!choosable(data, live).some(c => c.id === categoryId)) {
    return refused('bad-category', 'Choose a category that exists.');
  }
  const wanted = new Set(ids);
  const skipped = { categorised: 0, reconciled: 0, gone: wanted.size };
  let categorised = 0;
  const entries = data.entries.map(record => {
    if (!wanted.has(record.id) || !live.get('entries').has(record.id) || record.type !== 'entry') return record;
    skipped.gone -= 1;
    if (balanceOnly(record)) skipped.gone += 1;
    else if (record.splits?.length) skipped.categorised += 1;
    else if (reconciled(record)) skipped.reconciled += 1;
    else {
      categorised += 1;
      return editRecord(record, { splits: [{ categoryId, amountCents: record.amountCents, memo: '' }] }, spec, now);
    }
    return record;
  });
  return { ok: true, data: categorised ? { ...data, entries } : data, categorised, skipped };
}

// Every staged choice at once, so that it is one change. Groups with the same category go together.
export function applyChoices(data, { items }, now) {
  const byCategory = new Map();
  for (const { categoryId, ids } of items) byCategory.set(categoryId, [...(byCategory.get(categoryId) ?? []), ...ids]);
  let next = data;
  let categorised = 0;
  const skipped = { categorised: 0, reconciled: 0, gone: 0 };
  for (const [categoryId, ids] of byCategory) {
    const result = applyCategory(next, { categoryId, ids }, now);
    if (!result.ok) return result;
    next = result.data;
    categorised += result.categorised;
    for (const key of Object.keys(skipped)) skipped[key] += result.skipped[key];
  }
  return { ok: true, data: next, categorised, skipped };
}

// ---------------------------------------------------------------- starter categories

export const STARTER_CATEGORIES = [
  ...['Groceries', 'Dining out', 'Fuel', 'Vehicle', 'Rent or mortgage', 'Home', 'Utilities', 'Phone and internet',
    'Insurance', 'Medical', 'Household', 'Clothing', 'Children', 'Education', 'Pets', 'Entertainment', 'Subscriptions',
    'Travel', 'Gifts and giving', 'Taxes', 'Fees and interest', 'Miscellaneous']
    .map(name => ({ name, kind: 'expense' })),
  ...['Paycheck', 'Interest earned', 'Other income'].map(name => ({ name, kind: 'income' })),
];

// Only when asked. `names` picks from the list; all of it where not given. A name any live category has, wherever it
// is, is skipped. {ok, data, added: [names], skipped: [names]}.
export function addStarterCategories(data, { names } = {}, now = new Date()) {
  const live = liveIds(data, manifest);
  const there = new Set(liveOf(data, 'categories', live).map(c => nameKey(c.name)));
  const wanted = STARTER_CATEGORIES.filter(one => !names || names.includes(one.name));
  const fresh = wanted.filter(one => !there.has(nameKey(one.name)) && !isReservedCategoryName(one.name));
  const records = fresh.map(one => makeCategory(one, now));
  return {
    ok: true,
    data: records.length ? { ...data, categories: [...data.categories, ...records] } : data,
    added: fresh.map(one => one.name),
    skipped: wanted.filter(one => !fresh.includes(one)).map(one => one.name),
  };
}

// ---------------------------------------------------------------- repeating payments

// `days` is the usual gap, `slack` how far one gap may be from it, `perYear` for the yearly cost.
const SCHEDULES = [
  { frequency: 'weekly', days: 7, slack: 2, perYear: 52 },
  { frequency: 'every two weeks', days: 14, slack: 3, perYear: 26 },
  { frequency: 'twice a month', days: 15.2, slack: 4, perYear: 24 },
  { frequency: 'monthly', days: 30.4, slack: 6, perYear: 12, months: 1 },
  { frequency: 'quarterly', days: 91.3, slack: 12, perYear: 4, months: 3 },
  { frequency: 'yearly', days: 365.25, slack: 20, perYear: 1, months: 12 },
];

const dayNumber = date => Date.parse(date) / 86_400_000;
const dayText = number => new Date(number * 86_400_000).toISOString().slice(0, 10);
const median = list => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];
const lastDayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
// The date of `day` (a number or 'last') in the month `by` months after that of `date`.
function inMonth(date, by, day) {
  const [year, month] = date.split('-').map(Number);
  const at = year * 12 + month - 1 + by;
  const [y, m] = [Math.floor(at / 12), (at % 12) + 1];
  const d = day === 'last' ? lastDayOf(y, m) : Math.min(day, lastDayOf(y, m));
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
// Days between two days of the month, round the end of it.
const domApart = (a, b) => Math.min(Math.abs(a - b), 30.4 - Math.abs(a - b));

// The day of the month the dates keep to: the commonest, or 'last' where each is at the end of its month.
function usualDay(dates) {
  const ends = dates.filter(date => {
    const [y, m, d] = date.split('-').map(Number);
    return d === lastDayOf(y, m);
  }).length;
  if (ends >= dates.length - 1 && ends >= 2 && dates.some(d => d.slice(8) !== dates[0].slice(8))) return 'last';
  return commonest(dates.map(d => Number(d.slice(8)))).value;
}

// The two days of the month of something paid twice a month, or null if the dates do not keep to two.
function twoDays(dates) {
  const doms = dates.map(d => Number(d.slice(8)));
  const ranked = [...new Set(doms)].sort((a, b) => doms.filter(x => x === b).length - doms.filter(x => x === a).length
    || a - b);
  const first = ranked[0];
  const second = ranked.find(d => domApart(d, first) >= 10);
  if (second === undefined || !doms.every(d => domApart(d, first) <= 3.5 || domApart(d, second) <= 3.5)) return null;
  return [first, second].map(d => (d >= 28 ? 'last' : d)).sort((a, b) => (a === 'last' ? 1 : b === 'last' ? -1 : a - b));
}

// The schedule the dates (in order) keep to, or null. A gap twice the usual is one missed, allowed once in four.
function scheduleOfDates(dates) {
  if (dates.length < 2) return null;
  const gaps = dates.slice(1).map((d, i) => dayNumber(d) - dayNumber(dates[i]));
  const mean = (dayNumber(dates.at(-1)) - dayNumber(dates[0])) / gaps.length;
  for (const schedule of SCHEDULES) {
    const { days, slack, frequency } = schedule;
    const near = (gap, times) => Math.abs(gap - days * times) <= slack;
    if (dates.length < (frequency === 'yearly' ? 2 : 3)) continue;
    // Twice a month and every two weeks have like gaps: over time they average 15.2 and 14 days.
    if (frequency === 'every two weeks' && mean > 14.6 && twoDays(dates)) continue;
    if (frequency === 'twice a month' && (mean <= 14.6 || !twoDays(dates))) continue;
    const missed = gaps.filter(gap => !near(gap, 1) && near(gap, 2)).length;
    if (gaps.every(gap => near(gap, 1) || near(gap, 2)) && missed * 4 <= gaps.length) return schedule;
  }
  return null;
}

// The pattern of a rule, starting at the first of its dates after the last one seen.
function nextPattern(schedule, dates) {
  const last = dates.at(-1);
  const base = { interval: 1, weekend: 'keep', endRule: { type: 'never' } };
  if (schedule.days < 15 && schedule.frequency !== 'twice a month') {
    const weekday = commonest(dates.map(d => new Date(d).getUTCDay())).value;
    const interval = schedule.days === 7 ? 1 : 2;
    // The usual weekday nearest to one step after the last.
    const aim = dayNumber(last) + 7 * interval;
    const off = ((weekday - new Date(aim * 86_400_000).getUTCDay() + 10) % 7) - 3;
    return { ...base, frequency: 'weekly', interval, weekdays: [weekday], anchorDate: dayText(aim + off) };
  }
  // The scheduled date the last one belongs to: the nearest in its month or one beside it.
  const nominal = days => [-1, 0, 1].flatMap(by => days.map(day => inMonth(last, by, day)))
    .sort((a, b) => Math.abs(dayNumber(a) - dayNumber(last)) - Math.abs(dayNumber(b) - dayNumber(last)))[0];
  if (schedule.frequency === 'twice a month') {
    const days = twoDays(dates);
    const was = nominal(days);
    const anchorDate = [0, 1, 2].flatMap(by => days.map(day => inMonth(was, by, day))).sort()
      .find(date => date > was && date > last);
    return { ...base, frequency: 'monthlyDate', days, anchorDate };
  }
  const day = usualDay(dates);
  let anchorDate = inMonth(nominal([day]), schedule.months, day);
  while (anchorDate <= last) anchorDate = inMonth(anchorDate, schedule.months, day);
  if (schedule.frequency === 'yearly') {
    const month = Number(anchorDate.slice(5, 7));
    const date = day === 'last' ? (month === 2 ? 29 : Number(anchorDate.slice(8))) : day;
    return { ...base, frequency: 'yearly', dates: [{ month, day: date }], anchorDate };
  }
  return { ...base, frequency: 'monthlyDate', interval: schedule.months, days: [day], anchorDate };
}

// 'steady', 'price-changed' (each price for a run of times, not going back) or 'varying'.
function amountKind(amounts) {
  const runs = amounts.filter((a, i) => i === 0 || a !== amounts[i - 1]).length;
  const prices = new Set(amounts).size;
  if (prices === 1) return 'steady';
  // Two prices are enough told apart from one change over three times.
  return runs === prices && (prices === 2 || (prices === 3 && amounts.length > 4)) && amounts.length >= 3
    ? 'price-changed' : 'varying';
}

// One series of charges, oldest first, or null if it does not repeat.
function series(records) {
  const dates = records.map(r => r.date);
  const schedule = scheduleOfDates(dates);
  if (!schedule) return null;
  const amounts = records.map(r => Math.abs(r.amountCents));
  const kind = amountKind(amounts);
  // Shopping on a regular day is not a bill: amounts that differ widely are not one.
  if (kind === 'varying' && Math.max(...amounts) > Math.min(...amounts) * (schedule.days < 20 ? 1.25 : 4)) return null;
  return { records, schedule, kind, amounts };
}

// Payees as `payeeGroups` puts them together, but every entry with a payee, categorised or not.
function payeeSeries(data, live) {
  const name = namer(data, live);
  const groups = new Map();
  for (const record of liveOf(data, 'entries', live)) {
    if (record.type !== 'entry' || balanceOnly(record) || !record.amountCents || !(record.payee ?? '').trim()) continue;
    const key = JSON.stringify([record.amountCents > 0 ? 'in' : 'out', payeeGroupKey(name(record.payee))]);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const inOrder = (a, b) => compare(a.date, b.date) || compare(a.id, b.id);
  const found = [];
  for (const [key, records] of groups) {
    records.sort(inOrder);
    const whole = series(records);
    if (whole) {
      found.push({ key, cents: null, ...whole });
      continue;
    }
    // Several subscriptions under one name: each amount on its own.
    const byAmount = new Map();
    for (const r of records) byAmount.set(r.amountCents, [...(byAmount.get(r.amountCents) ?? []), r]);
    for (const [cents, some] of byAmount) {
      // Two alike by chance a year apart are not a yearly charge.
      const one = some.length >= 3 && series(some);
      if (one) found.push({ key, cents, ...one });
    }
  }
  return { found, name };
}

// The live rule that already covers a series, or undefined: one that made one of its entries, or one for the same
// payee and way, and where the payee has several series, about the same amount.
function coveringRule(data, rules, name, one) {
  const made = rules.find(rule => one.records.some(r => r.id.startsWith(`rec:${rule.id}:`)));
  if (made) return made;
  const [direction, key] = JSON.parse(one.key);
  return rules.find(({ template: t }) => t?.type === 'entry' && (t.amountCents > 0 ? 'in' : 'out') === direction
    && payeeGroupKey(name(t.payee ?? '')) === key
    && (one.cents === null || Math.abs(Math.abs(t.amountCents) - Math.abs(one.cents)) * 5 <= Math.abs(one.cents)));
}

// Repeating bills, subscriptions and income in all the history, transfers left out. Largest yearly amount first. Each:
// {key, payee, direction, frequency, count, certain, amount: {kind, cents, lastCents, minCents, maxCents},
// yearlyCents, firstDate, lastDate, nextDate, stopped, coveredBy, unavailable, maybeTransfer, preselect, accountId,
// categoryId, ids, template, pattern}. Amounts are positive but for the template's. `cents` is the last amount, or
// the middle one where it varies. `stopped`: the account's entries go on well past when the next was due.
export function recurringPayments(data, today) {
  const live = liveIds(data, manifest);
  const { found, name } = payeeSeries(data, live);
  const rules = liveRules(data);
  const ends = new Map();
  for (const r of liveOf(data, 'entries', live)) {
    for (const id of [r.accountId, r.fromAccountId, r.toAccountId]) {
      if (id && !(ends.get(id) > r.date)) ends.set(id, r.date);
    }
  }
  const inPair = new Set(transferPairs(data).pairs.flatMap(p => [p.outId, p.inId]));
  const usable = new Set(choosable(data, live).map(c => c.id));
  return found.map(one => {
    const { records, schedule, kind, amounts } = one;
    const last = records.at(-1);
    const cents = kind === 'varying' && amounts.length > 2 ? median(amounts) : amounts.at(-1);
    const sign = last.amountCents > 0 ? 1 : -1;
    const [direction] = JSON.parse(one.key);
    const account = data.accounts.find(a => a.id === last.accountId);
    const categories = records.filter(r => r.splits?.length === 1 && usable.has(r.splits[0].categoryId))
      .map(r => r.splits[0].categoryId);
    const categoryId = commonest(categories)?.value ?? null;
    // Several splits are copied only where they still add up.
    const splits = last.splits?.length > 1 && last.amountCents === sign * cents
      && last.splits.every(s => usable.has(s.categoryId)) ? structuredClone(last.splits)
      : categoryId ? [{ categoryId, amountCents: sign * cents, memo: '' }] : [];
    const pattern = nextPattern(schedule, records.map(r => r.date));
    const reversed = account?.type === 'credit' && sign > 0
      && cardLook(records.map(r => ({ ...r, cents: r.amountCents }))) === 'reversed';
    const through = today && today > ends.get(last.accountId) ? today : ends.get(last.accountId);
    const stopped = dayNumber(through) - dayNumber(last.date) > schedule.days * 1.5 + schedule.slack;
    if (today && pattern.anchorDate < today) pattern.anchorDate = preview(pattern, today, 1)[0];
    const coveredBy = coveringRule(data, rules, name, one)?.id ?? null;
    const unavailable = !account || !live.get('accounts').has(last.accountId) || account.status === 'closed';
    const certain = records.length >= 3;
    const maybeTransfer = records.some(r => inPair.has(r.id));
    return {
      key: JSON.stringify([...JSON.parse(one.key), one.cents]), payee: last.payee, direction,
      frequency: schedule.frequency, count: records.length, certain,
      amount: {
        kind, cents, lastCents: amounts.at(-1), minCents: Math.min(...amounts), maxCents: Math.max(...amounts),
      },
      yearlyCents: exact(BigInt(cents) * BigInt(schedule.perYear)),
      firstDate: records[0].date, lastDate: last.date, nextDate: pattern.anchorDate, stopped, coveredBy, unavailable,
      maybeTransfer, reversed, preselect: !reversed && certain && !stopped && !coveredBy && !unavailable && !maybeTransfer,
      accountId: last.accountId, categoryId, ids: records.map(r => r.id),
      template: {
        type: 'entry', accountId: last.accountId, payee: last.payee, memo: '', amountCents: sign * cents, splits,
      },
      pattern,
    };
  }).sort((a, b) => (b.yearlyCents ?? Infinity) - (a.yearlyCents ?? Infinity) || compare(a.key, b.key));
}

// Rules for the confirmed ones only, [{key, nextDate, amountCents?}], in one change: all, or none. `nextDate` is what
// was shown; `amountCents` (above zero) replaces the amount. {ok, data, added: [rule ids], covered: [keys]}.
export function addRecurringRules(data, { items, today }, now) {
  if (new Set(items.map(one => one.key)).size !== items.length) return refused('invalid', 'One payment is listed twice.');
  const found = new Map(recurringPayments(data).map(one => [one.key, one]));
  let next = data;
  const added = [];
  const covered = [];
  for (const { key, nextDate, amountCents } of items) {
    const one = found.get(key);
    const first = one && today && one.nextDate < today ? preview(one.pattern, today, 1)[0] : one?.nextDate;
    if (!first || (nextDate !== one.nextDate && nextDate !== first)) {
      return refused('changed', 'The payments have changed since they were listed. Look at them again.', { key });
    }
    if (one.coveredBy) {
      covered.push(key);
      continue;
    }
    if (amountCents !== undefined && !(Number.isSafeInteger(amountCents) && amountCents > 0)) {
      return refused('invalid', 'An amount is whole cents above zero.', { key });
    }
    let { template } = one;
    if (amountCents !== undefined && amountCents !== one.amount.cents) {
      const signed = Math.sign(template.amountCents) * amountCents;
      if (template.splits.length > 1) return refused('has-splits', 'This one is split; keep its amount.', { key });
      template = { ...template, amountCents: signed, splits: template.splits.map(s => ({ ...s, amountCents: signed })) };
    }
    const pattern = { ...one.pattern, anchorDate: first };
    const result = saveRule(next, { template, pattern, today }, now);
    if (!result.ok) return { ...result, key };
    next = result.data;
    added.push(result.id);
  }
  return { ok: true, data: next, added, covered };
}

// ---------------------------------------------------------------- proposals

// A line is monthly where money moved in two thirds of the months covered, and in this many at least.
export const MONTHLY_LEAST = 3;

// Whole cents nearest to big × by ÷ over, halves up, for amounts of zero or more.
const share = (big, by, over) => (big * BigInt(by) * 2n + BigInt(over)) / (BigInt(over) * 2n);

// The budget records a year already has for one category, as setYearBudgets wants to be shown them.
function existing(data, live, categoryId, year) {
  const id = annualBudgetId(year, categoryId);
  const record = live.get('annualBudgets').has(id) ? data.annualBudgets.find(r => r.id === id) : null;
  return {
    annualCents: record?.annualCents ?? null, remainderMonth: record?.remainderMonth ?? null,
    months: budgetOverrides(data, categoryId, year),
  };
}

// {targetYear, sourceYear, coveredMonths, firstMonth, lastMonth, lines, leftOut, uncategorised: {outCents, inCents}}.
// The months covered run from the first month of the source year with an entry to the last. A line is {categoryId,
// label, kind, archived, how: 'month' | 'year', paidMonths, months: [{month, cents}], actualCents, monthlyCents,
// yearlyCents, scaledCents, roundingCents, existing}. Money is positive: spent for expense, received for income.
//   'month' (money in two thirds of the months covered, MONTHLY_LEAST at least): monthlyCents is a twelfth of
//   scaledCents (the average over the months covered, where no yearly charge was found), and yearlyCents twelve of it.
//   'year': yearlyCents is what was there, as is, and monthlyCents null.
//   scaledCents is the actual scaled to twelve months, but for yearly charges found (see below), which are counted
//   once and not multiplied up. roundingCents is yearlyCents less scaledCents for 'month', and 0 for 'year'.
//   `existing` is what the target year already has.
//   `recurring` lists the repeating payments of the category, [{key, payee, frequency, cents, yearlyCents, stopped, certain}],
//   recurringYearlyCents is the yearly cost of those not stopped, and `yearlyCharge` says one of them is once a year: a
//   monthly amount then spreads it over the year, and the month it falls in will be short.
export function proposals(data, targetYear, sourceYear = targetYear - 1) {
  const live = liveIds(data, manifest);
  const reading = readingOf(data);
  // What the reading counts: in Gross the paychecks stand for their deposits, on their pay dates.
  const counted = countedRecords(data, live, reading).map(one => one.record);
  const ids = new Set(counted.map(r => r.id));
  const present = counted.filter(r => !balanceOnly(r)).map(r => r.date.slice(0, 7))
    .filter(month => month.startsWith(`${sourceYear}-`)).sort();
  const result = {
    targetYear, sourceYear, coveredMonths: 0, firstMonth: present[0] ?? null, lastMonth: present.at(-1) ?? null,
    lines: [], leftOut: [], uncategorised: { outCents: 0, inCents: 0 },
  };
  if (!present.length) return result;
  const first = Number(result.firstMonth.slice(5));
  const covered = Number(result.lastMonth.slice(5)) - first + 1;
  result.coveredMonths = covered;

  const rows = new Map();
  const loose = { outCents: [], inCents: [] };
  for (let i = 0; i < covered; i += 1) {
    const month = `${sourceYear}-${String(first + i).padStart(2, '0')}`;
    const view = budgetView(data, month, { showArchived: true });
    for (const key of ['outCents', 'inCents']) loose[key].push(view.uncategorised[key]);
    for (const row of [...view.expense.rows, ...view.income.rows]) {
      const one = rows.get(row.id) ?? { row, months: [] };
      one.months.push({ month, cents: row.line.spentCents });
      rows.set(row.id, one);
    }
  }
  for (const key of ['outCents', 'inCents']) {
    result.uncategorised[key] = loose[key].includes(null) ? null
      : exact(loose[key].reduce((sum, cents) => sum + BigInt(cents), 0n));
  }

  const labels = categoryLabels(data);
  // A payment seen only in paychecks' deposits is not what is counted.
  const repeating = recurringPayments(data).filter(one => one.categoryId && one.ids.some(id => ids.has(id)));
  for (const [categoryId, { row, months }] of rows) {
    // Nothing counted in any month.
    if (months.every(m => m.cents === 0)) continue;
    const label = labels.get(categoryId) ?? row.name;
    const leave = (why, actualCents) => result.leftOut.push({ categoryId, label, why, actualCents });
    if (months.some(m => m.cents === null)) {
      leave('its figures are too large to work out', null);
      continue;
    }
    const total = months.reduce((sum, m) => sum + BigInt(m.cents), 0n);
    if (row.missing || row.deleted) leave('it is not a category any more', exact(total));
    else if (row.otherReading) {
      leave(`its budget counts only in ${reading === 'gross' ? 'Take-home' : 'Gross'}`, exact(total));
    }
    else if (isReservedCategoryName(row.name)) leave('“Transfer” is not budgeted', exact(total));
    else if (total <= 0n) leave('as much or more came back as went, so there is nothing to budget', exact(total));
    else {
      const paidMonths = months.filter(m => m.cents > 0).length;
      const how = paidMonths >= MONTHLY_LEAST && paidMonths * 3 >= covered * 2 ? 'month' : 'year';
      const mine = repeating.filter(one => one.categoryId === categoryId);
      // What was paid in the months covered for yearly charges: scaling it up would count them more than once.
      const once = new Set(mine.filter(one => one.frequency === 'yearly').flatMap(one => one.ids));
      let fixed = counted.filter(r => once.has(r.id) && r.date.slice(0, 7) >= result.firstMonth
        && r.date.slice(0, 7) <= result.lastMonth)
        .flatMap(r => (r.splits ?? []).filter(s => s.categoryId === categoryId))
        .reduce((sum, s) => sum + BigInt(row.kind === 'income' ? s.amountCents : -s.amountCents), 0n);
      if (fixed < 0n || fixed > total) fixed = 0n;
      const scaled = share(total - fixed, 12, covered) + fixed;
      const monthly = how === 'month' ? share(scaled, 1, 12) : null;
      const yearly = how === 'month' ? monthly * 12n : total;
      if (exact(yearly) === null || exact(scaled) === null) leave('the amount is too large', exact(total));
      else {
        result.lines.push({
          categoryId, label, kind: row.kind, archived: row.archived, how, paidMonths, months,
          actualCents: Number(total), monthlyCents: monthly === null ? null : Number(monthly),
          yearlyCents: Number(yearly), scaledCents: Number(scaled),
          roundingCents: how === 'month' ? Number(yearly - scaled) : 0,
          existing: existing(data, live, categoryId, targetYear),
          recurring: mine.map(one => ({
            key: one.key, payee: one.payee, frequency: one.frequency, cents: one.amount.cents,
            yearlyCents: one.yearlyCents, stopped: one.stopped, certain: one.certain,
          })),
          recurringYearlyCents: exact(mine.filter(one => !one.stopped)
            .reduce((sum, one) => sum + BigInt(one.yearlyCents ?? 0), 0n)),
          yearlyCharge: mine.some(one => one.frequency === 'yearly' && !one.stopped),
        });
      }
    }
  }
  result.lines.sort((a, b) => compare(a.kind, b.kind) || b.scaledCents - a.scaledCents || compare(a.label, b.label));
  return result;
}

// Writes the chosen proposals as one change, through the budget's own year writing. An item is {categoryId,
// how: 'month' | 'year', cents, existing, replace?}: cents a month or a year, and `existing` as the proposal showed it.
// A category the year already has amounts for is left alone unless `replace` is true, which leaves it holding only the
// new yearly amount. {ok, data, set: [ids], kept: [ids]}.
export function writeProposals(data, { year, items }, now) {
  const writing = [];
  const kept = [];
  const live = liveIds(data, manifest);
  for (const { categoryId, how, cents, existing: shown, replace } of items) {
    const yearly = how === 'month' && Number.isSafeInteger(cents) ? cents * 12 : cents;
    if ((how !== 'month' && how !== 'year') || !Number.isSafeInteger(yearly) || yearly < 0) {
      return refused('invalid', 'A budget amount is whole cents, zero or more.');
    }
    const there = existing(data, live, categoryId, year);
    if ((there.annualCents !== null || there.months.length) && replace !== true) {
      kept.push(categoryId);
      continue;
    }
    writing.push({
      categoryId, cents: yearly, clear: replace === true,
      annualCents: shown?.annualCents ?? null, overrides: shown?.months ?? [],
    });
  }
  if (new Set(writing.map(one => one.categoryId)).size !== writing.length) {
    return refused('invalid', 'One category is listed twice.');
  }
  const result = setYearBudgets(data, { year, items: writing }, now);
  if (!result.ok) return result;
  return { ok: true, data: result.data, set: writing.map(one => one.categoryId), kept };
}

export function removeExisting(data, { categoryId, year, shown }, now) {
  const held = existing(data, liveIds(data, manifest), categoryId, year);
  if (canonical(held) !== canonical(shown)) {
    return refused('changed-elsewhere', 'The budget changed. Review the amounts again.');
  }
  return setYearBudget(data, { categoryId, year, cents: null, clear: true, overrides: held.months }, now);
}

export function suspectCards(data, year) {
  const live = liveIds(data, manifest);
  const expenses = new Set(liveOf(data, 'categories', live).filter(c => c.kind === 'expense').map(c => c.id));
  const cards = liveOf(data, 'accounts', live).filter(a => a.type === 'credit');
  const totals = new Map(cards.map(a => [a.id, 0n]));
  for (const entry of liveOf(data, 'entries', live)) {
    if (!totals.has(entry.accountId) || entry.type !== 'entry' || !entry.date.startsWith(year + '-')) continue;
    for (const part of countedParts(entry)) {
      if (expenses.has(part.categoryId)) {
        totals.set(entry.accountId, totals.get(entry.accountId) + BigInt(part.cents));
      }
    }
  }
  return cards.filter(a => totals.get(a.id) > 0n);
}
