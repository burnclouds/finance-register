// What the budget screen shows for one month, read from the data. Nothing here writes.
//
// Spending is the splits of live entries, by entry date, and transfer charges. Transfer amounts never count. Every category
// stands alone; a parent has a total besides. Money in no category is kept apart, out and in, so that all that moved is
// in the totals.

import { liveIds, selfLive } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { splitAnnualCents } from './money.js';
import { balanceOnly, manifest } from './schema.js';

const FIRST_MONTH = '1900-01';
const LAST_MONTH = '9999-12';
export const isMonth = text => typeof text === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(text);

export function shiftMonth(month, by) {
  const [year, m] = month.split('-').map(Number);
  const at = year * 12 + (m - 1) + by;
  const shifted = `${String(Math.floor(at / 12)).padStart(4, '0')}-${String((at % 12) + 1).padStart(2, '0')}`;
  return shifted < FIRST_MONTH ? FIRST_MONTH : shifted > LAST_MONTH ? LAST_MONTH : shifted;
}

// The month records of one category in one year that stand in place of the yearly share: [{id, month, cents}].
export function budgetOverrides(data, categoryId, year) {
  const spec = manifest.collections.budgetMonths;
  const start = `bm:${year}-`;
  return (data.budgetMonths ?? [])
    .filter(r => r.id.startsWith(start) && r.id.slice(start.length + 3) === categoryId && selfLive(r, spec))
    .map(r => ({ id: r.id, month: r.id.slice(3, 10), cents: r.budgetedCents }))
    .sort((a, b) => compare(a.month, b.month));
}

// Exact sums: null where they cannot be held as cents, and null stays null.
const exact = big => (Number.isSafeInteger(Number(big)) ? Number(big) : null);
const total = values => (values.some(v => v === null) ? null : exact(values.reduce((sum, v) => sum + BigInt(v), 0n)));
const less = (a, b) => (a === null || b === null ? null : total([a, -b]));
const add = (map, key, cents) => map.set(key, (map.get(key) ?? 0n) + BigInt(cents));

// What one record moves, for the budget and for history: [{categoryId, cents}], negative for money out, `categoryId`
// null for money in no category. A transfer moves only its charge. A value change, a contribution and a Bitcoin movement
// record a balance, and are neither.
export function countedParts(record) {
  if (balanceOnly(record)) return [];
  if (record.type === 'transfer') {
    const charge = record.chargeCents ?? 0;
    return charge ? [{ categoryId: record.chargeCategoryId || null, cents: -charge }] : [];
  }
  const parts = [];
  let left = record.amountCents;
  for (const split of record.splits ?? []) {
    if (!split.categoryId) continue;
    parts.push({ categoryId: split.categoryId, cents: split.amountCents });
    left -= split.amountCents;
  }
  // No splits, or some that do not add up.
  if (left) parts.push({ categoryId: null, cents: left });
  return parts;
}

// Whether a category's money is income. Any other, one that is not there too, counts as spending.
export const isIncome = category => category?.kind === 'income';

// Signed cents by category and month, negative for money out; and the money in no category in `month`.
function moved(data, live, month) {
  const flows = new Map();
  let out = 0n;
  let into = 0n;
  const file = (categoryId, key, cents) => {
    if (!flows.has(categoryId)) flows.set(categoryId, new Map());
    add(flows.get(categoryId), key, cents);
  };
  const loose = (key, cents) => {
    if (key !== month) return;
    if (cents < 0) out -= BigInt(cents);
    else into += BigInt(cents);
  };
  for (const record of data.entries ?? []) {
    if (!live.get('entries').has(record.id)) continue;
    const key = record.date.slice(0, 7);
    for (const { categoryId, cents } of countedParts(record)) {
      if (categoryId) file(categoryId, key, cents);
      else loose(key, cents);
    }
  }
  return { flows, uncategorised: { outCents: exact(out), inCents: exact(into) } };
}

