// Finance Register's data: factories, validators, the merge manifest and the few rules that span records.
// Validators run on every read, on deleted records too: they never throw, and unknown fields are kept.

import { createEnvelope, parse } from '../kit/envelopes.js';
import { deleteRecord, editRecord, effectiveMark, liveIds, putRecord, selfLive, setMark, unionOrder } from '../kit/merge.js';
import { KIT_VERSION, canonical, compare, groupValues, groupsOf, isPlain, isTime } from '../kit/records.js';
import { validateSplits } from './money.js';

export const APP_ID = 'finance-register';
// Any new collection, group, mark coverage or union option raises this: an older copy of the app then refuses the file
// instead of damaging it. A test pins it to the shape of the manifest.
export const SCHEMA_VERSION = 4;
export { KIT_VERSION };

const UNEDITED = '1970-01-01T00:00:00.000Z';
// The time of a record the app builds from data alone: any real edit or deletion is later.
export const GENERATED = '1970-01-01T00:00:00.001Z';
// Balance only: a value in dollars that the statement gives.
export const INVESTMENT_TYPES = ['401k', 'tsp', 'ira', 'investment'];
// An HSA or FSA is an everyday account: a bill paid from it is spending.
export const MONEY_TYPES = ['checking', 'savings', 'hsa', 'fsa', 'credit', 'cash', 'loan', 'wallet'];
export const ACCOUNT_TYPES = [...MONEY_TYPES, ...INVESTMENT_TYPES, 'bitcoin'];
// What an entry on an investment account is: the change in value, or money put in that came through no account.
export const FLOWS = ['value', 'employee', 'match'];
export const IRA_KINDS = ['traditional', 'roth'];
// The two ways of reading the budget, and what a paycheck line may be (paychecks).
export const BUDGET_READINGS = ['takeHome', 'gross'];
export const LINE_KINDS = ['earning', 'tax', 'pretax', 'posttax', 'retirement', 'employer'];
// The kinds that are budgeted, so may name a category.
const CATEGORY_KINDS = ['earning', 'tax', 'pretax', 'posttax'];
// The lines that may count towards the HSA limit, where the HSA has no account here.
const HSA_KINDS = ['pretax', 'posttax', 'employer'];
// Own TSP or 401(k) money is one or the other.
export const TAX_TREATMENTS = IRA_KINDS;
// What a yearly limit is for (`retirement` is TSP and 401(k) together), and how often an employer pays.
export const LIMIT_KINDS = ['retirement', 'ira', 'hsa'];
export const PAY_FREQUENCIES = ['weekly', 'biweekly', 'semimonthly', 'monthly'];
// The year an IRA or HSA contribution counts toward may be the one before it was made. Anything else is not taken.
export const mayCountToward = (year, date) => [0, 1].includes(Number(String(date).slice(0, 4)) - year);
const isYear = v => Number.isInteger(v) && v >= 1900 && v <= 9999;
// What a paycheck deposit is, as its ID says it.
const DEPOSIT_PARTS = { deposit: 'd', employee: 'e', match: 'm' };
// An entry that only records a balance: it is never income or spending.
export const balanceOnly = record => record.flow !== undefined || record.sats !== undefined;
export const WEEK_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MARKS = ['unreconciled', 'cleared', 'reconciled'];

// ---------------------------------------------------------------- IDs

export const annualBudgetId = (year, categoryId) => `ab:${year}:${categoryId}`;
export const budgetMonthId = (month, categoryId) => `bm:${month}:${categoryId}`;
export const recurringEntryId = (ruleId, dueDate) => `rec:${ruleId}:${dueDate}`;
export const convertedId = oldId => `conv:${oldId}`;
// Part of the file format: aliases are found by this.
export const normalizePayee = name => String(name).normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
export const aliasId = name => `alias:payee:${normalizePayee(name)}`;
export const notTransferId = name => `nottransfer:${normalizePayee(name)}`;
export const employerId = name => `employer:${normalizePayee(name)}`;
export const yearLimitId = (year, kind) => `limit:${year}:${kind}`;
// The next free number ends these two (`freeId`), so that the same thing made on two devices is one record.
export const paycheckStem = (date, employer) => `pay:${date}:${normalizePayee(employer)}`;
export const paycheckDepositStem = (paycheckId, accountId, part, cents) =>
  `paydep:${paycheckId}:${accountId}:${DEPOSIT_PARTS[part]}:${cents}`;

const ANNUAL_ID = /^ab:(\d{4}):(.+)$/s;
const MONTH_ID = /^bm:(\d{4})-(0[1-9]|1[0-2]):(.+)$/s;
const LIMIT_ID = new RegExp(`^limit:\\d{4}:(${LIMIT_KINDS.join('|')})$`);

// ---------------------------------------------------------------- bank IDs

// A bank ID is kept with what the bank said: the cents, signed as they change that account, and the account. They
// are not the record's own amount and account, which the user may correct. Set them with `attachBankId`.
// A bank may give one ID in CSV (`txId`) and in OFX (`fitid`): the kind says only where it is kept, and the same ID
// in one account is one transaction.
const BANK_KINDS = ['fitid', 'txId'];
const SIDES = ['', 'from', 'to'];
const sidesOf = record => (record.type === 'transfer' ? ['from', 'to'] : ['']);
// A field name on one side: 'accountId' for an entry, 'fromAccountId' for a transfer's from side.
const sided = (side, name) => (side ? `${side}${name[0].toUpperCase()}${name.slice(1)}` : name);
// The ID field and the two that go with it: ['fitid', 'fitidCents', 'fitidAccountId'].
const bankFields = (side, kind) => ['', 'Cents', 'AccountId'].map(end => `${sided(side, kind)}${end}`);
const ALL_BANK_FIELDS = SIDES.flatMap(side => BANK_KINDS.map(kind => bankFields(side, kind)));

// The bank IDs a record holds: [{side, kind, field, id, cents, accountId, at}].
export const bankFacts = record => sidesOf(record).flatMap(side => BANK_KINDS.map(kind => {
  const [field, cents, account] = bankFields(side, kind);
  return { side, kind, field, id: record[field], cents: record[cents], accountId: record[account], at: record[`${field}UpdatedAt`] };
})).filter(fact => fact.id !== undefined);
const bankKey = ({ accountId, id }) => JSON.stringify([accountId, id]);

// How far apart the dates of one bank transaction may be: a bank's files do not agree to the day.
export const WINDOW_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;
// How far apart the two halves of a transfer are looked for.
export const PAIR_DAYS = 5;
// How far from a side added by hand an entry is still said to be perhaps the same money.
export const DOUBLE_DAYS = 10;

// A posted row the bank gave no ID gets one from the row itself (owner, 2026-12-30), so that the same row in a later
// file, or on another device, has the same ID. It is kept where a CSV's ID is. It says less than a bank's: it never
// stops matching, and a bank's ID may take its place.
const ROW_ID_PREFIX = 'app-row:';
export const isRowId = id => typeof id === 'string' && id.startsWith(ROW_ID_PREFIX);
// FNV-1a, 64 bits. Part of the file format, as is what goes into it.
const hashText = text => {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
};
// `n` counts identical rows in one file, from 1.
export const rowId = ({ date, cents, payee, memo = '' }, n) => `${ROW_ID_PREFIX}${date}:${cents}:${n}:${
  hashText(JSON.stringify([normalizePayee(payee), normalizePayee(memo)]))}`;
// The ID the same row has in a file read with money in and out turned round. A bank's own ID is as it was.
export const turnedRowId = id => (isRowId(id)
  ? id.replace(/^(app-row:\d{4}-\d\d-\d\d:)(-?\d+)/, (all, start, cents) => `${start}${0 - Number(cents) || 0}`) : id);

// Money in and out turned round on an entry (reversal.js) leaves a note: `flip: {accountId, fact, money}`, each 1 or -1,
// what the bank's facts for that account and the entry's amount are, in all, against what they first were. The notes from
// before it stay as written, as a merge keeps every note of both copies, and are read through these signs.
const flipNotes = record => (record.imports ?? []).filter(one => isPlain(one.flip))
  .sort((a, b) => compare(a.at, b.at) || compare(a.id, b.id));
const UNTURNED = { fact: 1, money: 1 };
// The signs a record has now, or had at the time `at`. Facts are turned for one account alone.
export function flipSigns(record, accountId, at) {
  const then = flipNotes(record).filter(one => at === undefined || Date.parse(one.at) <= Date.parse(at));
  return {
    fact: then.filter(one => one.flip.accountId === accountId).at(-1)?.flip.fact ?? UNTURNED.fact,
    money: then.at(-1)?.flip.money ?? UNTURNED.money,
  };
}
// How what `note` says is to be read now. A note with no time is from before notes had them.
export function turnedSince(record, note, accountId = note.accountId) {
  if (!(record.imports ?? []).some(one => one.flip)) return UNTURNED;
  const [is, was] = [flipSigns(record, accountId), note.at === undefined ? UNTURNED : flipSigns(record, accountId, note.at)];
  return { fact: is.fact * was.fact, money: is.money * was.money };
}

// Row IDs an entry accounts for without holding them in a bank ID field, as that was taken: kept in the import notes.
export const rememberedFacts = record => (record.imports ?? []).filter(one => one.rowId !== undefined).flatMap(one => {
  const fact = { side: one.side ?? '', id: one.rowId, cents: one.cents, accountId: one.accountId };
  if (turnedSince(record, one).fact === 1) return [fact];
  const turned = { ...fact, id: turnedRowId(fact.id), cents: 0 - fact.cents || 0 };
  // Of a bank's own ID the note does not say which kind of file it came from: a CSV is read the other way now, an OFX not.
  return isRowId(fact.id) ? [turned] : [turned, fact];
});
// Every ID a record accounts for, as a bank transaction counted in it, with the days it is known by: the record's
// date and the day that side was posted.
const onItsDays = record => fact => ({
  ...fact, days: [record.date, record[sided(fact.side, 'postedDate')]].filter(day => day !== undefined),
});
const accountedFor = record => [...bankFacts(record), ...rememberedFacts(record)].map(onItsDays(record));

// Whether two of these are one bank transaction. A bank may use an ID again, so the days have to be near: any of one
// against any of the other, so that correcting an entry's date does not hide a duplicate. An ID the app made holds the
// date it was made from, so it is one transaction wherever its records are dated now.
export function sameBankRow(a, b) {
  if (a.accountId !== b.accountId || a.id !== b.id) return false;
  return isRowId(a.id) || a.days.some(one => b.days.some(
    other => Math.abs(Date.parse(one) - Date.parse(other)) <= WINDOW_DAYS * DAY,
  ));
}

