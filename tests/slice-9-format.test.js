// Slice 9 task 2: schema version 2, the upgrade, budget covers as their own records, fixed IDs and bank IDs used again.
// Invented data only. The version 1 files in fixtures/ were made by version 1 code before any of it was changed: one
// from git 4738db7, one from the tree as it stood before this task, with what that code showed for each.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parse, serialize } from '../app/kit/envelopes.js';
import { deleteRecord, liveIds, merge, effectiveMark } from '../app/kit/merge.js';
import { shapeOf } from '../app/kit/records.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import * as budget from '../app/js/budget.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { tickedShown, reconcileView } from '../app/js/reconcile.js';
import * as R from '../app/js/register.js';
import { newProblems, reviewChecks } from '../app/js/review.js';
import * as S from '../app/js/schema.js';
import { figuresOf } from './fixtures/slice-9-figures.js';

const { manifest } = S;
const { budgetView, yearReview } = budget;
const FIXTURES = ['4738db7', 'tree'];
const read = name => readFileSync(new URL(`fixtures/slice-9-v1-${name}.json`, import.meta.url), 'utf8');
const loaded = name => {
  const found = parse(read(name), manifest);
  assert.equal(found.ok, true, found.message);
  return found;
};
const figures = data => JSON.parse(JSON.stringify(figuresOf(data, { budget, schema: S, merge: { liveIds, effectiveMark } })));
const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();

// ---------------------------------------------------------------- the upgrade

for (const label of FIXTURES) {
  test(`the version 1 file from ${label} opens, and every budget, balance and mark reads as before`, () => {
    const found = loaded(label);
    assert.equal(found.upgradedFrom, 1);
    assert.equal(found.data.schemaVersion, 4);
    assert.deepEqual(found.warnings, []);
    assert.deepEqual(figures(found.data), JSON.parse(read(`${label}-expected`)).figures);
  });

  test(`${label}: two upgrades of one file are identical, and only covers and categories change`, () => {
    const text = read(label);
    const once = loaded(label).data;
    assert.equal(serialize(once), serialize(loaded(label).data));
    const was = JSON.parse(text);
    const strip = data => ({
      ...data,
      schemaVersion: undefined,
      // Empty lists of version 4.
      paychecks: data.paychecks?.length || undefined,
      notTransfers: data.notTransfers?.length || undefined,
      employers: data.employers?.length || undefined,
      yearLimits: data.yearLimits?.length || undefined,
      budgetCovers: data.budgetCovers.map(({ inAmounts, ...cover }) => cover),
      categories: data.categories.map(({ rolloverUpdatedAt, archivedUpdatedAt, ...category }) => category),
    });
    assert.deepEqual(JSON.parse(JSON.stringify(strip(once))), JSON.parse(JSON.stringify(strip(was))));
    assert.ok(once.budgetCovers.length && once.budgetCovers.every(c => c.inAmounts === true));
    assert.ok(once.categories.some(c => c.deletedAt !== undefined));
    for (const c of once.categories) {
      assert.equal(c.rolloverUpdatedAt, c.updatedAt);
      assert.equal(c.archivedUpdatedAt, c.updatedAt);
    }
  });

  test(`${label}: two version 1 copies upgraded apart merge with no conflict version 1 did not have`, () => {
    const expected = JSON.parse(read(`${label}-expected`));
    const [a, b] = [loaded(`${label}-a`).data, loaded(`${label}-b`).data];
    const first = merge(a, b, manifest, { now: t(9_000_000) });
    const had = new Set(expected.conflicts.map(c => JSON.stringify(c)));
    for (const one of first.report.conflicts) assert.ok(had.has(JSON.stringify([one.collection, one.id])), one.key);
    const choices = Object.fromEntries(first.report.conflicts.map(c => [c.key, 'base']));
    const { result } = merge(a, b, manifest, { now: t(9_000_000), choices });
    assert.deepEqual(figures(result), expected.merged);
  });

  test(`${label}: a malformed version 1 file is refused with the code it had`, () => {
    const expected = JSON.parse(read(`${label}-expected`)).refusals;
    const bad = {
      'categories is not a list': copy => { copy.categories = {}; },
      'categories is null': copy => { copy.categories = null; },
      'covers is null': copy => { copy.budgetCovers = null; },
      'covers is not a list': copy => { copy.budgetCovers = 'none'; },
      'a category is not an object': copy => { copy.categories.push(7); },
      'a category is null': copy => { copy.categories.push(null); },
      'a cover is not an object': copy => { copy.budgetCovers.push('x'); },
      'a cover is null': copy => { copy.budgetCovers.push(null); },
      'a category without a time': copy => { delete copy.categories[0].updatedAt; },
      'a category with a bad time': copy => { copy.categories[0].updatedAt = 'yesterday'; },
      'two categories with one ID': copy => { copy.categories.push(copy.categories[0]); },
      'a category without a name': copy => { delete copy.categories[0].name; },
      'a cover without an amount': copy => { delete copy.budgetCovers[0].amountCents; },
      'entries is not a list': copy => { copy.entries = 3; },
    };
    assert.deepEqual(Object.keys(bad), Object.keys(expected));
    for (const [name, change] of Object.entries(bad)) {
      const copy = JSON.parse(read(label));
      change(copy);
      assert.equal(parse(JSON.stringify(copy), manifest).code ?? 'ok', expected[name], name);
    }
  });
}