// The budget records of each category: {months: Map of month to cents, years: Map of year to record, covers: Map of
// month to the net cents covers moved in (BigInt)}. A cover marked `inAmounts` is in the month amounts already, so it
// is not in `covers`, and nothing here counts it.
function budgets(data, live) {
  const found = new Map();
  const of = id => {
    if (!found.has(id)) found.set(id, { months: new Map(), years: new Map(), covers: new Map() });
    return found.get(id);
  };
  for (const record of data.budgetMonths ?? []) {
    const match = /^bm:(\d{4}-\d\d):(.+)$/s.exec(record.id);
    if (match && live.get('budgetMonths').has(record.id)) of(match[2]).months.set(match[1], record.budgetedCents);
  }
  for (const record of data.annualBudgets ?? []) {
    const match = /^ab:(\d{4}):(.+)$/s.exec(record.id);
    if (match && live.get('annualBudgets').has(record.id)) of(match[2]).years.set(match[1], record);
  }
  for (const record of data.budgetCovers ?? []) {
    if (!live.get('budgetCovers').has(record.id) || record.inAmounts === true) continue;
    add(of(record.toCategoryId).covers, record.month, record.amountCents);
    add(of(record.fromCategoryId).covers, record.month, -record.amountCents);
  }
  return found;
}

const NOTHING = { months: new Map(), years: new Map(), covers: new Map() };
const sharesOf = record => splitAnnualCents(record.annualCents, record.remainderMonth ?? 1);
const monthsOf = year => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

// What one category has in one month: {ownCents, source, coveredCents, budgetedCents}. Its own amount is the month
// record, else the yearly share, else null; `source` says which. `budgetedCents` adds the covers to it: null only with
// neither, undefined where it cannot be held.
function amountsOf(budget, month) {
  const year = budget.years.get(month.slice(0, 4));
  const source = budget.months.has(month) ? 'month' : year ? 'year' : null;
  const ownCents = source === 'month' ? budget.months.get(month)
    : source === 'year' ? sharesOf(year)[Number(month.slice(5)) - 1] : null;
  const coveredCents = exact(budget.covers.get(month) ?? 0n);
  const budgetedCents = source === null && !budget.covers.has(month) ? null
    : coveredCents === null ? undefined : total([ownCents ?? 0, coveredCents]) ?? undefined;
  return { ownCents, source, coveredCents, budgetedCents };
}

export const monthAmounts = (data, categoryId, month) =>
  amountsOf(budgets(data, liveIds(data, manifest)).get(categoryId) ?? NOTHING, month);

// The covers of one category and month, in the order made: [{id, cents, otherId, inAmounts}]. `cents` is what the
// cover moved into this category, so below zero where it gave.
export function coversOf(data, categoryId, month) {
  const live = liveIds(data, manifest).get('budgetCovers');
  return (data.budgetCovers ?? [])
    .filter(c => live.has(c.id) && c.month === month && (c.fromCategoryId === categoryId || c.toCategoryId === categoryId))
    .sort((a, b) => compare(a.createdAt ?? '', b.createdAt ?? '') || compare(a.id, b.id))
    .map(c => ({
      id: c.id,
      cents: c.toCategoryId === categoryId ? c.amountCents : -c.amountCents,
      otherId: c.toCategoryId === categoryId ? c.fromCategoryId : c.toCategoryId,
      inAmounts: c.inAmounts === true,
    }));
}

// Where covers have taken more than a category had, as when two devices each gave from it: [{month, categoryId,
// cents}], `cents` what is budgeted, below zero.
export function overCovered(data) {
  if (!data.budgetCovers?.length) return [];
  const found = [];
  for (const [categoryId, budget] of budgets(data, liveIds(data, manifest))) {
    for (const month of budget.covers.keys()) {
      const { budgetedCents } = amountsOf(budget, month);
      if (budgetedCents < 0) found.push({ month, categoryId, cents: budgetedCents });
    }
  }
  return found.sort((a, b) => compare(a.month, b.month) || compare(a.categoryId, b.categoryId));
}

