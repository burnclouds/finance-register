// Repeating entries: patterns, commands and two-device merges. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { deleteRecord, editRecord, liveIds, merge } from '../app/kit/merge.js';
import { parse } from '../app/kit/envelopes.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as E from '../app/js/recurring.js';
import * as C from '../app/js/recurringcommands.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { lookup, recordText } from '../app/js/savewording.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

const pattern = more => ({
  frequency: 'monthlyDate', interval: 1, days: [1], anchorDate: '2026-01-01', weekend: 'keep',
  endRule: { type: 'never' }, ...more,
});
const dates = (more, until) => E.occurrences(pattern(more), until).map(one => one.date);

// ---------------------------------------------------------------- patterns

test('weekly: several weekdays, every N weeks, from the first date', () => {
  // 2026-01-07 is a Wednesday.
  const p = { frequency: 'weekly', weekdays: [2, 4], anchorDate: '2026-01-07' };
  assert.deepEqual(dates(p, '2026-01-22'), ['2026-01-08', '2026-01-13', '2026-01-15', '2026-01-20', '2026-01-22']);
  assert.deepEqual(dates({ ...p, interval: 2 }, '2026-02-05'), ['2026-01-08', '2026-01-20', '2026-01-22', '2026-02-03', '2026-02-05']);
});

test('monthly by date: several days, last day, short months and leap years, one item for one day', () => {
  assert.deepEqual(dates({ days: [15, 'last'] }, '2026-03-20'),
    ['2026-01-15', '2026-01-31', '2026-02-15', '2026-02-28', '2026-03-15']);
  assert.deepEqual(dates({ days: [31], anchorDate: '2028-01-01' }, '2028-04-30'),
    ['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30']);
  assert.deepEqual(dates({ days: [30, 31, 'last'], anchorDate: '2026-02-01' }, '2026-02-28'), ['2026-02-28']);
  assert.deepEqual(dates({ interval: 3 }, '2026-12-31'), ['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01']);
});

test('monthly by weekday: first, third, fourth and last', () => {
  const p = { frequency: 'monthlyWeekday', weekdays: [3], nths: [1, 3] };
  assert.deepEqual(dates(p, '2026-02-28'), ['2026-01-07', '2026-01-21', '2026-02-04', '2026-02-18']);
  assert.deepEqual(dates({ ...p, nths: ['last'] }, '2026-04-30'), ['2026-01-28', '2026-02-25', '2026-03-25', '2026-04-29']);
  assert.deepEqual(dates({ ...p, nths: [4, 'last'] }, '2026-01-31'), ['2026-01-28']);
});

test('yearly: month and day pairs, 29 February, every N years; every N days', () => {
  const p = { frequency: 'yearly', dates: [{ month: 2, day: 29 }, { month: 7, day: 4 }], anchorDate: '2027-01-01' };
  assert.deepEqual(dates(p, '2028-12-31'), ['2027-02-28', '2027-07-04', '2028-02-29', '2028-07-04']);
  assert.deepEqual(dates({ ...p, interval: 2 }, '2029-12-31'), ['2027-02-28', '2027-07-04', '2029-02-28', '2029-07-04']);
  assert.deepEqual(dates({ frequency: 'days', interval: 10, anchorDate: '2026-02-25' }, '2026-03-20'),
    ['2026-02-25', '2026-03-07', '2026-03-17']);
});

test('weekend shifts across month and year ends keep the scheduled date as the name', () => {
  // 2027-12-31 is a Friday, 2028-01-01 a Saturday; 2026-05-31 a Sunday.
  const first = E.occurrences(pattern({ anchorDate: '2028-01-01', weekend: 'before' }), '2028-01-01');
  assert.deepEqual(first, [{ key: '2028-01-01', keys: ['2028-01-01'], date: '2027-12-31' }]);
  const last = E.occurrences(pattern({ anchorDate: '2026-05-01', days: ['last'], weekend: 'after' }), '2026-05-31');
  assert.deepEqual(last, [{ key: '2026-05-31', keys: ['2026-05-31'], date: '2026-06-01' }]);
  // Saturday and Sunday both moved to one Monday are one item.
  const both = E.occurrences(pattern({ frequency: 'weekly', weekdays: [6, 0], anchorDate: '2026-01-10', weekend: 'after' }),
    '2026-01-11');
  assert.deepEqual(both, [{ key: '2026-01-10', keys: ['2026-01-10', '2026-01-11'], date: '2026-01-12' }]);
  const sunSat = E.occurrences(pattern({ frequency: 'weekly', weekdays: [0, 1], anchorDate: '2026-01-11', weekend: 'after' }),
    '2026-01-12');
  assert.deepEqual(sunSat, [{ key: '2026-01-11', keys: ['2026-01-11', '2026-01-12'], date: '2026-01-12' }]);
});

