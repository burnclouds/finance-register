// The commands of paychecks, and what goes with them: employers, yearly limits, employer money in an HSA and the
// starter categories. The shape of register.js: (data, input, now), one change, all or nothing.

import { deleteRecord, editRecord, effectiveMark, liveIds, putRecord } from '../kit/merge.js';
import { canonical, fingerprint } from '../kit/records.js';
import { paycheckFigures } from './paychecks.js';
import { namer } from './payeenames.js';
import { payeeGroupKey } from './payees.js';
import {
  addCategory, blank, confirmedEdit, contributionProblem, done, freeId, invalid, liveRecord, made, refused, replaced,
  takesContributions,
} from './register.js';
import { newProblems } from './review.js';
import {
  DOUBLE_DAYS, INVESTMENT_TYPES, LIMIT_KINDS, MONEY_TYPES, bankFacts, employerId, isDate, makeEmployer, makeEntry,
  makePaycheck, makeYearLimit, manifest, paycheckDepositStem, paycheckStem, rememberedFacts, wasMatched, yearLimitId,
} from './schema.js';
import { nameKey } from './view.js';

const DAY = 24 * 60 * 60 * 1000;
const spec = name => manifest.collections[name];
const liveOf = (data, name, live = liveIds(data, manifest)) => (data[name] ?? []).filter(r => live.get(name).has(r.id));

// An entry a paycheck added, as its ID says.
export const isMade = (record, paycheckId) => record.id.startsWith(`paydep:${paycheckId}:`);
// The bank knows of it, or the user has checked it against the bank.
export const bankConfirmed = record => bankFacts(record).length > 0 || rememberedFacts(record).length > 0
  || effectiveMark(record, spec('entries'), 'status') !== 'unreconciled';
const removable = (record, paycheckId) => isMade(record, paycheckId) && !bankConfirmed(record);

// The live entries that name a paycheck.
const linkedTo = (data, paycheckId) => liveOf(data, 'entries')
  .filter(r => r.type === 'entry' && r.paycheckId === paycheckId);

// What a paycheck window was opened on: the paycheck and its entries. A command given another says `changed-elsewhere`.
export const paycheckShown = (data, id) => fingerprint([
  liveRecord(data, 'paychecks', id) ?? null, linkedTo(data, id).sort((a, b) => (a.id < b.id ? -1 : 1)),
]);

const MOVED = 'This paycheck changed while you were looking. Close it and look again.';
const NO_PAYCHECK = 'That paycheck is not there.';

// Why a paycheck may not leave a closed account with money, or null.
const closedProblem = (data, next) => (newProblems(data, next).closedWithBalance.length
  ? refused('closed-balance', 'This would leave a closed account with money in it. Reopen it first.') : null);

// ---------------------------------------------------------------- deposits

// The account a part of a paycheck may go to: a deposit to an everyday account; an own contribution to a retirement or
// investment one; employer money to those or an HSA.
const fits = (part, type) => (part === 'deposit' ? MONEY_TYPES.includes(type)
  : part === 'employee' ? INVESTMENT_TYPES.includes(type) : takesContributions(type));

// Why an entry that is there cannot be linked, or null.
function linkProblem(data, record) {
  const account = data.accounts.find(a => a.id === record.accountId);
  const good = record.sats === undefined && record.amountCents > 0 && (record.flow === undefined
    ? MONEY_TYPES.includes(account?.type) : record.flow !== 'value' && takesContributions(account?.type));
  if (!good) return refused('bad-deposit', 'Only money that came in can be part of a paycheck.');
  return account.status === 'closed' ? refused('closed', 'This account is closed. Reopen it first.') : null;
}