// Budgeted less spent in every month before `month`, from the first month with a budget: an amount or a cover.
function carried(budget, flows, month) {
  const firsts = [...budget.months.keys(), ...budget.covers.keys(),
    ...[...budget.years.keys()].map(year => `${year}-01`)].sort();
  const first = firsts[0];
  if (!first || first >= month) return 0;
  let sum = 0n;
  for (const [key, cents] of budget.months) if (key < month) sum += BigInt(cents);
  for (const [key, cents] of budget.covers) if (key < month) sum += cents;
  for (const [year, record] of budget.years) {
    sharesOf(record).forEach((share, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`;
      if (key < month && !budget.months.has(key)) sum += BigInt(share);
    });
  }
  // Money out is negative, so adding it takes it off.
  for (const [key, cents] of flows ?? []) if (key >= first && key < month) sum += cents;
  return exact(sum);
}

// The categories of one kind as a tree, in the order shown: [{category, depth, children}]. Each appears once, even
// where a merge has left a cycle of parents.
function tree(categories) {
  const byId = new Map(categories.map(c => [c.id, c]));
  const byName = (a, b) => String(a.name).localeCompare(String(b.name)) || compare(a.id, b.id);
  const under = new Map();
  for (const c of categories) {
    const parent = byId.has(c.parentId) ? c.parentId : '';
    under.set(parent, [...under.get(parent) ?? [], c]);
  }
  const seen = new Set();
  const grow = (category, depth) => {
    seen.add(category.id);
    const children = [];
    for (const c of (under.get(category.id) ?? []).sort(byName)) if (!seen.has(c.id)) children.push(grow(c, depth + 1));
    return { category, depth, children };
  };
  const roots = (under.get('') ?? []).sort(byName).map(c => grow(c, 0));
  for (const one of [...categories].sort(byName)) {
    if (seen.has(one.id)) continue;
    // Up until it repeats: that one is in the cycle.
    const path = new Set();
    let top = one;
    while (!path.has(top.id)) {
      path.add(top.id);
      top = byId.get(top.parentId);
    }
    roots.push(grow(top, 0));
  }
  return roots;
}

// Lines added column by column. A budgeted amount is null where none is set, and undefined where it cannot be held.
const figures = list => ({
  budgetedCents: list.every(f => f.budgetedCents === null) ? null
    : total(list.map(f => (f.budgetedCents === null ? 0 : f.budgetedCents ?? null))) ?? undefined,
  carriedCents: total(list.map(f => f.carriedCents)),
  spentCents: total(list.map(f => f.spentCents)),
  remainingCents: total(list.map(f => f.remainingCents)),
});

// {month, expense: {rows, totals}, income: {rows, totals}, uncategorised: {outCents, inCents}}. In the income part
// "budgeted" is what is expected and "spent" what was received. A row is {id, name, depth, parentId, kind, rollover,
// archived, deleted, missing, source: 'month' | 'year' | null, ownCents, annualCents, line, total}. `line` is the
// category's own money alone, with covers in what is budgeted; `ownCents` is its amount before them; `total`, on a
// parent, adds every line under it.
export function budgetView(data, month, { showArchived = false } = {}) {
  const live = liveIds(data, manifest);
  const { flows, uncategorised } = moved(data, live, month);
  const held = budgets(data, live);
  const spec = manifest.collections.categories;
  const known = (data.categories ?? []).filter(c => live.get('categories').has(c.id));
  const there = new Set(known.map(c => c.id));
  // Money or a budget under an ID that no category has.
  const missing = [...new Set([...flows.keys(), ...held.keys()])].filter(id => !there.has(id)).sort(compare)
    .map(id => ({ id, name: 'Missing category', kind: 'expense', missing: true }));
  const categories = [...known, ...missing];
  const kindOf = c => (isIncome(c) ? 'income' : 'expense');

  const part = kind => {
    const sign = kind === 'income' ? 1n : -1n;
    const shown = [];
    const lines = [];
    // Returns the lines of this category and all under it, and whether it is listed.
    const walk = ({ category, depth, children }, parentId) => {
      const { id } = category;
      const at = shown.length;
      const below = children.map(child => walk(child, id));
      const budget = held.get(id) ?? NOTHING;
      const year = budget.years.get(month.slice(0, 4));
      const { ownCents, source, budgetedCents } = amountsOf(budget, month);
      const rollover = kind === 'expense' && category.rollover === true;
      const carriedCents = rollover ? carried(budget, flows.get(id), month) : 0;
      const flow = flows.get(id)?.get(month);
      const spentCents = exact(sign * (flow ?? 0n));
      const remainingCents = budgetedCents === undefined ? null
        : kind === 'income' ? less(budgetedCents ?? 0, spentCents)
          : less(total([budgetedCents ?? 0, carriedCents]), spentCents);
      const line = { budgetedCents, carriedCents, spentCents, remainingCents };
      lines.push(line);
      const all = [line, ...below.flatMap(b => b.all)];
      const archived = category.archived === true;
      const deleted = !category.missing && !selfLive(category, spec);
      const hasMoney = budgetedCents !== null || flow !== undefined || carriedCents !== 0;
      const listedBelow = below.some(b => b.visible);
      const visible = (!archived && !deleted && !category.missing) || hasMoney || (showArchived && archived)
        || listedBelow;
      if (visible) {
        shown.splice(at, 0, {
          id, name: category.name, depth, parentId, kind, rollover, archived, deleted,
          missing: category.missing === true, source, ownCents, annualCents: year?.annualCents ?? null,
          line, total: listedBelow ? figures(all) : null,
        });
      }
      return { all, visible };
    };
    for (const root of tree(categories.filter(c => kindOf(c) === kind))) walk(root, null);
    return { rows: shown, lines };
  };

  // Every line once. Money in no category is one more.
  const totals = (lines, loose) => figures([...lines, {
    budgetedCents: null, carriedCents: 0, spentCents: loose, remainingCents: loose === null ? null : 0 - loose || 0,
  }]);
  const expense = part('expense');
  const income = part('income');
  const received = totals(income.lines, uncategorised.inCents);
  return {
    month,
    expense: { rows: expense.rows, totals: totals(expense.lines, uncategorised.outCents) },
    income: {
      rows: income.rows,
      totals: {
        ...received,
        remainingCents: received.budgetedCents === undefined ? null
          : less(received.budgetedCents ?? 0, received.spentCents),
      },
    },
    uncategorised,
  };
}

// One budget line through the twelve months of a year, for its chart, read from the Budget screen's own view so that
// they agree: {id, name, kind, months: [{month, budgetedCents, spentCents}], categoryIds}, or null if no month has the
// category. With `total`, a parent with all under it; `categoryIds` are those whose money is counted.
export function categoryYear(data, id, year, { total: whole = false } = {}) {
  const found = { id, name: '', kind: '', months: [], categoryIds: new Set([id]) };
  for (let i = 1; i <= 12; i += 1) {
    const month = `${String(year).padStart(4, '0')}-${String(i).padStart(2, '0')}`;
    const view = budgetView(data, month, { showArchived: true });
    const rows = [...view.expense.rows, ...view.income.rows];
    const row = rows.find(r => r.id === id);
    // A category gone and with nothing this month is not listed.
    const shown = row ? (whole ? row.total ?? row.line : row.line) : { budgetedCents: null, spentCents: 0 };
    if (row) Object.assign(found, { name: row.name, kind: row.kind });
    if (row && whole) {
      // A parent is listed before what is under it.
      for (const one of rows) if (found.categoryIds.has(one.parentId)) found.categoryIds.add(one.id);
    }
    found.months.push({ month, budgetedCents: shown.budgetedCents, spentCents: shown.spentCents });
  }
  return found.kind ? { ...found, categoryIds: [...found.categoryIds] } : null;
}

// The year's figures added column by column. `budgetedCents` is null where none is set.
const yearFigures = list => ({
  ...figures(list.map(f => ({ budgetedCents: f.budgetedCents, carriedCents: 0, spentCents: f.spentCents, remainingCents: 0 }))),
  differenceCents: total(list.map(f => f.differenceCents)),
  coveredByCents: total(list.map(f => f.coveredByCents)),
  coveredForCents: total(list.map(f => f.coveredForCents)),
});
const yearLine = list => {
  const { carriedCents, remainingCents, ...rest } = yearFigures(list);
  return rest;
};

// What copying a line's budget would carry into the next year, in the shape it was set up in and without covers:
// {shape: 'year' | 'month' | null, annualCents, remainderMonth, months: [{mm, cents}], unclear}. `months` are the month
// amounts of its own. A month with covers already inside its amount (`inAmounts`) may mean either figure, so it is
// `unclear`: [{mm, standing, before, why}], `before` null where taking them out would go below zero.
function copyPlan(data, categoryId, year, covers) {
  const prefix = `${String(year).padStart(4, '0')}-`;
  const annualRecord = (data.annualBudgets ?? []).find(r => r.id === `ab:${year}:${categoryId}`);
  const annual = annualRecord && selfLive(annualRecord, manifest.collections.annualBudgets) ? annualRecord : null;
  const held = new Map((data.budgetMonths ?? []).filter(r => selfLive(r, manifest.collections.budgetMonths))
    .map(r => [r.id, r]));
  const months = [];
  const unclear = [];
  for (let i = 0; i < 12; i += 1) {
    const mm = String(i + 1).padStart(2, '0');
    const record = held.get(`bm:${prefix}${mm}:${categoryId}`);
    // With no amount of its own now, there is none to copy, whatever was covered.
    if (!record) continue;
    const standing = record.budgetedCents;
    const net = covers.filter(c => c.inAmounts === true && c.month === `${prefix}${mm}`
      && (c.fromCategoryId === categoryId || c.toCategoryId === categoryId))
      .reduce((sum, c) => sum + BigInt(c.toCategoryId === categoryId ? c.amountCents : -c.amountCents), 0n);
    if (net === 0n) {
      months.push({ mm, cents: standing });
      continue;
    }
    const before = exact(BigInt(standing) - net);
    unclear.push({
      mm, standing, before: before !== null && before >= 0 ? before : null, why: 'a cover is inside this amount',
    });
  }
  return {
    shape: annual ? 'year' : months.length || unclear.length ? 'month' : null,
    annualCents: annual?.annualCents ?? null, remainderMonth: annual?.remainderMonth ?? 1, months, unclear,
  };
}

// What each category came to in `year`, whatever carries over: {year, expense: {rows, totals}, income: {rows, totals},
// uncategorised: {outCents, inCents}}. A line is {budgetedCents, spentCents, differenceCents, coveredByCents,
// coveredForCents}: for expense the difference is budgeted less spent, for income received less expected. A row also
// has `total` on a parent, the `remainderMonth` used that year, and `next`: {annualCents, months} of the year after.
export function yearReview(data, year) {
  const live = liveIds(data, manifest);
  const prefix = `${String(year).padStart(4, '0')}-`;
  const months = Array.from({ length: 12 }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`);
  const { flows } = moved(data, live, '');
  const loose = months.map(month => moved(data, live, month).uncategorised);
  const held = budgets(data, live);
  const by = new Map();
  const given = new Map();
  const covers = (data.budgetCovers ?? []).filter(c => live.get('budgetCovers').has(c.id) && c.month.startsWith(prefix));
  for (const cover of covers) {
    add(by, cover.toCategoryId, cover.amountCents);
    add(given, cover.fromCategoryId, cover.amountCents);
  }
  const spec = manifest.collections.categories;
  const known = (data.categories ?? []).filter(c => live.get('categories').has(c.id));
  const there = new Set(known.map(c => c.id));
  const missing = [...new Set([...flows.keys(), ...held.keys(), ...by.keys(), ...given.keys()])]
    .filter(id => !there.has(id)).sort(compare)
    .map(id => ({ id, name: 'Missing category', kind: 'expense', missing: true }));
  const categories = [...known, ...missing];

  const part = kind => {
    const rows = [];
    const lines = [];
    const walk = ({ category, depth, children }, parentId) => {
      const { id } = category;
      const at = rows.length;
      const below = children.map(child => walk(child, id));
      const budget = held.get(id) ?? NOTHING;
      const annual = budget.years.get(String(year));
      const amounts = months.map(month => amountsOf(budget, month).budgetedCents);
      const budgetedCents = amounts.every(a => a === null) ? null
        : amounts.includes(undefined) ? undefined : total(amounts.map(a => a ?? 0)) ?? undefined;
      const sum = months.reduce((all, month) => all + (flows.get(id)?.get(month) ?? 0n), 0n);
      const spentCents = exact(kind === 'income' ? sum : -sum);
      const differenceCents = budgetedCents === undefined ? null
        : kind === 'income' ? less(spentCents, budgetedCents ?? 0) : less(budgetedCents ?? 0, spentCents);
      const line = {
        budgetedCents, spentCents, differenceCents,
        coveredByCents: exact(by.get(id) ?? 0n), coveredForCents: exact(given.get(id) ?? 0n),
      };
      lines.push(line);
      const all = [line, ...below.flatMap(b => b.all)];
      const archived = category.archived === true;
      const deleted = !category.missing && !selfLive(category, spec);
      const hasMoney = budgetedCents !== null || months.some(month => flows.get(id)?.has(month))
        || by.has(id) || given.has(id);
      const listedBelow = below.some(b => b.visible);
      const visible = (!archived && !deleted && !category.missing) || hasMoney || listedBelow;
      if (visible) {
        const after = held.get(id)?.years.get(String(year + 1));
        rows.splice(at, 0, {
          id, name: category.name, depth, parentId, kind, archived, deleted, missing: category.missing === true,
          line, total: listedBelow ? yearLine(all) : null, remainderMonth: annual?.remainderMonth ?? 1,
          copy: copyPlan(data, id, year, covers),
          next: {
            annualCents: after?.annualCents ?? null, remainderMonth: after?.remainderMonth ?? null,
            months: budgetOverrides(data, id, year + 1),
          },
        });
      }
      return { all, visible };
    };
    for (const root of tree(categories.filter(c => (c.kind === 'income' ? 'income' : 'expense') === kind))) walk(root, null);
    return { rows, totals: yearLine(lines) };
  };

  return {
    year,
    expense: part('expense'),
    income: part('income'),
    uncategorised: {
      outCents: total(loose.map(one => one.outCents)), inCents: total(loose.map(one => one.inCents)),
    },
  };
}

// Where an overspent expense line can be covered from: any other expense category. [{id, name, maxCents, why}]; `why` says why nothing can be taken, and is '' otherwise. The most is
// what is budgeted this month, and no more than is left.
export function coverSources(view, targetId) {
  const { rows } = view.expense;
  if (!rows.some(r => r.id === targetId)) return [];
  return rows.filter(r => r.id !== targetId)
    .map(r => {
      const { budgetedCents, remainingCents } = r.line;
      const why = r.missing ? 'it is not a category any more'
        : budgetedCents === undefined || remainingCents === null ? 'its figures are too large to work out'
          : !(budgetedCents > 0) ? 'nothing is budgeted for it this month'
            : remainingCents <= 0 ? 'it has nothing left this month' : '';
      return { id: r.id, name: r.name, why, maxCents: why ? 0 : Math.min(budgetedCents, remainingCents) };
    });
}