// The facts, or what holds them, joined into the groups that are one transaction each.
function joinRows(list, factOf) {
  let groups = [];
  for (const one of list) {
    const [mine, others] = [[], []];
    for (const group of groups) {
      (group.some(held => sameBankRow(factOf(held), factOf(one))) ? mine : others).push(group);
    }
    groups = [...others, [...mine.flat(), one]];
  }
  return groups;
}

// ---------------------------------------------------------------- checks

export function isDate(value) {
  const found = typeof value === 'string' && /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
  if (!found) return false;
  const [year, month, day] = found.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const isText = v => typeof v === 'string';
const isName = v => typeof v === 'string' && v.trim() !== '';
const isCents = v => Number.isSafeInteger(v);
const isAmount = v => isCents(v) && v >= 0;
const isCount = v => Number.isSafeInteger(v) && v > 0;
const isFlag = v => typeof v === 'boolean';
const isColumn = v => isName(v) || (Number.isSafeInteger(v) && v >= 0);
const oneOf = list => v => list.includes(v);

// Collects messages. `need` requires the field; `may` checks it only where it is present.
function checker(record) {
  const errors = [];
  const say = (good, message) => {
    if (!good) errors.push(message);
  };
  return {
    errors,
    say,
    need: (field, test) => say(test(record[field]), `${field} is missing or not valid`),
    may: (field, test) => say(record[field] === undefined || test(record[field]), `${field} is not valid`),
  };
}

function validateAccount(record) {
  const { errors, say, need, may } = checker(record);
  need('name', isName);
  need('type', oneOf(ACCOUNT_TYPES));
  need('openingBalanceCents', isCents);
  need('openingDate', isDate);
  // The day a balance was typed as of (balance.js).
  may('balanceDate', isDate);
  // A Bitcoin account holds satoshis; its cents are the dollars put in. `openingCostUnknown`: none was given.
  if (record.type === 'bitcoin') need('openingSats', Number.isSafeInteger);
  may('openingSats', Number.isSafeInteger);
  may('openingCostUnknown', isFlag);
  may('priceCents', isCount);
  may('priceDate', isDate);
  // What is meant to be put into it each month (the budget's Saved section).
  may('plannedSavingCents', isAmount);
  // Its bank's CSV has money in and out the wrong way round, so an import turns them (carddirection.js).
  may('csvReversed', isFlag);
  // The day an FSA's money must be spent by.
  may('spendByDate', isDate);
  say((record.priceCents === undefined) === (record.priceDate === undefined), 'a price and its date go together');
  may('iraKind', oneOf(IRA_KINDS));
  may('creditLimitCents', isAmount);
  may('targetCents', isAmount);
  may('aprBps', isAmount);
  may('apyBps', isAmount);
  may('termMonths', isCount);
  may('statementCloseDay', v => isCount(v) && v <= 31);
  may('dueDay', v => isCount(v) && v <= 31);
  may('status', oneOf(['active', 'closed']));
  may('closedDate', isDate);
  may('closedReason', isText);
  may('closedAt', isTime);
  say(record.status !== 'closed' || record.closedDate !== undefined, 'a closed account needs a closedDate');
  return errors;
}

function validateCategory(record) {
  const { errors, say, need, may } = checker(record);
  need('name', isName);
  need('kind', oneOf(['expense', 'income']));
  may('parentId', v => v === null || isName(v));
  say(record.parentId !== record.id, 'a category cannot be its own parent');
  may('rollover', isFlag);
  may('archived', isFlag);
  may('onlyIn', oneOf(BUDGET_READINGS));
  return errors;
}

function validateAnnualBudget(record) {
  const { errors, say, need, may } = checker(record);
  say(ANNUAL_ID.test(record.id), 'the ID is not ab:YYYY:category');
  need('annualCents', isAmount);
  may('remainderMonth', v => isCount(v) && v <= 12);
  return errors;
}

function validateBudgetMonth(record) {
  const { errors, say, need } = checker(record);
  say(MONTH_ID.test(record.id), 'the ID is not bm:YYYY-MM:category');
  need('budgetedCents', isAmount);
  return errors;
}

// Budget moved from one category to another for one month, kept as a record of having done it.
function validateBudgetCover(record) {
  const { errors, say, need, may } = checker(record);
  // Made before covers were records of their own: it is inside the month amounts already, and is never added again.
  may('inAmounts', isFlag);
  // Written before then: the one covered had no amount of its own that month.
  may('toUnset', isFlag);
  need('month', v => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v));
  need('fromCategoryId', isName);
  need('toCategoryId', isName);
  say(record.fromCategoryId !== record.toCategoryId, 'a cover needs two different categories');
  need('amountCents', v => isCents(v) && v > 0);
  return errors;
}

// Every field of both entry types is checked wherever it is present; the required ones depend on `type`.
function validateEntry(record) {
  const { errors, say, need, may } = checker(record);
  need('type', oneOf(['entry', 'transfer']));
  need('date', isDate);
  for (const field of ['memo', 'enteredBy', 'payee', 'statusBasis', 'fromStatusBasis', 'toStatusBasis']) may(field, isText);
  for (const [field, cents, account] of ALL_BANK_FIELDS) {
    may(field, isName);
    may(cents, isCents);
    may(account, isName);
    say(new Set([field, cents, account].map(key => record[key] === undefined)).size === 1,
      `${field}, ${cents} and ${account} must be given together`);
  }
  for (const field of ['status', 'fromStatus', 'toStatus']) may(field, oneOf(MARKS));
  for (const field of ['postedDate', 'fromPostedDate', 'toPostedDate']) may(field, isDate);
  for (const field of ['sortOrder', 'fromSortOrder', 'toSortOrder']) may(field, Number.isFinite);
  may('convertedTo', isName);
  may('convertedFrom', isName);
  may('reimportedFrom', isName);
  // The second entry of a transfer made of two (`convertPairToTransfer`).
  may('pairedFrom', isName);
  // The repeating item (`rec:<ruleId>:<date>`) that the user said this record is (recurring.js).
  may('answers', isName);
  // The paycheck this money is part of. Not a reference: a live deposit must not bring a deleted paycheck back.
  may('paycheckId', isName);
  // The category the bank's file gave; a hint only (importing.js).
  may('bankCategory', isText);
  // What an import did to the record, for its Undo (importing.js).
  may('imports', v => Array.isArray(v) && v.every(one => isPlain(one) && isName(one.id)));
  may('chargeCents', isAmount);
  may('chargeCategoryId', v => v === '' || isName(v));
  may('flow', oneOf(FLOWS));
  // Of an own TSP or 401(k) contribution.
  may('taxTreatment', oneOf(TAX_TREATMENTS));
  // Of an IRA or HSA contribution (`mayCountToward`). Not checked against the date here: they are merged apart.
  may('limitYear', isYear);
  // Price per Bitcoin of the trade, from an import or typed.
  may('priceCents', isCount);
  say(!balanceOnly(record) || !record.splits?.length, 'a balance record has no category');
  say(record.flow === undefined || record.sats === undefined, 'an entry is a value record or a Bitcoin one, not both');
  may('sats', v => Number.isSafeInteger(v) && v !== 0);
  for (const field of ['fromSats', 'toSats']) may(field, isCount);
  if (record.type === 'entry') {
    need('accountId', isName);
    need('amountCents', isCents);
    // No splits: not yet categorised.
    if (record.splits !== undefined && !(Array.isArray(record.splits) && record.splits.length === 0)) {
      errors.push(...validateSplits(record.amountCents, record.splits).errors);
    }
  } else if (record.type === 'transfer') {
    need('fromAccountId', isName);
    need('toAccountId', isName);
    say(record.fromAccountId !== record.toAccountId, 'a transfer needs two different accounts');
    need('amountCents', v => isCents(v) && v > 0);
    const charge = record.chargeCents ?? 0;
    say(!isCents(record.amountCents) || charge <= record.amountCents, 'chargeCents is more than the amount');
    say(!(charge > 0) || isName(record.chargeCategoryId), 'a charge needs a category');
    // Not used by a transfer, but any cents held must be exact.
    may('splits', v => Array.isArray(v) && v.every(split => isCents(split?.amountCents)));
  }
  return errors;
}

function validateCheckpoint(record) {
  const { errors, need } = checker(record);
  need('accountId', isName);
  need('statementDate', isDate);
  need('endingBalanceCents', isCents);
  need('reconciledAt', isTime);
  // What the balance rested on (reconcile.js). Not references: they must not keep a deleted entry alive.
  for (const field of ['entryIds', 'heldIds', 'priorIds', 'excludedIds']) {
    if (record[field] !== undefined && !(Array.isArray(record[field]) && record[field].every(isName))) {
      errors.push(`${field} is not valid`);
    }
  }
  return errors;
}

function validateTemplate(template) {
  const { errors, say, may } = checker(template);
  may('type', oneOf(['entry', 'transfer']));
  may('amountCents', isCents);
  may('chargeCents', isAmount);
  for (const field of ['accountId', 'fromAccountId', 'toAccountId', 'chargeCategoryId']) may(field, v => v === '' || isName(v));
  if (template.splits !== undefined) {
    say(Array.isArray(template.splits), 'splits must be a list');
    for (const split of Array.isArray(template.splits) ? template.splits : []) {
      say(isName(split?.categoryId), 'each split needs a category');
      say(isCents(split?.amountCents), 'each split amount must be whole cents');
    }
    if (!errors.length && template.splits.length && template.amountCents !== undefined) {
      errors.push(...validateSplits(template.amountCents, template.splits).errors);
    }
  }
  return errors.map(message => `template: ${message}`);
}

function validateRule(record) {
  const { errors, say, need, may } = checker(record);
  need('frequency', isName);
  need('interval', isCount);
  need('anchorDate', isDate);
  need('active', isFlag);
  may('nextDueDate', isDate);
  say(record.active !== true || record.nextDueDate !== undefined, 'an active rule needs a nextDueDate');
  say(isPlain(record.template), 'template is missing or not valid');
  if (isPlain(record.template)) errors.push(...validateTemplate(record.template));
  return errors;
}

