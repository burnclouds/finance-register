// What the import screen works out from a file, its column choices and the plan of importing.js. Pure.

import { detectDateFormat, suggestProfile } from './bankfile.js';
import { findProfile } from './importing.js';
import { formatSats } from './btc.js';
import { money } from './wording.js';

export const COLUMN_KEYS = ['dateCol', 'payeeCol', 'memoCol', 'amountCol', 'outflowCol', 'inflowCol', 'idCol', 'statusCol',
  'categoryCol'];

// What is kept of a file that was read: the bank's account number is cut to its last four digits.
export function keptFile(name, read) {
  if (read.format === 'ofx') {
    return { name, format: 'ofx', statements: read.statements.map(s => ({ ...s, accountId: s.accountId.slice(-4) })) };
  }
  const { delimiter, header, headerLine, rows, held } = read;
  return { name, format: 'csv', table: { delimiter, header, headerLine, rows, held } };
}

// Header names that can be chosen: not blank, and there once.
export const usableColumns = header => header.filter(name => name && header.indexOf(name) === header.lastIndexOf(name));

export function dateChoices(table, dateCol) {
  const at = table.header.indexOf(dateCol);
  return detectDateFormat(at < 0 ? [] : table.rows.map(row => row.cells[at] ?? ''));
}

// The columns to start from: those remembered for this institution and header, else the suggested ones. The date
// format is null unless this file's dates allow exactly it.
export function startingProfile(data, institution, table) {
  const saved = findProfile(data, institution, table.header);
  const from = saved ?? suggestProfile(table.header);
  const usable = usableColumns(table.header);
  const profile = { invertSign: Boolean(from.invertSign) };
  for (const key of COLUMN_KEYS) if (usable.includes(from[key])) profile[key] = from[key];
  // A layout remembered before the bank's category was kept has none, so it is suggested again. It is only a hint: "None"
  // chosen for a file that has such a column holds for that import alone.
  const category = saved && !saved.categoryCol && suggestProfile(table.header).categoryCol;
  if (usable.includes(category)) profile.categoryCol = category;
  const balances = usable.filter(name => /\b(balance|bal)\b/i.test(name));
  if (balances.length === 1) profile.balanceCol = balances[0];
  const dates = dateChoices(table, profile.dateCol);
  profile.dateFormat = dates.candidates.includes(saved?.dateFormat) ? saved.dateFormat : dates.format;
  return { profile, remembered: Boolean(saved) };
}

// A column choice changed. One amount column and an out and in pair exclude each other.
export function withColumn(table, profile, key, value) {
  const next = { ...profile, [key]: value || undefined };
  if (key === 'amountCol' && value) {
    delete next.outflowCol;
    delete next.inflowCol;
  }
  if ((key === 'outflowCol' || key === 'inflowCol') && value) {
    delete next.amountCol;
    next.invertSign = false;
  }
  if (key === 'dateCol') next.dateFormat = dateChoices(table, value).format;
  return next;
}

// The first few rows, with a row of each direction where the file has one.
export function sampleRows(rows, count = 3) {
  const found = rows.slice(0, count);
  for (const out of [true, false]) {
    if (!found.some(row => (row.cents < 0) === out)) {
      const other = rows.find(row => (row.cents < 0) === out);
      if (other) found.push(other);
    }
  }
  return found;
}

// The balance after each event, over what the register holds and what is being added. `existing` is the register's rows
// in its order, {id, date, amount}; `added` is {index, date, amount, order}. On one day the register's come first, then
// the added ones in their order. `changed` maps an entry's ID to the amount the import gives it. The result is
// {byId, byIndex}, a balance that cannot be held exactly being null.
export function runningBalances(opening, existing, added, changed = new Map()) {
  const next = [...added].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order));
  const [byId, byIndex] = [new Map(), new Map()];
  let sum = BigInt(opening);
  const step = amount => {
    sum += BigInt(amount);
    return Number.isSafeInteger(Number(sum)) ? Number(sum) : null;
  };
  let at = 0;
  for (const one of existing) {
    while (at < next.length && next[at].date < one.date) byIndex.set(next[at].index, step(next[at++].amount));
    byId.set(one.id, step(changed.get(one.id) ?? one.amount));
  }
  while (at < next.length) byIndex.set(next[at].index, step(next[at++].amount));
  return { byId, byIndex };
}

// What a row moves, in words.
export const rowMoney = row => (row.coinOnly ? `Bitcoin ${row.sats < 0 ? 'out' : 'in'} ${formatSats(Math.abs(row.sats))}`
  : moneyWords(row.cents));

