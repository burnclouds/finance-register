// Slice 16 task 3: the paycheck commands, Undo of unsaved changes and the merge review. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { parse, serialize } from '../app/kit/envelopes.js';
import { editRecord, liveIds, merge, setMark } from '../app/kit/merge.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { addContribution } from '../app/js/investments.js';
import { matchWarnings } from '../app/js/limits.js';
import { paycheckFigures, paycheckProblems } from '../app/js/paychecks.js';
import * as P from '../app/js/paycheckcommands.js';
import * as R from '../app/js/register.js';
import { newProblems, reviewChecks } from '../app/js/review.js';
import * as W from '../app/js/savewording.js';
import * as S from '../app/js/schema.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { registerView, warnings } from '../app/js/view.js';

const { manifest } = S;
let clock = Date.UTC(2026, 2, 1);
const now = () => new Date(clock += 1000);
const at = () => new Date(clock += 1000).toISOString();

const account = (id, type = 'checking', more = {}) => S.makeAccount(
  { name: `Example ${id}`, type, openingBalanceCents: 0, openingDate: '2025-01-01', ...more }, at(), id,
);
const category = (id, kind = 'expense', more = {}) => S.makeCategory({ name: `Example ${id}`, kind, ...more }, at(), id);
const entry = (id, accountId, amountCents, more = {}) => S.makeEntry(
  { accountId, date: '2026-03-13', payee: 'EXAMPLE CO PAYROLL 1234', amountCents, ...more }, at(), id,
);
const register = (more = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [
    account('chk'), account('sav', 'savings'), account('hsa', 'hsa'), account('tsp', 'tsp'), account('ira', 'ira'),
    account('loan', 'loan', { openingBalanceCents: -100000 }),
  ],
  categories: [category('pay', 'income'), category('fed'), category('med'), category('other')],
  ...more,
});

const line = (kind, amountCents, more = {}) => ({ kind, label: kind, amountCents, ...more });
const LINES = [line('earning', 1000, { categoryId: 'pay', base: true }), line('tax', 200, { categoryId: 'fed' })];
const add = (accountId, amountCents, part = 'deposit', more = {}) => ({ accountId, part, amountCents, ...more });
const paycheckInput = (more = {}) => ({
  date: '2026-03-13', employer: 'Example Co', lines: LINES, deposits: [add('chk', 800)], ...more,
});

const ok = (data, command, input) => {
  const result = command(data, input, now());
  assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
  return result;
};
const no = (data, command, input, code) => {
  const before = JSON.stringify(data);
  const result = command(data, input, now());
  assert.equal(result.ok, false, `${command.name} was accepted`);
  assert.equal(result.code, code, result.message);
  assert.equal(JSON.stringify(data), before, 'the input is unchanged');
  return result;
};
const isLive = (data, name, id) => liveIds(data, manifest).get(name).has(id);
const rec = (data, name, id) => data[name].find(r => r.id === id);
const paycheck = (data, id) => rec(data, 'paychecks', id ?? data.paychecks[0].id);
const linkedTo = (data, id) => data.entries.filter(r => r.paycheckId === id && isLive(data, 'entries', r.id));
const balance = (data, accountId) => registerView(data, accountId).balanceCents;
const figures = (data, id) => paycheckFigures(data, paycheck(data, id));
// A saved, balanced paycheck with one made deposit of 800 into checking.
const saved = (more = {}, base = register()) => {
  const done = ok(base, P.savePaycheck, paycheckInput(more));
  return { data: done.data, id: done.id, dep: linkedTo(done.data, done.id).find(r => r.id.startsWith('paydep:'))?.id };
};
const resave = (data, id, more = {}) => {
  const p = paycheck(data, id);
  return {
    id, shown: P.paycheckShown(data, id), date: p.date, employer: p.employer, lines: p.lines,
    deposits: linkedTo(data, id).map(r => ({ entryId: r.id })), ...more,
  };
};
const reconciled = (data, id) => ({
  ...data,
  entries: data.entries.map(r => (r.id === id
    ? setMark(r, manifest.collections.entries, 'status', 'reconciled', now()) : r)),
});
const withBank = (data, id, bankId = 'B1') => ({
  ...data,
  entries: data.entries.map(r => (r.id === id
    ? S.attachBankId(r, { fitid: bankId, cents: r.amountCents, accountId: r.accountId }, now()) : r)),
});

// ---------------------------------------------------------------- saving

test('a paycheck is one change: its deposits move each account once, and its IDs are the same on two devices', () => {
  const { data, id, dep } = saved({ deposits: [add('chk', 600), add('sav', 100), add('loan', 100)] });
  assert.equal(id, 'pay:2026-03-13:example co:1');
  assert.equal(dep, `paydep:${id}:chk:d:600:1`);
  assert.deepEqual([balance(data, 'chk'), balance(data, 'sav'), balance(data, 'loan')], [600, 100, -99900]);
  assert.equal(figures(data, id).unallocatedCents, 0);
  assert.equal(rec(data, 'entries', dep).date, '2026-03-13');
  assert.equal(rec(data, 'entries', dep).payee, 'Example Co');
  const again = ok(data, P.savePaycheck, resave(data, id));
  assert.equal(JSON.stringify(again.data), JSON.stringify(data), 'saving as it stands writes nothing');
  assert.equal(parse(serialize(data, manifest), manifest).ok, true);
});

test('two identical new lines make two deposits', () => {
  const { data, id } = saved({ deposits: [add('chk', 400), add('chk', 400)] });
  assert.equal(linkedTo(data, id).length, 2);
  assert.equal(balance(data, 'chk'), 800);
});

test('a difference is refused with its figure, and asked again when the figure is another', () => {
  const base = register();
  const input = paycheckInput({ deposits: [add('chk', 700)] });
  assert.equal(no(base, P.savePaycheck, input, 'unbalanced').unallocatedCents, 100);
  no(base, P.savePaycheck, { ...input, unallocatedCents: 90 }, 'unbalanced');
  const done = ok(base, P.savePaycheck, { ...input, unallocatedCents: 100 });
  assert.deepEqual(paycheckProblems(done.data).off, [{ paycheckId: done.id, cents: 100 }]);
  assert.equal(no(base, P.savePaycheck, paycheckInput({ deposits: [add('chk', 900)] }), 'unbalanced').unallocatedCents, -100);
});