function validateImportProfile(record) {
  const { errors, say, need, may } = checker(record);
  need('institution', isName);
  may('format', oneOf(['csv', 'ofx']));
  may('invertSign', isFlag);
  // An OFX or QFX file names its own fields, so its profile holds no columns.
  if (record.format === 'ofx') return errors;
  need('dateCol', isColumn);
  need('payeeCol', isColumn);
  need('dateFormat', isName);
  for (const field of ['amountCol', 'outflowCol', 'inflowCol', 'memoCol', 'idCol', 'statusCol', 'categoryCol']) {
    may(field, isColumn);
  }
  const one = record.amountCol !== undefined;
  const two = record.outflowCol !== undefined || record.inflowCol !== undefined;
  say(one !== two && (!two || (record.outflowCol !== undefined && record.inflowCol !== undefined)),
    'give either amountCol, or both outflowCol and inflowCol');
  return errors;
}

function validateAlias(record) {
  const { errors, say, need } = checker(record);
  say(/^alias:payee:./s.test(record.id), 'the ID is not alias:payee:<name>');
  need('name', isName);
  need('sameAs', isName);
  return errors;
}

function validateSettings(record) {
  const { errors, may } = checker(record);
  may('weekStart', oneOf(WEEK_DAYS));
  may('budgetReading', oneOf(BUDGET_READINGS));
  return errors;
}

// It runs on every read, so it is loose: what a paycheck must add up to is the command's to say.
function validatePaycheck(record) {
  const { errors, say, need, may } = checker(record);
  need('date', isDate);
  need('employer', isName);
  may('memo', isText);
  need('lines', Array.isArray);
  for (const line of Array.isArray(record.lines) ? record.lines : []) {
    if (!isPlain(line)) {
      errors.push('a line is not valid');
      continue;
    }
    say(LINE_KINDS.includes(line.kind), 'a line has no known kind');
    say(isText(line.label), 'a line needs a label');
    say(isCents(line.amountCents), 'a line amount must be whole cents');
    say(line.categoryId === undefined || (CATEGORY_KINDS.includes(line.kind) && isName(line.categoryId)),
      'a line has a category that is not valid');
    // The base pay that a match is a share of.
    say(line.base === undefined || (line.kind === 'earning' && isFlag(line.base)), 'a line marked as base pay is not valid');
    say(line.taxTreatment === undefined || (line.kind === 'retirement' && TAX_TREATMENTS.includes(line.taxTreatment)),
      'a line has a tax treatment that is not valid');
    say(line.hsa === undefined || (HSA_KINDS.includes(line.kind) && isFlag(line.hsa)), 'a line marked as HSA is not valid');
    say(line.limitYear === undefined || (line.hsa === true && isYear(line.limitYear)),
      'a line has a year to count toward that is not valid');
  }
  return errors;
}

// A payer whose entries are never taken for a transfer. `name` is the payee as it was seen.
function validateNotTransfer(record) {
  const { errors, say, need } = checker(record);
  say(/^nottransfer:./s.test(record.id), 'the ID is not nottransfer:<name>');
  need('name', isName);
  return errors;
}

// What is said of one employer. No record, or no figure: a match of 5% of base pay, and pay dates not known.
function validateEmployer(record) {
  const { errors, say, need, may } = checker(record);
  say(/^employer:./s.test(record.id), 'the ID is not employer:<name>');
  need('name', isName);
  may('matchBps', v => isAmount(v) && v <= 10000);
  may('payFrequency', oneOf(PAY_FREQUENCIES));
  return errors;
}

// The most that may be put in during one year, as the user typed it: none is built in.
function validateYearLimit(record) {
  const { errors, say, need } = checker(record);
  say(LIMIT_ID.test(record.id), 'the ID is not limit:YYYY:kind');
  need('limitCents', isAmount);
  return errors;
}

// ---------------------------------------------------------------- the merge manifest

const ownGroup = (time, ...fields) => ({ time, fields });
// Merges like any group, but a change to it never restores a deleted record.
const minorGroup = (time, ...fields) => ({ time, fields, revives: false });
// A bank ID, by its side and kind, with what the bank said.
const bankGroup = (side, kind) => minorGroup(`${sided(side, kind)}UpdatedAt`, ...bankFields(side, kind));
const markGroup = (time, field, basis) => ({
  time,
  fields: [field, basis],
  mark: { field, basis, covers: 'main', strong: 'reconciled', fallback: 'cleared', empty: 'unreconciled' },
});

const splitCategories = splits => (Array.isArray(splits) ? splits.map(s => s?.categoryId) : []);
const lineCategories = r => splitCategories(r?.lines);
const entryAccounts = r => [r?.accountId, r?.fromAccountId, r?.toAccountId];
const entryCategories = r => [...splitCategories(r?.splits), r?.chargeCategoryId];
const idCategory = pattern => r => [pattern.exec(r.id)?.at(-1)];
const refer = (from, to, ids) => ({ from, to, ids });

// Which entry fields decide where money goes, and the groups that can hold a mark.
const MONEY_FIELDS = ['amountCents', 'fromAccountId', 'toAccountId', 'chargeCents', 'fromSats', 'toSats'];
const MARK_GROUPS = ['status', 'from', 'to'];

// Warnings for one entry that the two copies hold differently. It sees only this record: see `doubleCounted`.
function warnEntry({ collection, base, incoming, merged }) {
  if (collection !== 'entries') return [];
  const spec = manifest.collections.entries;
  const copies = [base, incoming];
  const groups = groupsOf(spec);
  const found = [];
  const marks = copy => MARK_GROUPS.map(group => effectiveMark(copy, spec, group));
  const changed = key => canonical(base[key] ?? 0) !== canonical(incoming[key] ?? 0);

  if (merged.type === 'transfer' && MONEY_FIELDS.some(changed)
    && copies.some(copy => marks(copy).some(m => m !== 'unreconciled'))) {
    found.push('A transfer differs in its amount or accounts, and a side is cleared or reconciled.');
  }

  const main = record => canonical(groupValues(record, groups[0]));
  const alive = selfLive(merged, spec);
  const held = copies.filter(copy => selfLive(copy, spec) && marks(copy).includes('reconciled'));
  if (!alive && held.length) found.push('This merge deletes a reconciled entry.');
  else if (held.some(copy => main(copy) !== main(merged))) found.push('This merge changes a reconciled entry.');

  if (copies.some(copy => copy.convertedTo !== undefined)) {
    // Everything but the link itself.
    const contents = record => canonical(groups.filter(g => g.name !== 'link').map(g => groupValues(record, g)));
    const bothConverted = copies.every(copy => copy.convertedTo !== undefined);
    const differ = contents(base) !== contents(incoming);
    // A converted record that is live again, having been deleted in a copy, counts however alike the two are.
    if (alive && (differ || bothConverted || copies.some(copy => !selfLive(copy, spec)))) {
      found.push('This was converted on one copy and changed on the other: the money may be counted twice.');
    } else if (!alive && differ) {
      found.push('This was converted, and the two copies differ: a change to the old record may not be in the new one.');
    }
    if (!bothConverted && copies.some(copy => copy.convertedTo === undefined && !selfLive(copy, spec))) {
      found.push('This was converted on one copy and deleted on the other: the converted record remains.');
    }
  }
  return found;
}

// Version 1 to 2. It looks at one record at a time and uses no clock and no chance, so that every device makes the
// same data of one file. What is not a list or not a record is left for the kit to refuse. Shipped: never edit it.
function fromVersion1(data) {
  const each = (list, change) => (Array.isArray(list)
    ? list.map(record => (record !== null && typeof record === 'object' && !Array.isArray(record)
      ? change(record) : record))
    : list);
  const timed = (record, field) => (record[field] === undefined ? {} : { [`${field}UpdatedAt`]: record.updatedAt });
  return {
    ...data,
    // Every cover there is was written into the month amounts.
    budgetCovers: data.budgetCovers === undefined ? []
      : each(data.budgetCovers, cover => ({ ...cover, inAmounts: true })),
    ...(data.categories !== undefined && {
      categories: each(data.categories, c => ({ ...c, ...timed(c, 'rollover'), ...timed(c, 'archived') })),
    }),
  };
}

// Version 3 to 4: the four new lists, and nothing else. Once version 4 is published: never edit it.
function fromVersion3(data) {
  return {
    ...data,
    ...(data.paychecks === undefined && { paychecks: [] }),
    ...(data.notTransfers === undefined && { notTransfers: [] }),
    ...(data.employers === undefined && { employers: [] }),
    ...(data.yearLimits === undefined && { yearLimits: [] }),
  };
}

