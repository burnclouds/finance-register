// Moving and deleting budget lines. Everything that refers to a deleted category is pointed elsewhere in the same
// change, since a live reference would bring it back. Commands are (data, input, now), run by `run` of register.js.
// Pure.

import { deleteRecord, editRecord, effectiveMark, liveIds, putRecord, selfLive, setMark } from '../kit/merge.js';
import { canonical, compare } from '../kit/records.js';
import { splitAnnualCents } from './money.js';
import { named } from './payeegroups.js';
import { liveAliases, namer } from './payeenames.js';
import { addCategory, editCategory } from './register.js';
import { latestSplits } from './suggest.js';
import {
  annualBudgetId, budgetMonthId, makeAnnualBudget, makeBudgetMonth, manifest,
} from './schema.js';
import { categoryTwin, isReservedCategoryName, pathKey, withoutParent } from './view.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const spec = name => manifest.collections[name];
const liveOf = (data, name, live) => (data[name] ?? []).filter(r => live.get(name).has(r.id));
const ANNUAL = /^ab:(\d{4}):(.+)$/s;
const MONTHLY = /^bm:(\d{4}-\d\d):(.+)$/s;
const splitsOn = (splits, id) => (splits ?? []).some(s => s.categoryId === id);
const inLines = (paycheck, id) => splitsOn(paycheck.lines, id);

const replace = (data, name, record) => ({ ...data, [name]: data[name].map(r => (r.id === record.id ? record : r)) });
const drop = (data, name, id, now) => replace(data, name, deleteRecord(data[name].find(r => r.id === id), spec(name), now));
// A budget record under its fixed ID, a deleted one brought back.
function write(data, name, id, fields, factory, now) {
  const old = data[name].find(r => r.id === id);
  return old ? replace(data, name, putRecord(old, fields, spec(name), now)) : { ...data, [name]: [...data[name], factory()] };
}

// What uses a category.
function uses(data, id, live) {
  const entries = liveOf(data, 'entries', live).filter(r => splitsOn(r.splits, id) || r.chargeCategoryId === id);
  const rules = liveOf(data, 'recurringRules', live)
    .filter(r => splitsOn(r.template.splits, id) || r.template.chargeCategoryId === id);
  const mine = pattern => r => pattern.exec(r.id)?.[2] === id;
  return {
    entries,
    rules,
    children: liveOf(data, 'categories', live).filter(c => c.parentId === id),
    annual: liveOf(data, 'annualBudgets', live).filter(mine(ANNUAL)),
    months: liveOf(data, 'budgetMonths', live).filter(mine(MONTHLY)),
    covers: liveOf(data, 'budgetCovers', live).filter(c => c.fromCategoryId === id || c.toCategoryId === id),
    aliases: liveAliases(data, live).filter(a => a.categoryId === id),
    paychecks: liveOf(data, 'paychecks', live).filter(p => inLines(p, id)),
  };
}

// Counts for the window that asks where things go. `multi` are the entries and rules where the category is one part of
// a split, which cannot be left with no category. `seen` must come back to `deleteCategory` unchanged.
export function deletionPlan(data, id) {
  const found = uses(data, id, liveIds(data, manifest));
  const counts = {
    entries: found.entries.length,
    reconciled: found.entries.filter(r => ['status', 'from', 'to']
      .some(group => effectiveMark(r, spec('entries'), group) === 'reconciled')).length,
    multi: found.entries.filter(r => r.splits?.length > 1 && splitsOn(r.splits, id)).length
      + found.rules.filter(r => r.template.splits?.length > 1 && splitsOn(r.template.splits, id)).length,
    rules: found.rules.length,
    children: found.children.length,
    budgets: found.annual.length + found.months.length,
    covers: found.covers.length,
    paychecks: found.paychecks.length,
    groups: new Set(found.aliases.map(a => a.sameAs)).size,
  };
  return { ...counts, seen: canonical(counts) };
}

// Splits with `id` turned into `to`, or taken out where `to` is none. Two parts in one category stay two parts.
const pointed = (splits, id, to) => (to ? splits.map(s => (s.categoryId === id ? { ...s, categoryId: to } : s))
  : splits.filter(s => s.categoryId !== id));