test('the answers to the three questions travel together', () => {
  const first = saved();
  const data = { ...first.data, entries: [...first.data.entries, entry('typed', 'sav', 500)] };
  const input = paycheckInput({ deposits: [add('sav', 500)] });
  const same = no(data, P.savePaycheck, input, 'same-paycheck');
  assert.deepEqual(same.records.map(r => r.id), [first.id]);
  const anyway = [first.id];
  const there = no(data, P.savePaycheck, { ...input, anyway }, 'may-be-there');
  assert.deepEqual(there.records.map(r => r.id), ['typed']);
  anyway.push('typed');
  no(data, P.savePaycheck, { ...input, anyway }, 'unbalanced');
  const done = ok(data, P.savePaycheck, { ...input, anyway, unallocatedCents: 300 });
  assert.equal(done.id, 'pay:2026-03-13:example co:2');
});

test('a deposit already there is asked about: within 10 days, unlinked, or a transfer into the account', () => {
  const data = register({
    entries: [
      entry('near', 'chk', 800, { date: '2026-03-23' }),
      entry('far', 'chk', 800, { date: '2026-03-24' }),
      entry('value', 'tsp', 800, { flow: 'value' }),
      S.makeTransfer({
        fromAccountId: 'sav', toAccountId: 'chk', amountCents: 850, chargeCents: 50, chargeCategoryId: 'other', date: '2026-03-14',
      }, at(), 'moved'),
    ],
  });
  const asked = no(data, P.savePaycheck, paycheckInput(), 'may-be-there');
  assert.deepEqual(asked.records.map(r => [r.id, r.type]).sort(), [['moved', 'transfer'], ['near', 'entry']]);
  // The one being linked in the same save is not asked about.
  const linked = paycheckInput({ deposits: [{ entryId: 'near' }] });
  assert.equal(balance(ok(data, P.savePaycheck, linked).data, 'chk'), balance(data, 'chk'));
});

test('what a paycheck or a deposit may not be', () => {
  const data = register({
    accounts: [...register().accounts, account('shut', 'checking', { status: 'closed', closedDate: '2026-01-01' }),
      account('btc', 'bitcoin', { openingSats: 0 })],
    entries: [entry('out', 'chk', -800), entry('in', 'chk', 800)],
  });
  const one = more => paycheckInput(more);
  no(data, P.savePaycheck, one({ lines: [line('tax', 0)] }), 'invalid');
  no(data, P.savePaycheck, one({ lines: [line('earning', 0)] }), 'invalid');
  no(data, P.savePaycheck, one({ employer: '  ' }), 'invalid');
  no(data, P.savePaycheck, one({ date: '2026-02-30' }), 'invalid');
  no(data, P.savePaycheck, one({ lines: [line('earning', 800, { categoryId: 'fed' })] }), 'bad-category');
  no(data, P.savePaycheck, one({ lines: [line('earning', 800, { categoryId: 'gone' })] }), 'missing-category');
  no(data, P.savePaycheck, one({ deposits: [add('tsp', 800)] }), 'bad-account');
  no(data, P.savePaycheck, one({ deposits: [add('chk', 800, 'employee')] }), 'bad-account');
  no(data, P.savePaycheck, one({ deposits: [add('btc', 800)] }), 'bad-account');
  no(data, P.savePaycheck, one({ deposits: [add('shut', 800)] }), 'closed');
  no(data, P.savePaycheck, one({ deposits: [add('chk', 0)] }), 'invalid');
  no(data, P.savePaycheck, one({ deposits: [{ entryId: 'out' }] }), 'bad-deposit');
  no(data, P.savePaycheck, one({ deposits: [{ entryId: 'none' }] }), 'not-found');
  no(data, P.savePaycheck, one({ deposits: [{ entryId: 'in' }, { entryId: 'in' }] }), 'invalid');
  const first = ok(data, P.savePaycheck, one({ deposits: [{ entryId: 'in' }] }));
  no(first.data, P.savePaycheck, one({ date: '2026-03-27', deposits: [{ entryId: 'in' }] }), 'in-another-paycheck');
});

test('a paycheck changed since it was opened is not written over', () => {
  const { data, id, dep } = saved();
  const input = resave(data, id, { memo: 'mine' });
  const theirs = ok(data, R.editEntry, { id: dep, amountCents: 790 }).data;
  no(theirs, P.savePaycheck, input, 'changed-elsewhere');
  no(data, P.savePaycheck, { ...input, id: 'pay:gone' }, 'not-found');
  no(data, P.deletePaycheck, { id, shown: 'old' }, 'changed-elsewhere');
});

test('a changed pay date moves the made deposits the bank has not confirmed, and no others', () => {
  const start = saved({ deposits: [add('chk', 700), add('sav', 100)] });
  const bank = linkedTo(start.data, start.id).find(r => r.accountId === 'sav').id;
  const data = withBank(start.data, bank);
  const moved = ok(data, P.savePaycheck, resave(data, start.id, { date: '2026-03-12' })).data;
  assert.equal(rec(moved, 'entries', start.dep).date, '2026-03-12');
  assert.equal(rec(moved, 'entries', bank).date, '2026-03-13');
  assert.equal(moved.paychecks[0].id, start.id, 'the ID is never read back');
});

test('only a made deposit the bank has not confirmed has its amount changed in the paycheck', () => {
  const start = saved();
  const change = data => resave(data, start.id, {
    lines: [LINES[0], line('tax', 250, { categoryId: 'fed' })],
    deposits: [{ entryId: start.dep, amountCents: 750, categoryId: 'pay' }],
  });
  const done = ok(start.data, P.savePaycheck, change(start.data)).data;
  assert.deepEqual([balance(done, 'chk'), rec(done, 'entries', start.dep).splits], [750,
    [{ categoryId: 'pay', amountCents: 750, memo: '' }]]);
  for (const confirmed of [withBank(start.data, start.dep), reconciled(start.data, start.dep),
    ok(start.data, R.setStatus, { id: start.dep, accountId: 'chk', value: 'cleared' }).data]) {
    no(confirmed, P.savePaycheck, change(confirmed), 'not-changeable');
    // The same figure is no change.
    ok(confirmed, P.savePaycheck, resave(confirmed, start.id, { deposits: [{ entryId: start.dep, amountCents: 800 }] }));
  }
  const typed = register({ entries: [entry('typed', 'chk', 800)] });
  const linked = ok(typed, P.savePaycheck, paycheckInput({ deposits: [{ entryId: 'typed' }] }));
  no(linked.data, P.savePaycheck, resave(linked.data, linked.id, { deposits: [{ entryId: 'typed', amountCents: 700 }] }),
    'not-changeable');
});