export const manifest = {
  app: APP_ID,
  schemaVersion: SCHEMA_VERSION,
  // Version 3 adds the account types `wallet`, `bitcoin` and the investment ones, `balanceDate`, satoshis, prices and
  // `flow`; nothing already there changes. Version 4 adds paychecks, `paycheckId`, the payers that are never transfers,
  // `onlyIn`, `budgetReading`, the account types `hsa` and `fsa`, `plannedSavingCents`, `spendByDate`, `taxTreatment`,
  // employers, yearly limits and `limitYear`.
  upgrades: { 1: fromVersion1, 2: data => data, 3: fromVersion3 },
  collections: {
    accounts: {
      groups: {
        // Apart, so that a rename elsewhere cannot undo a balance correction.
        opening: ownGroup('openingUpdatedAt', 'openingBalanceCents', 'openingDate', 'balanceDate', 'openingSats',
          'openingCostUnknown'),
        price: ownGroup('priceUpdatedAt', 'priceCents', 'priceDate'),
        planned: ownGroup('plannedUpdatedAt', 'plannedSavingCents'),
        spendBy: ownGroup('spendByUpdatedAt', 'spendByDate'),
        status: ownGroup('statusUpdatedAt', 'status', 'closedDate', 'closedReason', 'closedAt'),
      },
      validate: validateAccount,
    },
    categories: {
      // Apart, so that a rename on another device does not undo them.
      groups: {
        rollover: ownGroup('rolloverUpdatedAt', 'rollover'),
        archived: ownGroup('archivedUpdatedAt', 'archived'),
        onlyIn: ownGroup('onlyInUpdatedAt', 'onlyIn'),
      },
      validate: validateCategory,
    },
    annualBudgets: { validate: validateAnnualBudget },
    budgetMonths: { validate: validateBudgetMonth },
    budgetCovers: { validate: validateBudgetCover },
    entries: {
      groups: {
        // Bank IDs: one group each, so that one cannot erase the other. Outside what a mark vouches for.
        fitid: bankGroup('', 'fitid'),
        txId: bankGroup('', 'txId'),
        fromFitid: bankGroup('from', 'fitid'),
        fromTxId: bankGroup('from', 'txId'),
        toFitid: bankGroup('to', 'fitid'),
        toTxId: bankGroup('to', 'txId'),
        // Outside every mark, and never restores a deleted record. Notes are only added, so a merge keeps them all.
        imported: { ...minorGroup('importUpdatedAt', 'imports'), union: true },
        bankCategory: minorGroup('bankCategoryUpdatedAt', 'bankCategory'),
        // Never restores: saying what a deleted entry was does not bring it back.
        answers: minorGroup('answersUpdatedAt', 'answers'),
        // Outside every mark, so that linking a reconciled entry keeps it, and never restores a deleted one.
        pay: minorGroup('payUpdatedAt', 'paycheckId'),
        treatment: minorGroup('treatmentUpdatedAt', 'taxTreatment'),
        limitYear: minorGroup('limitYearUpdatedAt', 'limitYear'),
        status: markGroup('statusUpdatedAt', 'status', 'statusBasis'),
        posted: minorGroup('postedUpdatedAt', 'postedDate'),
        order: minorGroup('orderUpdatedAt', 'sortOrder'),
        from: markGroup('fromUpdatedAt', 'fromStatus', 'fromStatusBasis'),
        fromPosted: minorGroup('fromPostedUpdatedAt', 'fromPostedDate'),
        fromOrder: minorGroup('fromOrderUpdatedAt', 'fromSortOrder'),
        to: markGroup('toUpdatedAt', 'toStatus', 'toStatusBasis'),
        toPosted: minorGroup('toPostedUpdatedAt', 'toPostedDate'),
        toOrder: minorGroup('toOrderUpdatedAt', 'toSortOrder'),
        // Apart, so that a later edit elsewhere does not lose the link between a record and its conversion.
        link: ownGroup('linkUpdatedAt', 'convertedTo', 'convertedFrom', 'reimportedFrom', 'pairedFrom'),
      },
      immutable: ['type'],
      validate: validateEntry,
    },
    statementCheckpoints: { validate: validateCheckpoint },
    recurringRules: {
      // The schedule apart from the template, so that changing one on a device keeps the other's change. Both fields
      // here are optional, so a rule written before this opens as it did.
      groups: { schedule: ownGroup('scheduleUpdatedAt', 'pattern') },
      validate: validateRule,
    },
    importProfiles: { validate: validateImportProfile },
    aliases: { validate: validateAlias },
    // One group, so that a merge takes one whole version of a paycheck.
    paychecks: { validate: validatePaycheck },
    notTransfers: { validate: validateNotTransfer },
    employers: { validate: validateEmployer },
    yearLimits: { validate: validateYearLimit },
  },
  singletons: {
    // The budget reading apart, so that another settings change does not undo it.
    settings: { groups: { reading: ownGroup('budgetReadingUpdatedAt', 'budgetReading') }, validate: validateSettings },
  },
  // Never convertedTo or convertedFrom: that would bring a converted record back and count its money twice.
  references: [
    refer('entries', 'accounts', entryAccounts),
    refer('entries', 'categories', entryCategories),
    refer('categories', 'categories', r => [r.parentId]),
    refer('annualBudgets', 'categories', idCategory(ANNUAL_ID)),
    refer('budgetMonths', 'categories', idCategory(MONTH_ID)),
    refer('budgetCovers', 'categories', r => [r.fromCategoryId, r.toCategoryId]),
    refer('statementCheckpoints', 'accounts', r => [r.accountId]),
    refer('recurringRules', 'accounts', r => entryAccounts(r.template)),
    refer('recurringRules', 'categories', r => entryCategories(r.template)),
    // Never entries to paychecks: a live deposit would bring a deleted paycheck back.
    refer('paychecks', 'categories', lineCategories),
  ],
  warn: warnEntry,
};

// ---------------------------------------------------------------- factories

// A blank register. Its unedited settings give way to a file's, and it has no records, so it adopts.
export function createRegister({ fileId } = {}) {
  return {
    ...createEnvelope(manifest, { fileId, kitVersion: KIT_VERSION }),
    settings: { weekStart: 'sunday', updatedAt: UNEDITED },
  };
}

// A file written before covers were recorded has no list of them. It reads as empty, and nothing is wrong with it, so
// this one warning is not shown.
export const notRecordedThen = warning => warning.type === 'missingCollection' && warning.collection === 'budgetCovers';

export const weekStart = data => data?.settings?.weekStart ?? 'sunday';

const KIT_FIELDS = ['id', 'createdAt', 'updatedAt', 'deletedAt', 'notTaken'];

// A new record. Throws if it would not be valid. Re-entering a fixed ID that was deleted needs `putRecord`.
function make(collection, fields, now, id = crypto.randomUUID()) {
  const spec = manifest.collections[collection];
  const time = new Date(now).toISOString();
  const groups = Object.values(spec.groups ?? {});
  const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null));
  for (const key of Object.keys(given)) {
    if (KIT_FIELDS.includes(key) || groups.some(g => g.time === key)) throw new Error(`${key} is set by the app, not given.`);
    if (groups.some(g => g.mark && (g.mark.field === key || g.mark.basis === key))) {
      throw new Error(`${key} is a mark: set it with setMark.`);
    }
  }
  const record = { id, createdAt: time, updatedAt: time, ...structuredClone(given) };
  for (const group of groups) if (group.fields.some(f => f in record)) record[group.time] = time;
  const errors = spec.validate(record);
  if (errors.length) throw new Error(`Not a valid record in ${collection}: ${errors.join('; ')}`);
  return record;
}

export const makeAccount = (fields, now, id) => make('accounts', { status: 'active', ...fields }, now, id);
export const makeCategory = (fields, now, id) => make(
  'categories', { kind: 'expense', rollover: false, archived: false, ...fields }, now, id,
);
export const makeAnnualBudget = ({ year, categoryId, remainderMonth = 1, ...fields }, now) => make(
  'annualBudgets', { remainderMonth, ...fields }, now, annualBudgetId(year, categoryId),
);
export const makeBudgetMonth = ({ month, categoryId, ...fields }, now) => make(
  'budgetMonths', fields, now, budgetMonthId(month, categoryId),
);
export const makeEntry = (fields, now, id) => make(
  'entries', { payee: '', memo: '', splits: [], ...fields, type: 'entry' }, now, id,
);
export const makeTransfer = (fields, now, id) => make(
  'entries', { memo: '', chargeCents: 0, ...fields, type: 'transfer' }, now, id,
);
export const makeBudgetCover = (fields, now, id) => make('budgetCovers', fields, now, id);
export const makeCheckpoint = (fields, now, id) => make('statementCheckpoints', fields, now, id);
export const makeRecurringRule = (fields, now, id) => make('recurringRules', { active: true, ...fields }, now, id);
export const makeImportProfile = (fields, now, id) => make('importProfiles', { invertSign: false, ...fields }, now, id);
export const makeAlias = (fields, now) => make('aliases', fields, now, aliasId(fields.name));
export const makePaycheck = (fields, now, id) => make('paychecks', fields, now, id);
export const makeNotTransfer = (fields, now) => make('notTransfers', fields, now, notTransferId(fields.name));
export const makeEmployer = (fields, now) => make('employers', fields, now, employerId(fields.name));
export const makeYearLimit = ({ year, kind, ...fields }, now) => make('yearLimits', fields, now, yearLimitId(year, kind));

// The record with a bank ID attached: `fitid`, `txId` or both, with the cents the bank gave, signed as they change
// `accountId`, the account imported into. On a transfer, that account says which side. Throws rather than leave
// anything out, or put one ID in place of another, but for a bank's ID in place of one the app made. Every import
// uses this, or gives a new row all three fields.
export function attachBankId(record, { fitid, txId, cents, accountId }, now) {
  const fail = why => { throw new Error(`The bank ID was not attached: ${why}`); };
  const side = sidesOf(record).find(one => isName(accountId) && record[sided(one, 'accountId')] === accountId);
  if (side === undefined) fail('the record is not in that account.');
  if (!isCents(cents)) fail('the amount from the bank must be whole cents.');
  const given = Object.entries({ fitid, txId }).filter(([, id]) => id !== undefined);
  if (!given.length) fail('there is none.');
  const changes = {};
  for (const [kind, id] of given) {
    const [field, centsField, accountField] = bankFields(side, kind);
    if (!isName(id)) fail(`${kind} is not valid.`);
    if (record[field] !== undefined && (record[field] !== id || record[accountField] !== accountId)
      && !(isRowId(record[field]) && !isRowId(id))) {
      fail(`the record already has another bank ID in ${field}.`);
    }
    Object.assign(changes, { [field]: id, [centsField]: cents, [accountField]: accountId });
  }
  return editRecord(record, changes, manifest.collections.entries, now);
}

// ---------------------------------------------------------------- accounts

export const closeAccount = (record, { closedDate, closedReason }, now) => editRecord(
  record,
  { status: 'closed', closedDate, closedReason, closedAt: new Date(now).toISOString() },
  manifest.collections.accounts,
  now,
);

export const reopenAccount = (record, now) => editRecord(
  record,
  { status: 'active', closedDate: undefined, closedReason: undefined, closedAt: undefined },
  manifest.collections.accounts,
  now,
);

const liveRecords = (data, name, live = liveIds(data, manifest)) => (data[name] ?? []).filter(r => live.get(name).has(r.id));

// The opening balance to store for an "amount owed" on a loan or card. A negative amount owed is a credit.
export function openingFromOwed(owedCents) {
  if (!isCents(owedCents)) throw new RangeError(`Not a whole number of cents: ${String(owedCents)}`);
  return 0 - owedCents;
}

// Where `record`, saved or not, is dated before an account it touches was opened. It counts all the same;
// this is for a warning: [{id, accountId, date, openingDate}].
export function beforeOpening(data, record) {
  const ids = record.type === 'transfer' ? [record.fromAccountId, record.toAccountId] : [record.accountId];
  return ids.flatMap(accountId => {
    const account = data.accounts.find(a => a.id === accountId);
    return account && record.date < account.openingDate
      ? [{ id: record.id, accountId, date: record.date, openingDate: account.openingDate }] : [];
  });
}

// The same for every live entry.
export const entriesBeforeOpening = data => liveRecords(data, 'entries').flatMap(record => beforeOpening(data, record));

// The satoshis a record moves in an account.
export function satsOn(record, accountId) {
  if (record.type === 'entry') return record.accountId === accountId ? record.sats ?? 0 : 0;
  if (record.fromAccountId === accountId) return 0 - (record.fromSats ?? 0);
  return record.toAccountId === accountId ? record.toSats ?? 0 : 0;
}

// The satoshis a Bitcoin account holds, or null if that cannot be held exactly or the account is not there.
export function accountSats(data, accountId) {
  const account = data.accounts.find(a => a.id === accountId);
  if (!account) return null;
  const sum = liveRecords(data, 'entries')
    .reduce((all, r) => all + BigInt(satsOn(r, accountId)), BigInt(account.openingSats ?? 0));
  return Number.isSafeInteger(Number(sum)) ? Number(sum) : null;
}

