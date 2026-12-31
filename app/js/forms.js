// From what is typed in the forms to the input of a command. No DOM; nothing here writes.
// A form holds text as typed. An edit compares the form with the form as it was opened, so that only what the user
// changed is sent: the commands compare with the stored record, and another tab may have changed it since.

import { assignRemainder, amountFromInputs, splitAmountFromInput, splitState, transferFromSigned } from './draft.js';
import { balanceThrough, entryEffects, fromCurrent, inSats, satsThrough } from './balance.js';
import { formatSats, quantityText, readQuantity } from './btc.js';
import { formatCents, parseCents } from './money.js';
import * as commands from './register.js';
import { INVESTMENT_TYPES, isDate } from './schema.js';
import { transferText } from './suggest.js';
import { balanceText } from './wording.js';
import { isReservedCategoryName, registerView } from './view.js';

const blank = text => String(text ?? '').trim() === '';
const fail = (field, message, more) => ({ ok: false, field, message, ...more });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// An amount as typed in a box: no currency sign.
export const plain = cents => formatCents(cents).replace('$', '');

// ---------------------------------------------------------------- dates

// '' for a date that can be used, or what is wrong. A year typed with two digits arrives as 0026.
export function badDate(date) {
  if (!isDate(date)) return 'Enter a date.';
  return date < '1900-01-01' ? 'Enter a year of 1900 or later, with all four digits.' : '';
}

// ---------------------------------------------------------------- names

const folded = text => String(text ?? '').trim().replace(/\s+/g, ' ').replace(/ ?: ?/g, ':').toLowerCase();

// The ID of the one item that the text names, by full label first and then by name; '' if none or several.
export function resolveName(list, text) {
  const wanted = folded(text);
  if (!wanted) return '';
  for (const key of ['label', 'name']) {
    const found = list.filter(item => folded(item[key]) === wanted);
    if (found.length) return found.length === 1 ? found[0].id : '';
  }
  return '';
}

// The ID of the account a payee names, as its name or as "Transfer: name"; '' if none or several.
export function namedAccount(accounts, text) {
  const asked = transferText(text);
  return resolveName(accounts, text) || (asked ? resolveName(accounts, asked.rest) : '');
}

// Why a payee written "Transfer: …" that names no account cannot be saved, or null. A past payee can.
export function payeeProblem(payee, past) {
  const asked = transferText(payee);
  if (!asked?.colon || past) return null;
  return fail('payee', asked.rest ? `No other open account is called “${asked.rest}”. Choose one from the list.`
    : 'Choose the account from the list after “Transfer:”.');
}

// ---------------------------------------------------------------- the entry form

export const blankForm = ({ accountId, date }) => ({
  accountId, date, payee: '', otherAccountId: '', categoryId: '', categoryText: '', memo: '', outflow: '', inflow: '',
  splits: [], chargeText: '', chargeCategoryId: '', chargeCategoryText: '',
});

export const blankSplit = () => ({ categoryId: '', categoryText: '', memo: '', amountText: '' });

// A row of the register as a form. `labels` is view.categoryLabels.
export function formFromRow(row, accountId, labels) {
  const boxes = { outflow: row.amountCents < 0 ? plain(0 - row.amountCents) : '',
    inflow: row.amountCents < 0 ? '' : plain(row.amountCents) };
  const label = id => labels.get(id) ?? '';
  // One split with a memo of its own is shown as a split, so that the memo is seen and never dropped.
  const many = row.splits.length > 1 || Boolean(row.splits[0]?.memo);
  const transfer = row.type === 'transfer';
  return {
    ...blankForm({ accountId, date: row.date }),
    ...boxes,
    payee: transfer ? '' : row.payee,
    otherAccountId: transfer ? row.otherAccountId : '',
    categoryId: many ? '' : row.categoryId ?? '',
    categoryText: many ? '' : label(row.categoryId),
    memo: row.memo,
    splits: many ? row.splits.map(s => ({
      categoryId: s.categoryId, categoryText: label(s.categoryId), memo: s.memo ?? '',
      amountText: plain(row.amountCents < 0 ? 0 - s.amountCents : s.amountCents),
    })) : [],
    chargeText: row.chargeCents ? plain(row.chargeCents) : '',
    chargeCategoryId: row.chargeCategoryId ?? '',
    chargeCategoryText: label(row.chargeCategoryId),
  };
}