// Entries and transfers that may already be this deposit: unlinked, in that account, within DOUBLE_DAYS, of the same
// amount (`exact`) or the employer's payee. [{id, type, date, payee, amountCents, exact, canUnmark}], exact ones first.
export function depositCandidates(data, { accountId, amountCents, date, employer, freed = [] }) {
  const paychecks = liveIds(data, manifest).get('paychecks');
  const name = namer(data);
  const group = payeeGroupKey(name(employer));
  return liveOf(data, 'entries').flatMap(r => {
    if (Math.abs(Date.parse(r.date) - Date.parse(date)) > DOUBLE_DAYS * DAY) return [];
    const transfer = r.type === 'transfer';
    if (transfer ? r.toAccountId !== accountId : r.accountId !== accountId
      || (paychecks.has(r.paycheckId) && !freed.includes(r.id))) return [];
    if (r.sats !== undefined || r.toSats !== undefined || r.flow === 'value') return [];
    const cents = transfer ? r.amountCents - (r.chargeCents ?? 0) : r.amountCents;
    const exact = cents === amountCents;
    if (!exact && (transfer || !r.payee || payeeGroupKey(name(r.payee)) !== group)) return [];
    return [{
      id: r.id, type: r.type, date: r.date, payee: r.payee ?? '', amountCents: cents, exact,
      canUnmark: transfer && wasMatched(r),
    }];
  }).sort((a, b) => Number(b.exact) - Number(a.exact) || (a.date < b.date ? -1 : 1));
}

// The wording of the latest paycheck's deposit in that account, else the employer's name.
function depositPayee(data, employer, accountId) {
  const group = payeeGroupKey(employer);
  const before = liveOf(data, 'paychecks').filter(p => payeeGroupKey(p.employer) === group)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  for (const paycheck of before) {
    const found = linkedTo(data, paycheck.id).find(r => r.accountId === accountId && r.payee);
    if (found) return found.payee;
  }
  return employer;
}

const TAGS = ['taxTreatment', 'limitYear'];
const tagsOf = input => Object.fromEntries(TAGS.filter(k => k in input)
  .map(k => [k, blank(input[k]) ? undefined : input[k]]));
const splitOf = (categoryId, amountCents) => (blank(categoryId) ? [] : [{ categoryId, amountCents, memo: '' }]);
const categoryGone = (data, id) => (blank(id) || liveRecord(data, 'categories', id) ? null
  : refused('missing-category', 'That category is not there.', { targetId: id }));
const wholeAbove = cents => Number.isSafeInteger(cents) && cents > 0;
const BAD_DEPOSIT = 'A deposit is an amount above zero.';

// An entry that is linked, or stays linked, as the paycheck window has it.
function kept(data, record, input, paycheck, old, now) {
  const changes = {};
  if (record.paycheckId !== paycheck.id) {
    if (record.paycheckId !== undefined && liveRecord(data, 'paychecks', record.paycheckId)) {
      return { problem: refused('in-another-paycheck', 'This is already part of another paycheck.') };
    }
    const problem = linkProblem(data, record);
    if (problem) return { problem };
    changes.paycheckId = paycheck.id;
  }
  const held = record.splits ?? [];
  const amountCents = input.amountCents ?? record.amountCents;
  const categoryId = input.categoryId ?? (held.length === 1 ? held[0].categoryId : '');
  const recategorised = input.categoryId !== undefined && input.categoryId !== (held.length === 1 ? held[0].categoryId : '');
  if (amountCents !== record.amountCents || recategorised) {
    if (!removable(record, paycheck.id)) {
      return { problem: refused('not-changeable', 'Change it in the register.') };
    }
    if (!wholeAbove(amountCents)) return { problem: refused('invalid', BAD_DEPOSIT) };
    if (held.length > 1) return { problem: refused('has-splits', 'This entry is split. Change it in the register.') };
    if (data.accounts.find(a => a.id === record.accountId)?.status === 'closed') {
      return { problem: refused('closed', 'This account is closed. Reopen it first.') };
    }
    const gone = recategorised && categoryGone(data, input.categoryId);
    if (gone) return { problem: gone };
    changes.amountCents = amountCents;
    if (record.flow === undefined) changes.splits = splitOf(categoryId, amountCents);
  }
  if (old && old.date !== paycheck.date && removable(record, paycheck.id)) changes.date = paycheck.date;
  Object.assign(changes, tagsOf(input));
  const next = editRecord(record, changes, spec('entries'), now);
  const tagged = TAGS.some(k => next[k] !== record[k]);
  const problem = invalid('entries', next);
  return problem ? { problem } : { record: canonical(next) === canonical(record) ? record : next, tagged };
}