// The opening balance and every live entry, whatever its date. Null if it cannot be held exactly.
export function accountBalanceCents(data, accountId) {
  const account = data.accounts.find(a => a.id === accountId);
  if (!account) return null;
  let sum = BigInt(account.openingBalanceCents);
  for (const r of liveRecords(data, 'entries')) {
    if (r.type === 'entry') {
      if (r.accountId === accountId) sum += BigInt(r.amountCents);
    } else {
      if (r.fromAccountId === accountId) sum -= BigInt(r.amountCents);
      if (r.toAccountId === accountId) sum += BigInt(r.amountCents) - BigInt(r.chargeCents ?? 0);
    }
  }
  const balance = Number(sum);
  return Number.isSafeInteger(balance) ? balance : null;
}

// {ok: true, balanceCents: 0}, or {ok: false, code, balanceCents?}. A non-zero balance can be overridden by the user.
export function canCloseAccount(data, accountId) {
  const account = liveRecords(data, 'accounts').find(a => a.id === accountId);
  if (!account) return { ok: false, code: 'not-found' };
  if (account.status === 'closed') return { ok: false, code: 'already-closed' };
  // A Bitcoin account is empty when it holds no Bitcoin, whatever the dollars in and out came to. Its `balanceCents`
  // here is the satoshi count, the figure an "anyway" answers for.
  const coin = account.type === 'bitcoin';
  const balanceCents = coin ? accountSats(data, accountId) : accountBalanceCents(data, accountId);
  if (balanceCents === null) return { ok: false, code: 'balance-out-of-range' };
  return balanceCents === 0 ? { ok: true, balanceCents }
    : { ok: false, code: 'nonzero-balance', balanceCents, ...(coin && { sats: balanceCents }) };
}

// ---------------------------------------------------------------- conversion

const refused = (code, message) => ({ ok: false, code, message });

const LOST = {
  payee: 'a transfer has no payee',
  splits: 'a transfer has no splits',
  status: 'marks start over',
  fromStatus: 'marks start over',
  toStatus: 'marks start over',
  chargeCents: 'an entry has no transfer charge',
  chargeCategoryId: 'an entry has no transfer charge',
  fromAccountId: 'the entry belongs to one account; the other account loses its line',
  toAccountId: 'the entry belongs to one account; the other account loses its line',
};

// What the old record holds that the new one will not, so that the app can say so first.
function droppedFields(old, taken) {
  const spec = manifest.collections.entries;
  const skip = new Set([...KIT_FIELDS, 'type', 'convertedTo', 'convertedFrom', 'reimportedFrom',
    'imports', 'bankCategory', 'answers', 'statusBasis', 'fromStatusBasis',
    'toStatusBasis', ...Object.values(spec.groups).map(g => g.time), ...taken]);
  return Object.entries(old)
    .filter(([key, value]) => !skip.has(key) && value !== '' && value !== 0 && value !== 'unreconciled'
      && !(Array.isArray(value) && !value.length))
    .map(([field, value]) => ({ field, value: structuredClone(value), why: LOST[field] ?? 'the new record has no place for it' }));
}

// The old record of `type`, live, or a refusal.
function convertible(data, id, type) {
  const spec = manifest.collections.entries;
  const old = data.entries.find(r => r.id === id);
  if (!old || !selfLive(old, spec)) return refused('not-found', 'That record is not there.');
  if (old.type !== type) return refused('wrong-type', `That record is not ${type === 'entry' ? 'an entry' : 'a transfer'}.`);
  // By the link alone, whether or not its paycheck is there: matching converts on data that holds no paychecks.
  if (type === 'entry' && old.paycheckId !== undefined) return refused('in-paycheck', 'Take it off the paycheck first.');
  return { ok: true, old };
}

const liveAccount = (data, id) => liveRecords(data, 'accounts').some(a => a.id === id);
// True if any of the named categories is not there, or is deleted. Blanks are the validator's to judge.
const unknownCategory = (data, ids) => {
  const live = liveIds(data, manifest).get('categories');
  return ids.some(id => isName(id) && !live.has(id));
};

// The bank IDs of one side, with what the bank said, under the names of another side.
const carryBank = (old, side, newSide) => Object.fromEntries(BANK_KINDS.flatMap(kind => {
  const names = bankFields(newSide, kind);
  return bankFields(side, kind).map((field, i) => [names[i], old[field]]);
}));
const bankFieldsOf = side => BANK_KINDS.flatMap(kind => bankFields(side, kind));

// Deletes `old` and writes its replacement under `conv:<oldId>`, the two linked.
function replaceWith(data, old, fields, taken, now) {
  const spec = manifest.collections.entries;
  const id = convertedId(old.id);
  // Its successors: the converted record, what that was converted to, and so on.
  const byId = new Map(data.entries.map(r => [r.id, r]));
  for (let next = id; byId.has(next); next = convertedId(next)) {
    if (selfLive(byId.get(next), spec)) {
      return refused('already-converted', 'This was already converted. Delete one of the two records instead.');
    }
  }
  const changes = Object.fromEntries(
    Object.entries({ ...fields, convertedFrom: old.id }).filter(([, v]) => v !== undefined),
  );
  const existing = byId.get(id);
  let made;
  if (existing) {
    if (existing.type !== fields.type) return refused('invalid', 'The earlier converted record is of the wrong type.');
    // A deleted converted record is used again, holding only what is converted now.
    const times = Object.values(spec.groups).map(g => g.time);
    const cleared = Object.keys(existing).filter(k => !KIT_FIELDS.includes(k) && !times.includes(k));
    made = putRecord(existing, { ...Object.fromEntries(cleared.map(k => [k, undefined])), ...changes }, spec, now);
  } else {
    const time = new Date(now).toISOString();
    made = { id, createdAt: time, updatedAt: time, ...changes };
    for (const group of Object.values(spec.groups)) if (group.fields.some(f => f in made)) made[group.time] = time;
  }
  const errors = spec.validate(made);
  if (errors.length) return refused('invalid', errors.join('; '));
  const gone = deleteRecord(editRecord(old, { convertedTo: id }, spec, now), spec, now);
  const next = structuredClone(data);
  next.entries = next.entries.map(r => (r.id === old.id ? gone : r.id === id ? made : r));
  if (!existing) next.entries.push(made);
  return { ok: true, data: next, id, dropped: droppedFields(old, taken) };
}

// {ok: true, data, id, dropped} or {ok: false, code, message}. The input is unchanged.
export function convertToTransfer(data, entryId, { otherAccountId, chargeCents = 0, chargeCategoryId }, now) {
  const found = convertible(data, entryId, 'entry');
  if (!found.ok) return found;
  const { old } = found;
  if (old.amountCents === 0) return refused('zero-amount', 'A transfer needs an amount above zero.');
  if (otherAccountId === old.accountId || !liveAccount(data, otherAccountId)) {
    return refused('bad-account', 'Choose another account that exists.');
  }
  if (!isAmount(chargeCents)) return refused('invalid', 'The charge must be whole cents, zero or more.');
  if (unknownCategory(data, [chargeCategoryId])) return refused('bad-category', 'Choose a category that exists.');
  const outflow = old.amountCents < 0;
  const side = outflow ? 'from' : 'to';
  // Money received is what left the other account less the charge.
  const amountCents = outflow ? -old.amountCents : old.amountCents + chargeCents;
  const fields = {
    type: 'transfer',
    fromAccountId: outflow ? old.accountId : otherAccountId,
    toAccountId: outflow ? otherAccountId : old.accountId,
    amountCents,
    date: old.date,
    memo: old.memo,
    enteredBy: old.enteredBy,
    answers: old.answers,
    // Of the money coming in: it goes with the receiving side only.
    limitYear: side === 'to' ? old.limitYear : undefined,
    chargeCents,
    chargeCategoryId,
    ...carryBank(old, '', side),
    [`${side}PostedDate`]: old.postedDate,
    [`${side}SortOrder`]: old.sortOrder,
  };
  return replaceWith(data, old, fields,
    ['accountId', 'amountCents', 'date', 'memo', 'enteredBy', 'postedDate', 'sortOrder', ...bankFieldsOf(''),
      ...(side === 'to' ? ['limitYear'] : [])], now);
}

// The entry stays in `accountId`, one of the transfer's two. `splits` must add up, or be left empty.
export function convertToEntry(data, transferId, { accountId, payee = '', splits = [] }, now) {
  const found = convertible(data, transferId, 'transfer');
  if (!found.ok) return found;
  const { old } = found;
  const side = accountId === old.fromAccountId ? 'from' : accountId === old.toAccountId ? 'to' : null;
  if (!side || !liveAccount(data, accountId)) return refused('bad-account', 'Choose one of the two accounts.');
  if (unknownCategory(data, splitCategories(splits))) return refused('bad-category', 'Choose categories that exist.');
  const amountCents = side === 'from' ? -old.amountCents : old.amountCents - (old.chargeCents ?? 0);
  const fields = {
    type: 'entry',
    accountId,
    date: old.date,
    payee,
    memo: old.memo,
    enteredBy: old.enteredBy,
    answers: old.answers,
    limitYear: side === 'to' ? old.limitYear : undefined,
    amountCents,
    splits: structuredClone(splits),
    ...carryBank(old, side, ''),
    postedDate: old[`${side}PostedDate`],
    sortOrder: old[`${side}SortOrder`],
  };
  return replaceWith(data, old, fields, [`${side}AccountId`, 'amountCents', 'date', 'memo', 'enteredBy',
    `${side}PostedDate`, `${side}SortOrder`, ...bankFieldsOf(side), ...(side === 'to' ? ['limitYear'] : [])], now);
}