// The entry with `changes`, and each reconciled mark it had still holding: no money moved.
function keeping(record, changes, now) {
  const entries = spec('entries');
  const marked = ['status', 'from', 'to'].filter(group => effectiveMark(record, entries, group) === 'reconciled');
  return marked.reduce((so, group) => setMark(so, entries, group, 'reconciled', now),
    editRecord(record, changes, entries, now));
}

// Adds one line's amounts to another's, month by month as each stood, or leaves them behind.
function moveBudgets(data, found, id, to, amounts, now) {
  let next = data;
  if (to && amounts === 'add') {
    const years = new Set([...found.annual.map(r => ANNUAL.exec(r.id)[1]), ...found.months.map(r => MONTHLY.exec(r.id)[1].slice(0, 4))]);
    const live = liveIds(data, manifest);
    const there = (name, key) => liveOf(data, name, live).find(r => r.id === key);
    for (const year of years) {
      const from = there('annualBudgets', annualBudgetId(year, id));
      const into = there('annualBudgets', annualBudgetId(year, to));
      const share = (record, i) => (record ? splitAnnualCents(record.annualCents, record.remainderMonth ?? 1)[i] : 0);
      for (let i = 0; i < 12; i += 1) {
        const month = `${year}-${String(i + 1).padStart(2, '0')}`;
        const a = there('budgetMonths', budgetMonthId(month, id));
        const b = there('budgetMonths', budgetMonthId(month, to));
        if (!a && !b) continue;
        const cents = (a?.budgetedCents ?? share(from, i)) + (b?.budgetedCents ?? share(into, i));
        if (!Number.isSafeInteger(cents)) throw new Error('The amounts together are too large.');
        next = write(next, 'budgetMonths', budgetMonthId(month, to), { budgetedCents: cents },
          () => makeBudgetMonth({ month, categoryId: to, budgetedCents: cents }, now), now);
      }
      if (from) {
        const annualCents = from.annualCents + (into?.annualCents ?? 0);
        const remainderMonth = (into ?? from).remainderMonth ?? 1;
        if (!Number.isSafeInteger(annualCents)) throw new Error('The amounts together are too large.');
        next = write(next, 'annualBudgets', annualBudgetId(year, to), { annualCents, remainderMonth },
          () => makeAnnualBudget({ year, categoryId: to, annualCents, remainderMonth }, now), now);
      }
    }
  }
  for (const r of found.annual) next = drop(next, 'annualBudgets', r.id, now);
  for (const r of found.months) next = drop(next, 'budgetMonths', r.id, now);
  // A cover moves with the amounts. Without them, or where both sides would be one line, it goes.
  for (const cover of found.covers) {
    const side = key => (cover[key] === id ? to : cover[key]);
    const [fromCategoryId, toCategoryId] = [side('fromCategoryId'), side('toCategoryId')];
    next = to && amounts === 'add' && fromCategoryId !== toCategoryId
      ? replace(next, 'budgetCovers', putRecord(cover, { fromCategoryId, toCategoryId }, spec('budgetCovers'), now))
      : drop(next, 'budgetCovers', cover.id, now);
  }
  return next;
}

// Under another category of the same kind, or to the top with `parentId` ''.
export function moveCategory(data, { id, parentId }, now) {
  const live = liveIds(data, manifest);
  const all = new Map(liveOf(data, 'categories', live).map(c => [c.id, c]));
  const category = all.get(id);
  if (!category) return refused('not-found', 'That category is not there.');
  if (parentId) {
    const parent = all.get(parentId);
    if (!parent) return refused('missing-category', 'That category is not there.');
    if (parent.kind !== category.kind) return refused('invalid', 'A subcategory is of the same kind as its parent.');
    const seen = new Set();
    for (let one = parent; one && !seen.has(one.id); one = all.get(one.parentId)) {
      if (one.id === id) return refused('invalid', 'A category cannot go under itself or its own subcategory.');
      seen.add(one.id);
    }
  }
  if ((category.parentId || '') === (parentId || '')) return { ok: true, data, id };
  // A name that starts with the new parent's loses that part.
  const categories = [...all.values()];
  const name = parentId ? withoutParent(categories, category.name, parentId) : category.name;
  const parent = parentId ? all.get(parentId) : null;
  if (parent && ['', pathKey(parent.name)].includes(pathKey(name))) {
    return refused('repeats-parent', `“${category.name.trim()}” would repeat “${parent.name.trim()}” there. `
      + 'Give it another name.');
  }
  if (isReservedCategoryName(name) && !isReservedCategoryName(category.name)) {
    return refused('reserved-name', `“${category.name.trim()}” would be called “Transfer” there, which is kept for money `
      + 'moved between your accounts. Give it another name.');
  }
  const twin = categoryTwin(categories, { name, parentId, id });
  if (twin) return refused('duplicate-name', `There is already a category called "${twin.name.trim()}" there.`);
  return { ok: true, id, data: replace(data, 'categories',
    editRecord(category, { parentId: parentId || undefined, ...(name !== category.name.trim() && parent && { name }) },
      spec('categories'), now)) };
}