test('taking a deposit off deletes a made one and only unlinks any other, reconciled or not', () => {
  const base = register({ entries: [entry('typed', 'sav', 100)] });
  const start = saved({ deposits: [add('chk', 700), { entryId: 'typed' }] }, base);
  const off = data => ok(data, P.savePaycheck, resave(data, start.id, { deposits: [], unallocatedCents: 800 })).data;
  const plain = off(start.data);
  assert.equal(isLive(plain, 'entries', start.dep), false);
  assert.equal(rec(plain, 'entries', start.dep).paycheckId, undefined, 'so it is not reported as missing');
  assert.equal(isLive(plain, 'entries', 'typed'), true);
  assert.equal(rec(plain, 'entries', 'typed').paycheckId, undefined);
  assert.deepEqual(figures(plain, start.id).missing, []);
  for (const data of [withBank(start.data, start.dep), reconciled(start.data, start.dep)]) {
    const kept = off(data);
    assert.equal(isLive(kept, 'entries', start.dep), true);
    assert.equal(rec(kept, 'entries', start.dep).paycheckId, undefined);
    assert.equal(balance(kept, 'chk'), 700);
  }
  assert.deepEqual(P.takeOffPlan(start.data, start.id), { deleted: [start.dep], unlinked: ['typed'] });
});

test('deleting a paycheck takes all its parts together', () => {
  const base = register({ entries: [entry('typed', 'sav', 100)] });
  const start = saved({ deposits: [add('chk', 700), { entryId: 'typed' }] }, base);
  const data = reconciled(start.data, 'typed');
  const done = ok(data, P.deletePaycheck, { id: start.id, shown: P.paycheckShown(data, start.id) }).data;
  assert.equal(isLive(done, 'paychecks', start.id), false);
  assert.equal(isLive(done, 'entries', start.dep), false);
  assert.equal(rec(done, 'entries', start.dep).paycheckId, start.id);
  assert.equal(rec(done, 'entries', 'typed').paycheckId, undefined);
  assert.equal(S.manifest.collections.entries.groups.status && registerView(done, 'sav').rows[0].status, 'reconciled');
  assert.deepEqual(paycheckProblems(done), { off: [], loose: [] });
});

test('a deposit whose paycheck is gone can be taken off, and no other', () => {
  const { data, id, dep } = saved();
  no(data, P.unlinkEntry, { entryId: dep }, 'in-paycheck');
  const gone = { ...data, paychecks: [] };
  const done = ok(gone, P.unlinkEntry, { entryId: dep }).data;
  assert.equal(rec(done, 'entries', dep).paycheckId, undefined);
  assert.equal(id.startsWith('pay:'), true);
});

test('contributions and match go to a TSP account, or stay on the paycheck where there is none', () => {
  const lines = [...LINES, line('retirement', 100, { taxTreatment: 'roth' }), line('employer', 40)];
  const off = saved({ lines, deposits: [add('chk', 700)] });
  assert.deepEqual([figures(off.data, off.id).contributedCents, figures(off.data, off.id).employerCents], [100, 40]);
  const here = saved({
    deposits: [add('chk', 700), add('tsp', 100, 'employee', { taxTreatment: 'roth' }), add('tsp', 40, 'match')],
  });
  const f = figures(here.data, here.id);
  assert.deepEqual([f.unallocatedCents, f.contributedCents, f.employerCents, balance(here.data, 'tsp')], [0, 100, 40, 140]);
  const own = here.data.entries.find(r => r.flow === 'employee');
  assert.deepEqual([own.taxTreatment, own.id, own.splits], ['roth', `paydep:${here.id}:tsp:e:100:1`, []]);
  assert.deepEqual(matchWarnings(here.data), []);
});

test('an employer line cannot count to the HSA beside a linked employer deposit in an HSA account', () => {
  const lines = [...LINES, line('employer', 40, { hsa: true })];
  no(register(), P.savePaycheck, paycheckInput({ lines, deposits: [add('chk', 800), add('hsa', 40, 'match')] }),
    'counted-twice');
  ok(register(), P.savePaycheck, paycheckInput({ lines, deposits: [add('chk', 800), add('tsp', 40, 'match')] }));
});

test('the template is the employer’s latest paycheck, without what is closed or gone', () => {
  let data = saved({
    lines: [...LINES, line('pretax', 10, { hsa: true, limitYear: 2025, categoryId: 'med' })],
    deposits: [add('chk', 690, 'deposit', { categoryId: 'pay', payee: 'EXAMPLE CO PAYROLL' }), add('sav', 100)],
  }).data;
  data = ok(data, R.editCategory, { id: 'fed', archived: true }).data;
  data = {
    ...data,
    accounts: data.accounts.map(a => (a.id === 'sav'
      ? editRecord(a, { status: 'closed', closedDate: '2026-03-20' }, manifest.collections.accounts, now()) : a)),
  };
  const found = P.paycheckTemplate(data, 'EXAMPLE CO');
  assert.deepEqual(found.lines.map(l => [l.kind, l.amountCents, l.categoryId, l.base, l.hsa, l.limitYear]), [
    ['earning', 1000, 'pay', true, undefined, undefined], ['tax', 200, undefined, undefined, undefined, undefined],
    ['pretax', 10, 'med', undefined, true, undefined],
  ]);
  assert.deepEqual(found.deposits, [add('chk', 690, 'deposit', { categoryId: 'pay', payee: 'EXAMPLE CO PAYROLL' })]);
  assert.deepEqual(found.leftOut, { accountIds: ['sav'], categoryIds: ['fed'] });
  assert.equal(P.paycheckTemplate(data, 'Another'), null);
  // The next one takes the bank's own wording from the last deposit in that account.
  const next = ok(data, P.savePaycheck, paycheckInput({ date: '2026-03-27', lines: LINES.slice(0, 1), deposits: [add('chk', 1000)] }));
  assert.equal(linkedTo(next.data, next.id)[0].payee, 'EXAMPLE CO PAYROLL');
});