test('a version 1 file without a list of covers gains an empty one', () => {
  const copy = JSON.parse(read('tree'));
  delete copy.budgetCovers;
  const found = parse(JSON.stringify(copy), manifest);
  assert.deepEqual([found.ok, found.data.budgetCovers, found.warnings], [true, [], []]);
});

test('the schema version and the shape of the data are pinned together', () => {
  assert.deepEqual([S.SCHEMA_VERSION, shapeOf(manifest), S.KIT_VERSION], [4, '4d9b67417d01d59c', '0.8.0']);
});

// ---------------------------------------------------------------- a register

let clock = Date.UTC(2026, 2, 1);
const now = () => new Date(clock += 1000);

// A register as data, and commands on it. `fork` gives another device with the same data.
function device(data = S.createRegister({ fileId: 'file-9' })) {
  const d = { data };
  d.ok = (command, input) => {
    const result = command(d.data, input, now());
    assert.equal(result.ok, true, `${command.name}: ${result.code} ${result.message}`);
    d.data = result.data;
    return result;
  };
  d.fork = () => device(d.data);
  d.account = (name, cents = 0) => d.ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents: cents, openingDate: '2026-01-01' }).id;
  d.category = (name, more = {}) => d.ok(R.addCategory, { name, ...more }).id;
  d.spend = (accountId, categoryId, date, amountCents) => d.ok(R.addEntry,
    { accountId, date, payee: 'Sample Shop', amountCents, categoryId }).id;
  d.month = (categoryId, month, cents) => d.ok(R.setMonthBudget, { categoryId, month, cents });
  d.line = (categoryId, month) => budgetView(d.data, month, { showArchived: true }).expense.rows
    .find(r => r.id === categoryId);
  d.budgeted = (categoryId, month) => d.line(categoryId, month).line.budgetedCents;
  d.total = month => budgetView(d.data, month, { showArchived: true }).expense.totals.budgetedCents;
  d.cover = (targetId, sourceId, month, cents) => {
    const short = 0 - d.line(targetId, month).line.remainingCents;
    return d.ok(R.coverOverspend, { month, targetId, sourceId, cents: cents ?? short, shortfallCents: short });
  };
  return d;
}

const met = (a, b) => merge(a.data, b.data, manifest, { now: t(9_000_000) });
const joined = (a, b) => {
  const { result, report } = met(a, b);
  assert.deepEqual(report.conflicts, []);
  return device(result);
};