export const formHasContent = form => Boolean(form.payee || form.otherAccountId || form.categoryId || form.categoryText
  || form.memo || form.outflow || form.inflow || form.splits.length || form.chargeText);

const unnamed = (id, text) => !id && !blank(text);
const NOT_A_CATEGORY = 'Choose a category from the list, add it with "New…", or clear the box.';

const notACategory = text => (isReservedCategoryName(text)
  ? '“Transfer” is not a category. To record a transfer, choose the other account as the payee.' : NOT_A_CATEGORY);

function readAmount(form) {
  const found = amountFromInputs(form.outflow, form.inflow);
  if (found.ok) return found;
  return fail(blank(form.outflow) && !blank(form.inflow) ? 'inflow' : 'outflow', found.reason);
}

// +1 or -1, the way the split boxes are typed. Unknown until there is an amount.
const directionOf = cents => (cents < 0 ? -1 : 1);

// The splits as the command takes them, checked against the amount.
function readSplits(form, amountCents) {
  const splits = [];
  for (const [index, split] of form.splits.entries()) {
    const at = { index };
    if (!split.categoryId) {
      return fail('split-category', blank(split.categoryText) ? 'Each split needs a category.' : notACategory(split.categoryText), at);
    }
    if (blank(split.amountText)) return fail('split-amount', 'Each split needs an amount.', at);
    const amount = splitAmountFromInput(split.amountText, amountCents);
    if (!amount.ok) return fail('split-amount', amount.reason, at);
    splits.push({ categoryId: split.categoryId, amountCents: amount.cents, memo: split.memo });
  }
  const state = splitState(amountCents, splits);
  if (!state.ok) {
    const left = state.remainingCents;
    return fail('split-amount', left === null ? state.errors.join(' ')
      : `The splits do not add up: ${formatCents(left * directionOf(amountCents) || 0)} remaining.`, { index: 0 });
  }
  return { ok: true, splits };
}

// A transfer charge as typed: {ok, cents} or {ok: false, reason}. An empty box is no charge.
export function parseCharge(text) {
  if (blank(text)) return { ok: true, cents: 0 };
  const found = parseCents(text);
  return found.ok && found.cents < 0 ? { ok: false, reason: 'A charge cannot be less than zero.' } : found;
}

function readCharge(form) {
  const found = parseCharge(form.chargeText);
  return found.ok ? found : fail('charge', found.reason);
}

const chargeCategoryProblem = (form, cents) => {
  if (unnamed(form.chargeCategoryId, form.chargeCategoryText)) return fail('chargeCategory', NOT_A_CATEGORY);
  if (cents > 0 && !form.chargeCategoryId) return fail('chargeCategory', 'A charge needs a category.');
  return null;
};

// Where a transfer's money goes: {ok, fromAccountId, toAccountId, amountCents, chargeCents}.
function readTransfer(form) {
  const amount = readAmount(form);
  if (!amount.ok) return amount;
  const charge = readCharge(form);
  if (!charge.ok) return charge;
  if (!form.otherAccountId) return fail('payee', 'Choose the other account.');
  const found = transferFromSigned({
    accountId: form.accountId, otherAccountId: form.otherAccountId, amountCents: amount.cents, chargeCents: charge.cents,
  });
  return found.ok ? found : fail('outflow', found.reason);
}

export function addCommand(form) {
  const date = badDate(form.date);
  if (date) return fail('date', date);
  if (form.otherAccountId) {
    const moved = readTransfer(form);
    if (!moved.ok) return moved;
    const problem = chargeCategoryProblem(form, moved.chargeCents);
    if (problem) return problem;
    const { fromAccountId, toAccountId, amountCents, chargeCents } = moved;
    return { ok: true, command: 'addTransfer', input: {
      fromAccountId, toAccountId, amountCents, chargeCents, date: form.date, memo: form.memo,
      ...(chargeCents > 0 && { chargeCategoryId: form.chargeCategoryId }),
    } };
  }
  if (!form.splits.length && unnamed(form.categoryId, form.categoryText)) return fail('category', notACategory(form.categoryText));
  const amount = readAmount(form);
  if (!amount.ok) return amount;
  const input = {
    accountId: form.accountId, date: form.date, payee: form.payee, memo: form.memo, amountCents: amount.cents,
  };
  if (!form.splits.length) return { ok: true, command: 'addEntry', input: { ...input, categoryId: form.categoryId } };
  const read = readSplits(form, amount.cents);
  return read.ok ? { ok: true, command: 'addEntry', input: { ...input, splits: read.splits } } : read;
}