// Two entries, money out of one account and the same into another, as one transfer: the outflow is converted as above,
// and the other entry's bank facts, posted date, place and cleared mark go to the "to" side. It is left marked deleted
// and linked to the transfer, like the first. Row IDs that either only remembers are remembered by the transfer, under
// `noteId`, which also joins all the transfers of one step for Undo. Reconciled entries are refused.
export function convertPairToTransfer(data, { outId, inId, noteId }, now) {
  const spec = manifest.collections.entries;
  const [out, into] = [convertible(data, outId, 'entry'), convertible(data, inId, 'entry')];
  if (!out.ok) return out;
  if (!into.ok) return into;
  const [a, b] = [out.old, into.old];
  if (!(a.amountCents < 0) || b.amountCents !== -a.amountCents || a.accountId === b.accountId) {
    return refused('not-a-pair', 'These two are not the same money out of one account and into another.');
  }
  if ([a, b].some(one => effectiveMark(one, spec, 'status') === 'reconciled')) {
    return refused('reconciled', 'A reconciled entry is not paired. Convert it from the register.');
  }
  const converted = convertToTransfer(data, outId, { otherAccountId: b.accountId }, now);
  if (!converted.ok) return converted;
  const { id } = converted;
  const memos = [a.memo, b.memo].filter(Boolean);
  const at = new Date(now).toISOString();
  const notes = [['from', a], ['to', b]].flatMap(([side, one]) => rememberedNotes(one, side, noteId, at));
  const carried = carriedSide(b, 'to', a.date);
  let made = editRecord(converted.data.entries.find(r => r.id === id), {
    ...carried,
    // A transfer stands for one repeating item: the outflow's where both had one.
    ...(!a.answers && b.answers && { answers: b.answers }),
    ...(!a.limitYear && b.limitYear && { limitYear: b.limitYear }),
    memo: [...new Set(memos)].join(' / '),
    pairedFrom: b.id,
    imports: unionOrder(notes.length ? notes : [{ id: noteId, made: true, at }]),
  }, spec, now);
  for (const [side, one] of [['from', a], ['to', b]]) {
    if (effectiveMark(one, spec, 'status') === 'cleared') made = setMark(made, spec, side, 'cleared', now);
  }
  const errors = spec.validate(made);
  if (errors.length) return refused('invalid', errors.join('; '));
  const gone = deleteRecord(editRecord(b, { convertedTo: id }, spec, now), spec, now);
  const entries = converted.data.entries.map(r => (r.id === id ? made : r.id === inId ? gone : r));
  const dropped = [...converted.dropped.filter(one => !['payee', 'status'].includes(one.field))
    .map(one => ({ side: 'from', ...one })),
  ...['payee', 'splits', 'enteredBy'].filter(field => (field === 'splits' ? b.splits?.length
    : b[field] && !(field === 'enteredBy' && b[field] === a[field])))
    .map(field => ({ side: 'to', field, value: structuredClone(b[field]), why: 'a transfer has no place for it' })),
  ...(a.payee ? [{ side: 'from', field: 'payee', value: a.payee, why: LOST.payee }] : [])];
  return { ok: true, data: { ...converted.data, entries }, id, dropped };
}

// The second half of a pair, `b`, put on the "to" or "from" side of the transfer: the fields it brings.
const carriedSide = (b, side, date) => Object.fromEntries(Object.entries({
  ...carryBank(b, '', side),
  // The day this side moved, where it is not the transfer's date.
  [`${side}PostedDate`]: b.postedDate ?? (b.date === date ? undefined : b.date),
  [`${side}SortOrder`]: b.sortOrder,
}).filter(([, value]) => value !== undefined));
// Row IDs an entry only remembers, as notes for the side of a transfer it becomes.
const rememberedNotes = (one, side, noteId, at) => rememberedFacts(one)
  .map(fact => ({ id: noteId, made: true, at, side, rowId: fact.id, cents: fact.cents, accountId: fact.accountId }));

// The mark of a transfer made from one entry because the other was not there (setup.js): an import note that names a
// side and holds no row ID. 'from', 'to' or undefined.
export const oneSidedMark = record => (record?.type === 'transfer'
  ? record.imports?.find(n => n.made && n.side && n.rowId === undefined)?.side : undefined);

// The side added that way, while nothing has confirmed it: no bank file or second entry was put on it.
export function addedSide(record) {
  const side = oneSidedMark(record);
  if (!side || record.pairedFrom !== undefined || record[sided(side, 'postedDate')] !== undefined) return undefined;
  return [...bankFacts(record), ...rememberedFacts(record)].some(fact => fact.side === side) ? undefined : side;
}

const sideCents = (record, side) => (side === 'from' ? -record.amountCents : record.amountCents - (record.chargeCents ?? 0));
const apartDays = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

// Money that may be there twice because a side was added by hand: an entry in that account with the same amount, or
// another such transfer added from the other end. [{transferId, side, entryId}] or [{transferId, side, otherId}].
export function possibleDoubles(data) {
  const records = liveRecords(data, 'entries');
  const added = records.map(record => ({ record, side: addedSide(record) })).filter(one => one.side);
  return added.flatMap(({ record, side }) => {
    const accountId = record[sided(side, 'accountId')];
    const near = one => apartDays(one.date, record.date) <= DOUBLE_DAYS;
    const entries = records.filter(r => r.type === 'entry' && !balanceOnly(r) && r.accountId === accountId
      && r.amountCents === sideCents(record, side) && near(r))
      .map(r => ({ transferId: record.id, side, entryId: r.id }));
    // Said once, from the one that added the "to" side.
    const others = side !== 'to' ? [] : added.filter(one => one.side === 'from' && one.record.id !== record.id
      && one.record.fromAccountId === record.fromAccountId && one.record.toAccountId === record.toAccountId
      && one.record.amountCents === record.amountCents && near(one.record))
      .map(one => ({ transferId: record.id, side, otherId: one.record.id }));
    return [...entries, ...others];
  });
}

// An entry that turns out to be the added side of a transfer: its bank facts, day and mark go to that side, and it is
// left marked deleted and linked to the transfer, as the second of a pair is.
export function joinEntryToTransfer(data, { transferId, entryId, noteId }, now) {
  const spec = manifest.collections.entries;
  const [transfer, second] = [convertible(data, transferId, 'transfer'), convertible(data, entryId, 'entry')];
  if (!transfer.ok) return transfer;
  if (!second.ok) return second;
  const [t, b] = [transfer.old, second.old];
  const side = addedSide(t);
  if (!side || b.accountId !== t[sided(side, 'accountId')] || b.amountCents !== sideCents(t, side)
    || apartDays(t.date, b.date) > DOUBLE_DAYS) {
    return refused('not-a-pair', 'This entry is not the added side of that transfer.');
  }
  if (effectiveMark(b, spec, 'status') === 'reconciled' || effectiveMark(t, spec, side) === 'reconciled') {
    return refused('reconciled', 'A reconciled entry is not joined. Unreconcile it first.');
  }
  const at = new Date(now).toISOString();
  const notes = rememberedNotes(b, side, noteId, at);
  // A changed memo would take a reconciled mark off the other side.
  const marked = effectiveMark(t, spec, side === 'to' ? 'from' : 'to') === 'reconciled';
  let made = editRecord(t, {
    ...carriedSide(b, side, t.date),
    ...(!t.answers && b.answers && { answers: b.answers }),
    ...(side === 'to' && !t.limitYear && b.limitYear && { limitYear: b.limitYear }),
    ...(!marked && { memo: [...new Set([t.memo, b.memo].filter(Boolean))].join(' / ') }),
    pairedFrom: b.id,
    imports: unionOrder([...t.imports, ...(notes.length ? notes : [{ id: noteId, made: true, at }])]),
  }, spec, now);
  if (effectiveMark(b, spec, 'status') === 'cleared') made = setMark(made, spec, side, 'cleared', now);
  const errors = spec.validate(made);
  if (errors.length) return refused('invalid', errors.join('; '));
  const gone = deleteRecord(editRecord(b, { convertedTo: t.id }, spec, now), spec, now);
  return { ok: true, id: t.id, data: { ...data, entries: data.entries.map(r => (r.id === t.id ? made : r.id === b.id ? gone : r)) } };
}

// Whether matching made this transfer: from two entries, or from one with the other side added.
export const wasMatched = record => record.type === 'transfer' && record.convertedFrom !== undefined
  && (record.pairedFrom !== undefined || oneSidedMark(record) !== undefined);

const sourcesOf = record => [record.convertedFrom, record.pairedFrom].filter(id => id !== undefined);

// Entries that no transfer holds although one replaced them: two devices matched one money-out differently, and the
// merge kept one. [{transferId, entryId}]. Their money is counted nowhere.
export function strandedEntries(data) {
  const live = new Map(liveRecords(data, 'entries').map(r => [r.id, r]));
  const held = new Set([...live.values()].flatMap(sourcesOf));
  return (data.entries ?? []).filter(r => !live.has(r.id) && !held.has(r.id) && live.has(r.convertedTo)
    && wasMatched(live.get(r.convertedTo)))
    .map(r => ({ transferId: r.convertedTo, entryId: r.id }));
}

// A transfer that matching made, taken apart again without any saved copy: the entries it was made from are live once
// more as they were, and the transfer is marked deleted. A side that was only added goes. Refused wherever something
// done to the transfer since would be lost.
export function unmatchTransfer(data, transferId, now) {
  const spec = manifest.collections.entries;
  const found = convertible(data, transferId, 'transfer');
  if (!found.ok) return found;
  const t = found.old;
  if (!wasMatched(t)) return refused('not-marked', 'This transfer was not made by matching. Change it in the register.');
  if (['from', 'to'].some(side => effectiveMark(t, spec, side) === 'reconciled')) {
    return refused('reconciled', 'A side of this transfer is reconciled. Unreconcile it first.');
  }
  const own = sourcesOf(t).map(id => data.entries.find(r => r.id === id));
  // After two devices matched differently: an entry another transfer also holds stays with that one, and one that
  // this merge left in no transfer comes back too.
  const others = liveRecords(data, 'entries').filter(r => r.id !== t.id && r.type === 'transfer');
  const holder = one => others.find(r => sourcesOf(r).includes(one.id));
  const shared = own.filter(one => one && holder(one));
  const extra = strandedEntries(data).filter(one => one.transferId === t.id).map(one => data.entries.find(r => r.id === one.entryId));
  const sources = own.filter(one => !shared.includes(one));
  if (own.some(one => !one || selfLive(one, spec)) || sources.some(one => one.convertedTo !== t.id)) {
    return refused('changed', 'The entries it was made from are not as they were. Change it in the register.');
  }
  const sideOfSource = one => (one.amountCents < 0 ? 'from' : 'to');
  const sameMoney = one => one.accountId === t[sided(sideOfSource(one), 'accountId')] && Math.abs(one.amountCents) === t.amountCents;
  const memosAll = [...new Set(own.map(one => one.memo).filter(Boolean))].join(' / ');
  if (!own.every(sameMoney) || (t.chargeCents ?? 0) !== 0 || t.date !== own[0].date || (t.memo ?? '') !== memosAll) {
    return refused('changed', 'This transfer was edited since it was made. Change it in the register.');
  }
  const held = new Set([...own, ...extra].flatMap(one => [...bankFacts(one), ...rememberedFacts(one)].map(fact => fact.id)));
  if ([...bankFacts(t), ...rememberedFacts(t)].some(fact => !held.has(fact.id))) {
    return refused('matched-since', 'An import has since matched a bank row to this transfer, which unmarking would lose. '
      + 'Change it in the register.');
  }
  // Still replaced, by the other one.
  const restored = new Map(shared.filter(one => one.convertedTo === t.id)
    .map(one => [one.id, deleteRecord(putRecord(one, { convertedTo: holder(one).id }, spec, now), spec, now)]));
  for (const [id, next] of [...sources, ...extra].map(one => {
    let next = putRecord(one, { convertedTo: undefined }, spec, now);
    // Ticked since it was marked.
    if (effectiveMark(t, spec, sideOfSource(one)) === 'cleared' && effectiveMark(next, spec, 'status') === 'unreconciled') {
      next = setMark(next, spec, 'status', 'cleared', now);
    }
    return [one.id, next];
  })) restored.set(id, next);
  restored.set(t.id, deleteRecord(t, spec, now));
  return { ok: true, id: t.id, data: { ...data, entries: data.entries.map(r => restored.get(r.id) ?? r) } };
}