// Two sources with 500 each, and two targets overspent by 10 that have 10.
function budgetBase() {
  const d = device();
  const main = d.account('Example Checking');
  const [one, two, left, right] = ['Source One', 'Source Two', 'Target Left', 'Target Right'].map(n => d.category(n));
  d.month(one, '2026-03', 50000);
  for (const id of [left, right]) {
    d.month(id, '2026-03', 1000);
    d.spend(main, id, '2026-03-02', -2000);
  }
  return { d, main, one, two, left, right };
}

// ---------------------------------------------------------------- covers

test('a cover is one record; the month amounts stay, and what is shown is worked out', () => {
  const { d, one, left } = budgetBase();
  const months = d.data.budgetMonths;
  d.cover(left, one, '2026-03');
  assert.deepEqual(d.data.budgetMonths, months);
  assert.deepEqual(d.data.budgetCovers.map(c => [c.id, c.inAmounts, c.toUnset]),
    [[`cover:2026-03:${one}:${left}:1000:1`, undefined, undefined]]);
  assert.deepEqual([d.budgeted(one, '2026-03'), d.budgeted(left, '2026-03'), d.total('2026-03')], [49000, 2000, 52000]);
  assert.deepEqual(budget.monthAmounts(d.data, left, '2026-03'),
    { ownCents: 1000, source: 'month', coveredCents: 1000, budgetedCents: 2000 });
});

test('covers on two devices from the same source both count and the total stays', () => {
  const { d, one, left, right } = budgetBase();
  const [a, b] = [d.fork(), d.fork()];
  a.cover(left, one, '2026-03');
  b.cover(right, one, '2026-03');
  const m = joined(a, b);
  assert.deepEqual([m.budgeted(one, '2026-03'), m.budgeted(left, '2026-03'), m.budgeted(right, '2026-03'),
    m.total('2026-03')], [48000, 2000, 2000, 52000]);
});

test('covers on two devices onto the same target both count', () => {
  const { d, one, two, left } = budgetBase();
  d.month(two, '2026-03', 50000);
  const [a, b] = [d.fork(), d.fork()];
  a.cover(left, one, '2026-03', 600);
  b.cover(left, two, '2026-03', 400);
  const m = joined(a, b);
  assert.deepEqual([m.budgeted(one, '2026-03'), m.budgeted(two, '2026-03'), m.budgeted(left, '2026-03'),
    m.total('2026-03')], [49400, 49600, 2000, 102000]);
});

test('the same cover made on two devices moves the money once; twice on one device is two', () => {
  const { d, one, left } = budgetBase();
  const [a, b] = [d.fork(), d.fork()];
  a.cover(left, one, '2026-03', 500);
  b.cover(left, one, '2026-03', 500);
  const m = joined(a, b);
  assert.equal(m.data.budgetCovers.length, 1);
  assert.equal(m.budgeted(one, '2026-03'), 49500);
  m.cover(left, one, '2026-03', 500);
  assert.deepEqual(m.data.budgetCovers.map(c => c.id.slice(-2)).sort(), [':1', ':2']);
  assert.equal(m.budgeted(one, '2026-03'), 49000);
});

test('more taken than a category had shows below zero, and the review names it', () => {
  const { d, one, left, right } = budgetBase();
  d.month(one, '2026-03', 1000);
  const [a, b] = [d.fork(), d.fork()];
  a.cover(left, one, '2026-03');
  b.cover(right, one, '2026-03');
  const { result } = met(a, b);
  assert.equal(device(result).budgeted(one, '2026-03'), -1000);
  assert.deepEqual(newProblems(a.data, result).overCovered, [{ month: '2026-03', categoryId: one, cents: -1000 }]);
  assert.deepEqual(newProblems(result, result).overCovered, []);
});

test('emptying one side of a covered month leaves the cover counted and the total the sum of the amounts', () => {
  const { d, one, left } = budgetBase();
  d.cover(left, one, '2026-03');
  d.month(left, '2026-03', null);
  assert.deepEqual([d.budgeted(left, '2026-03'), d.budgeted(one, '2026-03'), d.total('2026-03')], [1000, 49000, 51000]);
  d.month(left, '2026-03', 1000);
  d.month(one, '2026-03', null);
  assert.deepEqual([d.budgeted(left, '2026-03'), d.budgeted(one, '2026-03'), d.total('2026-03')], [2000, -1000, 2000]);
});