// ---------------------------------------------------------------- the register

test('deleting a linked entry asks first, and a changed amount says what the paycheck is off by', () => {
  const { data, id, dep } = saved();
  const asked = no(data, R.deleteEntry, { id: dep }, 'needs-confirmation');
  assert.deepEqual(asked.paycheck, { id, date: '2026-03-13' });
  const gone = ok(data, R.deleteEntry, { id: dep, confirm: asked.confirm });
  assert.deepEqual(gone.paycheckOff, { paycheckId: id, cents: 800 });
  assert.equal(figures(gone.data, id).missing.length, 1);
  assert.deepEqual(ok(data, R.editEntry, { id: dep, amountCents: 750 }).paycheckOff, { paycheckId: id, cents: 50 });
  assert.equal(ok(data, R.editEntry, { id: dep, memo: 'x' }).paycheckOff, undefined);
  ok({ ...data, paychecks: [] }, R.deleteEntry, { id: dep });
  no(data, R.toTransfer, { id: dep, otherAccountId: 'sav' }, 'in-paycheck');
  const row = registerView(data, 'chk').rows[0];
  const gross = { ...data, settings: { ...data.settings, budgetReading: 'gross' } };
  assert.equal(registerView(gross, 'chk').rows[0].uncategorised, false);
  assert.equal(registerView({ ...gross, paychecks: [] }, 'chk').rows[0].uncategorised, true);
  assert.deepEqual([row.paycheckId, row.paycheckDate], [id, '2026-03-13']);
  assert.equal(registerView({ ...data, paychecks: [] }, 'chk').rows[0].paycheckId, undefined);
  assert.deepEqual(warnings(gone.data).paychecks.off, [{ paycheckId: id, cents: 800 }]);
});

test('a category’s “counts in” and the budget reading are set and cleared', () => {
  let data = register();
  data = ok(data, R.editCategory, { id: 'fed', onlyIn: 'gross' }).data;
  assert.equal(rec(data, 'categories', 'fed').onlyIn, 'gross');
  data = ok(data, R.editCategory, { id: 'fed', onlyIn: '' }).data;
  assert.equal(rec(data, 'categories', 'fed').onlyIn, undefined);
  assert.equal(ok(data, R.addCategory, { name: 'Dental', kind: 'expense', onlyIn: 'gross' }).data.categories.at(-1).onlyIn, 'gross');
  data = ok(data, R.setBudgetReading, { reading: 'gross' }).data;
  assert.equal(data.settings.budgetReading, 'gross');
  no(data, R.setBudgetReading, { reading: 'net' }, 'invalid');
});

test('the starter set adds what is missing, and linked deposits’ income categories can be marked together', () => {
  const start = saved({ deposits: [add('chk', 800, 'deposit', { categoryId: 'pay' })] },
    register({ categories: [...register().categories, S.makeCategory({ name: 'Dental', kind: 'expense' }, at(), 'd')] }));
  assert.deepEqual(P.depositCategories(start.data), ['pay']);
  const marked = ok(start.data, R.setOnlyIn, { ids: ['pay'], onlyIn: 'takeHome' }).data;
  assert.equal(rec(marked, 'categories', 'pay').onlyIn, 'takeHome');
  const set = ok(marked, P.addStarterCategories, {}).data;
  const added = set.categories.slice(marked.categories.length);
  assert.deepEqual(added.map(c => c.name), ['Gross pay', 'Federal tax', 'State tax', 'Local tax', 'Social Security',
    'Medicare', 'Health', 'Vision', 'HSA', 'FSA']);
  assert.ok(added.every(c => c.onlyIn === 'gross' && (c.kind === 'income') === (c.name === 'Gross pay')));
  assert.equal(ok(set, P.addStarterCategories, {}).data.categories.length, set.categories.length);
});

test('the new account fields are saved and cleared', () => {
  let data = ok(register(), R.addAccount, { id: 'f', name: 'Flex', type: 'fsa', openingBalanceCents: 0,
    openingDate: '2026-01-01', spendByDate: '2026-12-31' }).data;
  assert.equal(rec(data, 'accounts', 'f').spendByDate, '2026-12-31');
  data = ok(data, R.editAccount, { id: 'f', spendByDate: '' }).data;
  assert.equal(rec(data, 'accounts', 'f').spendByDate, undefined);
  data = ok(data, R.editAccount, { id: 'sav', plannedSavingCents: 500 }).data;
  assert.equal(rec(data, 'accounts', 'sav').plannedSavingCents, 500);
});

test('contributions: tax treatment, the year counted toward, HSA accounts and employer money', () => {
  const base = register();
  const c = (more) => ({ accountId: 'hsa', cents: 100, date: '2026-02-01', source: 'match', ...more });
  const done = ok(base, addContribution, c({ limitYear: 2025 }));
  assert.equal(done.data.entries[0].limitYear, 2025);
  no(base, addContribution, c({ limitYear: 2024 }), 'limit-year');
  no(base, addContribution, c({ accountId: 'tsp', limitYear: 2025 }), 'limit-year');
  no(base, addContribution, c({ taxTreatment: 'roth' }), 'invalid');
  assert.equal(ok(base, addContribution, c({ accountId: 'tsp', source: 'employee', taxTreatment: 'roth' }))
    .data.entries[0].taxTreatment, 'roth');
  const id = done.id;
  ok(done.data, R.editEntry, { id, amountCents: 110 });
  assert.equal(ok(done.data, R.editEntry, { id, limitYear: '' }).data.entries[0].limitYear, undefined);
  // The year made moved: the stored year no longer fits.
  no(done.data, R.editEntry, { id, date: '2027-02-01' }, 'limit-year');
  // An account with balance records cannot become an everyday one.
  no(done.data, R.editAccount, { id: 'hsa', type: 'checking' }, 'invalid');
  const moved = ok(base, R.addTransfer, { fromAccountId: 'chk', toAccountId: 'ira', amountCents: 5, date: '2026-04-01',
    limitYear: 2025 });
  assert.equal(moved.data.entries[0].limitYear, 2025);
  no(base, R.addTransfer, { fromAccountId: 'chk', toAccountId: 'sav', amountCents: 5, date: '2026-04-01',
    limitYear: 2025 }, 'limit-year');
  no(moved.data, R.editTransfer, { id: moved.id, limitYear: 2023 }, 'limit-year');
});

