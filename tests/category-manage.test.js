// Moving and deleting budget lines. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { merge, effectiveMark, liveIds, setMark } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as C from '../app/js/categorymanage.js';
import * as P from '../app/js/payeegroups.js';
import * as PC from '../app/js/paycheckcommands.js';
import * as W from '../app/js/savewording.js';
import { budgetView } from '../app/js/budget.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const spec = S.manifest.collections.entries;

function register() {
  let data = S.createRegister({ fileId: 'f1' });
  const ids = {};
  const run = (command, input) => {
    const result = command(data, input, now());
    assert.ok(result.ok, `${result.code} ${result.message}`);
    data = result.data;
    return result;
  };
  ids.account = run(R.addAccount, { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' }).id;
  ids.old = run(R.addCategory, { name: 'Flying' }).id;
  ids.child = run(R.addCategory, { name: 'Fuel', parentId: ids.old }).id;
  ids.to = run(R.addCategory, { name: 'Other' }).id;
  ids.pay = run(R.addCategory, { name: 'Pay', kind: 'income' }).id;
  ids.entry = run(R.addEntry, { accountId: ids.account, date: '2026-03-01', amountCents: -900, categoryId: ids.old }).id;
  ids.split = run(R.addEntry, { accountId: ids.account, date: '2026-03-02', amountCents: -300,
    splits: [{ categoryId: ids.old, amountCents: -100 }, { categoryId: ids.to, amountCents: -200 }] }).id;
  data = { ...data, entries: data.entries.map(e => (e.id === ids.entry ? setMark(e, spec, 'status', 'reconciled', now()) : e)) };
  run(R.setYearBudget, { year: 2026, categoryId: ids.old, cents: 1200 });
  run(R.setMonthBudget, { month: '2026-03', categoryId: ids.old, cents: 500 });
  run(R.setMonthBudget, { month: '2026-03', categoryId: ids.to, cents: 70 });
  run(P.saveGroup, { texts: ['RadioCo'], categoryId: ids.old });
  return { ids, run, get data() { return data; }, set data(next) { data = next; } };
}
const live = (data, name, id) => liveIds(data, S.manifest).get(name).has(id);
const entryOf = (data, id) => data.entries.find(e => e.id === id);
const march = (data, id) => budgetView(data, '2026-03', { showArchived: true }).expense.rows.find(r => r.id === id);

test('the plan counts what uses a line', () => {
  const { data, ids } = register();
  const plan = C.deletionPlan(data, ids.old);
  assert.deepEqual([plan.entries, plan.reconciled, plan.children, plan.budgets, plan.multi, plan.groups], [2, 1, 1, 2, 1, 1]);
});

test('deleting a line moves everything, keeps the reconciled mark and adds the amounts', () => {
  const r = register();
  r.run(C.deleteCategory, { id: r.ids.old, to: r.ids.to, childrenTo: '', amounts: 'add' });
  assert.equal(live(r.data, 'categories', r.ids.old), false);
  assert.deepEqual(entryOf(r.data, r.ids.entry).splits, [{ categoryId: r.ids.to, amountCents: -900, memo: '' }]);
  assert.equal(effectiveMark(entryOf(r.data, r.ids.entry), spec, 'status'), 'reconciled');
  assert.equal(entryOf(r.data, r.ids.split).splits.length, 2);
  assert.equal(r.data.categories.find(c => c.id === r.ids.child).parentId, undefined);
  assert.equal(march(r.data, r.ids.to).line.budgetedCents, 570);
  assert.equal(budgetView(r.data, '2026-04').expense.rows.find(x => x.id === r.ids.to).line.budgetedCents, 100);
  assert.equal(r.data.aliases[0].categoryId, r.ids.to);
});

test('amounts can be dropped, and covers that would be with itself go', () => {
  const r = register();
  r.run(R.addEntry, { accountId: r.ids.account, date: '2026-03-03', amountCents: -90, categoryId: r.ids.child });
  const view = budgetView(r.data, '2026-03');
  const short = -view.expense.rows.find(x => x.id === r.ids.child).line.remainingCents;
  r.run(R.setMonthBudget, { month: '2026-03', categoryId: r.ids.to, cents: 5000 });
  r.run(R.coverOverspend, { month: '2026-03', targetId: r.ids.child, sourceId: r.ids.to, cents: short, shortfallCents: short });
  r.run(C.deleteCategory, { id: r.ids.child, to: r.ids.to, childrenTo: '', amounts: 'drop' });
  assert.equal(liveIds(r.data, S.manifest).get('budgetCovers').size, 0);
  assert.equal(march(r.data, r.ids.to).line.budgetedCents, 5000);
});

test('uncategorised is allowed for whole entries but not one part of a split', () => {
  const r = register();
  const refused = C.deleteCategory(r.data, { id: r.ids.old, to: '', childrenTo: '' }, now());
  assert.equal(refused.code, 'needs-category');
  r.run(C.deleteCategory, { id: r.ids.child, to: '', childrenTo: '' });
  assert.equal(live(r.data, 'categories', r.ids.child), false);
});

test('a line with only whole entries can go to uncategorised', () => {
  const r = register();
  const solo = r.run(R.addCategory, { name: 'Solo' }).id;
  const id = r.run(R.addEntry, { accountId: r.ids.account, date: '2026-03-04', amountCents: -10, categoryId: solo }).id;
  r.run(C.deleteCategory, { id: solo, to: '' });
  assert.deepEqual(entryOf(r.data, id).splits, []);
});

test('a destination must be there and of the same kind', () => {
  const r = register();
  for (const to of [r.ids.pay, r.ids.old, 'nothing']) {
    assert.equal(C.deleteCategory(r.data, { id: r.ids.old, to, childrenTo: '' }, now()).ok, false);
  }
});

test('one Undo takes a whole deletion back', () => {
  const r = register();
  const saved = r.data;
  r.run(C.deleteCategory, { id: r.ids.old, to: r.ids.to, childrenTo: '', amounts: 'add' });
  const line = changeLines(r.data, saved).find(l => l.collection === 'categories' && l.id === r.ids.old);
  const undone = undoLine(r.data, saved, line);
  assert.ok(undone.ok, undone.message);
  assert.deepEqual(changeLines(undone.data, saved), []);
});

test('an entry another device put in a deleted line brings the line back, with nothing lost', () => {
  const r = register();
  const base = r.data;
  const other = R.addEntry(base, { accountId: r.ids.account, date: '2026-03-09', amountCents: -5, categoryId: r.ids.old }, now());
  r.run(C.deleteCategory, { id: r.ids.old, to: r.ids.to, childrenTo: '', amounts: 'add' });
  const merged = merge(r.data, other.data, S.manifest, { now: now() });
  assert.ok(live(merged.result, 'categories', r.ids.old));
  assert.ok(live(merged.result, 'entries', other.id));
});

test('a line can be moved under another and back to the top, without loops or twins', () => {
  const r = register();
  r.run(C.moveCategory, { id: r.ids.to, parentId: r.ids.old });
  assert.equal(r.data.categories.find(c => c.id === r.ids.to).parentId, r.ids.old);
  r.run(C.moveCategory, { id: r.ids.to, parentId: '' });
  assert.equal('parentId' in r.data.categories.find(c => c.id === r.ids.to), false);
  assert.equal(C.moveCategory(r.data, { id: r.ids.old, parentId: r.ids.child }, now()).ok, false);
  assert.equal(C.moveCategory(r.data, { id: r.ids.old, parentId: r.ids.pay }, now()).ok, false);
  r.run(R.addCategory, { name: 'Fuel' });
  assert.equal(C.moveCategory(r.data, { id: r.ids.child, parentId: '' }, now()).code, 'duplicate-name');
});

test('one Undo takes back amounts added to a line that had only a month of its own', () => {
  const r = register();
  const a = r.run(R.addCategory, { name: 'Yearly' }).id;
  const b = r.run(R.addCategory, { name: 'Monthly' }).id;
  r.run(R.setYearBudget, { year: 2026, categoryId: a, cents: 1200 });
  r.run(R.setMonthBudget, { month: '2026-05', categoryId: b, cents: 70 });
  const saved = r.data;
  r.run(C.deleteCategory, { id: a, to: b, amounts: 'add' });
  const line = changeLines(r.data, saved).find(l => l.collection === 'categories' && l.id === a);
  const undone = undoLine(r.data, saved, line);
  assert.ok(undone.ok, undone.message);
  assert.deepEqual(changeLines(undone.data, saved), []);
});

test('a repeating transfer with a charge cannot be left with no category for it', () => {
  const r = register();
  const fees = r.run(R.addCategory, { name: 'Fees' }).id;
  const savings = r.run(R.addAccount, { name: 'Example Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2025-01-01' }).id;
  r.data = { ...r.data, recurringRules: [S.makeRecurringRule({ frequency: 'monthly', interval: 1, anchorDate: '2026-04-01',
    nextDueDate: '2026-04-01', template: { type: 'transfer', fromAccountId: r.ids.account, toAccountId: savings,
      amountCents: 100, chargeCents: 5, chargeCategoryId: fees } }, now())] };
  assert.equal(C.deleteCategory(r.data, { id: fees, to: '' }, now()).code, 'needs-category');
});

// ---------------------------------------------------------------- paychecks and the two readings

const line = (kind, amountCents, categoryId) => ({ kind, label: kind, amountCents, ...(categoryId && { categoryId }) });
function withPaycheck() {
  const r = register();
  r.ids.tax = r.run(R.addCategory, { name: 'Federal tax', onlyIn: 'gross' }).id;
  r.ids.paycheck = r.run(PC.savePaycheck, {
    date: '2026-03-13', employer: 'Example Co',
    lines: [line('earning', 1000, r.ids.pay), line('tax', 200, r.ids.tax)],
    deposits: [{ accountId: r.ids.account, part: 'deposit', amountCents: 800 }],
  }).id;
  return r;
}
const paycheckOf = r => r.data.paychecks.find(p => p.id === r.ids.paycheck);
const usedBy = data => data.paychecks.flatMap(p => p.lines.map(l => l.categoryId));

test('paycheck lines are counted, and moved with the category', () => {
  const r = withPaycheck();
  assert.equal(C.deletionPlan(r.data, r.ids.tax).paychecks, 1);
  r.run(C.deleteCategory, { id: r.ids.tax, to: r.ids.to, childrenTo: '' });
  assert.equal(live(r.data, 'categories', r.ids.tax), false);
  assert.deepEqual(usedBy(r.data), [r.ids.pay, r.ids.to]);
});

test('with no new category a paycheck line is left with none', () => {
  const r = withPaycheck();
  r.run(C.deleteCategory, { id: r.ids.tax, to: '', childrenTo: '' });
  assert.equal(live(r.data, 'categories', r.ids.tax), false);
  assert.ok(!('categoryId' in paycheckOf(r).lines[1]));
  assert.deepEqual(S.manifest.collections.paychecks.validate(paycheckOf(r)), []);
});

test('every record that can refer to a category is handled by a deletion', () => {
  const handled = ['entries', 'categories', 'annualBudgets', 'budgetMonths', 'budgetCovers', 'recurringRules', 'paychecks'];
  assert.deepEqual(S.manifest.references.filter(one => one.to === 'categories').map(one => one.from).sort(),
    handled.sort());
});

test('amounts are not added into a category counted in another reading', () => {
  const r = withPaycheck();
  r.run(R.setMonthBudget, { month: '2026-03', categoryId: r.ids.tax, cents: 200 });
  const input = { id: r.ids.tax, to: r.ids.to, childrenTo: '' };
  const result = C.deleteCategory(r.data, { ...input, amounts: 'add' }, now());
  assert.equal(result.code, 'other-reading');
  r.run(C.deleteCategory, { ...input, amounts: 'drop' });
  assert.equal(march(r.data, r.ids.to).line.budgetedCents, 70);
});

test('a deletion that moved paycheck lines is undone with the paycheck, whichever line is chosen', () => {
  const r = withPaycheck();
  const saved = r.data;
  r.run(C.deleteCategory, { id: r.ids.tax, to: r.ids.to, childrenTo: '' });
  for (const collection of ['categories', 'paychecks']) {
    const lines = changeLines(r.data, saved);
    const chosen = lines.find(l => l.collection === collection && [r.ids.tax, r.ids.paycheck].includes(l.id));
    assert.equal(chosen.together.length, 2, collection);
    const question = W.undoQuestion({ lines, data: r.data, saved }, chosen);
    assert.match(question[0], /category/i);
    assert.doesNotMatch(question.join(' '), /deposits it added/);
    const undone = undoLine(r.data, saved, chosen);
    assert.ok(undone.ok, undone.message);
    assert.ok(live(undone.data, 'categories', r.ids.tax), collection);
    assert.deepEqual(usedBy(undone.data), [r.ids.pay, r.ids.tax]);
    assert.equal(changeLines(undone.data, saved).length, 0);
  }
});

test('an unsaved paycheck’s deposit link is still put back after a category deletion', () => {
  const r = withPaycheck();
  r.run(R.addEntry, { accountId: r.ids.account, date: '2026-03-13', amountCents: 50 });
  const saved = r.data;
  const extra = r.data.entries.at(-1).id;
  r.run(PC.savePaycheck, {
    id: r.ids.paycheck, shown: PC.paycheckShown(r.data, r.ids.paycheck), date: '2026-03-13', employer: 'Example Co',
    lines: paycheckOf(r).lines, unallocatedCents: -50,
    deposits: [...r.data.entries.filter(e => e.paycheckId === r.ids.paycheck).map(e => ({ entryId: e.id })),
      { entryId: extra }],
  });
  r.run(C.deleteCategory, { id: r.ids.tax, to: r.ids.to, childrenTo: '' });
  const lines = changeLines(r.data, saved);
  const chosen = lines.find(l => l.collection === 'categories' && l.id === r.ids.tax);
  const undone = undoLine(r.data, saved, chosen);
  assert.ok(undone.ok, undone.message);
  assert.equal(entryOf(undone.data, extra).paycheckId, undefined);
});

test('a paycheck edited elsewhere brings a deleted category back, and says so', () => {
  const r = withPaycheck();
  const base = r.data;
  r.run(C.deleteCategory, { id: r.ids.tax, to: r.ids.to, childrenTo: '' });
  const here = r.data;
  r.data = base;
  r.run(PC.savePaycheck, {
    id: r.ids.paycheck, shown: PC.paycheckShown(base, r.ids.paycheck), date: '2026-03-13', employer: 'Example Co',
    memo: 'later', lines: paycheckOf(r).lines,
    deposits: base.entries.filter(e => e.paycheckId === r.ids.paycheck).map(e => ({ entryId: e.id })),
  });
  const { result: data, report } = merge(here, r.data, S.manifest);
  assert.ok(live(data, 'categories', r.ids.tax));
  assert.ok(report.warnings.some(w => w.type === 'referencedDeleted' && w.id === r.ids.tax));
});

test('a payee group’s category is said in words', () => {
  const r = register();
  const saved = r.data;
  r.run(P.saveGroup, { texts: ['RadioCo'], categoryId: r.ids.to });
  const lines = changeLines(r.data, saved);
  const chosen = lines.find(l => l.collection === 'aliases');
  const text = W.undoQuestion({ lines, data: r.data, saved }, chosen).join(' ');
  assert.ok(!text.includes(r.ids.to) && !text.includes(r.ids.old), text);
  assert.match(text, /category Other → Flying/);
});

test('moving a line across readings changes no budget, total or row in Take-home', () => {
  const r = register();
  const grossOnly = r.run(R.addCategory, { name: 'Taxes held', onlyIn: 'gross' }).id;
  const ordinary = r.run(R.addCategory, { name: 'Ordinary', parentId: r.ids.to }).id;
  const held = r.run(R.addCategory, { name: 'State tax', onlyIn: 'gross', parentId: r.ids.to }).id;
  for (const [id, cents] of [[ordinary, 300], [held, 400]]) {
    r.run(R.setMonthBudget, { month: '2026-03', categoryId: id, cents });
  }
  r.run(R.addEntry, { accountId: r.ids.account, date: '2026-03-05', amountCents: -25, categoryId: ordinary });
  const view = data => budgetView(data, '2026-03', { showArchived: true }).expense;
  const rowOf = (data, id) => view(data).rows.find(x => x.id === id);
  const before = view(r.data);
  // The Gross-only child adds nothing to its ordinary parent's Take-home total.
  assert.equal(rowOf(r.data, r.ids.to).total.budgetedCents, 70 + 300);
  const kept = data => {
    assert.equal(rowOf(data, ordinary).line.budgetedCents, 300);
    assert.equal(rowOf(data, ordinary).line.spentCents, 25);
    assert.deepEqual(view(data).totals, before.totals);
  };
  r.run(C.moveCategory, { id: ordinary, parentId: grossOnly });
  kept(r.data);
  assert.equal(rowOf(r.data, ordinary).parentId, grossOnly);
  r.run(C.moveCategory, { id: ordinary, parentId: r.ids.to });
  r.run(C.deleteCategory, { id: r.ids.to, to: r.ids.old, childrenTo: grossOnly, amounts: 'drop' });
  assert.equal(rowOf(r.data, ordinary).line.budgetedCents, 300);
});