test('Take back restores both sides, and is refused for a cover already in the amounts', () => {
  const { d, one, left } = budgetBase();
  d.cover(left, one, '2026-03');
  const [cover] = d.data.budgetCovers;
  d.ok(R.removeCover, { id: cover.id });
  assert.deepEqual([d.budgeted(one, '2026-03'), d.budgeted(left, '2026-03')], [50000, 1000]);
  assert.equal(R.removeCover(d.data, { id: cover.id }, now()).code, 'not-found');
  // Covered again: the deleted one is not brought back.
  d.cover(left, one, '2026-03');
  assert.deepEqual(d.data.budgetCovers.map(c => [c.id.slice(-1), c.deletedAt !== undefined]), [['1', true], ['2', false]]);
  const old = loaded('tree').data;
  const flagged = old.budgetCovers[0];
  assert.equal(R.removeCover(old, { id: flagged.id }, now()).code, 'in-amounts');
});

test('a category with no budget can be covered, and a line with nothing budgeted can give nothing', () => {
  const { d, main, one, two } = budgetBase();
  const bare = d.category('Bare');
  d.spend(main, bare, '2026-03-03', -700);
  d.cover(bare, one, '2026-03');
  assert.equal(d.line(bare, '2026-03').source, null);
  assert.deepEqual([d.budgeted(bare, '2026-03'), d.line(bare, '2026-03').line.remainingCents], [700, 0]);
  d.month(two, '2026-03', 800);
  d.cover(bare, two, '2026-04', undefined, d.month(two, '2026-04', 800), d.spend(main, bare, '2026-04-03', -800));
  d.month(two, '2026-04', null);
  const view = budgetView(d.data, '2026-04', { showArchived: true });
  assert.equal(budget.coverSources(view, bare).find(s => s.id === two).maxCents, 0);
});

test('carry over runs through covered months, and a yearly amount changed after a cover keeps the cover', () => {
  const d = device();
  const main = d.account('Example Checking');
  const roll = d.category('Rolls', { rollover: true });
  const other = d.category('Other');
  d.month(other, '2026-02', 10000);
  d.spend(main, roll, '2026-02-02', -300);
  d.cover(roll, other, '2026-02', 500 - 200);
  // A month that has only a cover counts: what is left of it carries.
  d.spend(main, roll, '2026-03-02', -100);
  assert.deepEqual([d.line(roll, '2026-02').line.budgetedCents, d.line(roll, '2026-03').line.carriedCents], [300, 0]);
  d.ok(R.setYearBudget, { categoryId: other, year: 2026, cents: 120000, clear: false });
  d.month(other, '2026-02', null);
  assert.equal(d.budgeted(other, '2026-02'), 9700);
  d.ok(R.setYearBudget, { categoryId: other, year: 2026, cents: 240000, clear: false });
  assert.equal(d.budgeted(other, '2026-02'), 19700);
});