test('an imported HSA deposit can be marked as employer money and back', () => {
  const data = register({ entries: [entry('dep', 'hsa', 100), entry('cat', 'hsa', 100,
    { splits: [{ categoryId: 'other', amountCents: 100, memo: '' }] }), entry('bill', 'hsa', -5), entry('c', 'chk', 5)] });
  const marked = ok(data, P.setEmployerMoney, { id: 'dep', on: true }).data;
  assert.equal(rec(marked, 'entries', 'dep').flow, 'match');
  assert.equal(rec(ok(marked, P.setEmployerMoney, { id: 'dep', on: false }).data, 'entries', 'dep').flow, undefined);
  no(data, P.setEmployerMoney, { id: 'cat', on: true }, 'has-category');
  no(data, P.setEmployerMoney, { id: 'bill', on: true }, 'invalid');
  no(data, P.setEmployerMoney, { id: 'c', on: true }, 'invalid');
  const held = reconciled(data, 'dep');
  no(held, P.setEmployerMoney, { id: 'dep', on: true }, 'needs-confirmation');
});

test('employer settings and yearly limits are saved, removed and saved again', () => {
  let data = ok(register(), P.saveEmployer, { name: 'Example Co', matchBps: 400, payFrequency: 'biweekly' }).data;
  assert.deepEqual([data.employers[0].matchBps, data.employers[0].payFrequency], [400, 'biweekly']);
  data = ok(data, P.saveEmployer, { name: 'Example Co', matchBps: '', payFrequency: '' }).data;
  assert.deepEqual([data.employers[0].matchBps, data.employers[0].payFrequency], [undefined, undefined]);
  data = ok(data, P.removeEmployer, { name: 'example co' }).data;
  assert.equal(isLive(data, 'employers', data.employers[0].id), false);
  data = ok(data, P.saveEmployer, { name: 'Example Co', matchBps: 500 }).data;
  assert.equal(isLive(data, 'employers', data.employers[0].id), true);
  data = ok(data, P.setYearLimit, { year: 2026, kind: 'hsa', limitCents: 900 }).data;
  data = ok(data, P.setYearLimit, { year: 2026, kind: 'hsa', limitCents: null }).data;
  assert.equal(isLive(data, 'yearLimits', 'limit:2026:hsa'), false);
  data = ok(data, P.setYearLimit, { year: 2026, kind: 'hsa', limitCents: 700 }).data;
  assert.equal(data.yearLimits.length, 1);
  no(data, P.setYearLimit, { year: 2026, kind: 'x', limitCents: 1 }, 'invalid');
});

test('a conversion and a second listing keep the year counted toward', () => {
  const data = register({ entries: [entry('a', 'hsa', 100, { limitYear: 2025 })] });
  const done = S.convertToTransfer(data, 'a', { otherAccountId: 'chk' }, now());
  assert.equal(rec(done.data, 'entries', done.id).limitYear, 2025);
});

// ---------------------------------------------------------------- Undo

const lineFor = (data, was, id) => {
  const found = changeLines(data, was).find(l => l.id === id);
  assert.ok(found, `no line for ${id}`);
  return found;
};
const undo = (data, was, id) => undoLine(data, was, lineFor(data, was, id));
const undone = (data, was, id) => {
  const result = undo(data, was, id);
  assert.ok(result.ok, `${id}: ${result.code} ${result.message}`);
  return result.data;
};
const question = (data, was, id) => W.undoQuestion({ lines: changeLines(data, was), data, saved: was }, lineFor(data, was, id)).join(' ');
const detail = (data, was, id) => W.lineDetail({ data, saved: was }, lineFor(data, was, id));
const nothingLeft = (data, was) => assert.deepEqual(changeLines(data, was).map(l => [l.kind, l.id]), []);

test('Undo of a new paycheck takes it and its made deposits out together, from either line', () => {
  const was = register({ entries: [entry('typed', 'sav', 100)] });
  const { data, id, dep } = saved({ deposits: [add('chk', 700), { entryId: 'typed' }] }, was);
  assert.deepEqual(lineFor(data, was, id).together, lineFor(data, was, dep).together);
  for (const from of [id, dep]) {
    const back = undone(data, was, from);
    nothingLeft(back, was);
    assert.equal(back.entries.length, 1, 'nothing made is left, not even as a deletion');
    assert.equal(back.paychecks.length, 0);
  }
  assert.match(question(data, was, id), /paycheck/i);
});

test('Undo of an edited and of a deleted paycheck brings back every part', () => {
  const base = register({ entries: [entry('typed', 'sav', 100)] });
  const start = saved({ deposits: [add('chk', 700), { entryId: 'typed' }] }, base);
  const was = start.data;
  const edited = ok(was, P.savePaycheck, resave(was, start.id, {
    date: '2026-03-12', memo: 'x', deposits: [add('sav', 800)],
  })).data;
  nothingLeft(undone(edited, was, start.id), was);
  const gone = ok(was, P.deletePaycheck, { id: start.id, shown: P.paycheckShown(was, start.id) }).data;
  const back = undone(gone, was, start.id);
  nothingLeft(back, was);
  assert.equal(linkedTo(back, start.id).length, 2);
});

test('an entry imported since the save and then linked keeps its import, and both orders of undoing work', () => {
  const was = register();
  const imported = { ...was, entries: [entry('row', 'chk', 800)] };
  const { data, id } = saved({ deposits: [{ entryId: 'row' }] }, imported);
  const refused = undo(data, was, 'row');
  assert.deepEqual([refused.ok, refused.code], [false, 'in-paycheck']);
  assert.match(refused.message, /Undo the paycheck of 2026-03-13 first/);
  const first = undone(data, was, id);
  assert.equal(rec(first, 'entries', 'row').paycheckId, undefined);
  assert.equal(isLive(first, 'entries', 'row'), true);
  nothingLeft(undone(first, was, 'row'), was);
});