// ---------------------------------------------------------------- saving

const LINE_FIELDS = ['kind', 'label', 'amountCents'];
// A line as it is stored: blank and false marks are left out.
const cleanLine = line => ({
  ...Object.fromEntries(LINE_FIELDS.map(k => [k, line[k]])),
  ...Object.fromEntries(['categoryId', 'base', 'taxTreatment', 'hsa', 'limitYear'].filter(k => !blank(line[k])
    && line[k] !== false).map(k => [k, line[k]])),
});

function linesProblem(data, lines, date, old) {
  const had = new Set((old?.lines ?? []).map(l => l.categoryId));
  for (const line of lines) {
    if (line.categoryId !== undefined && !had.has(line.categoryId)) {
      const category = liveRecord(data, 'categories', line.categoryId);
      if (!category) return categoryGone(data, line.categoryId);
      if ((category.kind === 'income') !== (line.kind === 'earning')) {
        return refused('bad-category', 'Earnings go to an income category, and what is held back to an expense one.');
      }
    }
    if (line.limitYear !== undefined && ![0, 1].includes(Number(date.slice(0, 4)) - line.limitYear)) {
      return refused('limit-year', `A contribution of ${date} counts toward that year or the one before.`);
    }
  }
  const gross = lines.filter(l => l.kind === 'earning').reduce((all, l) => all + BigInt(l.amountCents), 0n);
  return gross > 0n ? null : refused('invalid', 'Give the gross pay: at least one earning, above zero in all.');
}