test('budget fuzz: the total is the own amounts, and a year review is its twelve months', () => {
  let seed = 7;
  const random = n => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const d = device();
  const main = d.account('Example Checking');
  const ids = ['A', 'B', 'C', 'D'].map((n, i) => d.category(`Fuzz ${n}`, { rollover: i % 2 === 0 }));
  const month = () => `2026-${String(random(4) + 1).padStart(2, '0')}`;
  const pick = () => ids[random(ids.length)];
  for (let i = 0; i < 300; i += 1) {
    const [kind, categoryId, key] = [random(6), pick(), month()];
    if (kind === 0) d.month(categoryId, key, random(4) ? random(5000) : null);
    else if (kind === 1) {
      d.ok(R.setYearBudget, { categoryId, year: 2026, cents: random(3) ? random(90000) : null, clear: false });
    } else if (kind === 2) d.spend(main, categoryId, `${key}-05`, -1 - random(4000));
    else if (kind === 3 || kind === 4) {
      const line = d.line(categoryId, key).line;
      if (line.remainingCents >= 0) continue;
      const view = budgetView(d.data, key, { showArchived: true });
      const source = budget.coverSources(view, categoryId).find(one => !one.why);
      if (source) d.cover(categoryId, source.id, key, Math.min(source.maxCents, -line.remainingCents));
    } else {
      const live = liveIds(d.data, manifest).get('budgetCovers');
      if (live.size) d.ok(R.removeCover, { id: [...live][random(live.size)] });
    }
  }
  assert.ok(d.data.budgetCovers.length > 5);
  const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  for (const key of months) {
    const own = ids.reduce((sum, id) => sum + (budget.monthAmounts(d.data, id, key).ownCents ?? 0), 0);
    assert.equal(d.total(key) ?? 0, own, key);
  }
  const review = yearReview(d.data, 2026);
  for (const row of review.expense.rows) {
    const year = months.reduce((sum, key) => sum + (d.budgeted(row.id, key) ?? 0), 0);
    assert.equal(row.line.budgetedCents ?? 0, year, row.name);
  }
});

test('copying a year copies own amounts, and asks only about covers already in the amounts', () => {
  const { d, one, left } = budgetBase();
  d.cover(left, one, '2026-03');
  const rows = yearReview(d.data, 2026).expense.rows;
  const copy = id => rows.find(r => r.id === id).copy;
  assert.deepEqual([copy(left).months, copy(left).unclear], [[{ mm: '03', cents: 1000 }], []]);
  assert.deepEqual([copy(one).months, copy(one).unclear], [[{ mm: '03', cents: 50000 }], []]);
  const old = loaded('tree').data;
  const review = yearReview(old, 2026);
  const asked = review.expense.rows.flatMap(r => r.copy.unclear.map(u => [r.name, u.mm, u.standing, u.before]));
  assert.ok(asked.length);
  for (const [, , standing, before] of asked) assert.ok(before === null || (before >= 0 && before !== standing));
});

// ---------------------------------------------------------------- categories, adjustments and Done

test('a rename on one device and Carry over or Archived on the other are both kept', () => {
  const d = device();
  const [one, two] = [d.category('Old Name'), d.category('Other Name')];
  const [a, b] = [d.fork(), d.fork()];
  b.ok(R.editCategory, { id: one, rollover: true });
  b.ok(R.editCategory, { id: two, archived: true });
  a.ok(R.editCategory, { id: one, name: 'New Name' });
  a.ok(R.editCategory, { id: two, name: 'Newer Name' });
  const found = joined(a, b).data.categories;
  const of = id => found.find(c => c.id === id);
  assert.deepEqual([of(one).name, of(one).rollover, of(two).name, of(two).archived], ['New Name', true, 'Newer Name', true]);
});

function statementBase() {
  const d = device();
  const main = d.account('Example Checking', 10000);
  const paid = d.spend(main, '', '2026-02-02', -500);
  d.ok(R.setStatus, { id: paid, accountId: main, value: 'cleared' });
  return { d, main, paid };
}
const done = (d, main, statementDate, endingBalanceCents) => d.ok(R.finishReconcile,
  { accountId: main, statementDate, endingBalanceCents, ticked: tickedShown(reconcileView(d.data, main, endingBalanceCents)) });
const adjust = (d, main, statementDate, endingBalanceCents) => d.ok(R.addAdjustment, {
  accountId: main, statementDate, endingBalanceCents,
  differenceCents: reconcileView(d.data, main, endingBalanceCents).differenceCents, reason: 'Invented',
});