test('an entry imported since the save, linked to a saved paycheck, has a way out', () => {
  const start = saved({ deposits: [], unallocatedCents: 800 });
  const was = start.data;
  const imported = { ...was, entries: [...was.entries, entry('row', 'chk', 800)] };
  const data = ok(imported, P.savePaycheck, resave(imported, start.id, { deposits: [{ entryId: 'row' }] })).data;
  const refused = undo(data, was, 'row');
  assert.equal(refused.code, 'in-paycheck');
  // The paycheck has no change of its own, so the link has a line to take back.
  const link = changeLines(data, was).find(l => l.kind === 'linked');
  assert.ok(link);
  const unlinked = undoLine(data, was, link);
  assert.ok(unlinked.ok, unlinked.message);
  nothingLeft(undone(unlinked.data, was, 'row'), was);
});

test('a made deposit then matched by an import: either order ends clean', () => {
  const was = register();
  const { data: made, id, dep } = saved({}, was);
  const data = {
    ...made,
    entries: made.entries.map(r => (r.id === dep ? editRecord(withBank(made, dep).entries[0], {
      imports: [{ id: 'imp-1', made: false, kind: 'fitid', bankId: 'B1', at: at() }],
    }, manifest.collections.entries, now()) : r)),
  };
  let one = undone(data, was, dep);
  assert.equal(rec(one, 'entries', dep).fitid, undefined);
  nothingLeft(undone(one, was, id), was);
  one = undone(data, was, id);
  assert.equal(rec(one, 'entries', dep).fitid, 'B1');
  assert.equal(rec(one, 'entries', dep).paycheckId, undefined);
  one = undone(one, was, dep);
  if (changeLines(one, was).length) one = undone(one, was, dep);
  nothingLeft(one, was);
});

test('linking and taking off on an otherwise unchanged paycheck each have a line that puts the link back', () => {
  const base = register({ entries: [entry('typed', 'sav', 800)] });
  const start = saved({ deposits: [], unallocatedCents: 800 }, base);
  const was = start.data;
  const data = ok(was, P.savePaycheck, resave(was, start.id, { deposits: [{ entryId: 'typed' }] })).data;
  assert.equal(changeLines(data, was).length, 1);
  assert.match(detail(data, was, 'typed'), /linked to the paycheck of 2026-03-13/);
  nothingLeft(undone(data, was, 'typed'), was);
  const off = ok(data, P.savePaycheck, resave(data, start.id, { deposits: [], unallocatedCents: 800 })).data;
  assert.match(detail(off, data, 'typed'), /taken off the paycheck of 2026-03-13/);
  nothingLeft(undone(off, data, 'typed'), data);
});

test('a made deposit added to a saved, unchanged paycheck can be undone from its own line', () => {
  const start = saved({ deposits: [], unallocatedCents: 800 });
  const was = start.data;
  const data = ok(was, P.savePaycheck, resave(was, start.id, { deposits: [add('chk', 800)] })).data;
  const made = linkedTo(data, start.id)[0].id;
  nothingLeft(undone(data, was, made), was);
});

test('a deposit taken off and deleted comes back with the paycheck, and is not reported as missing', () => {
  const start = saved();
  const was = start.data;
  const data = ok(was, P.savePaycheck, resave(was, start.id, { memo: 'x', deposits: [], unallocatedCents: 800 })).data;
  assert.deepEqual(figures(data, start.id).missing, []);
  nothingLeft(undone(data, was, start.id), was);
});

test('going back may leave the paycheck short, and the question says by how much', () => {
  const base = register({ entries: [entry('typed', 'sav', 800)] });
  const start = saved({ deposits: [{ entryId: 'typed' }] }, base);
  const was = start.data;
  let data = ok(was, P.savePaycheck, resave(was, start.id, { memo: 'x' })).data;
  const asked = no(data, R.deleteEntry, { id: 'typed' }, 'needs-confirmation');
  data = ok(data, R.deleteEntry, { id: 'typed', confirm: asked.confirm }).data;
  assert.match(question(data, was, start.id), /800\.00|8\.00/);
  const back = undone(data, was, start.id);
  assert.equal(isLive(back, 'entries', 'typed'), false);
  assert.equal(figures(back, start.id).unallocatedCents, 800);
});

test('a change since the list was shown is noticed, a link among them', () => {
  const was = register({ entries: [entry('typed', 'sav', 100)] });
  const { data, id } = saved({ deposits: [add('chk', 700), { entryId: 'typed' }] }, was);
  const shown = lineFor(data, was, id);
  const later = ok(data, R.editEntry, { id: 'typed', memo: 'later' }).data;
  assert.equal(undoLine(later, was, shown).code, 'moved');
});

test('the reading, employers and limits are listed and undone', () => {
  const was = register();
  let data = ok(was, R.setBudgetReading, { reading: 'gross' }).data;
  assert.equal(changeLines(data, null).length > changeLines(was, null).length, true);
  data = ok(data, P.saveEmployer, { name: 'Example Co', matchBps: 400 }).data;
  data = ok(data, P.setYearLimit, { year: 2026, kind: 'ira', limitCents: 7 }).data;
  const titles = changeLines(data, was).map(l => W.lineTitle({ data, saved: was }, l));
  assert.ok(titles.every(t => !t.includes('Other data')), titles.join(' | '));
  assert.match(detail(data, was, null), /budget reading/i);
});