// {id?, shown?, date, employer, memo?, lines, deposits?, unallocatedCents?, anyway?}. A deposit is {entryId} to link
// it, {entryId, amountCents, categoryId} to change one the paycheck added, or {accountId, part, amountCents,
// categoryId?, payee?} to add it; each may give `taxTreatment` and `limitYear`. Linked entries not listed are taken
// off. `anyway` holds the IDs the user has seen and still wants to go on beside (`same-paycheck`, `may-be-there`), and
// `unallocatedCents` the difference they saw (`unbalanced`), so that the answers travel together.
export function savePaycheck(data, input, now) {
  const { date, lines: given = [], deposits = [] } = input;
  const old = input.id === undefined ? undefined : liveRecord(data, 'paychecks', input.id);
  if (input.id !== undefined && !old) return refused('not-found', NO_PAYCHECK);
  if (old && input.shown !== paycheckShown(data, old.id)) return refused('changed-elsewhere', MOVED);
  const employer = String(input.employer ?? '').trim();
  if (!isDate(date)) return refused('invalid', 'Give the pay date.');
  if (!employer) return refused('invalid', 'Give the employer.');
  if (!given.every(l => Number.isSafeInteger(l.amountCents))) return refused('invalid', 'Each line needs an amount.');
  const lines = given.map(cleanLine);
  const problem = linesProblem(data, lines, date, old);
  if (problem) return problem;

  const anyway = new Set(input.anyway ?? []);
  if (!old) {
    const same = liveOf(data, 'paychecks').filter(p => p.date === date
      && payeeGroupKey(p.employer) === payeeGroupKey(employer));
    if (same.some(p => !anyway.has(p.id))) {
      return refused('same-paycheck', 'There is already a paycheck of this employer on that date.',
        { records: same.map(p => ({ id: p.id, date: p.date, employer: p.employer })) });
    }
  }
  const id = old?.id ?? freeId(data.paychecks, paycheckStem(date, employer));
  const fields = { date, employer, lines, memo: blank(input.memo) ? undefined : input.memo };
  let paycheck;
  if (old) {
    paycheck = editRecord(old, fields, spec('paychecks'), now);
    if (canonical(paycheck) === canonical(old)) paycheck = old;
  } else {
    try {
      paycheck = makePaycheck(Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), now, id);
    } catch (error) {
      return refused('invalid', error.message);
    }
  }
  const wrong = invalid('paychecks', paycheck);
  if (wrong) return wrong;

  let entries = [...data.entries];
  const put = record => {
    entries = entries.map(r => (r.id === record.id ? record : r));
  };
  const named = new Set(deposits.map(d => d.entryId).filter(one => one !== undefined));
  if (named.size !== deposits.filter(d => d.entryId !== undefined).length) {
    return refused('invalid', 'One entry is listed twice.');
  }
  const tagged = [];
  const there = [];
  // Taken off in this save but staying: it may be the very money that a new line adds.
  const freed = old ? takeOffPlan(data, old.id, [...named]).unlinked : [];
  for (const deposit of deposits) {
    if (deposit.entryId !== undefined) {
      const record = liveRecord(data, 'entries', deposit.entryId);
      if (!record) return refused('not-found', 'That entry is not there.');
      if (record.type !== 'entry') return refused('bad-deposit', 'A transfer cannot be part of a paycheck.');
      const result = kept(data, record, deposit, paycheck, old, now);
      if (result.problem) return result.problem;
      put(result.record);
      if (result.tagged) tagged.push(result.record.id);
      continue;
    }
    const { accountId, part, amountCents, categoryId } = deposit;
    const account = liveRecord(data, 'accounts', accountId);
    if (!['deposit', 'employee', 'match'].includes(part) || !account || !fits(part, account.type)) {
      return refused('bad-account', 'Choose an account that this can go to.');
    }
    if (account.status === 'closed') return refused('closed', 'This account is closed. Reopen it first.');
    if (!wholeAbove(amountCents)) return refused('invalid', BAD_DEPOSIT);
    const gone = categoryGone(data, categoryId);
    if (gone) return gone;
    there.push(...depositCandidates(data, { accountId, amountCents, date, employer, freed })
      .filter(one => one.exact && !named.has(one.id) && !anyway.has(one.id)));
    let record;
    try {
      record = makeEntry({
        accountId,
        date,
        payee: String(deposit.payee ?? '').trim() || depositPayee(data, employer, accountId),
        amountCents,
        splits: part === 'deposit' ? splitOf(categoryId, amountCents) : [],
        paycheckId: id,
        ...(part !== 'deposit' && { flow: part }),
        ...Object.fromEntries(Object.entries(tagsOf(deposit)).filter(([, v]) => v !== undefined)),
      }, now, freeId(entries, paycheckDepositStem(id, accountId, part, amountCents)));
    } catch (error) {
      return refused('invalid', error.message);
    }
    entries.push(record);
    if (TAGS.some(k => record[k] !== undefined)) tagged.push(record.id);
  }
  if (there.length) {
    return refused('may-be-there', 'This may be there already.',
      { records: [...new Map(there.map(one => [one.id, one])).values()] });
  }
  // Taken off. The link is cleared on a deleted one in the same step, so that it is not reported as missing.
  for (const record of old ? linkedTo(data, old.id) : []) {
    if (named.has(record.id)) continue;
    const unlinked = editRecord(record, { paycheckId: undefined }, spec('entries'), now);
    put(removable(record, id) ? deleteRecord(unlinked, spec('entries'), now) : unlinked);
  }

  const next = {
    ...data,
    paychecks: old ? data.paychecks.map(p => (p.id === id ? paycheck : p)) : [...data.paychecks, paycheck],
    entries,
  };
  // A new pay date may no longer fit the year a linked contribution counts toward.
  if (old && old.date !== date) {
    tagged.push(...linkedTo(next, id).filter(r => r.limitYear !== undefined).map(r => r.id));
  }
  for (const entryId of tagged) {
    const bad = contributionProblem(next, next.entries.find(r => r.id === entryId));
    if (bad) return bad;
  }
  const figures = paycheckFigures(next, paycheck);
  const hsa = new Set(data.accounts.filter(a => a.type === 'hsa').map(a => a.id));
  if (lines.some(l => l.kind === 'employer' && l.hsa) && figures.matches.some(r => hsa.has(r.accountId))) {
    return refused('counted-twice', 'The employer’s HSA money is already a deposit here, so the line must not count '
      + 'to the HSA too.');
  }
  const off = figures.unallocatedCents;
  if (off === null) return refused('invalid', 'These amounts are too large to be added up exactly.');
  if (off !== 0 && input.unallocatedCents !== off) {
    return refused('unbalanced', 'Gross less everything listed does not come to zero.', { unallocatedCents: off });
  }
  return closedProblem(data, next) ?? done(next, id, { unallocatedCents: off });
}