const changedKeys = (opened, form, keys) => keys.filter(key => !same(opened[key], form[key]));
const finished = (command, input) => ({
  ok: true, command, input, ...(Object.keys(input).length === 1 && { unchanged: true }),
});

// Whether two forms hold the same amount, however it is typed.
function sameAmount(a, b) {
  if (a.outflow === b.outflow && a.inflow === b.inflow) return true;
  const [one, other] = [readAmount(a), readAmount(b)];
  return one.ok && other.ok && one.cents === other.cents;
}
function sameCharge(a, b) {
  if (a.chargeText === b.chargeText) return true;
  const [one, other] = [parseCharge(a.chargeText), parseCharge(b.chargeText)];
  return one.ok && other.ok && one.cents === other.cents;
}
// The category or splits of a form, but for the names on screen.
const categories = form => JSON.stringify([form.categoryId, form.splits.map(s => [s.categoryId, s.memo, s.amountText])]);

const elsewhere = () => fail('outflow', 'This was changed elsewhere since you opened it. Cancel, then edit it again.');
// The row as it now is, as a form. Its names are blank: only what is stored is read from it.
const formNow = (latest, accountId) => formFromRow(latest, accountId, new Map());

// What the user did not touch is taken from the row as it now is, never from the form as it was opened.
function editTransferCommand(opened, form, row, latest) {
  const input = { id: row.id };
  for (const key of changedKeys(opened, form, ['date', 'memo'])) input[key] = form[key];
  const amount = !sameAmount(opened, form);
  const charge = !sameCharge(opened, form);
  const accounts = changedKeys(opened, form, ['accountId', 'otherAccountId']);
  const category = changedKeys(opened, form, ['chargeCategoryId', 'chargeCategoryText']).length > 0;
  if (!amount && !charge && !accounts.length && !category) return finished('editTransfer', input);
  // Gone from this account, or turned round: what was typed no longer means what it did.
  if (!latest || latest.side !== row.side) return elsewhere();
  const now = formNow(latest, opened.accountId);
  const meant = {
    ...now,
    ...(amount && { outflow: form.outflow, inflow: form.inflow }),
    ...(charge && { chargeText: form.chargeText }),
    ...Object.fromEntries(accounts.map(key => [key, form[key]])),
    ...(category && { chargeCategoryId: form.chargeCategoryId, chargeCategoryText: form.chargeCategoryText }),
  };
  if (amount || charge || accounts.length) {
    const after = readTransfer(meant);
    if (!after.ok) return after;
    const before = readTransfer(now);
    for (const key of ['fromAccountId', 'toAccountId', 'amountCents', 'chargeCents']) {
      if (!before.ok || before[key] !== after[key]) input[key] = after[key];
    }
  }
  if (category || input.chargeCents !== undefined) {
    const read = readCharge(meant);
    if (!read.ok) return read;
    const problem = chargeCategoryProblem(meant, read.cents);
    if (problem) return problem;
    if (form.chargeCategoryId !== opened.chargeCategoryId) input.chargeCategoryId = form.chargeCategoryId;
  }
  return finished('editTransfer', input);
}