// {id, to, childrenTo, amounts: 'add' | 'drop', seen}. `to` takes the entries, splits, charges, repeating items and
// payee groups; '' leaves them with no category. `childrenTo` takes the subcategories; '' is the top level.
export function deleteCategory(data, { id, to = '', childrenTo = '', amounts = 'add', seen }, now) {
  const live = liveIds(data, manifest);
  const categories = new Map(liveOf(data, 'categories', live).map(c => [c.id, c]));
  const category = categories.get(id);
  if (!category) return refused('not-found', 'That category is not there.');
  const plan = deletionPlan(data, id);
  if (seen !== undefined && seen !== plan.seen) {
    return refused('changed-elsewhere', 'What uses this category changed while you were choosing. Look again.');
  }
  if (to && (to === id || categories.get(to)?.kind !== category.kind)) {
    return refused('bad-category', 'Choose another category of the same kind.');
  }
  if (!to && uses(data, id, live).rules.some(r => r.template.chargeCategoryId === id && r.template.chargeCents > 0)) {
    return refused('needs-category', 'A repeating transfer has a charge in this category. Choose a category for it.');
  }
  if (!to && plan.multi) {
    return refused('needs-category', `${plan.multi} split ${plan.multi === 1 ? 'uses' : 'use'} this as one part. `
      + 'Choose a category for it: a part cannot be left with none.');
  }
  // Added into a category that counts in another reading, amounts would start or stop counting there.
  if (to && amounts === 'add' && (plan.budgets || plan.covers) && categories.get(to).onlyIn !== category.onlyIn) {
    return refused('other-reading', 'These two count in different budget readings (Gross or Take-home), so their amounts '
      + 'cannot be added together. Throw the amounts away, or choose another category.');
  }
  const found = uses(data, id, live);
  let next = data;
  for (const child of found.children) {
    const moved = moveCategory(next, { id: child.id, parentId: childrenTo }, now);
    if (!moved.ok) return moved;
    if (childrenTo === id) return refused('invalid', 'Choose another place for its subcategories.');
    next = moved.data;
  }
  const entries = new Set(found.entries.map(r => r.id));
  next = { ...next, entries: next.entries.map(record => {
    if (!entries.has(record.id)) return record;
    const changes = {};
    if (splitsOn(record.splits, id)) changes.splits = pointed(record.splits, id, to);
    if (record.chargeCategoryId === id) changes.chargeCategoryId = to;
    return keeping(record, changes, now);
  }) };
  for (const rule of found.rules) {
    const template = structuredClone(rule.template);
    if (splitsOn(template.splits, id)) template.splits = pointed(template.splits, id, to);
    if (template.chargeCategoryId === id) template.chargeCategoryId = to;
    next = replace(next, 'recurringRules', editRecord(rule, { template }, spec('recurringRules'), now));
  }
  for (const alias of found.aliases) {
    next = replace(next, 'aliases', editRecord(alias, { categoryId: to || undefined }, spec('aliases'), now));
  }
  for (const paycheck of found.paychecks) {
    const lines = paycheck.lines.map(({ categoryId, ...line }) => {
      const at = categoryId === id ? to : categoryId;
      return at ? { ...line, categoryId: at } : line;
    });
    next = replace(next, 'paychecks', editRecord(paycheck, { lines }, spec('paychecks'), now));
  }
  next = moveBudgets(next, found, id, to, amounts, now);
  next = drop(next, 'categories', id, now);
  for (const name of ['entries', 'recurringRules', 'paychecks']) {
    const broken = next[name].find(r => spec(name).validate(r).length
      && !spec(name).validate(data[name].find(one => one.id === r.id)).length);
    if (broken) {
      return refused('needs-category', `A transfer or repeating item cannot be left with no category: ${
        spec(name).validate(broken).join('; ')}. Choose a category.`);
    }
  }
  if (liveIds(next, manifest).get('categories').has(id)) {
    return refused('in-use', 'Something still uses this category, so it was not deleted.');
  }
  return { ok: true, data: next, id };
}