test('no run of changes leaves unsaved lines that cannot all be undone', () => {
  let seed = 7;
  const pick = list => list[(seed = (seed * 48271) % 2147483647) % list.length];
  const base = register({ entries: [entry('t1', 'chk', 800), entry('t2', 'sav', 800)] });
  const started = saved({ deposits: [add('chk', 500)], unallocatedCents: 300 }, base);
  const counts = {};
  const quiet = (data, command, input) => {
    let result = command(data, input, now());
    // "Save anyway" and Confirm, as the user would.
    if (result.code === 'unbalanced') result = command(data, { ...input, unallocatedCents: result.unallocatedCents }, now());
    if (result.code === 'needs-confirmation') result = command(data, { ...input, confirm: result.confirm }, now());
    if (result.ok) counts[command.name] = (counts[command.name] ?? 0) + 1;
    return result.ok ? result.data : data;
  };
  const seen = d => d.paychecks.map(p => p.id).concat(d.entries.map(r => r.id));
  const some = d => pick(d.paychecks).id;
  const links = (d, p) => linkedTo(d, p).map(r => ({ entryId: r.id }));
  const acts = [
    d => quiet(d, P.savePaycheck, paycheckInput({ date: pick(['2026-03-13', '2026-03-27']), deposits: [pick([add('chk', 800), add('chk', 300), { entryId: 't1' }, { entryId: 't2' }, { entryId: 'row' }])], anyway: seen(d) })),
    d => (d.paychecks.length ? (p => quiet(d, P.savePaycheck, resave(d, p, { memo: pick(['', 'm']), date: pick(['2026-03-13', '2026-03-20']), deposits: pick([[], [{ entryId: 't1' }], [{ entryId: 'row' }], [add('sav', 100)], [...links(d, p), add('chk', 50)], links(d, p).slice(1)]), anyway: seen(d) })))(some(d)) : d),
    d => (d.paychecks.length ? (p => (isLive(d, 'paychecks', p) ? quiet(d, P.deletePaycheck, { id: p, shown: P.paycheckShown(d, p) }) : d))(some(d)) : d),
    d => (d.entries.some(r => r.id === 'row') ? d : { ...d, entries: [...d.entries, entry('row', 'chk', 800)] }),
    d => quiet(d, R.deleteEntry, { id: pick(d.entries).id }),
    d => quiet(d, R.editEntry, { id: pick(d.entries).id, amountCents: pick([700, 800]) }),
    d => quiet(d, R.editEntry, { id: pick(d.entries).id, memo: pick(['', 'n']) }),
    d => quiet(d, R.setStatus, { id: pick(d.entries).id, accountId: pick(['chk', 'sav']), value: pick(['cleared', 'reconciled']) }),
    d => (r => (r.type === 'entry' && isLive(d, 'entries', r.id) && r.paycheckId === undefined
      ? quiet(d, R.toTransfer, { id: r.id, otherAccountId: r.accountId === 'sav' ? 'chk' : 'sav' }) : d))(pick(d.entries)),
  ];
  for (let round = 0; round < 1500; round += 1) {
    const was = pick([base, started.data]);
    let data = was;
    const steps = [];
    for (let i = 0; i < 1 + (round % 6); i += 1) {
      const act = pick(acts.map((_, n) => n));
      steps.push(act);
      data = acts[act](data);
    }
    for (let guard = 0; changeLines(data, was).length; guard += 1) {
      const lines = changeLines(data, was);
      const open = lines.map(l => undoLine(data, was, l));
      const good = open.map((r, i) => (r.ok ? i : -1)).filter(i => i >= 0);
      assert.ok(good.length && guard < 60, `round ${round} steps ${steps}: ${lines.map((l, i) => `${l.kind} ${l.id}: ${open[i].code}`).join('; ')}`);
      data = open[pick(good)].data;
      assert.equal(parse(serialize(data, manifest), manifest).ok, true);
    }
  }
  assert.ok(counts.savePaycheck > 300 && counts.deletePaycheck > 50, JSON.stringify(counts));
});

test('undoing a real import of two rows waits for the paycheck, then leaves nothing', () => {
  for (const paycheckFirst of [false, true]) {
    let was = register();
    if (paycheckFirst) was = saved({ deposits: [], unallocatedCents: 800 }, was).data;
    const rows = [800, -25].map((cents, i) => ({ line: i + 2, date: '2026-03-13', payee: 'EXAMPLE ROW', memo: '', cents }));
    const imported = applyImport(was, planImport(was, 'chk', rows), {}, now(), { importId: 'imp' });
    assert.ok(imported.ok, imported.message);
    const [row, fee] = [800, -25].map(c => imported.data.entries.find(r => r.amountCents === c).id);
    const done = paycheckFirst
      ? ok(imported.data, P.savePaycheck, resave(imported.data, was.paychecks[0].id, { deposits: [{ entryId: row }] }))
      : ok(imported.data, P.savePaycheck, paycheckInput({ deposits: [{ entryId: row }] }));
    for (const id of [row, fee]) assert.equal(undo(done.data, was, id).code, 'in-paycheck');
    const first = paycheckFirst
      ? undoLine(done.data, was, changeLines(done.data, was).find(l => l.kind === 'linked'))
      : undo(done.data, was, done.id);
    assert.ok(first.ok, first.message);
    nothingLeft(undone(first.data, was, fee), was);
  }
});

test('a deposit taken off and typed again in one save is asked about', () => {
  const start = saved({ deposits: [{ entryId: 'typed' }] }, register({ entries: [entry('typed', 'chk', 800)] }));
  const asked = no(start.data, P.savePaycheck, resave(start.data, start.id, { deposits: [add('chk', 800)] }), 'may-be-there');
  assert.deepEqual(asked.records.map(r => r.id), ['typed']);
});

test('the year counted toward goes only with the receiving side, and a changed pay date is checked against it', () => {
  const data = register();
  const tagged = ok(data, R.addTransfer, {
    fromAccountId: 'chk', toAccountId: 'ira', amountCents: 5, date: '2026-04-01', limitYear: 2025,
  });
  const hsa = ok(data, R.addTransfer, {
    fromAccountId: 'chk', toAccountId: 'hsa', amountCents: 5, date: '2026-04-01', limitYear: 2025,
  });
  const out = S.convertToEntry(tagged.data, tagged.id, { accountId: 'chk' }, now());
  assert.equal(rec(out.data, 'entries', out.id).limitYear, undefined);
  assert.ok(out.dropped.some(d => d.field === 'limitYear'));
  ok(out.data, R.editEntry, { id: out.id, date: '2027-04-01' });
  const into = S.convertToEntry(hsa.data, hsa.id, { accountId: 'hsa' }, now());
  assert.equal(rec(into.data, 'entries', into.id).limitYear, 2025);
  assert.ok(!into.dropped.some(d => d.field === 'limitYear'));
  const start = saved({ deposits: [add('hsa', 800, 'deposit', { limitYear: 2025 })] });
  no(start.data, P.savePaycheck, resave(start.data, start.id, { date: '2027-03-13' }), 'limit-year');
});