// ---------------------------------------------------------------- taking off and deleting

// What becomes of the linked entries that are not in `keep`: {deleted: [ids], unlinked: [ids]}.
export function takeOffPlan(data, paycheckId, keep = []) {
  const plan = { deleted: [], unlinked: [] };
  for (const record of linkedTo(data, paycheckId)) {
    if (!keep.includes(record.id)) plan[removable(record, paycheckId) ? 'deleted' : 'unlinked'].push(record.id);
  }
  return plan;
}

// The deleted entries keep their link; the others lose it and stay.
export function deletePaycheck(data, { id, shown }, now) {
  const old = liveRecord(data, 'paychecks', id);
  if (!old) return refused('not-found', NO_PAYCHECK);
  if (shown !== paycheckShown(data, id)) return refused('changed-elsewhere', MOVED);
  const plan = takeOffPlan(data, id);
  const next = {
    ...replaced(data, 'paychecks', deleteRecord(old, spec('paychecks'), now)),
    entries: data.entries.map(r => {
      if (plan.deleted.includes(r.id)) return deleteRecord(r, spec('entries'), now);
      return plan.unlinked.includes(r.id) ? editRecord(r, { paycheckId: undefined }, spec('entries'), now) : r;
    }),
  };
  return closedProblem(data, next) ?? done(next, id);
}

// For a deposit whose paycheck is gone.
export function unlinkEntry(data, { entryId }, now) {
  const old = liveRecord(data, 'entries', entryId);
  if (!old || old.paycheckId === undefined) return refused('not-found', 'That entry is not linked to a paycheck.');
  if (liveRecord(data, 'paychecks', old.paycheckId)) {
    return refused('in-paycheck', 'Take it off in the paycheck.');
  }
  return done(replaced(data, 'entries', editRecord(old, { paycheckId: undefined }, spec('entries'), now)), entryId);
}

// ---------------------------------------------------------------- the template

// What pre-fills the next paycheck: the employer's latest one, or null. {paycheckId, lines, deposits (new ones),
// leftOut: {accountIds, categoryIds}} — closed accounts and archived categories are left out and named there.
export function paycheckTemplate(data, employer) {
  const group = payeeGroupKey(employer);
  const [latest] = liveOf(data, 'paychecks').filter(p => payeeGroupKey(p.employer) === group)
    .sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1));
  if (!latest) return null;
  const leftOut = { accountIds: new Set(), categoryIds: new Set() };
  const category = id => {
    if (blank(id)) return {};
    const found = liveRecord(data, 'categories', id);
    if (found && !found.archived) return { categoryId: id };
    leftOut.categoryIds.add(id);
    return {};
  };
  // Never the year counted toward: that was said of one contribution.
  const lines = latest.lines.map(({ categoryId, limitYear, ...line }) => ({ ...line, ...category(categoryId) }));
  const deposits = linkedTo(data, latest.id).sort((a, b) => (a.id < b.id ? -1 : 1)).flatMap(r => {
    const account = liveRecord(data, 'accounts', r.accountId);
    if (!account || account.status === 'closed') {
      leftOut.accountIds.add(r.accountId);
      return [];
    }
    return [{
      accountId: r.accountId,
      part: r.flow === 'employee' || r.flow === 'match' ? r.flow : 'deposit',
      amountCents: r.amountCents,
      ...category(r.splits?.length === 1 ? r.splits[0].categoryId : ''),
      ...(r.flow === undefined && r.payee && { payee: r.payee }),
      ...(r.taxTreatment && { taxTreatment: r.taxTreatment }),
    }];
  });
  return {
    paycheckId: latest.id, lines, deposits,
    leftOut: { accountIds: [...leftOut.accountIds], categoryIds: [...leftOut.categoryIds] },
  };
}

// ---------------------------------------------------------------- employers, limits, HSA employer money