// ---------------------------------------------------------------- merging and splitting

// {ids, keepId, name, seen}: the others' entries, amounts, covers, repeating items, payee groups and paychecks go to
// `keepId`, as their deletion with it chosen would, and it takes `name`. `seen` is `mergeSeen` of what was shown.
export const mergeSeen = (data, ids) => canonical([...ids].sort().map(id => [id, deletionPlan(data, id).seen]));

export function mergeCategories(data, { ids, keepId, name, seen }, now) {
  const all = new Map(liveOf(data, 'categories', liveIds(data, manifest)).map(c => [c.id, c]));
  const merged = new Set(ids);
  if (merged.size < 2 || !merged.has(keepId) || ids.some(id => !all.has(id))) {
    return refused('not-found', 'Choose two or more categories and the one to keep.');
  }
  if (new Set(ids.map(id => all.get(id).kind)).size > 1) {
    return refused('bad-category', 'Spending and income categories cannot be merged.');
  }
  if (seen !== undefined && seen !== mergeSeen(data, ids)) {
    return refused('changed-elsewhere', 'What uses these categories changed while you were choosing. Look again.');
  }
  // How far down each is, and whether the one kept is under one that goes.
  const above = id => {
    const found = [];
    for (let one = all.get(all.get(id).parentId); one && !found.includes(one); one = all.get(one.parentId)) found.push(one);
    return found;
  };
  let next = data;
  const over = above(keepId);
  const highest = over.findLastIndex(c => merged.has(c.id));
  if (highest >= 0) {
    const moved = moveCategory(next, { id: keepId, parentId: over[highest].parentId ?? '' }, now);
    if (!moved.ok) return moved;
    next = moved.data;
  }
  const depth = new Map(ids.map(id => [id, above(id).length]));
  for (const id of ids.filter(one => one !== keepId).sort((a, b) => depth.get(b) - depth.get(a))) {
    const gone = deleteCategory(next, { id, to: keepId, childrenTo: keepId, amounts: 'add' }, now);
    if (!gone.ok) {
      return gone.code === 'duplicate-name'
        ? refused(gone.code, `${gone.message} Both have a subcategory of that name: merge those two first.`) : gone;
    }
    next = gone.data;
  }
  if (name !== undefined && name.trim() !== all.get(keepId).name) {
    const renamed = editCategory(next, { id: keepId, name }, now);
    if (!renamed.ok) return renamed;
    next = renamed.data;
  }
  return { ok: true, data: next, id: keepId };
}

const uses1 = (record, id) => splitsOn(record.splits, id) || record.chargeCategoryId === id;
const budgetRecords = (data, id) => {
  const live = liveIds(data, manifest);
  return [...liveOf(data, 'annualBudgets', live).filter(r => ANNUAL.exec(r.id)?.[2] === id),
    ...liveOf(data, 'budgetMonths', live).filter(r => MONTHLY.exec(r.id)?.[2] === id)];
};

// What a split was chosen from: the entries to move and both lines' amounts.
export function splitSeen(data, { sourceId, targetId, entryIds }) {
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const amounts = id => (id ? budgetRecords(data, id).map(r => [r.id, r.annualCents ?? r.budgetedCents]).sort() : []);
  return canonical([entryIds.map(id => [id, byId.get(id)?.splits ?? null, byId.get(id)?.chargeCategoryId ?? '',
    byId.get(id)?.deletedAt ?? '']), amounts(sourceId), amounts(targetId)]);
}