export const moneyWords = cents => (cents < 0 ? `Money out ${money(0 - cents)}` : `Money in ${money(cents)}`);

// What of an item the user's choice rests on: if this differs, the choice no longer applies.
export const itemMark = item => JSON.stringify([item.class, item.target?.id ?? null, item.target?.side ?? null,
  Boolean(item.carry), Boolean(item.repeatedId), Boolean(item.reused), Boolean(item.deletedBefore), item.splits,
  ...(item.class === 'repeating' ? [item.target.cents, item.target.status, item.choices] : []),
  ...(item.paycheck ? [item.paycheck.id] : [])]);

export const CLASS_WORDS = {
  imported: 'Already imported',
  'reused-id': 'Same bank ID, different date',
  new: 'New',
  possible: 'Possible duplicate',
  maybe: 'May be this entry',
  repeating: 'May be this repeating entry',
  'changed-amount': 'Same bank ID, different amount',
  moved: 'Already on an entry in another account',
  entered: 'Same quantity of Bitcoin entered by hand',
};

// The class in words. A paycheck's deposit is not called a repeating entry.
export const classWords = item => (item.paycheck && ['possible', 'maybe', 'repeating'].includes(item.class)
  ? `May be a deposit of the paycheck of ${item.paycheck.date}` : CLASS_WORDS[item.class]);

// Said after an import: `done` is what `applyImport` returned, `data` what was written.
export function paycheckNotes(data, { paychecks = [], unmatchedPaycheck = [] }) {
  return [
    ...(unmatchedPaycheck.length ? ['A paycheck deposit in this account is still not matched.'] : []),
    ...paychecks.filter(one => one.paycheckId !== undefined && one.entryId === undefined && one.cents !== null).map(one => {
      const date = data.paychecks.find(p => p.id === one.paycheckId)?.date;
      return `The paycheck of ${date} is now ${one.cents > 0 ? `short by ${money(one.cents)}: not all of the gross is `
        + 'accounted for' : `over by ${money(0 - one.cents)}: more is listed than the gross`}.`;
    }),
  ];
}

export function itemFlags(item) {
  return [
    item.row.pending && 'Pending at the bank',
    item.row.elsewhere && `Paid from “${item.row.elsewhere}”, not this account’s balance, so it is left out unless ticked: ${
      item.row.bitcoin ? 'ticked, its Bitcoin and cost go on the Bitcoin account' : 'that account’s own file should have it'}`,
    item.repeatedId && 'This row’s ID is used more than once',
    item.reused && 'An entry dated more than 3 days away has this bank ID and amount; add it only if this is another transaction',
    item.deletedBefore && 'An entry like this was deleted before; it is not brought back',
    item.class === 'repeating' && item.target.cents !== item.row.cents && `The amounts differ: the bank has ${
      moneyWords(item.row.cents)}, the entry ${moneyWords(item.target.cents)}`,
    item.keeps === 'reconciled' && 'The entry is reconciled, so its amount cannot be changed',
    item.keeps === 'split' && 'The entry has several splits, so its amount is not changed here; edit it in the register',
    item.dateDiffers && 'The date is more than 3 days from the entry’s',
    item.addedHalf && 'This looks like the side of a transfer that was added by hand: match it, so that the money is not '
      + 'counted twice',
    item.nearTaken && 'A similar entry was taken by another row',
    item.beforeOpening && 'Dated before the account’s opening date',
    item.noCoin && 'That entry records no Bitcoin: matching it leaves this row’s quantity out of the Bitcoin account',
    item.carry && 'The row’s ID will be added to the entry that replaced the imported one',
  ].filter(Boolean);
}

// The action a row has now, or null while it is undecided. A choice the item no longer offers counts for nothing.
export const actionOf = (item, choice) => (item.choices.includes(choice?.action) ? choice.action : item.default);

export function tally(items, choices) {
  const found = { add: 0, match: 0, skip: 0, undecided: 0, badCategory: 0, classes: new Map() };
  for (const item of items) {
    const action = actionOf(item, choices[item.index]);
    if (action === null) found.undecided += 1;
    else found[action === 'match-bank' ? 'match' : action] += 1;
    if (action === 'add' && choices[item.index]?.categoryText !== undefined) found.badCategory += 1;
    found.classes.set(item.class, (found.classes.get(item.class) ?? 0) + 1);
  }
  return found;
}

// The choices as applyImport takes them.
export function chosen(items, choices) {
  return Object.fromEntries(items.filter(item => choices[item.index]).map(item => {
    const { action, categoryId } = choices[item.index];
    return [item.index, {
      ...(item.choices.includes(action) && { action }), ...(categoryId !== undefined && { categoryId }),
    }];
  }));
}