test('chosen months and each end rule', () => {
  assert.deepEqual(dates({ months: [4, 10] }, '2027-04-30'), ['2026-04-01', '2026-10-01', '2027-04-01']);
  assert.deepEqual(dates({ endRule: { type: 'date', date: '2026-03-01' } }, '2026-12-31'),
    ['2026-01-01', '2026-02-01', '2026-03-01']);
  assert.deepEqual(dates({ endRule: { type: 'count', count: 2 } }, '2026-12-31'), ['2026-01-01', '2026-02-01']);
  assert.deepEqual(dates({ endRule: { type: 'count', count: 5 }, from: '2026-06-01', used: 3 }, '2026-12-31'),
    ['2026-06-01', '2026-07-01']);
});

test('a pattern that cannot be read gives no dates', () => {
  assert.deepEqual(dates({ frequency: 'fortnightly' }, '2027-01-01'), []);
  assert.deepEqual(dates({ endRule: undefined }, '2027-01-01'), []);
  assert.ok(E.patternProblem(undefined));
});

test('a template with one account twice, a negative transfer or too large a charge is refused', () => {
  const t = { type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amountCents: 100 };
  assert.equal(E.templateProblem(t), '');
  assert.ok(E.templateProblem({ ...t, toAccountId: 'a' }));
  assert.ok(E.templateProblem({ ...t, amountCents: -100 }));
  assert.ok(E.templateProblem({ ...t, chargeCents: 101, chargeCategoryId: 'c' }));
  assert.equal(E.templateProblem({ type: 'entry', accountId: 'a', amountCents: -100 }), '');
});

// ---------------------------------------------------------------- commands

const TODAY = '2026-03-10';