// Moves what was typed from one line's amounts to the other's: {year, cents} of a yearly amount, {month, cents} of a
// month's own. The two together keep the total they had in every month.
function moveTyped(data, sourceId, targetId, budgets, now) {
  let next = data;
  const there = (name, key) => next[name].find(r => r.id === key && selfLive(r, spec(name)));
  const share = (record, i) => (record ? splitAnnualCents(record.annualCents, record.remainderMonth ?? 1)[i] : 0);
  for (const year of new Set(budgets.map(b => b.year ?? b.month.slice(0, 4)))) {
    const from = there('annualBudgets', annualBudgetId(year, sourceId));
    const into = there('annualBudgets', annualBudgetId(year, targetId));
    const yearly = budgets.find(b => b.year === year)?.cents ?? 0;
    if (!Number.isSafeInteger(yearly) || yearly < 0 || yearly > (from?.annualCents ?? 0)) {
      return refused('invalid', `The ${year} yearly amount has not that much to move.`);
    }
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const was = months.map((month, i) => {
      const a = there('budgetMonths', budgetMonthId(month, sourceId));
      const b = there('budgetMonths', budgetMonthId(month, targetId));
      const typed = budgets.find(one => one.month === month)?.cents ?? 0;
      return { month, a: a?.budgetedCents, typed, b: b?.budgetedCents ?? share(into, i), es: a?.budgetedCents ?? share(from, i) };
    });
    const bad = was.find(m => !Number.isSafeInteger(m.typed) || m.typed < 0 || m.typed > (m.a ?? 0));
    if (bad) return refused('invalid', `${bad.month} has not that much of its own to move.`);
    if (yearly) {
      const fields = { annualCents: from.annualCents - yearly, remainderMonth: from.remainderMonth ?? 1 };
      next = write(next, 'annualBudgets', from.id, fields, null, now);
      const added = { annualCents: (into?.annualCents ?? 0) + yearly, remainderMonth: (into ?? from).remainderMonth ?? 1 };
      next = write(next, 'annualBudgets', annualBudgetId(year, targetId), added,
        () => makeAnnualBudget({ year, categoryId: targetId, ...added }, now), now);
    }
    was.forEach(({ month, a, b, es, typed }, i) => {
      if (typed) next = write(next, 'budgetMonths', budgetMonthId(month, sourceId), { budgetedCents: a - typed }, null, now);
      const wanted = b + (a !== undefined ? typed
        : es - share(there('annualBudgets', annualBudgetId(year, sourceId)), i));
      const stands = there('budgetMonths', budgetMonthId(month, targetId))?.budgetedCents
        ?? share(there('annualBudgets', annualBudgetId(year, targetId)), i);
      if (wanted !== stands) {
        next = write(next, 'budgetMonths', budgetMonthId(month, targetId), { budgetedCents: wanted },
          () => makeBudgetMonth({ month, categoryId: targetId, budgetedCents: wanted }, now), now);
      }
    });
  }
  return { ok: true, data: next };
}

// {sourceId, targetId | create: {name, parentId}, entryIds, budgets, follow, seen}. Only the parts of the chosen
// entries that are in `sourceId` move. With `follow`, later imports of those payees go to the new one; without, they
// are held where they go now if moving these would change that.
export function splitCategory(data, { sourceId, targetId, create, entryIds, budgets = [], follow, seen }, now) {
  const live = liveIds(data, manifest);
  const source = liveOf(data, 'categories', live).find(c => c.id === sourceId);
  if (!source) return refused('not-found', 'That category is not there.');
  if (seen !== undefined && seen !== splitSeen(data, { sourceId, targetId, entryIds })) {
    return refused('changed-elsewhere', 'The entries or amounts changed while you were looking. Look again.');
  }
  let next = data;
  let to = targetId;
  if (create) {
    const added = addCategory(next, { name: create.name, parentId: create.parentId ?? '', kind: source.kind }, now);
    if (!added.ok) return added;
    [next, to] = [added.data, added.id];
  }
  const target = next.categories.find(c => c.id === to);
  if (!target || to === sourceId || target.kind !== source.kind) {
    return refused('bad-category', 'Choose another category of the same kind.');
  }
  if (budgets.some(b => b.cents) && (create ? source.onlyIn : target.onlyIn !== source.onlyIn)) {
    return refused('other-reading', 'These two count in different budget readings, so amounts cannot move between them.');
  }
  const chosen = new Set(entryIds);
  const moving = liveOf(next, 'entries', liveIds(next, manifest)).filter(r => chosen.has(r.id) && uses1(r, sourceId));
  if (!moving.length && !budgets.some(b => b.cents)) return refused('nothing', 'Tick entries or type an amount to move.');
  const ids = new Set(moving.map(r => r.id));
  const changed = { ...next, entries: next.entries.map(record => {
    if (!ids.has(record.id)) return record;
    const changes = {};
    if (splitsOn(record.splits, sourceId)) changes.splits = pointed(record.splits, sourceId, to);
    if (record.chargeCategoryId === sourceId) changes.chargeCategoryId = to;
    return keeping(record, changes, now);
  }) };
  const moved = moveTyped(changed, sourceId, to, budgets.filter(b => b.cents !== 0), now);
  if (!moved.ok) return moved;
  let result = moved.data;
  const before = latestSplits(data);
  const after = latestSplits(result);
  let pinned = 0;
  // Payees whose latest entry is in several categories: what is filled in for them changes and cannot be held.
  const shifting = [];
  const name = namer(result);
  const payees = new Map(moving.filter(r => r.payee?.trim()).map(r => [name(r.payee), r.payee]));
  for (const [said, text] of payees) {
    const was = before(text);
    const now_ = after(text);
    if (!follow && was.length > 1 && canonical(was) !== canonical(now_)) shifting.push(said);
    const pin = follow ? to
      : was.length === 1 && was[0].categoryId === sourceId && now_[0]?.categoryId !== sourceId ? sourceId : null;
    if (pin === sourceId) pinned += 1;
    if (pin) result = named(result, { texts: [text], rules: [], wholeNames: [], name: said, categoryId: pin }, now);
  }
  return { ok: true, data: result, id: to, moved: moving.length, pinned, shifting };
}