function editEntryCommand(opened, form, row, latest) {
  const input = { id: row.id };
  for (const key of changedKeys(opened, form, ['accountId', 'date', 'payee', 'memo'])) input[key] = form[key];
  if (!form.splits.length && unnamed(form.categoryId, form.categoryText)) return fail('category', notACategory(form.categoryText));
  const userAmount = !sameAmount(opened, form);
  const userCategories = categories(opened) !== categories(form);
  if (!userAmount && !userCategories) return finished('editEntry', input);
  const typed = userAmount ? readAmount(form) : null;
  if (typed && !typed.ok) return typed;
  if (!latest) return elsewhere();
  const now = formNow(latest, opened.accountId);
  const theirAmount = !sameAmount(opened, now);
  const theirCategories = categories(opened) !== categories(now);
  const split = Boolean(opened.splits.length || form.splits.length || now.splits.length);
  // A list of splits is replaced whole, so it cannot be laid over another change to it or to what it adds up to.
  if (split && (theirCategories || (theirAmount && !userAmount))) return elsewhere();
  const amount = typed ?? readAmount(now);
  if (!amount.ok) return amount;
  if (userAmount) input.amountCents = amount.cents;
  if (!split) {
    // A new amount needs the category with it: the user's, or else the one there now.
    input.categoryId = userCategories ? form.categoryId : now.categoryId;
  } else if (form.splits.length) {
    const read = readSplits(form, amount.cents);
    if (!read.ok) return read;
    input.splits = read.splits;
  } else {
    input.splits = form.categoryId ? [{ categoryId: form.categoryId, amountCents: amount.cents, memo: '' }] : [];
  }
  return finished('editEntry', input);
}

// {ok: true, command, input, unchanged?} or a problem. `opened` is the form as it was when the edit began, and `row`
// the row then; `latest` is the row as it is now, or null if it is no longer in this account.
export function editCommand(opened, form, row, latest = row) {
  const date = badDate(form.date);
  if (date) return fail('date', date);
  return (row.type === 'transfer' ? editTransferCommand : editEntryCommand)(opened, form, row, latest);
}

// The edit as a command for `run`: worked out against the data as stored at the moment of writing.
export const editFromForm = (opened, form, row) => (data, input, now) => {
  const latest = registerView(data, opened.accountId)?.rows.find(r => r.id === row.id) ?? null;
  const built = editCommand(opened, form, row, latest);
  if (!built.ok) return { ok: false, code: 'changed-elsewhere', message: built.message };
  return commands[built.command](data, { ...built.input, confirm: input.confirm }, now);
};

// ---------------------------------------------------------------- splits and autofill in the form

function amountOrNull(form) {
  const found = amountFromInputs(form.outflow, form.inflow);
  return found.ok ? found.cents : null;
}

const partly = (form, cents) => form.splits.map(split => {
  const found = blank(split.amountText) ? null : splitAmountFromInput(split.amountText, cents);
  return { categoryId: split.categoryId, amountCents: found?.ok ? found.cents : null, unreadable: found?.ok === false };
});

// What the splits have still to account for, in the direction of the entry, or null if it cannot be told.
export function splitRemaining(form) {
  const cents = amountOrNull(form);
  if (cents === null) return null;
  const splits = partly(form, cents);
  if (splits.some(s => s.unreadable)) return null;
  const left = splitState(cents, splits).remainingCents;
  return left === null ? null : left * directionOf(cents) || 0;
}

// The form with what remains added to the first split with no amount, or else the last.
export function assignSplitRemainder(form) {
  if (splitRemaining(form) === null) return form;
  const cents = amountOrNull(form);
  const before = partly(form, cents);
  const after = assignRemainder(cents, before);
  return { ...form, splits: form.splits.map((split, i) => (after[i].amountCents === before[i].amountCents ? split
    : { ...split, amountText: plain(after[i].amountCents * directionOf(cents) || 0) })) };
}

// The form with the category or splits of `fill` (from suggest.autofill) in place of those it has; {} empties them.
export function applyFill(form, fill, labels) {
  const label = id => labels.get(id) ?? '';
  if (fill.splits) {
    const total = fill.splits.reduce((sum, s) => sum + (s.amountCents ?? 0), 0);
    const direction = directionOf(amountOrNull(form) ?? total);
    return { ...form, categoryId: '', categoryText: '', splits: fill.splits.map(s => ({
      categoryId: s.categoryId, categoryText: label(s.categoryId), memo: s.memo ?? '',
      amountText: s.amountCents === null ? '' : plain(s.amountCents * direction || 0),
    })) };
  }
  return { ...form, splits: [], categoryId: fill.categoryId ?? '', categoryText: label(fill.categoryId) };
}