// ---------------------------------------------------------------- checks over the whole data

// One line of `closedWithBalance`, or null where the account is empty.
export function closedFigure(account, cents, sats) {
  if (account.type !== 'bitcoin') {
    const balanceCents = cents();
    return balanceCents === 0 ? null : { accountId: account.id, balanceCents };
  }
  const held = sats();
  return held === 0 ? null : { accountId: account.id, balanceCents: cents(), sats: held };
}

// Closed accounts that hold money, as after a merge: [{accountId, balanceCents}]. They stay closed.
export function closedWithBalance(data) {
  return liveRecords(data, 'accounts')
    .filter(a => a.status === 'closed')
    .map(a => closedFigure(a, () => accountBalanceCents(data, a.id), () => accountSats(data, a.id)))
    .filter(Boolean);
}

// Live records that point at a record which is not there: [{collection, id, target, targetId}].
export function missingReferences(data) {
  const live = liveIds(data, manifest);
  const found = new Map();
  for (const { from, to, ids } of manifest.references) {
    const present = new Set((data[to] ?? []).map(r => r.id));
    for (const record of liveRecords(data, from, live)) {
      for (const targetId of ids(record)) {
        if (!isName(targetId) || present.has(targetId)) continue;
        const missing = { collection: from, id: record.id, target: to, targetId };
        found.set(JSON.stringify(missing), missing);
      }
    }
  }
  return [...found.values()];
}

// The records one was converted from, or imported again from. A transfer made of two entries came from both.
const cameFrom = record => [record?.convertedFrom ?? record?.reimportedFrom, record?.pairedFrom]
  .filter(id => id !== undefined);

// The IDs of a record and of all it came from, nearest first.
export function lineage(byId, record) {
  const line = new Set([record.id]);
  // A set visits what is added to it while it is walked, each once, nearest first.
  for (const id of line) for (const from of cameFrom(id === record.id ? record : byId.get(id))) line.add(from);
  return [...line];
}
const accountsOf = record => sidesOf(record).map(side => record[sided(side, 'accountId')]);
const shareAccount = (a, b) => accountsOf(a).some(id => accountsOf(b).includes(id));

// Two entries that can only be the two ends of one transfer: other accounts, and money the other way.
const oppositeEnds = (a, b) => a.type === 'entry' && b.type === 'entry' && !shareAccount(a, b)
  && Math.sign(a.amountCents) * Math.sign(b.amountCents) < 0;

// Whether two live records, neither made from the other, hold the money of `origin`, the nearest record that both
// came from. The two sides of a transfer are different money.
function sameMoney(a, b, origin) {
  if (origin?.type === 'entry') return !oppositeEnds(a, b);
  if (a.reimportedFrom !== undefined && a.reimportedFrom === b.reimportedFrom) return false;
  if (shareAccount(a, b)) return true;
  // One side twice, of which one was moved to another account since.
  return a.type === 'entry' && b.type === 'entry' && Math.sign(a.amountCents) * Math.sign(b.amountCents) > 0;
}

// Live records whose money counts twice, by conversion or re-import: [{oldId, newId}]. Either the new one came from
// the old, however far back, or both came from one record; then `oldId` is only the first by ID. So does a record that
// stands for a repeating item which was also accepted, as on two devices (`oldId` is then the accepted one), and two
// records that stand for the same item.
export function doubleCounted(data) {
  const byId = new Map((data.entries ?? []).map(r => [r.id, r]));
  const records = liveRecords(data, 'entries');
  const live = new Set(records.map(r => r.id));
  const lines = new Map(records.map(r => [r.id, lineage(byId, r)]));
  const found = records.flatMap(({ id: newId }) => lines.get(newId).slice(1)
    .filter(oldId => live.has(oldId)).map(oldId => ({ oldId, newId })));
  const families = new Map();
  for (const record of records) {
    for (const id of lines.get(record.id)) families.set(id, [...(families.get(id) ?? []), record]);
  }
  for (const record of records) {
    for (const made of record.answers === undefined ? [] : families.get(record.answers) ?? []) {
      if (made.id !== record.id) found.push({ oldId: made.id, newId: record.id });
    }
  }
  const said = new Map();
  for (const record of records) {
    if (record.answers !== undefined) said.set(record.answers, [...(said.get(record.answers) ?? []), record.id]);
  }
  for (const ids of said.values()) {
    const [oldId, ...others] = ids.sort(compare);
    for (const newId of others) {
      // One made from the other is found above.
      if (!lines.get(newId).includes(oldId) && !lines.get(oldId).includes(newId)) found.push({ oldId, newId });
    }
  }
  const seen = new Set();
  for (const family of families.values()) {
    if (family.length < 2) continue;
    const sorted = [...family].sort((a, b) => compare(a.id, b.id));
    sorted.forEach((b, i) => sorted.slice(0, i).forEach(a => {
      const pair = JSON.stringify([a.id, b.id]);
      if (seen.has(pair)) return;
      seen.add(pair);
      const [mine, theirs] = [lines.get(a.id), lines.get(b.id)];
      if (mine.includes(b.id) || theirs.includes(a.id)) return;
      if (sameMoney(a, b, byId.get(mine.find(id => theirs.includes(id))))) found.push({ oldId: a.id, newId: b.id });
    }));
  }
  return found;
}

// One bank transaction on more than one live record: [{accountId, bankId, ids}]. The account is the bank's, so
// moving a record hides nothing. Call it wherever `doubleCounted` is called: rows matched or added on two devices
// need not be of one family.
export function duplicateBankIds(data) {
  const found = new Map();
  for (const record of liveRecords(data, 'entries')) {
    for (const fact of accountedFor(record)) {
      if (!found.has(bankKey(fact))) found.set(bankKey(fact), []);
      found.get(bankKey(fact)).push({ ...fact, recordId: record.id });
    }
  }
  // In one order, so that a problem already there is not taken for a new one.
  return [...found.values()].flatMap(facts => joinRows(facts, fact => fact)).flatMap(group => {
    const ids = [...new Set(group.map(fact => fact.recordId))].sort();
    return ids.length > 1 ? [{ accountId: group[0].accountId, bankId: group[0].id, ids }] : [];
  });
}

// Conversion families (a record and all converted from it) with a live member in both copies and none in the
// merged result, as when each side removed a different one: [{ids, liveInBase, liveInIncoming}].
export function lostConversions(base, incoming, result) {
  const linked = new Map();
  const link = (a, b) => linked.set(a, (linked.get(a) ?? new Set()).add(b));
  for (const data of [base, incoming, result]) {
    for (const record of data.entries ?? []) {
      for (const from of cameFrom(record)) {
        link(record.id, from);
        link(from, record.id);
      }
    }
  }
  const [inBase, inIncoming, inResult] = [base, incoming, result].map(data => liveIds(data, manifest).get('entries'));
  const seen = new Set();
  const found = [];
  for (const start of [...linked.keys()].sort()) {
    if (seen.has(start)) continue;
    const family = [start];
    seen.add(start);
    for (let i = 0; i < family.length; i += 1) {
      for (const next of linked.get(family[i])) {
        if (seen.has(next)) continue;
        seen.add(next);
        family.push(next);
      }
    }
    const ids = family.sort();
    const liveInBase = ids.filter(id => inBase.has(id));
    const liveInIncoming = ids.filter(id => inIncoming.has(id));
    if (liveInBase.length && liveInIncoming.length && !ids.some(id => inResult.has(id))) {
      found.push({ ids, liveInBase, liveInIncoming });
    }
  }
  return found;
}

// The facts of some records, by bank ID: what `taken` asks.
function factsById(records) {
  const found = new Map();
  for (const fact of records.flatMap(accountedFor)) {
    if (!found.has(bankKey(fact))) found.set(bankKey(fact), []);
    found.get(bankKey(fact)).push(fact);
  }
  return found;
}
const takenBy = (held, fact) => (held.get(bankKey(fact)) ?? []).some(one => sameBankRow(one, fact));

// Bank transactions that are on no live record: [{accountId, bankId, records}].
function deadBankIds(data) {
  const live = liveIds(data, manifest).get('entries');
  const records = data.entries ?? [];
  const held = factsById(records.filter(r => live.has(r.id)));
  const found = new Map();
  for (const record of records) {
    if (live.has(record.id)) continue;
    for (const fact of bankFacts(record).map(onItsDays(record))) {
      if (takenBy(held, fact)) continue;
      if (!found.has(bankKey(fact))) found.set(bankKey(fact), []);
      found.get(bankKey(fact)).push({ record, fact });
    }
  }
  return [...found.values()].flatMap(list => joinRows(list, one => one.fact))
    .map(group => ({ accountId: group[0].fact.accountId, bankId: group[0].fact.id, records: group }));
}

// One report of `deadBankIds`. A record that holds the ID under both kinds is named once.
const deadReport = ({ accountId, bankId, records }) => ({ accountId, bankId, ids: [...new Set(records.map(r => r.record.id))].sort() });

// Whether a re-import was deleted before the ID reached the original, which then was deleted too.
const heldBack = one => one.records.some(({ record }) => record.reimportedFrom !== undefined)
  && one.records.some(({ record, fact }) => record.reimportedFrom === undefined
    && Date.parse(fact.at) > Date.parse(record.deletedAt));

// Bank transactions not added again because their re-import was deleted: [{accountId, bankId, ids}]. The ID
// reached the original after it was deleted, so without that deleted re-import `reimports` would add it.
export function notReAdded(data) {
  return deadBankIds(data).filter(heldBack).map(deadReport);
}

