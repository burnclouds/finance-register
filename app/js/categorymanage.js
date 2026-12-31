// Moving and deleting budget lines. Everything that refers to a deleted category is pointed elsewhere in the same
// change, since a live reference would bring it back. Commands are (data, input, now), run by `run` of register.js.
// Pure.

import { deleteRecord, editRecord, effectiveMark, liveIds, putRecord, setMark } from '../kit/merge.js';
import { canonical, compare } from '../kit/records.js';
import { splitAnnualCents } from './money.js';
import { editCategory } from './register.js';
import { liveAliases } from './payeenames.js';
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

// ---------------------------------------------------------------- Undo

// A deletion is one change over many records, so its unsaved lines are undone together. `lines` are those of
// unsaved.js, whose `together` and `seen` are widened here.
export function linkCategoryDeletes(lines) {
  const deleted = lines.filter(l => l.collection === 'categories' && l.kind === 'deleted');
  if (!deleted.length) return;
  const budgetKey = line => (ANNUAL.exec(line.id ?? '') ?? MONTHLY.exec(line.id ?? ''));
  for (const line of deleted) {
    const { id } = line;
    const named = ({ collection, was }) => {
      if (!was) return false;
      if (collection === 'categories') return was.parentId === id;
      if (collection === 'entries') return splitsOn(was.splits, id) || was.chargeCategoryId === id;
      if (collection === 'recurringRules') return splitsOn(was.template?.splits, id) || was.template?.chargeCategoryId === id;
      if (collection === 'paychecks') return inLines(was, id);
      if (collection === 'budgetCovers') return was.fromCategoryId === id || was.toCategoryId === id;
      return collection === 'aliases' && was.categoryId === id;
    };
    // By year: a yearly amount may have been added into another line's month.
    const years = new Set(lines.map(budgetKey).filter(found => found?.[2] === id).map(found => found[1].slice(0, 4)));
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