async function setup() {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const data = async () => (await store.load()).data;
  const run = (command, input) => R.run(store, command, input, now());
  const ok = async (command, input) => {
    const result = await run(command, input);
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const checking = (await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 100000, openingDate: '2025-01-01' })).id;
  const savings = (await ok(R.addAccount,
    { name: 'Example Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  const rent = (await ok(R.addCategory, { name: 'Invented Rent' })).id;
  const power = (await ok(R.addCategory, { name: 'Invented Power' })).id;
  const template = {
    type: 'entry', accountId: checking, payee: 'Invented Landlord', memo: '', amountCents: -5000,
    splits: [{ categoryId: rent, amountCents: -5000, memo: '' }],
  };
  const add = async (more = {}) => (await ok(C.saveRule, {
    template: { ...template, ...more.template }, pattern: pattern(more.pattern), today: TODAY,
  })).id;
  const rule = async id => (await data()).recurringRules.find(r => r.id === id);
  const at = async (id, key, more = {}) => ({
    ruleId: id, key, date: key, shown: C.ruleToken(await rule(id)), today: TODAY, ...more,
  });
  const balance = async () => S.accountBalanceCents(await data(), checking);
  return { store, data, run, ok, checking, savings, rent, power, template, add, rule, at, balance };
}

const keys = items => items.map(one => one.key);

test('nothing posts by itself; due and upcoming; accept and skip', async () => {
  const s = await setup();
  const id = await s.add();
  let found = E.queue(await s.data(), TODAY);
  assert.deepEqual(keys(found.due), ['2026-01-01', '2026-02-01', '2026-03-01']);
  assert.deepEqual(keys(found.upcoming), ['2026-04-01']);
  assert.equal(await s.balance(), 100000);
  await s.ok(C.acceptItem, await s.at(id, '2026-01-01', { date: '2026-01-02', amountCents: -5100 }));
  await s.ok(C.skipItem, await s.at(id, '2026-02-01'));
  assert.equal(await s.balance(), 94900);
  const entry = (await s.data()).entries.find(r => r.id === `rec:${id}:2026-01-01`);
  assert.deepEqual([entry.date, entry.splits[0].amountCents], ['2026-01-02', -5100]);
  found = E.queue(await s.data(), TODAY);
  assert.deepEqual(keys(found.due), ['2026-03-01']);
  assert.deepEqual(keys(found.skipped), ['2026-02-01']);
  assert.equal((await s.run(C.acceptItem, await s.at(id, '2026-01-01'))).code, 'changed-elsewhere');
  assert.equal((await s.run(C.skipItem, await s.at(id, '2026-01-01'))).code, 'changed-elsewhere');
});

test('a skipped or deleted time can be brought back, keeping what it held', async () => {
  const s = await setup();
  const id = await s.add();
  await s.ok(C.skipItem, await s.at(id, '2026-01-01'));
  await s.ok(C.acceptItem, await s.at(id, '2026-01-01', { bringBack: true }));
  assert.equal(await s.balance(), 95000);
  await s.ok(C.acceptItem, await s.at(id, '2026-02-01', { amountCents: -6000 }));
  await s.ok(R.deleteEntry, { id: `rec:${id}:2026-02-01` });
  assert.deepEqual(keys(E.queue(await s.data(), TODAY).skipped), ['2026-02-01']);
  await s.ok(C.acceptItem, await s.at(id, '2026-02-01', { bringBack: true }));
  assert.equal(await s.balance(), 89000);
});

test('a converted entry is not offered again', async () => {
  const s = await setup();
  const id = await s.add();
  await s.ok(C.acceptItem, await s.at(id, '2026-01-01'));
  const input = { id: `rec:${id}:2026-01-01`, otherAccountId: s.savings };
  const asked = await s.run(R.toTransfer, input);
  await s.ok(R.toTransfer, { ...input, confirm: asked.confirm });
  const found = E.queue(await s.data(), TODAY);
  assert.deepEqual(keys(found.skipped), []);
  assert.deepEqual(keys(found.due), ['2026-02-01', '2026-03-01']);
});

test('a transfer with a charge; several splits must be typed again with a new amount', async () => {
  const s = await setup();
  const transfer = await s.add({ template: {
    type: 'transfer', fromAccountId: s.checking, toAccountId: s.savings, amountCents: 2000, chargeCents: 100,
    chargeCategoryId: s.rent, accountId: undefined, splits: undefined,
  } });
  await s.ok(C.acceptItem, await s.at(transfer, '2026-01-01', { amountCents: 2500, chargeCents: 50 }));
  assert.equal(await s.balance(), 97500);
  assert.equal(S.accountBalanceCents(await s.data(), s.savings), 2450);
  const split = await s.add({ template: { splits: [
    { categoryId: s.rent, amountCents: -4000, memo: '' }, { categoryId: s.power, amountCents: -1000, memo: '' },
  ] } });
  assert.equal((await s.run(C.acceptItem, await s.at(split, '2026-01-01', { amountCents: -5500 }))).code, 'invalid');
  await s.ok(C.acceptItem, await s.at(split, '2026-01-01', { amountCents: -5500, splits: [
    { categoryId: s.rent, amountCents: -4000, memo: '' }, { categoryId: s.power, amountCents: -1500, memo: '' },
  ] }));
  assert.equal(await s.balance(), 92000);
});

test('a closed account or a missing or archived category is said, and only skip works', async () => {
  const s = await setup();
  const id = await s.add();
  await s.ok(R.editCategory, { id: s.rent, archived: true });
  assert.match(E.queue(await s.data(), TODAY).due[0].problem, /archived/);
  assert.equal((await s.run(C.acceptItem, await s.at(id, '2026-01-01'))).code, 'unavailable');
  const data = structuredClone(await s.data());
  data.categories = data.categories.filter(c => c.id !== s.rent);
  assert.match(E.queue(data, TODAY).due[0].problem, /gone/);
  await s.ok(R.closeAccount, { id: s.checking, closedDate: TODAY, override: true, balanceCents: 100000 });
  assert.match(E.queue(await s.data(), TODAY).due[0].problem, /closed/);
  assert.equal((await s.run(C.acceptItem, await s.at(id, '2026-01-01'))).code, 'unavailable');
  await s.ok(C.skipItem, await s.at(id, '2026-01-01'));
});

test('changing the schedule waits for what is due and never brings back a past time', async () => {
  const s = await setup();
  const id = await s.add({ pattern: { endRule: { type: 'count', count: 6 } } });
  const change = async (more, over = {}) => s.run(C.saveRule, {
    id, template: s.template, today: TODAY, shown: C.ruleToken(await s.rule(id)),
    pattern: pattern({ endRule: { type: 'count', count: 6 }, ...more }), ...over,
  });
  assert.equal((await change({ days: [5] })).code, 'overdue');
  for (const key of ['2026-01-01', '2026-02-01', '2026-03-01']) await s.ok(C.skipItem, await s.at(id, key));
  await s.ok(C.acceptItem, await s.at(id, '2026-04-01'));
  assert.equal((await change({ days: [5], from: '2026-03-20' })).code, 'past');
  assert.ok((await change({ days: [5] })).ok);
  const rule = await s.rule(id);
  assert.deepEqual([rule.pattern.from, rule.pattern.used], ['2026-04-02', 4]);
  assert.deepEqual(keys(E.queue(await s.data(), '2026-05-10').due), ['2026-04-05', '2026-05-05']);
  assert.deepEqual(keys(E.queue(await s.data(), '2027-01-01').due), ['2026-04-05', '2026-05-05']);
  // A change of template alone leaves the schedule as it is.
  const before = rule.scheduleUpdatedAt;
  await s.ok(C.saveRule, { id, template: { ...s.template, payee: 'Invented Agent' }, pattern: pattern({
    days: [5], endRule: { type: 'count', count: 6 },
  }), today: TODAY, shown: C.ruleToken(rule) });
  assert.equal((await s.rule(id)).scheduleUpdatedAt, before);
});

test('a stale window is refused, and removing a rule keeps its entries', async () => {
  const s = await setup();
  const id = await s.add();
  const stale = await s.at(id, '2026-02-01');
  await s.ok(C.acceptItem, await s.at(id, '2026-01-01'));
  await s.ok(C.saveRule, { id, template: { ...s.template, payee: 'Invented Agent' }, pattern: pattern(), today: TODAY,
    shown: stale.shown });
  assert.equal((await s.run(C.acceptItem, stale)).code, 'changed-elsewhere');
  await s.ok(C.removeRule, { id });
  const data = await s.data();
  assert.deepEqual(E.queue(data, TODAY), { due: [], upcoming: [], skipped: [], answered: [] });
  assert.equal(await s.balance(), 95000);
});

test('Undo of an accept makes it due again', async () => {
  const s = await setup();
  const id = await s.add();
  const saved = await s.data();
  await s.ok(C.acceptItem, await s.at(id, '2026-01-01'));
  const line = changeLines(await s.data(), saved).find(l => l.collection === 'entries');
  const undone = undoLine(await s.data(), saved, line);
  assert.ok(undone.ok);
  const found = E.queue(undone.data, TODAY);
  assert.deepEqual([keys(found.due)[0], found.skipped], ['2026-01-01', []]);
});

// ---------------------------------------------------------------- two devices

async function devices() {
  const a = await setup();
  const id = await a.add();
  const b = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await b.create(structuredClone(await a.data()))).ok);
  const bRun = async (command, input) => {
    const result = await R.run(b, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
  };
  const both = async () => {
    const [x, y] = [await a.data(), (await b.load()).data];
    const one = merge(x, y, S.manifest, { now: now() }).result;
    const two = merge(y, x, S.manifest, { now: now() }).result;
    assert.deepEqual(one, two);
    return one;
  };
  return { a, id, b, bRun, both };
}
const under = (data, id, key) => data.entries.filter(r => r.id === `rec:${id}:${key}`);
const isLive = (data, id) => liveIds(data, S.manifest).get('entries').has(id);

test('two devices: an accept beats a later skip, with the amount typed', async () => {
  const { a, id, bRun, both } = await devices();
  await a.ok(C.acceptItem, await a.at(id, '2026-01-01', { amountCents: -5100 }));
  await bRun(C.skipItem, await a.at(id, '2026-01-01'));
  const data = await both();
  assert.equal(under(data, id, '2026-01-01').length, 1);
  assert.ok(isLive(data, `rec:${id}:2026-01-01`));
  assert.equal(under(data, id, '2026-01-01')[0].amountCents, -5100);
});

test('two devices: both accept, both skip, and different times: one each, none lost', async () => {
  const { a, id, bRun, both } = await devices();
  await a.ok(C.acceptItem, await a.at(id, '2026-01-01'));
  await bRun(C.acceptItem, await a.at(id, '2026-01-01', { amountCents: -5200 }));
  await a.ok(C.skipItem, await a.at(id, '2026-02-01'));
  await bRun(C.skipItem, { ruleId: id, key: '2026-02-01', shown: C.ruleToken(await a.rule(id)), today: TODAY });
  await bRun(C.acceptItem, { ...await a.at(id, '2026-03-01') });
  const data = await both();
  assert.equal(data.entries.length, 3);
  assert.equal(under(data, id, '2026-01-01')[0].amountCents, -5200);
  assert.ok(!isLive(data, `rec:${id}:2026-02-01`));
  assert.ok(isLive(data, `rec:${id}:2026-03-01`));
  assert.deepEqual(keys(E.queue(data, TODAY).due), []);
});

test('two devices: a template edit and a schedule edit are both kept', async () => {
  const { a, id, bRun, both } = await devices();
  for (const key of ['2026-01-01', '2026-02-01', '2026-03-01']) {
    await a.ok(C.skipItem, await a.at(id, key));
    await bRun(C.skipItem, await a.at(id, key));
  }
  const shown = C.ruleToken(await a.rule(id));
  await bRun(C.saveRule, { id, template: a.template, pattern: pattern({ days: [5] }), today: TODAY, shown });
  await a.ok(C.saveRule, { id, template: { ...a.template, payee: 'Invented Agent' }, pattern: pattern(), today: TODAY, shown });
  const [rule] = (await both()).recurringRules;
  assert.equal(rule.template.payee, 'Invented Agent');
  assert.deepEqual(rule.pattern.days, [5]);
});

test('a file with a rule written before schedules opens, merges and saves unchanged', async () => {
  const s = await setup();
  const old = await s.data();
  const at = '2026-01-01T00:00:00.000Z';
  old.recurringRules = [{
    id: 'old-rule', createdAt: at, updatedAt: at, frequency: 'monthly', interval: 1, anchorDate: '2026-01-01',
    nextDueDate: '2026-02-01', active: true, template: { type: 'entry', accountId: s.checking, amountCents: -100 },
  }];
  const read = parse(JSON.stringify(old), S.manifest);
  assert.ok(read.ok, JSON.stringify(read));
  const merged = merge(read.data, structuredClone(read.data), S.manifest, { now: now() }).result;
  assert.deepEqual(merged.recurringRules, old.recurringRules);
  const found = E.queue(merged, TODAY);
  assert.deepEqual(found.due, []);
  assert.match(E.ruleProblem(merged, merged.recurringRules[0]), /not one this app reads/);
});

test('wording for rules and skips has no raw data', async () => {
  const s = await setup();
  const id = await s.add();
  await s.ok(C.skipItem, await s.at(id, '2026-01-01'));
  const data = await s.data();
  const names = lookup(data);
  assert.equal(recordText('recurringRules', data.recurringRules[0], names), 'Repeating entry Invented Landlord');
  assert.match(recordText('entries', data.entries[0], names), /skipped repeat/);
});

const change = async (s, id, to) => s.run(C.saveRule, {
  id, template: s.template, today: TODAY, shown: C.ruleToken(await s.rule(id)), pattern: pattern(to.pattern),
  confirm: to.confirm,
});

test('a finished rule given more times gets only the new ones; an end date can become a count', async () => {
  for (const endRule of [{ type: 'count', count: 3 }, { type: 'date', date: '2026-03-01' }]) {
    const s = await setup();
    const id = await s.add({ pattern: { endRule } });
    for (const key of ['2026-01-01', '2026-02-01', '2026-03-01']) await s.ok(C.skipItem, await s.at(id, key));
    assert.ok((await change(s, id, { pattern: { endRule: { type: 'count', count: 6 } } })).ok);
    assert.equal((await s.rule(id)).pattern.used, 3);
    assert.deepEqual(keys(E.queue(await s.data(), '2027-01-01').due), ['2026-04-01', '2026-05-01', '2026-06-01']);
  }
});

test('a later start names what it drops and waits for a yes; dropped ones are not counted', async () => {
  const s = await setup();
  const id = await s.add({ pattern: { endRule: { type: 'count', count: 6 } } });
  for (const key of ['2026-01-01', '2026-02-01', '2026-03-01']) await s.ok(C.skipItem, await s.at(id, key));
  const to = { days: [5], from: '2026-06-01', endRule: { type: 'count', count: 6 } };
  const asked = await change(s, id, { pattern: to });
  assert.equal(asked.code, 'needs-confirmation');
  assert.deepEqual(asked.dates, ['2026-04-01', '2026-05-01']);
  assert.equal((await s.rule(id)).pattern.from, undefined);
  assert.ok((await change(s, id, { pattern: to, confirm: asked.confirm })).ok);
  assert.equal((await s.rule(id)).pattern.used, 3);
  // A later first date is a gap too.
  const t = await setup();
  const other = await t.add({ pattern: { anchorDate: '2026-03-11' } });
  assert.equal((await change(t, other, { pattern: { anchorDate: '2026-06-01' } })).code, 'needs-confirmation');
});

test('dates a weekend rule made one item are not offered again by a new schedule', async () => {
  const s = await setup();
  const weekly = { frequency: 'weekly', weekdays: [6, 0], anchorDate: '2026-03-14', weekend: 'after' };
  const id = await s.add({ pattern: weekly });
  await s.ok(C.acceptItem, await s.at(id, '2026-03-14', { today: TODAY }));
  assert.ok((await change(s, id, { pattern: { ...weekly, weekdays: [0, 6, 3] } })).ok);
  assert.equal((await s.rule(id)).pattern.from, '2026-03-16');
});

// ---------------------------------------------------------------- entries already there

const typed = async (s, more = {}) => (await s.ok(R.addEntry, {
  accountId: s.checking, date: '2026-01-04', amountCents: -5200, payee: 'invented  landlord', ...more,
})).id;
const due = (data, today = TODAY) => E.queue(data, today).due;
const answerInput = async (s, id, key, entryId) => ({ ...await s.at(id, key), entryId });

test('an entry already there is offered once, and nothing is decided until the user says', async () => {
  const s = await setup();
  const id = await s.add();
  const entry = await typed(s);
  await typed(s, { payee: 'Someone Else' });
  await typed(s, { amountCents: 5000 });
  await typed(s, { accountId: s.savings });
  await typed(s, { date: '2026-01-20' });
  const found = due(await s.data());
  assert.deepEqual(found.map(one => one.match?.id), [entry, undefined, undefined]);
  // A stale window cannot add beside it unseen.
  assert.equal((await s.run(C.acceptItem, await s.at(id, '2026-01-01'))).code, 'may-be-there');
  const count = (await s.data()).entries.length;
  await s.ok(C.answerItem, await answerInput(s, id, '2026-01-01', entry));
  const data = await s.data();
  assert.equal(data.entries.length, count);
  assert.deepEqual(keys(due(data)), ['2026-02-01', '2026-03-01']);
  assert.deepEqual([E.queue(data, TODAY).answered[0].key, E.queue(data, TODAY).skipped.length], ['2026-01-01', 0]);
  assert.deepEqual(S.doubleCounted(data), []);
  // One entry is one time only.
  assert.equal((await s.run(C.answerItem, await answerInput(s, id, '2026-02-01', entry))).ok, false);
  await s.ok(C.releaseItem, { entryId: entry, occurrence: `rec:${id}:2026-01-01` });
  assert.equal(due(await s.data())[0].match.id, entry);
});

test('accept anyway adds a second entry; a deleted or converted entry is followed; a bring back is warned', async () => {
  const s = await setup();
  const id = await s.add();
  const entry = await typed(s);
  await s.ok(C.acceptItem, await s.at(id, '2026-01-01', { anyway: entry }));
  assert.equal((await s.data()).entries.length, 2);

  const other = await typed(s, { date: '2026-02-02' });
  await s.ok(C.answerItem, await answerInput(s, id, '2026-02-01', other));
  const asked = await s.run(R.toTransfer, { id: other, otherAccountId: s.savings });
  await s.ok(R.toTransfer, { id: other, otherAccountId: s.savings, confirm: asked.confirm });
  assert.deepEqual(keys(due(await s.data())), ['2026-03-01']);
  await s.ok(R.deleteEntry, { id: `conv:${other}` });
  assert.deepEqual(keys(due(await s.data())), ['2026-02-01', '2026-03-01']);

  await s.ok(C.skipItem, await s.at(id, '2026-03-01'));
  const march = await typed(s, { date: '2026-03-02' });
  assert.equal(E.queue(await s.data(), TODAY).skipped[0].match.id, march);
  const back = await s.at(id, '2026-03-01', { bringBack: true });
  assert.equal((await s.run(C.acceptItem, back)).code, 'may-be-there');
});

test('a weekly rule does not take last week’s payment, an alias does count, and each gets its own', async () => {
  const s = await setup();
  const weekly = { frequency: 'weekly', weekdays: [1], anchorDate: '2026-03-02' };
  const id = await s.add({ pattern: weekly });
  await s.ok(C.acceptItem, await s.at(id, '2026-03-02'));
  await typed(s, { date: '2026-03-02' });
  assert.equal(due(await s.data()).find(one => one.key === '2026-03-09').match, undefined);
  const data = structuredClone(await s.data());
  const late = S.makeEntry({ accountId: s.checking, date: '2026-03-11', amountCents: -1, payee: 'INV LL 42' }, now());
  data.entries.push(late);
  data.aliases = [S.makeAlias({ name: 'INV LL 42', sameAs: 'Invented Landlord' }, now())];
  assert.equal(due(data).find(one => one.key === '2026-03-09').match.id, late.id);
});

test('a schedule change does not bring back a time an entry was said to be', async () => {
  const s = await setup();
  const id = await s.add();
  for (const key of ['2026-01-01', '2026-02-01', '2026-03-01']) await s.ok(C.skipItem, await s.at(id, key));
  const early = await typed(s, { date: '2026-03-30' });
  await s.ok(C.answerItem, await answerInput(s, id, '2026-04-01', early));
  assert.ok((await change(s, id, { pattern: { days: [5] } })).ok);
  assert.equal((await s.rule(id)).pattern.from, '2026-04-02');
});

test('Undo of saying so makes it wait again', async () => {
  const s = await setup();
  const id = await s.add();
  const entry = await typed(s);
  const saved = await s.data();
  await s.ok(C.answerItem, await answerInput(s, id, '2026-01-01', entry));
  const [line] = changeLines(await s.data(), saved);
  const undone = undoLine(await s.data(), saved, line);
  assert.ok(undone.ok, undone.message);
  assert.equal(due(undone.data)[0].match.id, entry);
});

test('two devices: the answer travels; beside an accept it is said; beside a skip or a delete it holds', async () => {
  const { a, id, b, bRun, both } = await devices();
  const entry = (await a.ok(R.addEntry,
    { accountId: a.checking, date: '2026-01-04', amountCents: -5200, payee: 'Invented Landlord' })).id;
  const feb = (await a.ok(R.addEntry,
    { accountId: a.checking, date: '2026-02-04', amountCents: -5200, payee: 'Invented Landlord' })).id;
  const start = await a.data();
  await a.ok(C.answerItem, await answerInput(a, id, '2026-01-01', entry));
  let data = await both();
  assert.deepEqual(keys(due(data)), ['2026-02-01', '2026-03-01']);

  await a.ok(C.answerItem, await answerInput(a, id, '2026-02-01', feb));
  await bRun(C.skipItem, await a.at(id, '2026-02-01'));
  data = await both();
  assert.deepEqual([keys(due(data)), E.queue(data, TODAY).skipped.length], [['2026-03-01'], 0]);

  await bRun(C.acceptItem, await a.at(id, '2026-01-01'));
  data = await both();
  assert.deepEqual(S.doubleCounted(data), [{ oldId: `rec:${id}:2026-01-01`, newId: entry }]);
  assert.equal(E.queue(data, TODAY).answered.find(one => one.record.id === entry).twice, true);

  // Saying what a deleted entry was does not bring it back, even said after the deletion.
  const gone = structuredClone(start);
  gone.entries = gone.entries.map(r => (r.id === entry ? deleteRecord(r, S.manifest.collections.entries, now()) : r));
  const later = structuredClone(start);
  later.entries = later.entries.map(r => (r.id === entry
    ? editRecord(r, { answers: `rec:${id}:2026-01-01` }, S.manifest.collections.entries, now()) : r));
  assert.ok(!isLive(merge(gone, later, S.manifest, { now: now() }).result, entry));
});

test('two rules of one payee: the same amount has first claim, and neither is added unasked', async () => {
  for (const amount of [-999, -1099]) {
    const s = await setup();
    const small = await s.add({ template: { amountCents: -299, splits: [] } });
    const large = await s.add({ template: { amountCents: -999, splits: [] } });
    const entry = await typed(s, { date: '2026-01-02', amountCents: amount });
    const january = due(await s.data()).filter(one => one.key === '2026-01-01');
    assert.deepEqual(january.map(one => one.match?.id), [entry, entry]);
    for (const id of [small, large]) {
      assert.equal((await s.run(C.acceptItem, await s.at(id, '2026-01-01'))).code, 'may-be-there');
    }
    // Saying which it is frees the other.
    await s.ok(C.answerItem, await answerInput(s, large, '2026-01-01', entry));
    assert.equal(due(await s.data()).find(one => one.rule.id === small && one.key === '2026-01-01').match, undefined);
  }
});

test('a skipped time nearer to an entry does not take the flag from one that waits', async () => {
  const s = await setup();
  const first = await s.add();
  const second = await s.add({ pattern: { days: [6], anchorDate: '2026-01-06' } });
  await s.ok(C.skipItem, await s.at(first, '2026-01-01'));
  const entry = await typed(s, { date: '2026-01-02' });
  assert.equal(due(await s.data()).find(one => one.rule.id === second && one.key === '2026-01-06').match.id, entry);
});

test('an entry from a removed rule is offered to the rule made again, also after converting there and back', async () => {
  const s = await setup();
  const id = await s.add();
  await s.ok(C.acceptItem, await s.at(id, '2026-01-01'));
  await s.ok(C.removeRule, { id });
  const again = await s.add();
  assert.equal(due(await s.data()).find(one => one.rule.id === again).match.id, `rec:${id}:2026-01-01`);
});

test('two devices saying two entries are one time are told, in either order', async () => {
  const { a, id } = await devices();
  const one = (await a.ok(R.addEntry,
    { accountId: a.checking, date: '2026-01-02', amountCents: -5000, payee: 'Invented Landlord' })).id;
  const two = (await a.ok(R.addEntry,
    { accountId: a.checking, date: '2026-01-03', amountCents: -5000, payee: 'Invented Landlord' })).id;
  const start = await a.data();
  const said = entry => {
    const result = C.answerItem(start, { ruleId: id, key: '2026-01-01', entryId: entry, today: TODAY,
      shown: C.ruleToken(start.recurringRules[0]) }, now());
    assert.ok(result.ok, result.message);
    return result.data;
  };
  const [x, y] = [said(one), said(two)];
  for (const [base, incoming] of [[x, y], [y, x]]) {
    const data = merge(base, incoming, S.manifest, { now: now() }).result;
    assert.equal(S.doubleCounted(data).length, 1);
    assert.deepEqual(E.queue(data, TODAY).answered.map(row => row.twice), [true, true]);
  }
});

test('a payee that differs only in numbering may be the time, the one as written first', async () => {
  const s = await setup();
  await s.add({ template: {
    type: 'entry', accountId: s.checking, payee: 'NETFLIX.COM 4471029', memo: '', amountCents: -5000,
    splits: [{ categoryId: s.rent, amountCents: -5000, memo: '' }],
  } });
  const other = await typed(s, { date: '2026-01-01', payee: 'netflix.com 8812290', amountCents: -5000 });
  assert.equal(due(await s.data())[0].match.id, other);
  const exact = await typed(s, { date: '2026-01-03', payee: 'NETFLIX.COM 4471029', amountCents: -5000 });
  assert.equal(due(await s.data())[0].match.id, exact);
});

test('skip overdue verifies the list and keeps today and future dates', async () => {
  const s = await setup();
  const id = await s.add();
  const today = '2026-03-01';
  const shown = E.queue(await s.data(), today).due.filter(one => one.date < today)
    .map(one => [id, one.key, C.ruleToken(one.rule)]);
  const result = await s.ok(C.skipOverdue, { today, shown, ruleId: id });
  assert.deepEqual(keys(E.queue(await s.data(), today).due), [today]);
  assert.equal(await s.balance(), 100000);
  assert.equal((await s.run(C.skipOverdue, { today, shown })).ok, false);
  await s.ok(C.undoOverdue, result.undo);
  assert.equal(E.queue(await s.data(), today).due.length, 3);
});

test('an exact imported occurrence consumes only its own date', async () => {
  const s = await setup();
  await s.add();
  const data = await s.data();
  data.entries.push({ ...s.template, id: 'invented-import', date: '2026-02-01', imports: [{ id: 'example' }] });
  assert.deepEqual(keys(E.queue(data, TODAY).due), ['2026-01-01', '2026-03-01']);
});