// ---------------------------------------------------------------- account form

// A percentage as basis points, read as digits: {ok, bps}; bps is null for an empty box.
export function parseRate(text) {
  if (blank(text)) return { ok: true, bps: null };
  const found = /^\s*(\d{1,7})(?:\.(\d{1,2}))?\s*%?\s*$/.exec(text);
  if (!found) return { ok: false, reason: 'Enter a rate such as 6.25, with at most two decimal places.' };
  return { ok: true, bps: Number(found[1]) * 100 + Number((found[2] ?? '').padEnd(2, '0')) };
}

export const formatRate = bps => (bps === undefined || bps === null ? ''
  : `${Math.floor(bps / 100)}${bps % 100 ? `.${String(bps % 100).padStart(2, '0').replace(/0$/, '')}` : ''}`);

const money = field => ({
  field,
  read(text) {
    const found = parseCents(text);
    if (!found.ok) return found;
    return found.cents < 0 ? { ok: false, reason: 'This cannot be less than zero.' } : { ok: true, value: found.cents };
  },
  write: cents => (cents === undefined ? '' : plain(cents)),
});
const rate = field => ({
  field,
  read(text) {
    const found = parseRate(text);
    return found.ok ? { ok: true, value: found.bps } : found;
  },
  write: formatRate,
});
const count = (field, most) => ({
  field,
  read(text) {
    const value = Number(text.trim());
    return /^\s*\d+\s*$/.test(text) && value >= 1 && value <= most ? { ok: true, value }
      : { ok: false, reason: most === 31 ? 'Enter a day from 1 to 31.' : 'Enter a whole number of months.' };
  },
  write: value => (value === undefined ? '' : String(value)),
});

const day = field => ({
  field,
  read: text => (isDate(text) ? { ok: true, value: text } : { ok: false, reason: 'Enter a date.' }),
  write: value => value ?? '',
});

// The optional boxes of the account form, by their name in the form.
export const ACCOUNT_OPTIONS = {
  creditLimit: money('creditLimitCents'), aprPercent: rate('aprBps'), apyPercent: rate('apyBps'),
  termMonths: count('termMonths', 100000), statementCloseDay: count('statementCloseDay', 31), dueDay: count('dueDay', 31),
  target: money('targetCents'), spendByDate: day('spendByDate'),
};
const BY_TYPE = {
  checking: ['apyPercent', 'target'], savings: ['apyPercent', 'target'], hsa: ['apyPercent', 'target'],
  fsa: ['spendByDate', 'target'], cash: ['target'],
  credit: ['creditLimit', 'aprPercent', 'statementCloseDay', 'dueDay'], loan: ['aprPercent', 'termMonths', 'dueDay'],
  wallet: ['target'],
};

// The optional boxes to show: those of the type, and any other that holds something.
export const accountFieldsFor = values => Object.keys(ACCOUNT_OPTIONS)
  .filter(name => BY_TYPE[values.type]?.includes(name) || !blank(values[name]));

export const blankAccount = date => ({
  institution: '', name: '', type: 'checking', balanceKind: 'opening', openingDate: date, amount: '', cost: '', iraKind: '',
  ...Object.fromEntries(Object.keys(ACCOUNT_OPTIONS).map(name => [name, ''])),
});

const isDebt = type => commands.DEBT_TYPES.includes(type);

// The boxes that hold the balance. `balanceKind` 'current': the amount is the balance at the end of the date, which is
// the day it was typed as of, or `today`. 'opening': the stored opening balance and date.
export function balanceValues(record, data, today, kind = record.balanceDate === undefined ? 'opening' : 'current',
  unit = 'sats') {
  const date = kind === 'current' ? record.balanceDate ?? today : record.openingDate;
  if (record.type === 'bitcoin') {
    const sats = kind === 'current' ? satsThrough(data, record.id, date) : record.openingSats ?? 0;
    const cost = kind === 'current' ? balanceThrough(data, record.id, date) : record.openingBalanceCents;
    return {
      balanceKind: kind, openingDate: date, unit, amount: sats === null ? '' : quantityText(sats, unit),
      cost: cost === null || record.openingCostUnknown === true ? '' : plain(cost),
    };
  }
  const cents = kind === 'current' ? balanceThrough(data, record.id, date) : record.openingBalanceCents;
  return {
    balanceKind: kind, openingDate: date,
    amount: cents === null ? '' : plain((isDebt(record.type) ? 0 - cents : cents) || 0),
  };
}