test('the same adjustment and the same Done on two devices make one record each, on one device two', () => {
  const { d, main } = statementBase();
  const [a, b] = [d.fork(), d.fork()];
  for (const one of [a, b]) {
    const { id } = adjust(one, main, '2026-02-28', 9400);
    assert.equal(id, `adj:${main}:2026-02-28:-100:1`);
    done(one, main, '2026-02-28', 9400);
  }
  const m = joined(a, b);
  assert.equal(m.data.entries.length, 2);
  assert.deepEqual(m.data.statementCheckpoints.map(c => c.id), [`stmt:${main}:2026-02-28:9400:1`]);
  done(m, main, '2026-02-28', 9400);
  assert.deepEqual(m.data.statementCheckpoints.map(c => c.id.slice(-1)).sort(), ['1', '2']);
  const again = d.fork();
  adjust(again, main, '2026-02-28', 9400);
  again.ok(R.deleteEntry, { id: `adj:${main}:2026-02-28:-100:1` });
  const second = adjust(again, main, '2026-02-28', 9400);
  assert.equal(second.id, `adj:${main}:2026-02-28:-100:2`);
});

test('a later mark that takes a reconciled one’s place is said, unless it undoes a synced mark', () => {
  const { d, main, paid } = statementBase();
  d.ok(R.setStatus, { id: paid, accountId: main, value: 'unreconciled' });
  const [a, b] = [d.fork(), d.fork()];
  a.ok(R.setStatus, { id: paid, accountId: main, value: 'cleared' });
  done(a, main, '2026-02-28', 9500);
  b.ok(R.setStatus, { id: paid, accountId: main, value: 'cleared' });
  const review = (base, incoming, last) => {
    const { result, report } = merge(base.data, incoming.data, manifest, { now: t(9_000_000) });
    return reviewChecks({ kind: 'merge', base: base.data, incoming: incoming.data, result, report }, last).weakenedMarks;
  };
  const found = review(b, a, null);
  assert.deepEqual(found.map(w => [w.id, w.group, w.from, w.was, w.reads]),
    [[paid, 'status', 'incoming', 'reconciled', 'cleared']]);
  assert.deepEqual(review(a, b, null).map(w => w.from), ['base']);
  // The last synced copy had it cleared only: still said.
  assert.equal(review(b, a, serialize(d.data)).length, 1);
  // Unreconciled by hand, after the mark was synced.
  const c = a.fork();
  const asked = R.setStatus(c.data, { id: paid, accountId: main, value: 'cleared' }, now());
  c.ok(R.setStatus, { id: paid, accountId: main, value: 'cleared', confirm: asked.confirm });
  assert.deepEqual(review(c, a, serialize(a.data)), []);
  assert.equal(review(c, a, serialize({ ...a.data, fileId: 'another' })).length, 1);
});

// ---------------------------------------------------------------- bank IDs

const row = (date, more = {}) => ({ line: 2, date, payee: 'Sample Cafe', memo: '', cents: -1500, ...more });
function importBase() {
  const d = device();
  const main = d.account('Example Checking');
  return { d, main };
}
const importInto = (d, main, rows, choices = {}, importId = `i-${clock}`) => {
  const plan = planImport(d.data, main, rows);
  assert.equal(plan.ok, true, plan.message);
  const result = applyImport(d.data, plan, choices, now(), { importId });
  assert.equal(result.ok, true, result.message);
  d.data = result.data;
  return { plan, result };
};
const liveEntries = data => data.entries.filter(r => liveIds(data, manifest).get('entries').has(r.id));

test('an ID the bank uses again for a later month makes two entries on two devices, with nothing to ask', () => {
  const { d, main } = importBase();
  const [a, b] = [d.fork(), d.fork()];
  importInto(a, main, [row('2026-03-02', { fitid: 'R1' })]);
  importInto(b, main, [row('2026-04-02', { fitid: 'R1' })]);
  const m = joined(a, b);
  assert.equal(liveEntries(m.data).length, 2);
  assert.deepEqual(S.duplicateBankIds(m.data), []);
  assert.deepEqual(newProblems(a.data, m.data).duplicateBankIds, []);
});