// The records that differ between two states of the data, to be put back by `revertChange`.
export const changeOf = (before, after) => Object.keys(manifest.collections).flatMap(name => {
  const old = new Map((before[name] ?? []).map(r => [r.id, r]));
  return (after[name] ?? []).filter(r => old.get(r.id) !== r && canonical(old.get(r.id) ?? null) !== canonical(r))
    .map(r => ({ name, before: old.get(r.id), after: r }));
});

const TIMES = /^(id|createdAt|deletedAt|updatedAt)$|UpdatedAt$/;

// The command, with what it changed in the data it ran on, for `revertChange`.
export const recorded = command => (data, input, now) => {
  const result = command(data, input, now);
  return result.ok ? { ...result, change: changeOf(data, result.data) } : result;
};

// Undoes one merge or split, while everything it wrote is still as it left it.
export function revertChange(data, { change }, now) {
  const held = new Map();
  for (const { name, after } of change) {
    if (!held.has(name)) held.set(name, new Map(data[name].map(r => [r.id, r])));
    if (canonical(held.get(name).get(after.id) ?? null) !== canonical(after)) {
      return refused('changed-elsewhere', 'Something it changed has changed since, so it was not undone.');
    }
  }
  for (const { name, before, after } of change) {
    // What was not there, or was deleted and brought back, is deleted again.
    if (!before || !selfLive(before, spec(name))) {
      if (selfLive(after, spec(name))) held.get(name).set(after.id, deleteRecord(after, spec(name), now));
    }
    else {
      const fields = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter(key => !TIMES.test(key) && canonical(before[key] ?? null) !== canonical(after[key] ?? null))
        .map(key => [key, before[key]]));
      held.get(name).set(after.id, after.deletedAt !== before.deletedAt ? putRecord(after, fields, spec(name), now)
        : name === 'entries' ? keeping(after, fields, now) : editRecord(after, fields, spec(name), now));
    }
  }
  return { ok: true, data: { ...data, ...Object.fromEntries([...held].map(([name, records]) =>
    [name, data[name].map(r => records.get(r.id))])) } };
}

// ---------------------------------------------------------------- Undo