export const accountValues = (record, data, today) => ({
  name: record.name, type: record.type, iraKind: record.iraKind ?? '', ...balanceValues(record, data, today),
  ...Object.fromEntries(Object.entries(ACCOUNT_OPTIONS)
    .map(([name, option]) => [name, option.write(record[option.field])])),
});

const balanceName = (type, current) => {
  if (type === 'bitcoin') return current ? 'Bitcoin held now' : 'Bitcoin held at the start';
  if (INVESTMENT_TYPES.includes(type)) return current ? 'Current value' : 'Opening value';
  if (isDebt(type)) return current ? 'Amount owed now' : 'Amount owed';
  return current ? 'Current balance' : 'Opening balance';
};
export const balanceLabels = values => {
  const current = values.balanceKind === 'current';
  return { amount: balanceName(values.type, current), date: current ? 'Balance date' : 'Opening date' };
};
export const BALANCE_KINDS = [['opening', 'Opening balance'], ['current', 'Current balance']];

// What the two kinds mean, and for a current balance the starting figure worked out from it, to be shown before saving:
// {words, openingCents?}. `data` and `record` are those of an account that exists.
export function startingWords(values, data, record) {
  if (values.balanceKind !== 'current') return { words: 'The balance before the first transaction on that date.' };
  const coin = values.type === 'bitcoin';
  const amount = coin ? readQuantity(values.amount, values.unit, true) : parseCents(values.amount);
  if (!amount.ok || !isDate(values.openingDate)) {
    return { words: 'The balance at the end of that date, with that day’s transactions in it.' };
  }
  const cents = coin ? amount.sats : (isDebt(values.type) ? 0 - amount.cents : amount.cents) || 0;
  const effects = record ? entryEffects(data, record.id) : [];
  const found = fromCurrent(cents, values.openingDate, coin ? inSats(effects) : effects, record?.openingDate);
  if (!found) return { words: 'The starting balance cannot be worked out exactly.' };
  const many = (n, verb) => `${n} ${n === 1 ? `entry ${verb[0]}` : `entries ${verb[1]}`}`;
  return {
    openingCents: found.openingBalanceCents,
    words: `Starting balance worked out: ${coin ? formatSats(found.openingBalanceCents)
      : balanceText(values.type, found.openingBalanceCents)} on ${found.openingDate}. ${
      found.count ? `${many(found.count, ['is', 'are'])} dated up to ${values.openingDate}.`
        : `Nothing is entered up to ${values.openingDate}.`}${
      found.later ? ` ${many(found.later, ['is', 'are'])} dated later and not in the figure you typed.` : ''}`,
  };
}

// A change of type. For an account that exists (`keepBalance`), the number is turned round where "amount owed" and
// "opening balance" change places, so that the stored balance stays.
export function retypeAccount(values, type, keepBalance) {
  const next = { ...values, type };
  // A figure in Bitcoin says nothing in dollars, and the other way round.
  if ((values.type === 'bitcoin') !== (type === 'bitcoin')) return { ...next, amount: '', cost: '' };
  const found = parseCents(values.amount);
  if (keepBalance && isDebt(values.type) !== isDebt(type) && found.ok) next.amount = plain(0 - found.cents || 0);
  return next;
}