test('one device adding a reused ID is told of no duplicate', () => {
  const { d, main } = importBase();
  importInto(d, main, [row('2026-03-02', { fitid: 'R1' })]);
  const { result } = importInto(d, main, [row('2026-04-02', { fitid: 'R1' })], { 0: 'add' });
  assert.deepEqual([result.added, result.duplicateBankIds], [1, []]);
  assert.equal(liveEntries(d.data).length, 2);
});

test('a file with both months and an April-only file make two entries in all', () => {
  const { d, main } = importBase();
  const [a, b] = [d.fork(), d.fork()];
  importInto(a, main, [row('2026-03-02', { fitid: 'R1' }), row('2026-04-02', { fitid: 'R1' })], { 1: 'add' });
  importInto(b, main, [row('2026-04-02', { fitid: 'R1' })]);
  assert.equal(liveEntries(joined(a, b).data).length, 2);
});

test('one export as CSV and as OFX is one set of entries, on one device and on two', () => {
  const rows = kind => [row('2026-03-02', { [kind]: 'R1' }), row('2026-03-05', { [kind]: 'R2', cents: -700 })];
  const { d, main } = importBase();
  const [a, b] = [d.fork(), d.fork()];
  importInto(a, main, rows('txId'));
  importInto(b, main, rows('fitid'));
  const m = joined(a, b);
  assert.equal(liveEntries(m.data).length, 2);
  assert.deepEqual(S.duplicateBankIds(m.data), []);
  assert.deepEqual(planImport(a.data, main, rows('fitid')).items.map(i => i.class), ['imported', 'imported']);
});

test('the same row a day apart on two devices is two entries, named as one bank transaction', () => {
  const { d, main } = importBase();
  const [a, b] = [d.fork(), d.fork()];
  importInto(a, main, [row('2026-03-02', { txId: 'R1' })]);
  importInto(b, main, [row('2026-03-03', { fitid: 'R1' })]);
  const m = joined(a, b);
  assert.equal(liveEntries(m.data).length, 2);
  assert.deepEqual(newProblems(a.data, m.data).duplicateBankIds.map(one => [one.bankId, one.ids.length]), [['R1', 2]]);
});