// Bank IDs left on deleted records, but for those `notReAdded` speaks of: [{accountId, bankId, ids}].
export function deletedBankIds(data) {
  return deadBankIds(data).filter(one => !heldBack(one)).map(deadReport);
}

// ---------------------------------------------------------------- amounts a merge does not keep

// Every amount a record holds, by collection. An absent transfer charge is zero.
const AMOUNTS = {
  accounts: ['openingBalanceCents', 'creditLimitCents', 'targetCents', 'openingSats', 'priceCents',
    'plannedSavingCents'],
  annualBudgets: ['annualCents'],
  budgetMonths: ['budgetedCents'],
  budgetCovers: ['amountCents'],
  entries: ['amountCents', 'chargeCents', 'sats', 'fromSats', 'toSats', 'priceCents',
    ...ALL_BANK_FIELDS.map(([, cents]) => cents)],
  statementCheckpoints: ['endingBalanceCents'],
  recurringRules: ['template.amountCents', 'template.chargeCents'],
  // All of them are in its lines.
  paychecks: [],
  yearLimits: ['limitCents'],
};
const valueAt = (record, path) => path.split('.').reduce((value, key) => value?.[key], record);
const amountAt = (record, path) => valueAt(record, path) ?? (path.endsWith('chargeCents') ? 0 : undefined);

// Split amounts by category, in any order. Memos are not money. A transfer's leftover splits may lack a category.
function splitAmounts(record, path) {
  const splits = valueAt(record, path);
  return (Array.isArray(splits) ? splits : [])
    .map(split => [split?.categoryId ?? null, split?.amountCents ?? null])
    .sort((a, b) => compare(canonical(a), canonical(b)));
}
// A paycheck's lines the same way, by what each says its amount is.
function lineAmounts(record, path) {
  const lines = valueAt(record, path);
  return (Array.isArray(lines) ? lines : [])
    .map(line => [line?.kind ?? null, line?.label ?? null, line?.categoryId ?? null, line?.amountCents ?? null,
      // What changes which figures the amount is in.
      line?.base ?? null, line?.taxTreatment ?? null, line?.hsa ?? null, line?.limitYear ?? null])
    .sort((a, b) => compare(canonical(a), canonical(b)));
}
const sameSplits = (a, b) => canonical(a) === canonical(b);
// The amounts held in a list: [where, the total that speaks for them, how they are read].
const SPLITS = {
  entries: ['splits', 'amountCents', splitAmounts],
  recurringRules: ['template.splits', 'template.amountCents', splitAmounts],
  paychecks: ['lines', undefined, lineAmounts],
};

// The amounts of one copy's record that the merge did not keep, but for those the last synced copy has too: there,
// nothing was entered since that is lost.
function droppedFrom(collection, copy, merged, last) {
  const look = (field, read, same) => {
    const [dropped, kept, was] = [copy, merged, last].map(record => record && read(record, field));
    return same(dropped, kept) || (last && same(dropped, was)) ? [] : [{ field, kept, dropped, was }];
  };
  const found = (AMOUNTS[collection] ?? []).flatMap(field => look(field, amountAt, (a, b) => a === b));
  const [splits, total, amounts] = SPLITS[collection] ?? [];
  // A total that is said speaks for its splits.
  if (splits && !found.some(one => one.field === total)) found.push(...look(splits, amounts, sameSplits));
  return found;
}

// Amounts entered in one copy that a merge did not keep. Call it on every Open and sync review, and after each
// conflict choice: `base` is the stored data, `incoming` the parsed file, `result` the review's, and `lastSavedText`
// the `text` of the store's getLastSaved for that destination, read before setLastSaved replaces it.
// [{message, collection, id, field, kept, dropped, was}]. Without a readable earlier copy of this data a lost
// correction looks like an ordinary edit, so there is one summary: [{message, summary: true, count, records}].
export function droppedAmounts(base, incoming, result, lastSavedText) {
  const parsed = typeof lastSavedText === 'string' ? parse(lastSavedText, manifest) : { ok: false };
  const last = parsed.ok && parsed.data.fileId === result.fileId ? parsed.data : null;
  const live = liveIds(result, manifest);
  const byId = (data, name) => new Map((data?.[name] ?? []).map(r => [r.id, r]));
  const found = [];
  for (const collection of Object.keys(AMOUNTS)) {
    const [mine, theirs, was] = [base, incoming, last].map(data => byId(data, collection));
    for (const merged of result[collection] ?? []) {
      const { id } = merged;
      if (!live.get(collection).has(id) || !mine.has(id) || !theirs.has(id)) continue;
      const said = new Map([mine, theirs]
        .flatMap(copy => droppedFrom(collection, copy.get(id), merged, was.get(id)))
        .map(one => [canonical([one.field, one.dropped ?? null]), one]));
      for (const one of said.values()) {
        found.push({ message: 'The copies hold different amounts; only one is kept.', collection, id, ...one });
      }
    }
  }
  if (last || !found.length) return found;
  const records = [...new Map(found.map(({ collection, id }) => [JSON.stringify([collection, id]), { collection, id }])).values()];
  return [{
    message: 'The copies hold different amounts for some records. With no earlier copy to compare, some may be corrections that are not kept.',
    summary: true,
    count: records.length,
    records,
  }];
}

// ---------------------------------------------------------------- re-imports

// A new entry for one side of a deleted record, for the bank transaction `fact`. Built from that record alone, so
// every device builds the same one: the money is the bank's, and the rest is the deleted record's.
function reimported(old, side, fact, id) {
  const spec = manifest.collections.entries;
  const at = name => old[sided(side, name)];
  const amountCents = fact.cents;
  const dropped = [];
  const others = bankFacts(old).filter(one => one.side === side && one.kind !== fact.kind);
  const same = others.filter(one => one.accountId === fact.accountId);
  for (const { field, id: bankId, cents, accountId } of others) {
    if (accountId !== fact.accountId) {
      dropped.push({ field, value: { id: bankId, cents, accountId }, why: 'the bank gave this ID for another account' });
    } else if (cents !== amountCents) {
      dropped.push({ field: `${field}Cents`, value: cents, why: 'the bank gave another amount later' });
    }
  }
  const held = side || balanceOnly(old) ? [] : old.splits ?? [];
  // A transfer's Bitcoin side, signed for the entry it becomes.
  const coins = side ? at('sats') && (side === 'from' ? 0 - at('sats') : at('sats')) : old.sats;
  const fits = !held.length || validateSplits(amountCents, held).ok;
  if (!fits) dropped.push({ field: 'splits', value: structuredClone(held), why: 'they do not add up to the amount from the bank' });
  const fields = Object.fromEntries(Object.entries({
    type: 'entry',
    accountId: fact.accountId,
    date: old.date,
    payee: old.payee ?? '',
    memo: old.memo ?? '',
    enteredBy: old.enteredBy,
    amountCents,
    splits: fits ? structuredClone(held) : [],
    ...Object.fromEntries([fact, ...same].flatMap(one => {
      const [field, cents, account] = bankFields('', one.kind);
      return [[field, one.id], [cents, one.cents], [account, one.accountId]];
    })),
    postedDate: at('postedDate'),
    sortOrder: at('sortOrder'),
    bankCategory: side ? undefined : old.bankCategory,
    answers: old.answers,
    paycheckId: side ? undefined : old.paycheckId,
    sats: coins || undefined,
    flow: old.flow,
    taxTreatment: old.taxTreatment,
    limitYear: side === 'from' ? undefined : old.limitYear,
    priceCents: old.priceCents,
    reimportedFrom: old.id,
  }).filter(([, value]) => value !== undefined));
  const record = { id, createdAt: old.createdAt ?? GENERATED, updatedAt: GENERATED, ...fields };
  for (const group of Object.values(spec.groups)) if (group.fields.some(f => f in record)) record[group.time] = GENERATED;
  // The bank has it, so it has cleared. Only the user reconciles.
  return { record: setMark(record, spec, 'status', 'cleared', GENERATED), dropped };
}

// Entries to add because a bank ID arrived for a deleted record: [{oldId, side?, record, dropped?}]. The deleted
// record stays deleted. `dropped` is what it holds that the new one does not, as for a conversion. Run it on merged
// data, show the list, and add the records; running it again gives nothing.
export function reimports(data) {
  const live = liveIds(data, manifest).get('entries');
  const byId = new Map((data.entries ?? []).map(r => [r.id, r]));
  // Bank transactions that are spoken for: on a live record, or on a re-import even if that was deleted since.
  const taken = factsById([...byId.values()].filter(r => live.has(r.id) || r.reimportedFrom !== undefined));
  // The live records made from each one, by conversion or re-import, however far on.
  const successors = new Map();
  const follow = record => {
    for (const id of lineage(byId, record).slice(1)) successors.set(id, [...(successors.get(id) ?? []), record]);
  };
  for (const record of byId.values()) if (live.has(record.id)) follow(record);
  // A transfer's side is with a successor that touches its account, the bank's or the record's. An entry's money is
  // with any successor, but for an entry left on the other account by way of a transfer.
  const stoodFor = (old, side, { accountId, cents }) => (successors.get(old.id) ?? []).some(next => {
    const touches = accountsOf(next).some(id => id === accountId || id === old[sided(side, 'accountId')]);
    if (side) return touches && next.reimportedFrom !== old.id;
    return touches || !oppositeEnds(next, { type: 'entry', accountId, amountCents: cents });
  });
  const found = [];
  for (const old of [...byId.values()].sort((a, b) => compare(a.id, b.id))) {
    // A deleted re-import is not made again.
    if (live.has(old.id) || old.reimportedFrom !== undefined) continue;
    for (const side of sidesOf(old)) {
      // The latest arrival decides. Of two at one moment, the first kind.
      const [fact] = bankFacts(old)
        .filter(one => one.side === side && Date.parse(one.at) > Date.parse(old.deletedAt))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      const id = `reimp:${old.id}${side ? `:${side}` : ''}`;
      if (!fact || byId.has(id) || stoodFor(old, side, fact)) continue;
      const { record, dropped } = reimported(old, side, fact, id);
      const facts = bankFacts(record).map(onItsDays(record));
      if (facts.some(one => takenBy(taken, one))) continue;
      for (const one of facts) taken.set(bankKey(one), [...(taken.get(bankKey(one)) ?? []), one]);
      follow(record);
      found.push({ oldId: old.id, ...(side && { side }), record, ...(dropped.length && { dropped }) });
    }
  }
  return found;
}