// A deletion is one change over many records, so its unsaved lines are undone together. `lines` are those of
// unsaved.js, whose `together` and `seen` are widened here.
export function linkCategoryDeletes(lines, data, saved) {
  const deleted = lines.filter(l => l.collection === 'categories' && l.kind === 'deleted');
  linkMovedAmounts(lines, data, saved);
  if (!deleted.length) return;
  const budgetKey = line => (ANNUAL.exec(line.id ?? '') ?? MONTHLY.exec(line.id ?? ''));
  for (const line of deleted) {
    // Categories deleted at one moment, as a merge does, are undone together, with what else was written to them.
    const ids = new Set(deleted.filter(one => one.now.deletedAt === line.now.deletedAt).map(one => one.id));
    const named = ({ collection, was, id }) => {
      if (collection === 'categories' && ids.size > 1) return true;
      if (!was) return false;
      if (collection === 'categories') return ids.has(id) || ids.has(was.parentId);
      if (collection === 'entries') return [...ids].some(one => splitsOn(was.splits, one) || was.chargeCategoryId === one);
      if (collection === 'recurringRules') {
        return [...ids].some(one => splitsOn(was.template?.splits, one) || was.template?.chargeCategoryId === one);
      }
      if (collection === 'paychecks') return [...ids].some(one => inLines(was, one));
      if (collection === 'budgetCovers') return ids.has(was.fromCategoryId) || ids.has(was.toCategoryId);
      return collection === 'aliases' && ids.has(was.categoryId);
    };
    // By year: a yearly amount may have been added into another line's month.
    const years = new Set(lines.map(budgetKey).filter(found => ids.has(found?.[2])).map(found => found[1].slice(0, 4)));
    // Only what was written with the deletion: a change made before it keeps its own Undo.
    const at = line.now.deletedAt;
    const written = one => one.kind !== 'file' && [one.now?.updatedAt, one.now?.deletedAt].includes(at);
    const family = new Set(lines.filter(one => one === line || (written(one) && (named(one)
      || (['annualBudgets', 'budgetMonths'].includes(one.collection) && years.has(budgetKey(one)?.[1].slice(0, 4)))))));
    // With whatever each is undone with already.
    const byKey = new Map(lines.map(one => [one.key, one]));
    for (const one of family) for (const key of one.together ?? []) family.add(byKey.get(key));
    const members = [...family].sort((a, b) => compare(a.key, b.key));
    const together = members.map(one => one.key);
    // Each line's own `seen` may cover more than its records, as a paycheck's covers the deposits it links.
    const seen = canonical([members.map(one => [one.key, one.kind, one.now ?? null, one.was ?? null]),
      [...new Set(members.map(one => one.seen))]]);
    for (const one of members) Object.assign(one, { together, seen });
  }
}

// Amounts moved from one line to another at one moment are undone together: half of it would change the total.
function linkMovedAmounts(lines, data, saved) {
  if (!saved) return;
  const moments = new Map();
  for (const line of lines) {
    if (!['annualBudgets', 'budgetMonths'].includes(line.collection) || !line.now) continue;
    const at = line.now.deletedAt ?? line.now.updatedAt;
    moments.set(at, [...moments.get(at) ?? [], line]);
  }
  // What the categories have together in each month of the years touched: a move leaves it as it was.
  const totals = (state, ids, years) => {
    const found = (name, key) => (state[name] ?? []).find(r => r.id === key && selfLive(r, spec(name)));
    return canonical(years.map(year => Array.from({ length: 12 }, (_, i) => ids.reduce((sum, id) => {
      const own = found('budgetMonths', budgetMonthId(`${year}-${String(i + 1).padStart(2, '0')}`, id));
      const annual = own ? null : found('annualBudgets', annualBudgetId(year, id));
      return sum + (own?.budgetedCents
        ?? (annual ? splitAnnualCents(annual.annualCents, annual.remainderMonth ?? 1)[i] : 0));
    }, 0))));
  };
  for (const family of moments.values()) {
    const of = l => (ANNUAL.exec(l.id) ?? MONTHLY.exec(l.id))[2];
    const ids = [...new Set(family.map(of))];
    const years = [...new Set(family.map(l => (ANNUAL.exec(l.id) ?? MONTHLY.exec(l.id))[1].slice(0, 4)))];
    if (ids.length < 2 || totals(data, ids, years) !== totals(saved, ids, years)) continue;
    family.sort((a, b) => compare(a.key, b.key));
    const together = family.map(l => l.key);
    const seen = canonical(family.map(l => [l.key, l.kind, l.now ?? null, l.was ?? null]));
    for (const l of family) Object.assign(l, { together, seen });
  }
}

// Name, archived and place in one change. `parentId` undefined leaves the place alone.
export function changeCategory(data, { id, parentId, ...changes }, now) {
  const rename = so => (Object.keys(changes).length ? editCategory(so, { id, ...changes }, now) : { ok: true, data: so, id });
  const place = so => (parentId === undefined ? { ok: true, data: so, id } : moveCategory(so, { id, parentId }, now));
  let first = place(data);
  if (first.ok) return rename(first.data);
  // The new name may be what makes room for it there.
  if (!['duplicate-name', 'repeats-parent'].includes(first.code) || changes.name === undefined) return first;
  first = rename(data);
  return first.ok ? place(first.data) : first;
}