// `stored` is the Bitcoin an edit began with, which may be saved again whatever its size.
function readAccount(values, names, stored) {
  if (blank(values.name)) return fail('name', 'Enter a name.');
  const current = values.balanceKind === 'current';
  if (!isDate(values.openingDate)) return fail('openingDate', `Enter the ${current ? 'date of the balance' : 'opening date'}.`);
  if (values.type === 'bitcoin') {
    if (blank(values.amount)) return fail('amount', 'Enter the Bitcoin held; 0 if there is none.');
    const held = readQuantity(values.amount, values.unit, stored);
    if (!held.ok || held.sats < 0) return fail('amount', held.reason ?? 'This cannot be less than zero.');
    // Blank: not known, unless there is none to have cost anything.
    let cost = held.sats === 0 ? 0 : null;
    if (!blank(values.cost)) {
      const found = money('cost').read(values.cost);
      if (!found.ok) return fail('cost', found.reason);
      cost = found.value;
    }
    const figures = { openingSats: held.sats, openingCostUnknown: cost === null, openingBalanceCents: cost ?? 0 };
    return { ok: true, name: values.name.trim(), opening: held.sats, figures, options: {} };
  }
  const amount = parseCents(values.amount);
  if (!amount.ok) {
    return fail('amount', blank(values.amount)
      ? `Enter the ${isDebt(values.type) ? 'amount owed' : current ? 'balance' : 'opening balance'}; 0 if there is none.`
      : amount.reason);
  }
  const options = {};
  for (const name of names) {
    const option = ACCOUNT_OPTIONS[name];
    if (blank(values[name])) continue;
    const found = option.read(values[name]);
    if (!found.ok) return fail(name, found.reason);
    options[option.field] = found.value;
  }
  const opening = (isDebt(values.type) ? 0 - amount.cents : amount.cents) || 0;
  return { ok: true, name: values.name.trim(), amount: amount.cents, opening, options };
}

export function addAccountCommand(values) {
  const date = badDate(values.openingDate);
  if (date) return fail('openingDate', date);
  const read = readAccount(values, accountFieldsFor(values));
  if (!read.ok) return read;
  return { ok: true, command: 'addAccount', input: {
    name: read.name, type: values.type,
    [values.balanceKind === 'current' ? 'balanceDate' : 'openingDate']: values.openingDate,
    ...(read.figures ?? { [isDebt(values.type) ? 'owedCents' : 'openingBalanceCents']: read.amount }), ...read.options,
    ...(values.type === 'ira' && values.iraKind && { iraKind: values.iraKind }),
  } };
}

// `opened` is the form as it was when the edit began. An emptied box is sent as null.
export function editAccountCommand(opened, values, id) {
  const date = badDate(values.openingDate);
  if (date) return fail('openingDate', date);
  const names = Object.keys(ACCOUNT_OPTIONS).filter(name => opened[name] !== values[name]);
  const before = readAccount(opened, names, true);
  const read = readAccount(values, names, before.figures?.openingSats);
  if (!read.ok) return read;
  const input = { id };
  if (read.name !== opened.name.trim()) input.name = read.name;
  if (values.type !== opened.type) input.type = values.type;
  if ((values.iraKind ?? '') !== (opened.iraKind ?? '')) input.iraKind = values.iraKind || null;
  if (values.type === 'bitcoin') {
    const switched = values.balanceKind !== opened.balanceKind;
    const moved = values.openingDate !== opened.openingDate;
    const changed = !before.ok || JSON.stringify(before.figures) !== JSON.stringify(read.figures);
    if (values.balanceKind === 'current') {
      if (switched || moved || changed) Object.assign(input, { balanceDate: values.openingDate, ...read.figures });
    } else {
      if (switched) input.balanceDate = null;
      if (switched || moved) input.openingDate = values.openingDate;
      if (switched || changed) Object.assign(input, read.figures);
    }
    return finished('editAccount', input);
  }
  const figure = isDebt(values.type) ? 'owedCents' : 'openingBalanceCents';
  const switched = values.balanceKind !== opened.balanceKind;
  const moved = values.openingDate !== opened.openingDate;
  const retyped = !before.ok || before.opening !== read.opening;
  if (values.balanceKind === 'current') {
    if (switched || moved || retyped) Object.assign(input, { balanceDate: values.openingDate, [figure]: read.amount });
  } else {
    if (switched) input.balanceDate = null;
    if (switched || moved) input.openingDate = values.openingDate;
    if (switched || retyped) input[figure] = read.amount;
  }
  for (const name of names) {
    const { field } = ACCOUNT_OPTIONS[name];
    if (before.options?.[field] !== read.options[field]) input[field] = read.options[field] ?? null;
  }
  return finished('editAccount', input);
}