// {name, matchBps?, payFrequency?}. A blank figure is taken away, and the match is then 5% again.
export function saveEmployer(data, input, now) {
  const name = String(input.name ?? '').trim();
  if (!name) return refused('invalid', 'Give the employer.');
  const fields = Object.fromEntries(['matchBps', 'payFrequency']
    .map(k => [k, blank(input[k]) ? undefined : input[k]]));
  const old = data.employers.find(r => r.id === employerId(name));
  if (!old) {
    return made(data, 'employers', () => makeEmployer(
      Object.fromEntries(Object.entries({ name, ...fields }).filter(([, v]) => v !== undefined)), now,
    ));
  }
  const record = putRecord(old, { name, ...fields }, spec('employers'), now);
  return invalid('employers', record) ?? done(replaced(data, 'employers', record), record.id);
}

// Every record of that employer, so that an older one does not take its place.
export function removeEmployer(data, { name }, now) {
  const group = payeeGroupKey(name);
  const gone = new Set(liveOf(data, 'employers').filter(e => payeeGroupKey(e.name) === group).map(e => e.id));
  if (!gone.size) return refused('not-found', 'Nothing is stored for that employer.');
  return done({
    ...data,
    employers: data.employers.map(r => (gone.has(r.id) ? deleteRecord(r, spec('employers'), now) : r)),
  });
}

// {year, kind, limitCents}; `limitCents` null or '' takes it away.
export function setYearLimit(data, { year, kind, limitCents }, now) {
  if (!LIMIT_KINDS.includes(kind) || !Number.isInteger(year)) return refused('invalid', 'That is not a limit.');
  const id = yearLimitId(year, kind);
  const old = data.yearLimits.find(r => r.id === id);
  if (blank(limitCents)) {
    if (!liveRecord(data, 'yearLimits', id)) return done(data, id);
    return done(replaced(data, 'yearLimits', deleteRecord(old, spec('yearLimits'), now)), id);
  }
  if (!old) return made(data, 'yearLimits', () => makeYearLimit({ year, kind, limitCents }, now));
  const record = putRecord(old, { limitCents }, spec('yearLimits'), now);
  return invalid('yearLimits', record) ?? done(replaced(data, 'yearLimits', record), id);
}

// Marks money already in an HSA account, an imported deposit say, as the employer's (`on: false` takes the mark off).
export function setEmployerMoney(data, input, now) {
  const old = liveRecord(data, 'entries', input.id);
  if (!old || old.type !== 'entry') return refused('not-found', 'That entry is not there.');
  const type = data.accounts.find(a => a.id === old.accountId)?.type;
  const right = input.on ? old.flow === undefined : old.flow === 'match';
  if (type !== 'hsa' || old.sats !== undefined || !right || !(old.amountCents > 0)) {
    return refused('invalid', 'Only money that came into an HSA can be marked as the employer’s.');
  }
  if (old.splits?.length) return refused('has-category', 'Take its category off first: it is not income.');
  return confirmedEdit(data, old, { flow: input.on ? 'match' : undefined }, input, now);
}

// ---------------------------------------------------------------- the Gross reading's categories

export const STARTER_CATEGORIES = [['Gross pay', 'income'], ...['Federal tax', 'State tax', 'Local tax',
  'Social Security', 'Medicare', 'Health', 'Dental', 'Vision', 'HSA', 'FSA'].map(name => [name, 'expense'])];

// Those of the set whose name no live category has, each counted in Gross only.
export function addStarterCategories(data, input, now) {
  const have = new Set(liveOf(data, 'categories').map(c => nameKey(c.name)));
  return STARTER_CATEGORIES.filter(([name]) => !have.has(nameKey(name))).reduce((so, [name, kind]) => (
    so.ok ? addCategory(so.data, { name, kind, onlyIn: 'gross' }, now) : so), done(data));
}

// The income categories of linked deposits: their expected amount is net pay, so they may be marked "Take-home only".
export function depositCategories(data) {
  const live = liveIds(data, manifest);
  const income = new Set(liveOf(data, 'categories', live).filter(c => c.kind === 'income').map(c => c.id));
  const found = liveOf(data, 'entries', live).filter(r => r.flow === undefined && live.get('paychecks').has(r.paycheckId))
    .flatMap(r => (r.splits ?? []).map(s => s.categoryId)).filter(id => income.has(id));
  return [...new Set(found)].sort();
}
