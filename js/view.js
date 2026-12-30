// What the screens show, read from the data. Nothing here writes.

import { effectiveMark, liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { formatCents } from './money.js';
import {
  doubleCounted, duplicateBankIds, entriesBeforeOpening, manifest, missingReferences,
} from './schema.js';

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

const byName = (a, b) => a.name.localeCompare(b.name) || compare(a.id, b.id);

// The accounts list. Closed accounts only with `showClosed`.
export function accountList(data, { showClosed = false } = {}) {
  const live = liveIds(data, manifest);
  const sums = balances(data, live);
  return liveOf(data, 'accounts', live)
    .filter(a => showClosed || a.status !== 'closed')
    .sort(byName)
    .map(a => ({
      id: a.id, name: a.name, type: a.type, status: a.status ?? 'active', closedDate: a.closedDate,
      balanceCents: sums.get(a.id),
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
        payee: transfer ? names.get(otherAccountId) ?? '' : record.payee ?? '',
        memo: record.memo ?? '',
        amountCents,
        otherAccountId,
        splits,
        categoryId,
        category: transfer ? TRANSFER_CATEGORY : splits.length > 1 ? 'Split' : labels.get(categoryId) ?? '',
        chargeCents: transfer ? charge : 0,
        chargeCategoryId: transfer && charge ? record.chargeCategoryId : undefined,
        status: effectiveMark(record, manifest.collections.entries, side || 'status'),
        postedDate: record[side ? `${side}PostedDate` : 'postedDate'],
        sortOrder: record[side ? `${side}SortOrder` : 'sortOrder'],
        createdMs: createdMs(record),
        bankIds: bankIds(record, side, accountId),
        beforeOpening: record.date < account.openingDate,
      });
    }
  }
  rows.sort(inOrder);
  let sum = BigInt(account.openingBalanceCents);
  for (const row of rows) {
    sum += BigInt(row.amountCents);
    row.runningCents = exact(sum);
  }
  return { account, balanceCents: exact(sum), rows };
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
export function filterRows(data, rows, filters = {}) {
  const { text = '', categoryId = '', status = '', dateFrom = '', dateTo = '' } = filters;
  const wanted = text.trim().toLowerCase();
  const wantedCategories = categoryId ? family(data, categoryId) : null;
  const labels = categoryLabels(data);
  const words = row => [
    row.payee, row.memo, row.category, labels.get(row.chargeCategoryId) ?? '', formatCents(row.amountCents),
    ...row.splits.flatMap(s => [labels.get(s.categoryId) ?? '', s.memo ?? '']),
  ];
  const passed = rows.filter(row => (!status || row.status === status)
    && (!dateFrom || row.date >= dateFrom)
    && (!dateTo || row.date <= dateTo)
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
  return {
    beforeOpening: entriesBeforeOpening(data),
    // As schema's closedWithBalance, without a pass over every entry for each account.
    closedWithBalance: liveOf(data, 'accounts', live)
      .filter(a => a.status === 'closed' && sums.get(a.id) !== 0)
      .map(a => ({ accountId: a.id, balanceCents: sums.get(a.id) })),
    doubleCounted: doubleCounted(data),
    duplicateBankIds: duplicateBankIds(data),
    missingReferences: missingReferences(data),
    duplicateNames: duplicateNames(data, live),
  };
}