test('rows of one ID, amount and date are numbered by date, and rows without a bank ID keep their record ID', () => {
  const { d, main } = importBase();
  importInto(d, main, [row('2026-03-02', { fitid: 'R1' }), row('2026-04-02', { fitid: 'R1' }),
    row('2026-04-02', { fitid: 'R1' }), row('2026-04-09')], { 1: 'add', 2: 'add' }, 'i-1');
  const ids = d.data.entries.map(r => r.id);
  assert.deepEqual(ids.slice(0, 3), [
    `imp:${JSON.stringify([main, 'bank', 'R1', -1500, '2026-03-02', 1, 1])}`,
    `imp:${JSON.stringify([main, 'bank', 'R1', -1500, '2026-04-02', 1, 1])}`,
    `imp:${JSON.stringify([main, 'bank', 'R1', -1500, '2026-04-02', 2, 1])}`,
  ]);
  assert.match(ids[3], /^imp:\["[^"]+","bank","app-row:2026-04-09:-1500:1:[0-9a-f]+",-1500,1,1\]$/);
  assert.equal(typeof d.data.entries[0].imports[0].at, 'string');
});

test('a duplicate whose entry date was corrected is still found', () => {
  const { d, main } = importBase();
  const [a, b] = [d.fork(), d.fork()];
  importInto(a, main, [row('2026-03-02', { fitid: 'R1' })]);
  importInto(b, main, [row('2026-03-03', { fitid: 'R1' })]);
  b.ok(R.editEntry, { id: b.data.entries[0].id, date: '2026-01-15' });
  assert.equal(S.duplicateBankIds(joined(a, b).data).length, 1);
});

test('a deleted March entry whose ID April uses again is added again when the bank lists it', () => {
  const { d: e, main: acc } = importBase();
  const march = e.spend(acc, '', '2026-03-02', -1500);
  e.ok(R.deleteEntry, { id: march });
  importInto(e, acc, [row('2026-04-02', { fitid: 'R1' })]);
  const late = S.attachBankId(e.data.entries.find(r => r.id === march), { fitid: 'R1', cents: -1500, accountId: acc }, now());
  const data = { ...e.data, entries: e.data.entries.map(r => (r.id === march ? late : r)) };
  assert.deepEqual(S.reimports(data).map(one => one.oldId), [march]);
  const added = { ...data, entries: [...data.entries, ...S.reimports(data).map(one => one.record)] };
  assert.deepEqual([S.reimports(added), S.duplicateBankIds(added), S.deletedBankIds(added), S.notReAdded(added)],
    [[], [], [], []]);
  // April's live entry does not speak for a deleted March one that is not listed again.
  const gone = e.fork();
  gone.ok(R.deleteEntry, { id: gone.data.entries.find(r => r.fitid === 'R1' && r.deletedAt === undefined).id });
  assert.equal(S.deletedBankIds(gone.data).length, 1);
});

test('a pair made into a transfer keeps its notes timed and in the order a merge keeps', () => {
  const d = device();
  const [a, b] = [d.account('One'), d.account('Two')];
  importInto(d, a, [row('2026-03-02')], {}, 'z-import');
  importInto(d, b, [row('2026-03-02', { cents: 1500 })], {}, 'a-import');
  const [out, into] = [d.data.entries[0].id, d.data.entries[1].id];
  const result = S.convertPairToTransfer(d.data, { outId: out, inId: into, noteId: 'pair-1' }, now());
  assert.equal(result.ok, true, result.message);
  const made = result.data.entries.find(r => r.id === result.id);
  assert.ok(made.imports.every(one => typeof one.at === 'string'));
});

test('a deleted record is not brought back by the same ID made again', () => {
  const { d, one, left } = budgetBase();
  d.cover(left, one, '2026-03', 500);
  const gone = deleteRecord(d.data.budgetCovers[0], manifest.collections.budgetCovers, now());
  d.data = { ...d.data, budgetCovers: [gone] };
  d.cover(left, one, '2026-03', 500);
  assert.equal(d.data.budgetCovers.length, 2);
});

// The store is what the app writes through: the upgraded data passes the kit's own checks on every write.
test('upgraded data can be stored, changed and merged through the store', async () => {
  const store = openStore({ manifest, backend: memoryBackend(), now });
  const data = loaded('tree').data;
  assert.equal((await store.create(data)).ok, true);
  const category = data.categories.find(c => c.deletedAt === undefined);
  const result = await R.run(store, R.editCategory, { id: category.id, name: 'Renamed' }, now());
  assert.equal(result.ok, true, result.message);
  const review = await store.previewMerge(read('tree'));
  assert.equal(review.ok, true, review.message);
  assert.equal(review.result.categories.find(c => c.id === category.id).name, 'Renamed');
});

test('version 1 data stored on the device loads with the same figures and is written as version 4', async () => {
  const backend = memoryBackend({ data: read('tree') });
  const store = openStore({ manifest, backend, now });
  const found = await store.load();
  assert.equal(found.state, 'ready');
  assert.deepEqual(figures(found.data), JSON.parse(read('tree-expected')).figures);
  const category = found.data.categories.find(c => c.deletedAt === undefined);
  const result = await R.run(store, R.editCategory, { id: category.id, name: 'Renamed' }, now());
  assert.equal(result.ok, true, result.message);
  const text = (await store.exportText()).text;
  assert.equal(JSON.parse(text).schemaVersion, 4);
  assert.deepEqual(figures(parse(text, manifest).data), JSON.parse(read('tree-expected')).figures);
});

test('a deleted cover is flagged too and stays deleted', () => {
  const copy = JSON.parse(read('tree'));
  copy.budgetCovers[0].deletedAt = '2026-06-01T00:00:00.000Z';
  const [cover] = parse(JSON.stringify(copy), manifest).data.budgetCovers;
  assert.deepEqual([cover.inAmounts, cover.deletedAt], [true, '2026-06-01T00:00:00.000Z']);
});
