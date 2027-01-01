// What the screens show, read from the data. Nothing here writes.

import { countedParts, readingOf } from './budget.js';
import { isBudgetTransfer, movedWords } from './budgettransfer.js';
import { effectiveMark, liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { formatSats, valueCents } from './btc.js';
import { formatCents } from './money.js';
import {
  INVESTMENT_TYPES, closedFigure, doubleCounted, duplicateBankIds, entriesBeforeOpening, manifest, missingReferences,
  balanceOnly, satsOn,
} from './schema.js';
import { namer } from './payeenames.js';
import { paycheckIndex, paycheckProblems } from './paychecks.js';

const liveOf = (data, name, live) => (data[name] ?? []).filter(r => live.get(name).has(r.id));
const exact = sum => (Number.isSafeInteger(Number(sum)) ? Number(sum) : null);

// What a record does to each account it touches: [[accountId, cents, side]].
const effects = record => (record.type === 'transfer'
  ? [
    [record.fromAccountId, -record.amountCents, 'from'],
    [record.toAccountId, record.amountCents - (record.chargeCents ?? 0), 'to'],
  ]
  : [[record.accountId, record.amountCents, '']]);

// Every live account's balance, in one pass: Map of ID to cents, or null where it cannot be held exactly.
export function balances(data, live = liveIds(data, manifest)) {
  const sums = new Map(liveOf(data, 'accounts', live).map(a => [a.id, BigInt(a.openingBalanceCents)]));
  for (const record of liveOf(data, 'entries', live)) {
    for (const [accountId, cents] of effects(record)) {
      if (sums.has(accountId)) sums.set(accountId, sums.get(accountId) + BigInt(cents));
    }
  }
  return new Map([...sums].map(([id, sum]) => [id, exact(sum)]));
}

// The satoshis of every live Bitcoin account: Map of ID to satoshis, or null.
function satBalances(data, live) {
  const sums = new Map(liveOf(data, 'accounts', live).filter(a => a.type === 'bitcoin')
    .map(a => [a.id, BigInt(a.openingSats ?? 0)]));
  if (sums.size) {
    for (const record of liveOf(data, 'entries', live)) {
      for (const [accountId] of effects(record)) {
        if (sums.has(accountId)) sums.set(accountId, sums.get(accountId) + BigInt(satsOn(record, accountId)));
      }
    }
  }
  return new Map([...sums].map(([id, sum]) => [id, exact(sum)]));
}

// The latest price per Bitcoin there is: the one typed on the account, or that of its latest trade, the typed one where
// both are of one day. Null with neither. Nothing is fetched. {cents, date, typed}.
export function priceOf(data, account, live = liveIds(data, manifest)) {
  let found = account.priceCents === undefined ? null
    : { cents: account.priceCents, date: account.priceDate, typed: true };
  let at = '';
  for (const record of liveOf(data, 'entries', live)) {
    if (record.priceCents === undefined || !effects(record).some(([id]) => id === account.id)) continue;
    // Of two trades of one day, the one made later.
    const stamp = `${record.date} ${record.createdAt} ${record.id}`;
    if (!found || record.date > found.date || (record.date === found.date && !found.typed && stamp > at)) {
      found = { cents: record.priceCents, date: record.date, typed: false };
      at = stamp;
    }
  }
  return found;
}

// What a Bitcoin account shows: {sats, costCents, costKnown, price, valueCents, differenceCents}. `costCents` is the
// dollars put in, buys less sells: not a tax cost basis. With no price the value is null, which is unknown, not zero.
export function bitcoinFigures(data, accountId) {
  const live = liveIds(data, manifest);
  const account = liveOf(data, 'accounts', live).find(a => a.id === accountId);
  if (!account || account.type !== 'bitcoin') return null;
  const sats = satBalances(data, live).get(accountId);
  const costCents = balances(data, live).get(accountId);
  const price = priceOf(data, account, live);
  const value = sats === 0 ? 0 : price ? valueCents(sats, price.cents) : null;
  const costKnown = account.openingCostUnknown !== true;
  return {
    sats, costCents, costKnown, price, valueCents: value,
    differenceCents: value === null || costCents === null || !costKnown ? null : exact(BigInt(value) - BigInt(costCents)),
  };
}

// What an investment account came to, in all and in `year`. value = started with + moved in (less moved out) +
// employee and employer contributions + change in value. A plain entry on such an account counts as change.
export function investmentFigures(data, accountId, year) {
  const live = liveIds(data, manifest);
  const account = liveOf(data, 'accounts', live).find(a => a.id === accountId);
  if (!account || !INVESTMENT_TYPES.includes(account.type)) return null;
  const blank = () => ({ transferred: 0n, employee: 0n, match: 0n, change: 0n });
  const [all, inYear] = [blank(), blank()];
  for (const record of liveOf(data, 'entries', live)) {
    for (const [touched, cents] of effects(record)) {
      if (touched !== accountId) continue;
      const part = record.type === 'transfer' ? 'transferred'
        : record.flow === 'employee' || record.flow === 'match' ? record.flow : 'change';
      all[part] += BigInt(cents);
      if (record.date.startsWith(`${year}-`)) inYear[part] += BigInt(cents);
    }
  }
  const said = sums => ({
    transferredCents: exact(sums.transferred), employeeCents: exact(sums.employee), matchCents: exact(sums.match),
    contributedCents: exact(sums.transferred + sums.employee + sums.match), changeCents: exact(sums.change),
  });
  return {
    startCents: account.openingBalanceCents, valueCents: balances(data, live).get(accountId),
    all: said(all), year: said(inYear),
  };
}

// The groups of the accounts list. A total leaves out what cannot be told, and says which.
export const GROUPS = [
  { id: 'cash', title: 'Bank accounts', types: ['checking', 'savings', 'cash', 'wallet'] },
  // Apart from cash: it is for medical bills.
  { id: 'health', title: 'Health accounts', types: ['hsa', 'fsa'] },
  { id: 'debts', title: 'Debts', types: ['credit', 'loan'] },
  { id: 'invested', title: 'Retirement and investments', types: [...INVESTMENT_TYPES, 'bitcoin'] },
];
// [{id, title, accounts, totalCents, estimate, unknown: [names]}] for the groups that have an account, from
// `accountList`. A total is null where nothing in it can be told.
export function accountGroups(accounts) {
  return GROUPS.map(({ id, title, types }) => {
    const mine = accounts.filter(a => types.includes(a.type));
    const known = mine.filter(a => a.balanceCents !== null);
    return {
      id, title, accounts: mine,
      totalCents: known.length ? exact(known.reduce((sum, a) => sum + BigInt(a.balanceCents), 0n)) : null,
      estimate: known.some(a => a.type === 'bitcoin' && a.sats !== 0),
      unknown: mine.filter(a => a.balanceCents === null).map(a => a.name),
    };
  }).filter(group => group.accounts.length);
}

const byName = (a, b) => a.name.localeCompare(b.name) || compare(a.id, b.id);

// The accounts list. Closed accounts only with `showClosed`.
export function accountList(data, { showClosed = false } = {}) {
  const live = liveIds(data, manifest);
  const sums = balances(data, live);
  const coins = satBalances(data, live);
  // A Bitcoin account's balance in the list is its estimated value, and null where that is not known.
  const coin = a => {
    const sats = coins.get(a.id);
    const price = priceOf(data, a, live);
    return { sats, balanceCents: sats === 0 ? 0 : price ? valueCents(sats, price.cents) : null };
  };
  return liveOf(data, 'accounts', live)
    .filter(a => showClosed || a.status !== 'closed')
    .sort(byName)
    .map(a => ({
      id: a.id, name: a.name, type: a.type, status: a.status ?? 'active', closedDate: a.closedDate,
      ...(a.type === 'bitcoin' ? coin(a) : { balanceCents: sums.get(a.id) }),
    }));
}

// Map of category ID to "Parent: Child", for every category, deleted ones too. A cycle from a merge ends where it
// repeats.
export function categoryLabels(data) {
  const byId = new Map((data.categories ?? []).map(c => [c.id, c]));
  return new Map([...byId.keys()].map(id => {
    const names = [];
    const seen = new Set();
    for (let one = byId.get(id); one && !seen.has(one.id); one = byId.get(one.parentId)) {
      seen.add(one.id);
      names.unshift(one.name);
    }
    return [id, names.join(': ')];
  }));
}

// A bank ID counts only while the record is on the account that reported it.
const bankIds = (record, side, accountId) => ['fitid', 'txId'].flatMap(kind => {
  const field = side ? `${side}${kind[0].toUpperCase()}${kind.slice(1)}` : kind;
  return record[field] !== undefined && record[`${field}AccountId`] === accountId ? [{ kind, id: record[field] }] : [];
});

export const FLOW_WORDS = { value: 'Value change', employee: 'Employee contribution', match: 'Employer match' };
// What a balance record is, in place of a category, or ''.
export function balanceWords(record) {
  if (record.flow !== undefined) return FLOW_WORDS[record.flow] ?? '';
  if (record.sats === undefined) return '';
  if (record.amountCents) return record.sats > 0 ? 'Bitcoin bought' : 'Bitcoin sold';
  return record.sats > 0 ? 'Bitcoin received' : 'Bitcoin sent';
}

const createdMs = record => Date.parse(record.createdAt) || 0;
// Date, then row order, then when it was made. Rows without a row order follow those with one.
const inOrder = (a, b) => compare(a.date, b.date)
  || compare(a.sortOrder ?? Number.MAX_VALUE, b.sortOrder ?? Number.MAX_VALUE)
  || compare(a.createdMs, b.createdMs)
  || compare(a.id, b.id);

// One account's register, or null if the account is not there:
// {account, balanceCents, rows}. A row's amount and running balance are as this account sees them.
export function registerView(data, accountId) {
  const live = liveIds(data, manifest);
  const account = liveOf(data, 'accounts', live).find(a => a.id === accountId);
  if (!account) return null;
  const names = new Map((data.accounts ?? []).map(a => [a.id, a.name]));
  const labels = categoryLabels(data);
  const goesBy = namer(data, live);
  const linked = readingOf(data) === 'gross' ? paycheckIndex(data, live).linked : null;
  const payDates = new Map(liveOf(data, 'paychecks', live).map(p => [p.id, p.date]));
  const rows = [];
  for (const record of liveOf(data, 'entries', live)) {
    for (const [touched, amountCents, side] of effects(record)) {
      if (touched !== accountId) continue;
      const transfer = side !== '';
      const otherAccountId = transfer ? record[side === 'from' ? 'toAccountId' : 'fromAccountId'] : undefined;
      const splits = transfer ? [] : record.splits ?? [];
      const categoryId = splits.length === 1 ? splits[0].categoryId : undefined;
      const charge = record.chargeCents ?? 0;
      rows.push({
        id: record.id,
        type: record.type,
        side,
        date: record.date,
        payee: transfer ? names.get(otherAccountId) ?? ''
          : record.payee || (isBudgetTransfer(record) ? 'Budget transfer' : ''),
        ...(isBudgetTransfer(record) && { budgetTransfer: true }),
        // The name the payee's group gives it, where that differs from what was written.
        ...(!transfer && record.payee && goesBy(record.payee) !== record.payee && { named: goesBy(record.payee) }),
        memo: record.memo ?? '',
        amountCents,
        uncategorised: (!transfer || side === 'to') && !linked?.has(record.id)
          && (countedParts(record).some(part => part.categoryId === null)
            || (!transfer && !balanceOnly(record) && !isBudgetTransfer(record) && record.amountCents === 0
              && !splits.some(split => split.categoryId))),
        otherAccountId,
        splits,
        categoryId,
        category: transfer ? TRANSFER_CATEGORY : isBudgetTransfer(record) ? movedWords(data, record, labels)
          : splits.length > 1 ? 'Split'
          : balanceWords(record) || (labels.get(categoryId) ?? ''),
        flow: record.flow,
        // Satoshis, as this account sees them; only a Bitcoin account and a Bitcoin record have them.
        sats: account.type === 'bitcoin' || record.sats !== undefined ? satsOn(record, accountId) : undefined,
        isCoin: record.sats !== undefined || record.fromSats !== undefined || record.toSats !== undefined,
        priceCents: record.priceCents,
        chargeCents: transfer ? charge : 0,
        chargeCategoryId: transfer && charge ? record.chargeCategoryId : undefined,
        status: effectiveMark(record, manifest.collections.entries, side || 'status'),
        postedDate: record[side ? `${side}PostedDate` : 'postedDate'],
        sortOrder: record[side ? `${side}SortOrder` : 'sortOrder'],
        createdMs: createdMs(record),
        bankIds: bankIds(record, side, accountId),
        beforeOpening: record.date < account.openingDate,
        ...(payDates.has(record.paycheckId) && {
          paycheckId: record.paycheckId, paycheckDate: payDates.get(record.paycheckId),
        }),
      });
    }
  }
  rows.sort(inOrder);
  const coin = account.type === 'bitcoin';
  let sum = BigInt(account.openingBalanceCents);
  let held = BigInt(account.openingSats ?? 0);
  for (const row of rows) {
    sum += BigInt(row.amountCents);
    row.runningCents = exact(sum);
    if (coin) {
      held += BigInt(row.sats);
      row.runningSats = exact(held);
    }
  }
  return { account, balanceCents: exact(sum), ...(coin && { balanceSats: exact(held) }), rows };
}

// The category and all under it.
function family(data, categoryId) {
  const found = new Set([categoryId]);
  for (let size = 0; size !== found.size;) {
    size = found.size;
    for (const c of data.categories ?? []) if (found.has(c.parentId)) found.add(c.id);
  }
  return found;
}

// Rows of `registerView` that pass the filters: {rows, shown, total}. Running balances stay those of the whole account.
export const NO_CATEGORY = ':none';

export function filterRows(data, rows, filters = {}) {
  const { text = '', categoryId = '', status = '', dateFrom = '', dateTo = '' } = filters;
  const wanted = text.trim().toLowerCase();
  const wantedCategories = categoryId && categoryId !== NO_CATEGORY ? family(data, categoryId) : null;
  const labels = categoryLabels(data);
  const words = row => [
    row.payee, row.named ?? '', row.memo, row.category, labels.get(row.chargeCategoryId) ?? '', formatCents(row.amountCents),
    ...(row.sats ? [formatSats(row.sats)] : []),
    ...row.splits.flatMap(s => [labels.get(s.categoryId) ?? '', s.memo ?? '']),
  ];
  const passed = rows.filter(row => (!status || row.status === status)
    && (!dateFrom || row.date >= dateFrom)
    && (!dateTo || row.date <= dateTo)
    && (categoryId !== NO_CATEGORY || row.uncategorised)
    && (!wantedCategories || row.splits.some(s => wantedCategories.has(s.categoryId))
      || wantedCategories.has(row.chargeCategoryId))
    && (!wanted || words(row).some(word => word.toLowerCase().includes(wanted))));
  return { rows: passed, shown: passed.length, total: rows.length };
}

// What a transfer shows as its category. It is the record type on display, never a stored category, so no category may
// have the name.
export const TRANSFER_CATEGORY = 'Transfer';
export const isReservedCategoryName = name => String(name ?? '').normalize('NFKC')
  .replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim().toLowerCase() === TRANSFER_CATEGORY.toLowerCase();

// What makes two names the same: case and outer spaces do not count.
export const nameKey = name => String(name ?? '').normalize('NFC').trim().toLowerCase();

// A category's text with the spacing round its colons made even, for comparing.
export const pathKey = name => nameKey(name).replace(/\s+/g, ' ').replace(/ ?: ?/g, ':');

// What follows "prefix:" at the start of `name`, whatever the capitals and spacing, or null.
function after(name, prefix) {
  const wanted = String(prefix ?? '').normalize('NFC').trim().split(/(\s*:\s*|\s+)/).filter(Boolean)
    .map(part => (part.includes(':') ? '\\s*:\\s*' : /^\s+$/.test(part) ? '\\s+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const found = new RegExp(`^\\s*${wanted.join('')}\\s*:\\s*`, 'iu').exec(name);
  return found && name.slice(found[0].length);
}

// `name` without the parent's name, or its whole label, in front of it, however often.
export function withoutParent(categories, name, parentId) {
  const parent = categories.find(c => c.id === parentId);
  let rest = String(name).normalize('NFC').trim();
  if (!parent) return rest;
  const prefixes = [categoryLabels({ categories }).get(parentId), parent.name];
  for (let found = 0; found !== null;) {
    found = prefixes.map(prefix => after(rest, prefix)).find(next => next !== null) ?? null;
    if (found !== null) rest = found;
  }
  return rest;
}

// Where a category typed as `name` goes, among the live `categories`: {name, parentId, repeats}. "Parent: Child" is
// Child under Parent. A chosen `parentId` is only ever gone further down from. `id` is the category being renamed,
// which cannot go under itself. A colon that names no category stays. `repeats`: nothing is left but the parent's name.
export function placeCategory(categories, { name, parentId = '', id }) {
  const labels = categoryLabels({ categories });
  const own = new Set(id === undefined ? [] : [id]);
  for (let size = -1; size !== own.size;) {
    size = own.size;
    for (const c of categories) if (own.has(c.parentId)) own.add(c.id);
  }
  const others = categories.filter(c => !own.has(c.id));
  let text = String(name).normalize('NFC').trim();
  let parent = parentId || '';
  if (!parent) {
    const longest = read => others.filter(c => after(text, read(c)) !== null)
      .sort((a, b) => read(b).length - read(a).length || Boolean(a.archived) - Boolean(b.archived))[0];
    const only = c => others.filter(one => pathKey(one.name) === pathKey(c.name)).length === 1;
    const full = longest(c => labels.get(c.id));
    const bare = full ? null : longest(c => c.name);
    const found = full ?? (bare && only(bare) ? bare : null);
    if (found) {
      parent = found.id;
      text = after(text, full ? labels.get(found.id) : found.name);
    }
  }
  for (let going = Boolean(parent); going;) {
    text = withoutParent(categories, text, parent);
    const child = others.find(c => c.parentId === parent && after(text, c.name) !== null);
    going = Boolean(child);
    if (child) {
      parent = child.id;
      text = after(text, child.name);
    }
  }
  const above = others.find(c => c.id === parent);
  const repeats = Boolean(above) && [above.name, labels.get(above.id)].map(pathKey).concat('').includes(pathKey(text));
  return { name: text, parentId: parent, repeats };
}

// The live category that a `name` under `parentId` would be a second one of, or undefined. One stored with its
// parent's name in front counts as the one without.
export function categoryTwin(categories, { name, parentId = '', id }) {
  const others = categories.filter(c => c.id !== id);
  const siblings = others.filter(c => (c.parentId || '') === (parentId || ''));
  const wanted = pathKey(name);
  const labels = categoryLabels({ categories });
  return siblings.find(c => pathKey(c.name) === wanted)
    ?? siblings.find(c => pathKey(withoutParent(categories, c.name, parentId)) === wanted)
    ?? (parentId ? others.find(c => pathKey(labels.get(c.id)) === pathKey(`${labels.get(parentId)}: ${name}`)) : undefined);
}

// Names held by more than one live account, or category under one parent: [{collection, name, ids}]. The commands
// refuse these, but a merge of two devices can still produce them.
export function duplicateNames(data, live = liveIds(data, manifest)) {
  return ['accounts', 'categories'].flatMap(collection => {
    const held = new Map();
    for (const record of liveOf(data, collection, live)) {
      const key = JSON.stringify([record.parentId || '', nameKey(record.name)]);
      held.set(key, [...held.get(key) ?? [], record]);
    }
    return [...held.values()].filter(same => same.length > 1)
      .map(same => ({ collection, name: same[0].name.trim(), ids: same.map(r => r.id) }));
  });
}

// The whole-data warnings for the screens.
export function warnings(data) {
  const live = liveIds(data, manifest);
  const sums = balances(data, live);
  const coins = satBalances(data, live);
  return {
    beforeOpening: entriesBeforeOpening(data),
    // As schema's closedWithBalance, without a pass over every entry for each account.
    closedWithBalance: liveOf(data, 'accounts', live)
      .filter(a => a.status === 'closed')
      .map(a => closedFigure(a, () => sums.get(a.id), () => coins.get(a.id)))
      .filter(Boolean),
    doubleCounted: doubleCounted(data),
    duplicateBankIds: duplicateBankIds(data),
    missingReferences: missingReferences(data),
    duplicateNames: duplicateNames(data, live),
    paychecks: paycheckProblems(data),
  };
}