test('a change of a line’s marks only is said in the unsaved list and among dropped amounts', () => {
  const base = register({ entries: [entry('typed', 'chk', 800)] });
  const start = saved({ deposits: [{ entryId: 'typed' }] }, base);
  const marked = [{ ...LINES[0], base: false }, { ...LINES[1], categoryId: 'med' }];
  const data = ok(start.data, P.savePaycheck, resave(start.data, start.id, { lines: marked })).data;
  const said = detail(data, start.data, start.id);
  assert.match(said, /base pay.*→/);
  assert.match(said, /Example fed.*→.*Example med/);
  const b = saved({ deposits: [{ entryId: 'typed' }], lines: marked }, base).data;
  for (const { text } of bothWays(start.data, b, serialize(base, manifest))) {
    assert.match(text, /lines .*Example (med|fed).* is not kept/);
  }
});

// ---------------------------------------------------------------- two devices

// Both ways round, each with what its review would name.
const bothWays = (a, b, synced = null) => [[a, b], [b, a]].map(([base, incoming]) => {
  const { result, report } = merge(base, incoming, manifest, { now: now() });
  const checks = reviewChecks({ kind: 'merge', base, incoming, result, report }, synced);
  const review = { source: 'file', kind: 'merge', data: result, base, incoming, checks, warnings: report.warnings,
    added: [], changed: [], removed: [], restored: [], skipped: [], conflicts: [] };
  return { result, checks, text: W.reviewSections(review).map(s => `${s.title}: ${s.lines.join(' / ')}`).join('\n') };
});

test('the same paycheck typed on both is one record with one set of deposits', () => {
  const base = register();
  const [a, b] = [saved({}, base).data, saved({}, base).data];
  for (const { result, checks } of bothWays(a, b)) {
    assert.equal(result.paychecks.length, 1);
    assert.equal(balance(result, 'chk'), 800);
    assert.deepEqual(checks.paychecks, []);
  }
});

test('the same paycheck with lines that differ: the later whole, the amounts not kept listed', () => {
  const base = register({ entries: [entry('typed', 'chk', 800)] });
  const a = saved({ deposits: [{ entryId: 'typed' }] }, base).data;
  const b = saved({ deposits: [{ entryId: 'typed' }], lines: [LINES[0], line('tax', 150)], unallocatedCents: 50 }, base).data;
  for (const { result, checks, text } of bothWays(a, b, serialize(base, manifest))) {
    assert.equal(result.paychecks[0].lines[1].amountCents, 150);
    assert.equal(checks.droppedAmounts.length, 1);
    assert.match(text, /Amounts that are not kept: Paycheck of Example Co.*lines.*tax \$2\.00/s);
    assert.match(text, /\$0\.50/);
  }
});

test('a deposit linked on one and added on the other: over by that amount, named', () => {
  const start = saved({ deposits: [], unallocatedCents: 800 }, register({ entries: [entry('typed', 'chk', 800)] }));
  const a = ok(start.data, P.savePaycheck, resave(start.data, start.id, { deposits: [{ entryId: 'typed' }] })).data;
  const b = ok(start.data, P.savePaycheck, resave(start.data, start.id, {
    deposits: [add('chk', 800)], anyway: ['typed'],
  })).data;
  for (const { checks, text } of bothWays(a, b)) {
    assert.deepEqual(checks.paychecks, [{ paycheckId: start.id, cents: -800 }]);
    assert.match(text, /Example Co.*over by \$8\.00/);
  }
});

test('a paycheck edited on one and a deposit deleted on the other: short, with the deleted deposit shown', () => {
  const start = saved({ deposits: [add('chk', 700), add('sav', 100)] });
  const a = ok(start.data, P.savePaycheck, resave(start.data, start.id, { memo: 'x' })).data;
  const sav = linkedTo(start.data, start.id).find(r => r.accountId === 'sav').id;
  const asked = no(start.data, R.deleteEntry, { id: sav }, 'needs-confirmation');
  const b = ok(start.data, R.deleteEntry, { id: sav, confirm: asked.confirm }).data;
  for (const { checks, text } of bothWays(a, b)) {
    assert.deepEqual(checks.paychecks, [{ paycheckId: start.id, cents: 100 }]);
    assert.match(text, /short by \$1\.00.*Example sav \$1\.00, deleted/);
  }
});

test('deleted on one, edited later on the other: the paycheck is back without its deposits, short', () => {
  const start = saved();
  const a = ok(start.data, P.deletePaycheck, { id: start.id, shown: P.paycheckShown(start.data, start.id) }).data;
  const b = ok(start.data, P.savePaycheck, resave(start.data, start.id, { memo: 'x' })).data;
  for (const { result, checks, text } of bothWays(a, b)) {
    assert.equal(isLive(result, 'paychecks', start.id), true);
    assert.deepEqual(checks.paychecks, [{ paycheckId: start.id, cents: 800 }]);
    assert.match(text, /short by \$8\.00/);
  }
});

test('deleted on one, its deposit changed later on the other: an ordinary entry, listed as its paycheck deleted', () => {
  const start = saved();
  const a = ok(start.data, P.deletePaycheck, { id: start.id, shown: P.paycheckShown(start.data, start.id) }).data;
  const b = ok(start.data, R.editEntry, { id: start.dep, amountCents: 790 }).data;
  for (const { result, checks, text } of bothWays(a, b)) {
    assert.equal(balance(result, 'chk'), 790);
    assert.deepEqual(checks.paychecks, [{ entryId: start.dep, paycheckId: start.id }]);
    assert.match(text, /its paycheck was deleted/);
  }
});

test('one entry linked to two paychecks: the later link wins and the other is short, named', () => {
  const base = register({ entries: [entry('typed', 'chk', 800)] });
  let data = saved({ deposits: [], unallocatedCents: 800 }, base).data;
  data = saved({ date: '2026-03-27', deposits: [], unallocatedCents: 800 }, data).data;
  const [one, two] = data.paychecks.map(p => p.id);
  const link = id => ok(data, P.savePaycheck, resave(data, id, { deposits: [{ entryId: 'typed' }] })).data;
  const [a, b] = [link(one), link(two)];
  for (const { result, checks, text } of bothWays(a, b)) {
    assert.equal(rec(result, 'entries', 'typed').paycheckId, two);
    assert.ok(text.includes("short by $8.00"), text);
    assert.ok(checks.paychecks.some(p => p.paycheckId === one));
  }
});

test('newProblems names what a change makes new', () => {
  const { data, id } = saved();
  assert.deepEqual(newProblems(register(), data).paychecks, []);
  assert.deepEqual(newProblems(data, { ...data, entries: [] }).paychecks, [{ paycheckId: id, cents: 800 }]);
});
