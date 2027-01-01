// Slice 1: whole-cent money, the schema and manifest, and their behaviour in the vendored kit.
// Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

import {
  merge, editRecord, deleteRecord, putRecord, setMark, effectiveMark, liveIds, selfLive, unresolved,
} from '../app/kit/merge.js';
import { parse, serialize } from '../app/kit/envelopes.js';
import { openStore, memoryBackend } from '../app/kit/store.js';
import { parseCents, formatCents, splitAnnualCents, validateSplits } from '../app/js/money.js';
import * as S from '../app/js/schema.js';

const { manifest } = S;
const spec = name => manifest.collections[name];
const entries = spec('entries');

const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const NOW = t(100_000);
const clone = structuredClone;

// What a bank said with an ID: {fitid, fitidCents, fitidAccountId}. A field with a side names the side's ID.
const bank = (field, id, cents = -2500, accountId = 'a1') => ({ [field]: id, [`${field}Cents`]: cents, [`${field}AccountId`]: accountId });
const FROM = [-10000, 'a1'];
const TO = [10000, 'a2'];

const account = (id, over = {}, at = t(1)) => S.makeAccount(
  { name: `Account ${id}`, type: 'checking', openingBalanceCents: 0, openingDate: '2026-01-01', ...over }, at, id,
);
const category = (id, over = {}, at = t(1)) => S.makeCategory({ name: `Category ${id}`, ...over }, at, id);
const entry = (id, over = {}, at = t(2)) => S.makeEntry(
  { accountId: 'a1', date: '2026-02-01', payee: 'Example Grocer', amountCents: -2500,
    splits: [{ categoryId: 'c1', amountCents: -2500, memo: '' }], ...over }, at, id,
);
const transfer = (id, over = {}, at = t(2)) => S.makeTransfer(
  { fromAccountId: 'a1', toAccountId: 'a2', amountCents: 10000, date: '2026-02-01', ...over }, at, id,
);

const register = (over = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('a1'), account('a2'), account('a3')],
  categories: [category('c1'), category('c2')],
  ...over,
});

const find = (data, name, id) => data[name].find(r => r.id === id);
// A copy of `data` with one record replaced by what `change` returns for it.
const withRecord = (data, name, id, change) => {
  const out = clone(data);
  out[name] = out[name].map(r => (r.id === id ? change(r) : r));
  return out;
};
const edit = (data, name, id, changes, at) => withRecord(data, name, id, r => editRecord(r, changes, spec(name), at));
const mark = (data, id, group, value, at) => withRecord(data, 'entries', id, r => setMark(r, entries, group, value, at));
const remove = (data, name, id, at) => withRecord(data, name, id, r => deleteRecord(r, spec(name), at));
// As an import does it: what the bank says is, unless given, what the record holds for that account.
const attach = (data, id, { accountId = 'a1', cents, ...ids }, at) => withRecord(data, 'entries', id, r => S.attachBankId(r, {
  accountId,
  cents: cents ?? (r.type === 'entry' ? r.amountCents
    : r.fromAccountId === accountId ? -r.amountCents : r.amountCents - (r.chargeCents ?? 0)),
  ...ids,
}, at));
const attachOrNot = (data, ...rest) => {
  try {
    return attach(data, ...rest);
  } catch (error) {
    assert.match(error.message, /bank ID/);
    return data;
  }
};
const add = (data, name, record) => {
  const out = clone(data);
  out[name] = [...out[name], record];
  return out;
};

// Merges both ways, checks the order does not matter and that repeating changes nothing.
function both(a, b, options = { now: NOW }) {
  const ab = merge(a, b, manifest, options);
  const ba = merge(b, a, manifest, options);
  assert.deepEqual(ab.result, ba.result, 'order changed the result');
  if (!unresolved(ab.report).length) {
    assert.deepEqual(merge(ab.result, b, manifest, options).result, ab.result, 'repeating changed the result');
    assert.deepEqual(merge(ab.result, a, manifest, options).result, ab.result, 'repeating changed the result');
  }
  return { ...ab, ab: ab.report, ba: ba.report };
}
const appWarnings = report => report.warnings.filter(w => w.type === 'app').map(w => w.message);
const storeWith = async (data, clock = () => NOW) => {
  const backend = memoryBackend();
  const store = openStore({ manifest, backend, now: clock });
  if (data) assert.equal((await store.create(data)).ok, true);
  return { backend, store };
};
const dump = backend => JSON.stringify(backend.dump());

// ---------------------------------------------------------------- the vendored kit

function kitHash(folder) {
  const hash = createHash('sha256');
  for (const name of readdirSync(folder).filter(f => f !== 'KIT_HASH').sort()) {
    const bytes = readFileSync(new URL(name, folder));
    hash.update(`${name}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

test('the vendored kit matches its hash and version', () => {
  const folder = new URL('../app/kit/', import.meta.url);
  assert.deepEqual(readdirSync(folder).sort(), [
    'KIT_HASH', 'KIT_VERSION', 'backends.js', 'envelopes.js', 'help-build.mjs', 'helptext.js', 'helpview.js', 'merge.js',
    'records.js', 'store.js', 'sw-stamp.mjs', 'sw-template.js', 'theme.js', 'update.js', 'updatebox.js',
  ]);
  assert.equal(kitHash(folder), readFileSync(new URL('KIT_HASH', folder), 'utf8').trim(), 'app/kit was edited');
  assert.equal(readFileSync(new URL('KIT_VERSION', folder), 'utf8').trim(), S.KIT_VERSION);
});

// ---------------------------------------------------------------- money

test('parseCents reads amounts into whole cents', () => {
  const good = {
    0: 0, '12': 1200, '12.3': 1230, '12.34': 1234, '.5': 50, '0.07': 7, '-4.10': -410, '+3': 300,
    '$1,234.56': 123456, '-$5': -500, ' 8 ': 800, '1234567.89': 123456789, '-0': 0, '0.29': 29, '1.15': 115,
    '12.50+3.25': 1575, '20 - 0.01': 1999, '-5 + 2.5 - 1': -350, '- 5': -500,
    '90071992547409.91': Number.MAX_SAFE_INTEGER, '-90071992547409.91': -Number.MAX_SAFE_INTEGER,
  };
  for (const [text, cents] of Object.entries(good)) {
    assert.deepEqual(parseCents(text), { ok: true, cents }, text);
  }
  assert.equal(Object.is(parseCents('-0').cents, -0), false);
});

test('parseCents refuses what it cannot read exactly, and says why', () => {
  const bad = [
    '', '   ', 'abc', '1.234', '1.230', '.', '5.', '1,23', '12,34.00', '0,500', '1 000', '$-5', '--5', '1+-2', '1+', '+',
    '2*3', '1/2', '(5)', '1e3', '0x10', 'NaN', 'Infinity', '12,50', '1.2.3', '5$', '１２',
    '90071992547409.92', '-90071992547409.92', '90071992547409.91+0.01',
  ];
  for (const text of bad) {
    const read = parseCents(text);
    assert.equal(read.ok, false, text);
    assert.equal(typeof read.reason, 'string', text);
    assert.equal('cents' in read, false, text);
  }
  for (const value of [12, null, undefined, {}]) assert.equal(parseCents(value).ok, false);
  assert.match(parseCents('1.234').reason, /decimal/);
});

test('formatCents writes exact amounts that parse back', () => {
  const cases = [
    [0, '$0.00'], [-0, '$0.00'], [5, '$0.05'], [-5, '-$0.05'], [100, '$1.00'], [123456, '$1,234.56'],
    [-100000000, '-$1,000,000.00'], [Number.MAX_SAFE_INTEGER, '$90,071,992,547,409.91'],
  ];
  for (const [cents, text] of cases) {
    assert.equal(formatCents(cents), text);
    assert.equal(parseCents(text).cents, cents + 0);
  }
  for (const bad of [1.5, NaN, Infinity, 2 ** 53, '100', null, undefined]) assert.throws(() => formatCents(bad));
});

test('splitAnnualCents sums exactly, with the remainder in one month', () => {
  for (const annual of [0, 1, 11, 12, 13, 120000, 100003, Number.MAX_SAFE_INTEGER]) {
    for (const month of [1, 6, 12]) {
      const months = splitAnnualCents(annual, month);
      assert.equal(months.length, 12);
      assert.equal(months.reduce((sum, m) => sum + BigInt(m), 0n), BigInt(annual));
      const base = BigInt(annual) / 12n;
      months.forEach((m, i) => {
        assert.equal(BigInt(m), i === month - 1 ? base + (BigInt(annual) % 12n) : base);
      });
    }
  }
  assert.deepEqual(splitAnnualCents(25), splitAnnualCents(25, 1));
  assert.equal(splitAnnualCents(25)[0], 3);
  for (const [annual, month] of [[-12, 1], [1.5, 1], [2 ** 53, 1], [12, 0], [12, 13], [12, 1.5], ['12', 1]]) {
    assert.throws(() => splitAnnualCents(annual, month));
  }
});

test('validateSplits counts the remainder in whole cents', () => {
  const split = amountCents => ({ categoryId: 'c1', amountCents });
  assert.deepEqual(validateSplits(-1000, [split(-333), split(-667)]), { ok: true, remainingCents: 0, errors: [] });
  const short = validateSplits(-1000, [split(-333)]);
  assert.equal(short.ok, false);
  assert.equal(short.remainingCents, -667);
  assert.equal(validateSplits(500, [split(700), split(-200)]).ok, true);
  assert.equal(validateSplits(500, []).remainingCents, 500);
  assert.equal(validateSplits(1.5, []).ok, false);
  assert.equal(validateSplits(100, [split(50.5), split(49.5)]).ok, false);
  assert.equal(validateSplits(100, [{ amountCents: 100 }]).ok, false);
  assert.equal(validateSplits(100, 'x').ok, false);
  assert.equal(validateSplits(100, [null]).ok, false);
  const huge = Number.MAX_SAFE_INTEGER;
  // A sum that floating point would get wrong on the way.
  assert.equal(validateSplits(1, [split(huge), split(huge), split(-huge), split(-huge), split(1)]).ok, true);
  const over = validateSplits(-huge, [split(huge)]);
  assert.equal(over.ok, false);
  assert.equal(over.remainingCents, null);
});

// ---------------------------------------------------------------- schema

const everything = () => register({
  entries: [entry('e1'), transfer('x1', { chargeCents: 100, chargeCategoryId: 'c2' })],
  annualBudgets: [S.makeAnnualBudget({ year: 2026, categoryId: 'c1', annualCents: 120000 }, t(2))],
  budgetMonths: [S.makeBudgetMonth({ month: '2026-03', categoryId: 'c1', budgetedCents: 9000 }, t(2))],
  budgetCovers: [S.makeBudgetCover(
    { month: '2026-03', fromCategoryId: 'c2', toCategoryId: 'c1', amountCents: 500 }, t(2), 'v1',
  )],
  statementCheckpoints: [S.makeCheckpoint(
    { accountId: 'a1', statementDate: '2026-01-31', endingBalanceCents: -100, reconciledAt: t(2) }, t(2), 'k1',
  )],
  recurringRules: [S.makeRecurringRule({
    frequency: 'monthly', interval: 1, anchorDate: '2026-01-15', nextDueDate: '2026-02-15',
    template: { type: 'entry', accountId: 'a3', payee: 'Example Power', amountCents: -500,
      splits: [{ categoryId: 'c2', amountCents: -500 }] },
  }, t(2), 'r1')],
  importProfiles: [S.makeImportProfile(
    { institution: 'Example Bank', dateCol: 'Date', payeeCol: 'Description', amountCol: 'Amount', dateFormat: 'MM/DD/YYYY' }, t(2), 'p1',
  )],
  aliases: [S.makeAlias({ name: 'EXAMPLE  Grocer #12', sameAs: 'Example Grocer' }, t(2))],
  paychecks: [S.makePaycheck({ date: '2026-01-15', employer: 'Example Employer',
    lines: [{ kind: 'earning', label: 'Salary', amountCents: 1000 }] }, t(2), 'pc1')],
  notTransfers: [S.makeNotTransfer({ name: 'Example Payer' }, t(2))],
  employers: [S.makeEmployer({ name: 'Example Employer', matchBps: 500, payFrequency: 'biweekly' }, t(2))],
  yearLimits: [S.makeYearLimit({ year: 2026, kind: 'hsa', limitCents: 1000 }, t(2))],
});

test('the schema has every collection, and a full register round trips', () => {
  assert.equal(S.SCHEMA_VERSION, 4);
  assert.equal(manifest.app, 'finance-register');
  assert.deepEqual(Object.keys(manifest.collections), [
    'accounts', 'categories', 'annualBudgets', 'budgetMonths', 'budgetCovers', 'entries', 'statementCheckpoints',
    'recurringRules', 'importProfiles', 'aliases', 'paychecks', 'notTransfers', 'employers',
    'yearLimits',
  ]);
  assert.deepEqual(Object.keys(manifest.singletons), ['settings']);
  const data = everything();
  const read = parse(serialize(data), manifest);
  assert.equal(read.ok, true, read.message);
  assert.deepEqual(read.data, data);
  assert.equal('calculatorState' in data, false);
});

test('fixed IDs, payee normalisation and settings defaults', () => {
  assert.equal(S.annualBudgetId(2026, 'c1'), 'ab:2026:c1');
  assert.equal(S.budgetMonthId('2026-03', 'c1'), 'bm:2026-03:c1');
  assert.equal(S.recurringEntryId('r1', '2026-02-15'), 'rec:r1:2026-02-15');
  assert.equal(S.convertedId('e1'), 'conv:e1');
  // Part of the file format: changing this splits or joins aliases already written.
  assert.equal(S.aliasId('  EXAMPLE\t Grocer\u00a0#12 '), 'alias:payee:example grocer #12');
  assert.equal(S.normalizePayee('Ｅxample'), 'example');
  assert.equal(S.createRegister().settings.weekStart, 'sunday');
  assert.equal(S.weekStart({}), 'sunday');
  assert.equal(S.weekStart({ settings: { weekStart: 'monday' } }), 'monday');
  assert.notEqual(S.createRegister().fileId, S.createRegister().fileId);
});

test('every cents field refuses anything but a safe integer', () => {
  const data = everything();
  const fields = [
    ['accounts', 'a1', 'openingBalanceCents'], ['accounts', 'a1', 'creditLimitCents'], ['accounts', 'a1', 'targetCents'],
    ['entries', 'e1', 'amountCents'], ['entries', 'x1', 'amountCents'], ['entries', 'x1', 'chargeCents'],
    ['annualBudgets', 'ab:2026:c1', 'annualCents'], ['budgetMonths', 'bm:2026-03:c1', 'budgetedCents'],
    ['statementCheckpoints', 'k1', 'endingBalanceCents'], ['budgetCovers', 'v1', 'amountCents'],
  ];
  for (const [name, id, field] of fields) {
    for (const value of [1.5, 2 ** 53, '100', null]) {
      const record = { ...find(data, name, id), [field]: value };
      assert.notDeepEqual(spec(name).validate(record), [], `${name}.${field} = ${value}`);
    }
  }
  for (const value of [1.5, 2 ** 53, '100']) {
    const split = { ...find(data, 'entries', 'e1'), amountCents: value, splits: [{ categoryId: 'c1', amountCents: value }] };
    assert.notDeepEqual(entries.validate(split), []);
    const rule = find(data, 'recurringRules', 'r1');
    for (const template of [
      { amountCents: value }, { chargeCents: value }, { splits: [{ categoryId: 'c1', amountCents: value }] },
    ]) {
      assert.notDeepEqual(spec('recurringRules').validate({ ...rule, template }), []);
    }
  }
  // Rounded by JSON before any check can see it: it is no longer a safe integer.
  const text = serialize(data).replace('"openingBalanceCents": 0', '"openingBalanceCents": 9007199254740993');
  assert.equal(parse(text, manifest).code, 'invalid-record');
});

test('validators hold the record rules and never throw', () => {
  assert.throws(() => account('a', { type: 'brokerage' }));
  assert.throws(() => account('a', { openingDate: '2026-02-30' }));
  assert.throws(() => account('a', { status: 'closed' }));
  assert.throws(() => entry('e', { splits: [{ categoryId: 'c1', amountCents: -2499 }] }));
  assert.throws(() => entry('e', { date: '2026-13-01' }));
  assert.throws(() => transfer('x', { toAccountId: 'a1' }));
  assert.throws(() => transfer('x', { amountCents: 0 }));
  assert.throws(() => transfer('x', { amountCents: -1 }));
  assert.throws(() => transfer('x', { chargeCents: -1, chargeCategoryId: 'c1' }));
  assert.throws(() => transfer('x', { chargeCents: 10001, chargeCategoryId: 'c1' }));
  assert.throws(() => transfer('x', { chargeCents: 1 }));
  assert.ok(transfer('x', { chargeCents: 10000, chargeCategoryId: 'c1' }));
  assert.ok(entry('e', { splits: [] }));
  assert.throws(() => category('c', { kind: 'other' }));
  assert.throws(() => category('c', { parentId: 'c' }));
  assert.throws(() => S.makeBudgetMonth({ month: '2026-13', categoryId: 'c1', budgetedCents: 1 }, t(1)));
  assert.throws(() => S.makeAnnualBudget({ year: 2026, categoryId: 'c1', annualCents: -1 }, t(1)));
  const columns = { institution: 'Example Bank', dateCol: 0, payeeCol: 1, outflowCol: 2, inflowCol: 3, dateFormat: 'x' };
  assert.ok(S.makeImportProfile(columns, t(1)));
  assert.throws(() => S.makeImportProfile({ ...columns, outflowCol: undefined, inflowCol: undefined }, t(1)));
  for (const institution of [undefined, '', '  ', 7]) {
    assert.throws(() => S.makeImportProfile({ ...columns, institution }, t(1)), /institution/);
  }
  // Marks are set with setMark, which stores what they vouch for.
  assert.throws(() => entry('e', { status: 'reconciled' }), /setMark/);
  assert.throws(() => transfer('x', { toStatus: 'cleared' }), /setMark/);
  for (const [name, s] of Object.entries(manifest.collections)) {
    for (const junk of [{ id: 'z' }, { id: 'z', splits: 5, template: 7, type: 'entry' },
      { id: 'z', type: 'transfer', splits: [null], template: { splits: [null] } }]) {
      assert.doesNotThrow(() => s.validate(junk), name);
    }
    for (const { from, ids } of manifest.references) {
      if (from !== name) continue;
      assert.doesNotThrow(() => ids({ id: 'z', splits: 5, template: null }));
      assert.doesNotThrow(() => ids({ id: 'z', splits: [null], template: { splits: 'x' } }));
    }
  }
});

test('splits on a transfer must still hold whole cents', () => {
  const record = transfer('x1');
  for (const amountCents of [0.5, 2 ** 53, '100', null]) {
    assert.notDeepEqual(entries.validate({ ...record, splits: [{ categoryId: 'c1', amountCents }] }), []);
  }
  for (const splits of [5, 'x', [null], {}]) assert.notDeepEqual(entries.validate({ ...record, splits }), []);
  // No sum to match: a transfer has no splits of its own.
  assert.deepEqual(entries.validate({ ...record, splits: [{ categoryId: 'c1', amountCents: 1 }] }), []);
  assert.deepEqual(entries.validate({ ...record, splits: [] }), []);
});

test('a stale reconciled mark and a group time with no fields are valid', () => {
  const stale = { ...entry('e1'), status: 'reconciled', statusBasis: '0000000000000000', statusUpdatedAt: t(3) };
  assert.deepEqual(entries.validate(stale), []);
  assert.equal(effectiveMark(stale, entries, 'status'), 'cleared');
  const bare = { ...entry('e1'), fromUpdatedAt: t(3), linkUpdatedAt: t(3) };
  assert.deepEqual(entries.validate(bare), []);
  assert.deepEqual(spec('accounts').validate({ ...account('a1'), status: undefined }), []);
});

test('type cannot change in place', async () => {
  const { store } = await storeWith(register({ entries: [entry('e1')] }));
  const done = await store.change(d => edit(d, 'entries', 'e1', { type: 'transfer', fromAccountId: 'a1', toAccountId: 'a2',
    amountCents: 2500, splits: undefined }, NOW));
  assert.equal(done.ok, false);
  assert.equal(done.code, 'bad-edit');
});

// ---------------------------------------------------------------- the merge table

test('merge row: a record in one copy only is kept', () => {
  const base = register();
  const { result } = both(add(base, 'entries', entry('e1')), add(base, 'entries', transfer('x1')));
  assert.deepEqual(result.entries.map(r => r.id), ['e1', 'x1']);
});

test('merge row: the newer group wins, group by group', () => {
  const base = register({ entries: [entry('e1')] });
  const a = edit(base, 'entries', 'e1', { memo: 'older' }, t(10));
  const b = edit(edit(base, 'entries', 'e1', { memo: 'newer' }, t(20)), 'entries', 'e1', { sortOrder: 4 }, t(5));
  const c = edit(a, 'entries', 'e1', { postedDate: '2026-02-03' }, t(30));
  assert.equal(find(both(a, b).result, 'entries', 'e1').memo, 'newer');
  const merged = find(both(b, c).result, 'entries', 'e1');
  assert.deepEqual([merged.memo, merged.sortOrder, merged.postedDate], ['newer', 4, '2026-02-03']);
});

test('merge row: the same time with different content is a conflict that the user settles', () => {
  const base = register({ entries: [entry('e1')] });
  const a = edit(base, 'entries', 'e1', { memo: 'one' }, t(10));
  const b = edit(base, 'entries', 'e1', { memo: 'two' }, t(10));
  const open = both(a, b);
  assert.equal(unresolved(open.ab).length, 1);
  const chosen = merge(a, b, manifest, { now: NOW, choices: { [open.ab.conflicts[0].key]: 'incoming' } });
  const record = find(chosen.result, 'entries', 'e1');
  assert.deepEqual([record.memo, record.updatedAt], ['two', NOW]);
  assert.equal(find(merge(chosen.result, a, manifest, { now: NOW }).result, 'entries', 'e1').memo, 'two');
});

test('merge row: deleted and unchanged stays deleted; changed later returns; a tie deletes', () => {
  const base = register({ entries: [entry('e1')] });
  const gone = remove(base, 'entries', 'e1', t(10));
  const live = d => liveIds(d, manifest).get('entries').has('e1');
  assert.equal(live(both(gone, base).result), false);
  const later = edit(base, 'entries', 'e1', { memo: 'still here' }, t(20));
  const restored = both(gone, later);
  assert.equal(live(restored.result), true);
  assert.equal(restored.ab.restored.length, 1);
  const tie = edit(base, 'entries', 'e1', { memo: 'same moment' }, t(10));
  assert.equal(find(gone, 'entries', 'e1').deletedAt, t(10));
  assert.equal(live(both(gone, tie).result), false);
});

test('merge row: a later change to one group alone brings a deleted record back', () => {
  const base = register({ entries: [transfer('x1')] });
  const gone = remove(base, 'entries', 'x1', t(10));
  const cleared = mark(base, 'x1', 'to', 'cleared', t(20));
  assert.equal(liveIds(both(gone, cleared).result, manifest).get('entries').has('x1'), true);
});

test('merge row: a deleted but referenced record is live, in either order', () => {
  const base = register();
  const deleted = remove(remove(base, 'accounts', 'a3', t(10)), 'categories', 'c2', t(10));
  const used = add(base, 'entries', entry('e1', {
    accountId: 'a3', splits: [{ categoryId: 'c2', amountCents: -2500 }],
  }, t(5)));
  const { result, ab, ba } = both(deleted, used);
  assert.equal(liveIds(result, manifest).get('accounts').has('a3'), true);
  assert.equal(liveIds(result, manifest).get('categories').has('c2'), true);
  for (const report of [ab, ba]) {
    assert.equal(report.warnings.filter(w => w.type === 'referencedDeleted').length, 2);
  }
});

test('every reference in the schema keeps its target live', () => {
  const cases = {
    'transfer from': ['entries', transfer('x1', { fromAccountId: 'a3' }), 'accounts', 'a3'],
    'transfer to': ['entries', transfer('x1', { toAccountId: 'a3' }), 'accounts', 'a3'],
    'transfer charge': ['entries', transfer('x1', { chargeCents: 1, chargeCategoryId: 'c2' }), 'categories', 'c2'],
    'category parent': ['categories', category('c9', { parentId: 'c2' }), 'categories', 'c2'],
    'annual budget': ['annualBudgets', S.makeAnnualBudget({ year: 2026, categoryId: 'c2', annualCents: 1 }, t(2)),
      'categories', 'c2'],
    'month budget': ['budgetMonths', S.makeBudgetMonth({ month: '2026-01', categoryId: 'c2', budgetedCents: 1 }, t(2)),
      'categories', 'c2'],
    checkpoint: ['statementCheckpoints', S.makeCheckpoint(
      { accountId: 'a3', statementDate: '2026-01-31', endingBalanceCents: 0, reconciledAt: t(2) }, t(2)), 'accounts', 'a3'],
  };
  const rule = template => S.makeRecurringRule({
    frequency: 'monthly', interval: 1, anchorDate: '2026-01-15', nextDueDate: '2026-02-15', template,
  }, t(2));
  cases['rule account'] = ['recurringRules', rule({ accountId: 'a3' }), 'accounts', 'a3'];
  cases['rule from'] = ['recurringRules', rule({ fromAccountId: 'a3' }), 'accounts', 'a3'];
  cases['rule to'] = ['recurringRules', rule({ toAccountId: 'a3' }), 'accounts', 'a3'];
  cases['rule charge'] = ['recurringRules', rule({ chargeCategoryId: 'c2' }), 'categories', 'c2'];
  cases['rule split'] = ['recurringRules', rule({ splits: [{ categoryId: 'c2', amountCents: 1 }] }), 'categories', 'c2'];
  for (const [label, [name, record, target, id]] of Object.entries(cases)) {
    const data = add(remove(register(), target, id, t(10)), name, record);
    assert.equal(liveIds(data, manifest).get(target).has(id), true, label);
  }
});

test('merge row: the same ID twice in one collection refuses the file', () => {
  const data = register({ entries: [entry('e1'), entry('e1')] });
  assert.equal(parse(JSON.stringify(data), manifest).code, 'duplicate-id');
  assert.throws(() => merge(register(), data, manifest), { code: 'duplicate-id' });
});

// ---------------------------------------------------------------- transfers, marks, accounts

test('clearing the two sides of a transfer on two devices keeps both', () => {
  const base = register({ entries: [transfer('x1')] });
  const a = mark(base, 'x1', 'from', 'cleared', t(10));
  const b = mark(base, 'x1', 'to', 'reconciled', t(10));
  const { result, ab } = both(a, b);
  const record = find(result, 'entries', 'x1');
  assert.equal(ab.conflicts.length, 0);
  assert.equal(effectiveMark(record, entries, 'from'), 'cleared');
  assert.equal(effectiveMark(record, entries, 'to'), 'reconciled');
});

test('a transfer amount or account changed against a marked side warns, in either order', () => {
  const base = register({ entries: [transfer('x1')] });
  for (const value of ['cleared', 'reconciled']) {
    for (const side of ['from', 'to']) {
      const marked = mark(base, 'x1', side, value, t(10));
      for (const changes of [{ amountCents: 10001 }, { fromAccountId: 'a3' }, { toAccountId: 'a3' },
        { chargeCents: 1, chargeCategoryId: 'c1' }]) {
        const changed = edit(base, 'entries', 'x1', changes, t(20));
        const { result, ab, ba } = both(marked, changed);
        assert.match(appWarnings(ab).join(), /transfer/i, `${side} ${value}`);
        assert.match(appWarnings(ba).join(), /transfer/i);
        const reads = effectiveMark(find(result, 'entries', 'x1'), entries, side);
        assert.equal(reads, 'cleared');
      }
    }
  }
  // Nothing marked, or only the memo: no money warning.
  const unmarked = appWarnings(both(base, edit(base, 'entries', 'x1', { amountCents: 1 }, t(20))).ab);
  assert.doesNotMatch(unmarked.join(), /transfer|reconciled/i);
  const marked = mark(base, 'x1', 'from', 'cleared', t(10));
  assert.deepEqual(appWarnings(both(marked, edit(base, 'entries', 'x1', { memo: 'm' }, t(20))).ab), []);
});

test('a merge that changes or deletes a reconciled entry warns and reads it as cleared', () => {
  const base = register({ entries: [entry('e1')] });
  const reconciled = mark(base, 'e1', 'status', 'reconciled', t(10));
  const changed = edit(base, 'entries', 'e1', { memo: 'later' }, t(20));
  const { result, ab, ba } = both(reconciled, changed);
  for (const report of [ab, ba]) {
    assert.match(appWarnings(report).join(), /reconciled/);
    assert.ok(report.warnings.some(w => w.type === 'markInvalidated' && w.id === 'e1'));
  }
  const record = find(result, 'entries', 'e1');
  assert.equal(record.status, 'reconciled', 'the stored value is not rewritten');
  assert.equal(effectiveMark(record, entries, 'status'), 'cleared');
  const gone = both(reconciled, remove(base, 'entries', 'e1', t(20)));
  assert.match(appWarnings(gone.ab).join(), /deletes.*reconciled/);
  assert.match(appWarnings(gone.ba).join(), /deletes.*reconciled/);
});

test('reordering a row or setting a posted date neither restores nor drops a reconciled mark', () => {
  const base = register({ entries: [entry('e1'), transfer('x1')] });
  let marked = mark(base, 'e1', 'status', 'reconciled', t(10));
  marked = mark(marked, 'x1', 'from', 'reconciled', t(10));
  let moved = edit(base, 'entries', 'e1', { sortOrder: 7, postedDate: '2026-02-02' }, t(20));
  moved = edit(moved, 'entries', 'x1', { fromSortOrder: 3, fromPostedDate: '2026-02-02', toSortOrder: 1 }, t(20));
  const { result, ab } = both(marked, moved);
  assert.equal(effectiveMark(find(result, 'entries', 'e1'), entries, 'status'), 'reconciled');
  assert.equal(effectiveMark(find(result, 'entries', 'x1'), entries, 'from'), 'reconciled');
  assert.equal(find(result, 'entries', 'e1').sortOrder, 7);
  assert.deepEqual(appWarnings(ab), []);
  // A mark that no longer holds is not brought back by reordering.
  const stale = edit(marked, 'entries', 'e1', { memo: 'changed' }, t(30));
  const after = both(stale, edit(marked, 'entries', 'e1', { sortOrder: 9 }, t(40))).result;
  assert.equal(effectiveMark(find(after, 'entries', 'e1'), entries, 'status'), 'cleared');
});

test('a rename elsewhere cannot reopen a closed account, and a deliberate reopen can', () => {
  const base = register();
  const closed = withRecord(base, 'accounts', 'a1',
    r => S.closeAccount(r, { closedDate: '2026-03-01', closedReason: 'moved' }, t(10)));
  const renamed = edit(base, 'accounts', 'a1', { name: 'Renamed' }, t(20));
  const merged = find(both(closed, renamed).result, 'accounts', 'a1');
  assert.deepEqual([merged.name, merged.status, merged.closedDate, merged.closedReason, merged.closedAt],
    ['Renamed', 'closed', '2026-03-01', 'moved', t(10)]);
  const reopened = withRecord(closed, 'accounts', 'a1', r => S.reopenAccount(r, t(30)));
  const after = find(both(reopened, renamed).result, 'accounts', 'a1');
  assert.deepEqual([after.name, after.status, after.closedDate, after.closedAt], ['Renamed', 'active', undefined, undefined]);
  assert.equal(find(both(reopened, closed).result, 'accounts', 'a1').status, 'active');
});

test('canCloseAccount counts live money on both sides and the charge', () => {
  const data = register({
    accounts: [account('a1', { openingBalanceCents: 2500 }), account('a2', { openingBalanceCents: -9900 }), account('a3')],
    entries: [
      entry('e1'),
      entry('gone', { amountCents: -1, splits: [] }),
      transfer('x1', { chargeCents: 100, chargeCategoryId: 'c1' }),
      transfer('x2', { fromAccountId: 'a2', toAccountId: 'a1', amountCents: 10000 }),
    ],
  });
  const live = remove(data, 'entries', 'gone', t(10));
  assert.equal(S.accountBalanceCents(live, 'a1'), 0);
  assert.equal(S.accountBalanceCents(live, 'a2'), -9900 + 9900 - 10000);
  assert.deepEqual(S.canCloseAccount(live, 'a1'), { ok: true, balanceCents: 0 });
  const owed = S.canCloseAccount(live, 'a2');
  assert.deepEqual([owed.ok, owed.code, owed.balanceCents], [false, 'nonzero-balance', -10000]);
  assert.equal(S.canCloseAccount(live, 'nope').code, 'not-found');
  assert.equal(S.canCloseAccount(remove(live, 'accounts', 'a3', t(10)), 'a3').code, 'not-found');
  const shut = withRecord(live, 'accounts', 'a3', r => S.closeAccount(r, { closedDate: '2026-03-01' }, t(10)));
  assert.equal(S.canCloseAccount(shut, 'a3').code, 'already-closed');
  const huge = register({ accounts: [account('a1', { openingBalanceCents: Number.MAX_SAFE_INTEGER })],
    entries: [entry('e1', { amountCents: 1, splits: [] })] });
  assert.equal(S.accountBalanceCents(huge, 'a1'), null);
  assert.equal(S.canCloseAccount(huge, 'a1').code, 'balance-out-of-range');
});

test('an entry amount and its splits are never mixed between copies', () => {
  const base = register({ entries: [entry('e1')] });
  const a = edit(base, 'entries', 'e1', {
    amountCents: -3000, splits: [{ categoryId: 'c1', amountCents: -1000 }, { categoryId: 'c2', amountCents: -2000 }],
  }, t(10));
  for (const at of [t(20), t(10)]) {
    const b = edit(base, 'entries', 'e1', { splits: [{ categoryId: 'c2', amountCents: -2500 }] }, at);
    const record = find(both(a, b).result, 'entries', 'e1');
    assert.equal(validateSplits(record.amountCents, record.splits).ok, true);
    assert.ok([find(a, 'entries', 'e1'), find(b, 'entries', 'e1')].some(
      one => one.amountCents === record.amountCents && JSON.stringify(one.splits) === JSON.stringify(record.splits),
    ));
  }
});

test('a budget override survives a yearly edit made on another device', () => {
  const base = register({ annualBudgets: [S.makeAnnualBudget({ year: 2026, categoryId: 'c1', annualCents: 1200 }, t(2))] });
  const month = S.makeBudgetMonth({ month: '2026-03', categoryId: 'c1', budgetedCents: 700 }, t(10));
  const a = add(base, 'budgetMonths', month);
  const b = edit(base, 'annualBudgets', 'ab:2026:c1', { annualCents: 2400 }, t(20));
  const { result } = both(a, b);
  assert.equal(result.annualBudgets[0].annualCents, 2400);
  assert.equal(result.budgetMonths[0].budgetedCents, 700);
  // Cleared, then entered again over the deletion mark.
  const cleared = remove(a, 'budgetMonths', month.id, t(30));
  assert.equal(liveIds(both(cleared, a).result, manifest).get('budgetMonths').size, 0);
  const again = withRecord(cleared, 'budgetMonths', month.id,
    r => putRecord(r, { budgetedCents: 700 }, spec('budgetMonths'), t(31)));
  assert.equal(liveIds(both(cleared, again).result, manifest).get('budgetMonths').size, 1);
});

test('a slow clock does not lose an edit', () => {
  const base = register({ entries: [entry('e1', {}, t(5000))] });
  const slow = edit(base, 'entries', 'e1', { memo: 'from the slow clock' }, t(1));
  assert.equal(find(both(base, slow).result, 'entries', 'e1').memo, 'from the slow clock');
  const marked = mark(base, 'e1', 'status', 'reconciled', t(2));
  assert.equal(effectiveMark(find(both(base, marked).result, 'entries', 'e1'), entries, 'status'), 'reconciled');
  const gone = remove(base, 'entries', 'e1', t(1));
  assert.equal(liveIds(both(base, gone).result, manifest).get('entries').size, 0);
});

// ---------------------------------------------------------------- conversion

const converted = (data, at, options = { otherAccountId: 'a2' }, id = 'e1') => {
  const done = S.convertToTransfer(data, id, options, at);
  assert.equal(done.ok, true, done.message);
  return done;
};

test('converting an entry deletes it, links a new transfer and says what is left behind', () => {
  const base = mark(register({ entries: [entry('e1', { memo: 'm', ...bank('fitid', 'F1'), ...bank('txId', 'T1'), postedDate: '2026-02-02',
    sortOrder: 5, enteredBy: 'Pat' })] }), 'e1', 'status', 'reconciled', t(5));
  const before = clone(base);
  const { data, id, dropped } = converted(base, t(10));
  assert.deepEqual(base, before, 'the input is unchanged');
  assert.equal(id, 'conv:e1');
  const old = find(data, 'entries', 'e1');
  const made = find(data, 'entries', 'conv:e1');
  assert.equal(old.convertedTo, 'conv:e1');
  assert.equal(made.convertedFrom, 'e1');
  assert.deepEqual([...liveIds(data, manifest).get('entries')], ['conv:e1']);
  assert.deepEqual(
    [made.type, made.fromAccountId, made.toAccountId, made.amountCents, made.memo, made.enteredBy],
    ['transfer', 'a1', 'a2', 2500, 'm', 'Pat']);
  assert.deepEqual([made.fromFitid, made.fromTxId, made.fromPostedDate, made.fromSortOrder],
    ['F1', 'T1', '2026-02-02', 5]);
  assert.equal(effectiveMark(made, entries, 'from'), 'unreconciled');
  assert.deepEqual(dropped.map(d => d.field).sort(), ['payee', 'splits', 'status']);
  assert.ok(dropped.every(d => typeof d.why === 'string'));
  assert.equal(parse(serialize(data), manifest).ok, true);
  assert.deepEqual(S.doubleCounted(data), []);
});

test('an inflow becomes a transfer into the account, and converting back keeps the cents', () => {
  const base = register({ entries: [entry('e1', { amountCents: 2500, splits: [], ...bank('fitid', 'F1', 2500) })] });
  const there = converted(base, t(10), { otherAccountId: 'a2', chargeCents: 100, chargeCategoryId: 'c1' });
  const made = find(there.data, 'entries', 'conv:e1');
  assert.deepEqual([made.fromAccountId, made.toAccountId, made.amountCents, made.chargeCents, made.toFitid],
    ['a2', 'a1', 2600, 100, 'F1']);
  assert.equal(S.accountBalanceCents(there.data, 'a1'), S.accountBalanceCents(base, 'a1'));
  const back = S.convertToEntry(there.data, 'conv:e1', { accountId: 'a1', payee: 'Example Grocer' }, t(20));
  assert.equal(back.ok, true, back.message);
  const again = find(back.data, 'entries', 'conv:conv:e1');
  assert.deepEqual([again.type, again.accountId, again.amountCents, again.fitid, again.convertedFrom],
    ['entry', 'a1', 2500, 'F1', 'conv:e1']);
  assert.deepEqual(back.dropped.map(d => d.field).sort(), ['chargeCategoryId', 'chargeCents', 'fromAccountId']);
  assert.deepEqual([...liveIds(back.data, manifest).get('entries')], ['conv:conv:e1']);
  const out = S.convertToEntry(there.data, 'conv:e1', { accountId: 'a2' }, t(20));
  assert.equal(find(out.data, 'entries', 'conv:conv:e1').amountCents, -2600);
});

test('conversion refuses what it cannot do safely', () => {
  const data = register({ entries: [entry('e1'), transfer('x1'), entry('zero', { amountCents: 0, splits: [] })] });
  const code = (...args) => S.convertToTransfer(...args).code;
  assert.equal(code(data, 'nope', { otherAccountId: 'a2' }, t(10)), 'not-found');
  assert.equal(code(data, 'x1', { otherAccountId: 'a2' }, t(10)), 'wrong-type');
  assert.equal(code(data, 'zero', { otherAccountId: 'a2' }, t(10)), 'zero-amount');
  assert.equal(code(data, 'e1', { otherAccountId: 'a1' }, t(10)), 'bad-account');
  assert.equal(code(data, 'e1', { otherAccountId: 'nope' }, t(10)), 'bad-account');
  assert.equal(code(data, 'e1', { otherAccountId: 'a2', chargeCents: 2501, chargeCategoryId: 'c1' }, t(10)), 'invalid');
  assert.equal(code(remove(data, 'entries', 'e1', t(5)), 'e1', { otherAccountId: 'a2' }, t(10)), 'not-found');
  const done = converted(data, t(10)).data;
  const revived = edit(done, 'entries', 'e1', { memo: 'back' }, t(20));
  assert.equal(code(revived, 'e1', { otherAccountId: 'a2' }, t(30)), 'already-converted');
  assert.equal(S.convertToEntry(data, 'x1', { accountId: 'a3' }, t(10)).code, 'bad-account');
  assert.equal(S.convertToEntry(data, 'x1', { accountId: 'a1', splits: [{ categoryId: 'c1', amountCents: 1 }] }, t(10)).code,
    'invalid');
  // The converted record was itself converted on: its successor must not be orphaned.
  const onward = S.convertToEntry(done, 'conv:e1', { accountId: 'a1' }, t(15)).data;
  const back = edit(onward, 'entries', 'e1', { memo: 'back' }, t(20));
  assert.equal(code(back, 'e1', { otherAccountId: 'a2' }, t(30)), 'already-converted');
  // Over a deleted converted record: used again, not doubled.
  const redo = converted(remove(revived, 'entries', 'conv:e1', t(25)), t(30), { otherAccountId: 'a3' });
  assert.equal(redo.data.entries.filter(r => r.id === 'conv:e1').length, 1);
  assert.equal(find(redo.data, 'entries', 'conv:e1').toAccountId, 'a3');
  assert.deepEqual([...liveIds(redo.data, manifest).get('entries')].sort(), ['conv:e1', 'x1', 'zero']);
});

test('a conversion passes the store, and applies over a deleted converted record', async () => {
  const { store } = await storeWith(register({ entries: [entry('e1')] }));
  const done = await store.change(d => S.convertToTransfer(d, 'e1', { otherAccountId: 'a2' }, NOW).data);
  assert.equal(done.ok, true, done.message);
  await store.change(d => edit(remove(d, 'entries', 'conv:e1', t(100_001)), 'entries', 'e1', { memo: 'back' }, t(100_002)));
  const redo = await store.change(d => S.convertToTransfer(d, 'e1', { otherAccountId: 'a3' }, t(100_003)).data);
  assert.equal(redo.ok, true, redo.message);
});

test('converting on one device while editing on another warns, whichever came first', () => {
  const base = register({ entries: [entry('e1')] });
  const there = converted(base, t(20)).data;
  // Edited after the conversion: the old record returns, and the money is there twice.
  const later = edit(base, 'entries', 'e1', { memo: 'edited' }, t(30));
  const after = both(there, later);
  for (const report of [after.ab, after.ba]) assert.match(appWarnings(report).join(), /twice/);
  assert.deepEqual(S.doubleCounted(after.result), [{ oldId: 'e1', newId: 'conv:e1' }]);
  assert.equal(find(after.result, 'entries', 'e1').convertedTo, 'conv:e1', 'the link survives the edit');
  // Edited before the conversion: the deletion wins, and the edit is not in the new record.
  const earlier = edit(base, 'entries', 'e1', { amountCents: -9999, splits: [] }, t(10));
  const before = both(there, earlier);
  for (const report of [before.ab, before.ba]) assert.match(appWarnings(report).join(), /may not be in/);
  assert.deepEqual([...liveIds(before.result, manifest).get('entries')], ['conv:e1']);
  assert.equal(find(before.result, 'entries', 'e1').amountCents, -9999, 'the edit is kept on the deleted record');
  // No edit on the other device: nothing to say.
  assert.deepEqual(appWarnings(both(there, base).ab), []);
  assert.deepEqual(appWarnings(both(there, base).ba), []);
});

test('converting on one device while deleting on another warns that the new record remains', () => {
  const base = register({ entries: [entry('e1')] });
  const there = converted(base, t(20)).data;
  for (const at of [t(10), t(30)]) {
    const { result, ab, ba } = both(there, remove(base, 'entries', 'e1', at));
    for (const report of [ab, ba]) assert.match(appWarnings(report).join(), /deleted on the other/);
    assert.deepEqual([...liveIds(result, manifest).get('entries')], ['conv:e1']);
  }
});

test('converting on both devices makes one record', () => {
  const base = register({ entries: [entry('e1')] });
  const a = converted(base, t(10)).data;
  for (const [at, other] of [[t(20), 'a2'], [t(20), 'a3'], [t(10), 'a2']]) {
    const b = converted(base, at, { otherAccountId: other }).data;
    const { result } = both(a, b);
    assert.deepEqual(result.entries.map(r => r.id), ['conv:e1', 'e1']);
    assert.deepEqual([...liveIds(result, manifest).get('entries')], ['conv:e1']);
    assert.deepEqual(S.doubleCounted(result), []);
  }
});

// ---------------------------------------------------------------- store: identity, preview, restore

test('a different file or app and a newer version are refused; a blank store adopts', async () => {
  const data = register({ entries: [entry('e1')], settings: { weekStart: 'monday', updatedAt: t(5) } });
  const { store, backend } = await storeWith(data);
  const before = dump(backend);
  const tries = [
    [{ ...data, fileId: 'file-2' }, 'different-file'], [{ ...data, app: 'another-app' }, 'wrong-app'],
    [{ ...data, schemaVersion: 99 }, 'newer-version'],
  ];
  for (const [other, code] of tries) assert.equal((await store.previewMerge(JSON.stringify(other))).code, code);
  assert.equal(dump(backend), before);
  for (const start of [null, S.createRegister({ fileId: 'blank-1' })]) {
    const blank = await storeWith(start);
    const review = await blank.store.previewMerge(serialize(data));
    assert.equal(review.kind, 'adopt', review.message);
    assert.equal((await blank.store.applyMerge(review)).ok, true);
    const state = await blank.store.load();
    assert.equal(state.data.fileId, 'file-1');
    assert.equal(S.weekStart(state.data), 'monday');
  }
});

test('preview, cancel and a failed apply change nothing', async () => {
  const data = register({ entries: [entry('e1')] });
  const { store, backend } = await storeWith(data);
  const before = dump(backend);
  const other = add(edit(data, 'entries', 'e1', { memo: 'theirs' }, t(10)), 'entries', entry('e2'));
  const review = await store.previewMerge(serialize(other));
  assert.equal(review.ok, true);
  assert.equal(dump(backend), before);
  backend.failWrites = true;
  await assert.rejects(store.applyMerge(review));
  assert.equal(dump(backend), before);
  backend.failWrites = false;
  const tie = withRecord(data, 'entries', 'e1', r => ({ ...r, memo: 'clash' }));
  assert.equal((await store.applyMerge(await store.previewMerge(serialize(tie)))).code, 'unresolved-conflicts');
  assert.equal((await store.previewMerge('{broken')).code, 'malformed');
  const bad = edit(data, 'entries', 'e1', { amountCents: -1 }, t(10));
  assert.equal((await store.previewMerge(JSON.stringify(bad))).code, 'invalid-record');
  assert.equal(dump(backend), before);
  await store.change(d => add(d, 'entries', entry('e3', {}, NOW)));
  assert.equal((await store.applyMerge(review)).code, 'changed');
});

test('unreadable stored data is not overwritten', async () => {
  const good = serialize(register());
  const unsafe = good.replace('"openingBalanceCents": 0', '"openingBalanceCents": 0.5');
  for (const raw of ['{broken', unsafe, '']) {
    const backend = memoryBackend({ data: raw });
    const store = openStore({ manifest, backend, now: () => NOW });
    const state = await store.load();
    assert.equal(state.state, 'readonly');
    assert.equal(state.raw, raw);
    for (const call of [store.create(register()), store.change(d => d), store.previewMerge(good),
      store.previewRestore(good, [])]) {
      assert.equal((await call).ok, false);
    }
    assert.deepEqual(backend.dump(), { data: raw });
  }
});

test('restoring an older or deleted record brings it back and survives the next merge', async () => {
  const backup = mark(register({ entries: [entry('e1', { memo: 'old' }), transfer('x1')] }),
    'e1', 'status', 'reconciled', t(5));
  const now = remove(edit(backup, 'entries', 'e1', { memo: 'new' }, t(10)), 'entries', 'x1', t(10));
  const { store } = await storeWith(now);
  const review = await store.previewRestore(serialize(backup),
    [{ collection: 'entries', id: 'e1' }, { collection: 'entries', id: 'x1' }]);
  assert.equal(review.ok, true, review.message);
  assert.equal((await store.applyMerge(review)).ok, true);
  const restored = (await store.load()).data;
  const live = liveIds(restored, manifest).get('entries');
  assert.deepEqual([...live].sort(), ['e1', 'x1']);
  assert.equal(find(restored, 'entries', 'e1').memo, 'old');
  assert.equal(effectiveMark(find(restored, 'entries', 'e1'), entries, 'status'), 'reconciled');
  const next = both(restored, now).result;
  assert.equal(find(next, 'entries', 'e1').memo, 'old');
  assert.equal(liveIds(next, manifest).get('entries').has('x1'), true);
});

// ---------------------------------------------------------------- conversions that merges and restores bring back

const back = (data, id, at, accountId = 'a1') => {
  const done = S.convertToEntry(data, id, { accountId }, at);
  assert.equal(done.ok, true, done.message);
  return done.data;
};
const liveEntries = data => [...liveIds(data, manifest).get('entries')].sort();

test('a converted record that comes back warns, whatever it holds', () => {
  const base = register({ entries: [entry('e1', { memo: '' })] });
  const there = converted(base, t(20)).data;
  // Edited and put back as it was.
  const reverted = edit(edit(base, 'entries', 'e1', { memo: 'x' }, t(30)), 'entries', 'e1', { memo: '' }, t(31));
  // A recurring bill entered again on a device that did not know of the conversion.
  const id = S.recurringEntryId('r1', '2026-02-15');
  const bills = register({ entries: [entry(id, {}, t(10))] });
  const billThere = converted(bills, t(20), { otherAccountId: 'a2' }, id).data;
  const again = register({ entries: [entry(id, {}, t(30))] });
  for (const [a, b, old] of [[there, reverted, 'e1'], [billThere, again, id]]) {
    const { result, ab, ba } = both(a, b);
    for (const report of [ab, ba]) assert.match(appWarnings(report).join(), /twice/);
    assert.deepEqual(S.doubleCounted(result), [{ oldId: old, newId: S.convertedId(old) }]);
  }
});

test('a restore that brings a converted record back warns, and doubleCounted finds it', async () => {
  const backup = register({ entries: [entry('e1')] });
  const { store } = await storeWith(converted(backup, t(20)).data);
  const review = await store.previewRestore(serialize(backup), [{ collection: 'entries', id: 'e1' }]);
  assert.match(appWarnings(review.report).join(), /twice/);
  assert.equal(find(review.result, 'entries', 'e1').convertedTo, undefined, 'the restore takes the link away');
  assert.deepEqual(S.doubleCounted(review.result), [{ oldId: 'e1', newId: 'conv:e1' }]);
});

test('two revived copies of a converted record, alike in content, still warn', () => {
  const base = register({ entries: [entry('e1', { memo: '' })] });
  const revived = edit(converted(base, t(20)).data, 'entries', 'e1', { memo: 'x' }, t(30));
  const reverted = edit(edit(revived, 'entries', 'e1', { memo: 'y' }, t(40)), 'entries', 'e1', { memo: 'x' }, t(41));
  const { ab, ba } = both(revived, reverted);
  for (const report of [ab, ba]) assert.match(appWarnings(report).join(), /twice/);
});

test('doubleCounted follows a chain of conversions through deleted records', () => {
  const base = register({ entries: [entry('e1')] });
  const chain = back(converted(base, t(20)).data, 'conv:e1', t(25));
  const late = edit(base, 'entries', 'e1', { memo: 'late' }, t(30));
  const { result } = both(chain, late);
  assert.deepEqual(liveEntries(result), ['conv:conv:e1', 'e1']);
  assert.deepEqual(S.doubleCounted(result), [{ oldId: 'e1', newId: 'conv:conv:e1' }]);
  // Links that go round do not go round for ever.
  const loop = register({ entries: [
    { ...entry('p'), convertedFrom: 'q', linkUpdatedAt: t(2) }, { ...entry('q'), convertedFrom: 'p', linkUpdatedAt: t(2) },
  ] });
  assert.deepEqual(S.doubleCounted(loop), [{ oldId: 'q', newId: 'p' }, { oldId: 'p', newId: 'q' }]);
  assert.deepEqual(S.lostConversions(loop, loop, loop), []);
});

test('two sides that undo a double count differently are reported as losing it', () => {
  const base = register({ entries: [entry('e1'), entry('other')] });
  const doubled = merge(converted(base, t(20)).data, edit(base, 'entries', 'e1', { memo: 'x' }, t(30)), manifest,
    { now: NOW }).result;
  const a = remove(doubled, 'entries', 'conv:e1', t(40));
  const b = remove(doubled, 'entries', 'e1', t(41));
  for (const [mine, theirs] of [[a, b], [b, a]]) {
    const { result } = merge(mine, theirs, manifest, { now: NOW });
    assert.deepEqual(liveEntries(result), ['other']);
    const lost = S.lostConversions(mine, theirs, result);
    assert.equal(lost.length, 1);
    assert.deepEqual(lost[0].ids, ['conv:e1', 'e1']);
    assert.equal(lost[0].liveInBase.length, 1);
    assert.equal(lost[0].liveInIncoming.length, 1);
  }
  // Deleted on one side only, or a record that was never converted: not reported.
  assert.deepEqual(S.lostConversions(a, doubled, merge(a, doubled, manifest, { now: NOW }).result), []);
  const gone = remove(base, 'entries', 'other', t(50));
  assert.deepEqual(S.lostConversions(base, gone, merge(base, gone, manifest, { now: NOW }).result), []);
});

test('conversion is refused only while a successor is live', () => {
  const base = register({ entries: [entry('e1')] });
  const chain = back(converted(base, t(10)).data, 'conv:e1', t(11));
  const revived = data => edit(data, 'entries', 'e1', { memo: 'b' }, t(20));
  assert.equal(S.convertToTransfer(revived(chain), 'e1', { otherAccountId: 'a2' }, t(30)).code, 'already-converted');
  const dead = revived(remove(chain, 'entries', 'conv:conv:e1', t(12)));
  const { data } = converted(dead, t(30));
  assert.deepEqual(liveEntries(data), ['conv:e1']);
  assert.equal(find(data, 'entries', 'conv:e1').convertedTo, undefined);
});

test('a reused converted record keeps nothing of what it held before', () => {
  const base = register({ entries: [entry('e1')] });
  let data = converted(base, t(10)).data;
  data = mark(data, 'conv:e1', 'from', 'cleared', t(11));
  data = edit(data, 'entries', 'conv:e1', { fromPostedDate: '2026-02-02', toSortOrder: 4 }, t(12));
  data = edit(remove(data, 'entries', 'conv:e1', t(13)), 'entries', 'e1', { memo: 'b' }, t(14));
  const made = find(converted(data, t(20)).data, 'entries', 'conv:e1');
  assert.deepEqual([made.fromStatus, made.fromStatusBasis, made.fromPostedDate, made.toSortOrder],
    [undefined, undefined, undefined, undefined]);
});

test('converting back from either side names the account that loses its line', () => {
  const data = register({ entries: [transfer('x1')] });
  for (const [keep, lose] of [['a1', 'toAccountId'], ['a2', 'fromAccountId']]) {
    const done = S.convertToEntry(data, 'x1', { accountId: keep }, t(10));
    assert.deepEqual(done.dropped.map(d => d.field), [lose]);
  }
  const ghost = register({ entries: [transfer('x1', { toAccountId: 'ghost' })] });
  assert.equal(S.convertToEntry(ghost, 'x1', { accountId: 'ghost' }, t(10)).code, 'bad-account');
});

test('a bank ID is not a change: a reconciled entry or side stays reconciled, merged with other devices too', () => {
  const base = register({ entries: [entry('e1'), transfer('x1')] });
  let marked = mark(base, 'e1', 'status', 'reconciled', t(10));
  marked = mark(mark(marked, 'x1', 'from', 'reconciled', t(10)), 'x1', 'to', 'reconciled', t(10));
  // Attached on this device, and on another that has not seen the marks.
  let here = edit(marked, 'entries', 'e1', { ...bank('fitid', 'F1'), ...bank('txId', 'T1') }, t(20));
  here = edit(here, 'entries', 'x1', { ...bank('fromFitid', 'F2', ...FROM), ...bank('fromTxId', 'T2', ...FROM) }, t(20));
  const there = edit(edit(base, 'entries', 'x1', { ...bank('toFitid', 'F3', ...TO), ...bank('toTxId', 'T3', ...TO) }, t(30)),
    'entries', 'e1', bank('txId', 'T1'), t(5));
  const { result, ab, ba } = both(here, there);
  const e1 = find(result, 'entries', 'e1');
  const x1 = find(result, 'entries', 'x1');
  assert.deepEqual([e1.fitid, e1.txId, x1.fromFitid, x1.fromTxId, x1.toFitid, x1.toTxId],
    ['F1', 'T1', 'F2', 'T2', 'F3', 'T3']);
  for (const [record, group] of [[e1, 'status'], [x1, 'from'], [x1, 'to']]) {
    assert.equal(effectiveMark(record, entries, group), 'reconciled', group);
  }
  for (const report of [ab, ba]) {
    assert.deepEqual(appWarnings(report), []);
    assert.deepEqual(report.warnings.filter(w => w.type === 'markInvalidated'), []);
  }
  // Money, date and account changes still un-reconcile.
  for (const changes of [{ amountCents: -1, splits: [] }, { date: '2026-02-09' }, { accountId: 'a3' }]) {
    const after = both(marked, edit(here, 'entries', 'e1', changes, t(40))).result;
    assert.equal(effectiveMark(find(after, 'entries', 'e1'), entries, 'status'), 'cleared', Object.keys(changes)[0]);
  }
  for (const changes of [{ amountCents: 1 }, { date: '2026-02-09' }, { fromAccountId: 'a3' }, { toAccountId: 'a3' }]) {
    const after = find(both(marked, edit(here, 'entries', 'x1', changes, t(40))).result, 'entries', 'x1');
    assert.equal(effectiveMark(after, entries, 'from'), 'cleared', Object.keys(changes)[0]);
    assert.equal(effectiveMark(after, entries, 'to'), 'cleared');
  }
});

test('the store raises no mark warning when a bank ID is attached', async () => {
  const { store } = await storeWith(mark(register({ entries: [entry('e1')] }), 'e1', 'status', 'reconciled', t(10)));
  const done = await store.change(d => attach(d, 'e1', { fitid: 'F1' }, NOW));
  assert.deepEqual([done.ok, done.written, done.warnings], [true, true, []]);
});

test('conversion carries bank IDs across and back, per side', () => {
  const base = register({ entries: [entry('e1', { ...bank('fitid', 'F1'), ...bank('txId', 'T1') })] });
  const there = converted(base, t(10)).data;
  const made = find(there, 'entries', 'conv:e1');
  assert.deepEqual([made.fromFitid, made.fromTxId, made.fromFitidUpdatedAt, made.fromTxIdUpdatedAt], ['F1', 'T1', t(10), t(10)]);
  const again = find(back(there, 'conv:e1', t(20)), 'entries', 'conv:conv:e1');
  assert.deepEqual([again.fitid, again.txId, again.fitidUpdatedAt, again.txIdUpdatedAt], ['F1', 'T1', t(20), t(20)]);
  const two = register({ entries: [transfer('x1', { ...bank('toFitid', 'F9', ...TO), ...bank('toTxId', 'T9', ...TO) })] });
  const in2 = find(back(two, 'x1', t(20), 'a2'), 'entries', 'conv:x1');
  assert.deepEqual([in2.fitid, in2.txId], ['F9', 'T9']);
});

// ---------------------------------------------------------------- openings and debts

test('a rename merged with an opening balance correction keeps both', () => {
  const base = register();
  const fixed = edit(base, 'accounts', 'a1', { openingBalanceCents: 123456, openingDate: '2026-01-02' }, t(10));
  const renamed = edit(base, 'accounts', 'a1', { name: 'Renamed' }, t(20));
  const record = find(both(fixed, renamed).result, 'accounts', 'a1');
  assert.deepEqual([record.name, record.openingBalanceCents, record.openingDate, record.openingUpdatedAt],
    ['Renamed', 123456, '2026-01-02', t(10)]);
});

test('entries dated before an account opened still count, and are listed for a warning', () => {
  const data = register({
    accounts: [account('a1', { openingDate: '2026-02-01' }), account('a2', { openingDate: '2026-03-01' }), account('a3')],
    entries: [
      entry('early', { date: '2026-01-31' }), entry('same', { date: '2026-02-01' }),
      transfer('x1', { date: '2026-01-15' }), entry('gone', { date: '2026-01-01' }),
    ],
  });
  const live = remove(data, 'entries', 'gone', t(10));
  assert.equal(S.accountBalanceCents(live, 'a1'), -2500 - 2500 - 10000);
  const early = { id: 'early', accountId: 'a1', date: '2026-01-31', openingDate: '2026-02-01' };
  assert.deepEqual(S.beforeOpening(live, find(live, 'entries', 'early')), [early]);
  assert.deepEqual(S.beforeOpening(live, find(live, 'entries', 'same')), []);
  assert.deepEqual(S.entriesBeforeOpening(live), [
    early,
    { id: 'x1', accountId: 'a1', date: '2026-01-15', openingDate: '2026-02-01' },
    { id: 'x1', accountId: 'a2', date: '2026-01-15', openingDate: '2026-03-01' },
  ]);
  // A row not yet saved, as in an import preview.
  assert.equal(S.beforeOpening(live, { type: 'entry', accountId: 'a2', date: '2026-02-28' }).length, 1);
  assert.deepEqual(S.beforeOpening(live, { type: 'entry', accountId: 'ghost', date: '2026-02-28' }), []);
});

test('debts are stored negative, and an overpaid card is still valid', () => {
  assert.equal(S.openingFromOwed(250000), -250000);
  assert.equal(S.openingFromOwed(-1500), 1500);
  assert.ok(Object.is(S.openingFromOwed(0), 0));
  for (const bad of [1.5, 2 ** 53, '100', undefined]) assert.throws(() => S.openingFromOwed(bad));
  assert.ok(account('card', { type: 'credit', openingBalanceCents: 500 }));
  const data = register({
    accounts: [
      account('a1', { openingBalanceCents: 50000 }),
      account('a2', { type: 'loan', openingBalanceCents: S.openingFromOwed(100000) }),
      account('a3', { type: 'credit', openingBalanceCents: S.openingFromOwed(3000) }),
    ],
    entries: [entry('pay', { amountCents: -5000, splits: [] })],
  });
  const { data: paid } = converted(data, t(10), { otherAccountId: 'a2', chargeCents: 1000, chargeCategoryId: 'c1' }, 'pay');
  assert.deepEqual([S.accountBalanceCents(paid, 'a1'), S.accountBalanceCents(paid, 'a2')], [45000, -96000]);
  const spent = add(data, 'entries', transfer('adv', { fromAccountId: 'a3', toAccountId: 'a1', amountCents: 2000 }));
  assert.equal(S.accountBalanceCents(spent, 'a3'), -5000);
});

test('rule templates, active rules and import profiles are checked', () => {
  const rule = find(everything(), 'recurringRules', 'r1');
  const check = changes => spec('recurringRules').validate({ ...rule, ...changes });
  assert.notDeepEqual(check({ template: { amountCents: 10, splits: [{ categoryId: 'c1', amountCents: 9 }] } }), []);
  assert.notDeepEqual(check({ nextDueDate: undefined }), []);
  assert.deepEqual(check({ nextDueDate: undefined, active: false }), []);
  const profile = find(everything(), 'importProfiles', 'p1');
  for (const changes of [{ outflowCol: 'o', inflowCol: 'i' }, { amountCol: undefined, outflowCol: 'o' },
    { amountCol: undefined, inflowCol: 'i' }, { outflowCol: 'o' }]) {
    assert.notDeepEqual(spec('importProfiles').validate({ ...profile, ...changes }), [], JSON.stringify(changes));
  }
});

// ---------------------------------------------------------------- whole-data checks

test('conversion refuses a category that is not there', () => {
  const data = register({ entries: [entry('e1'), transfer('x1')] });
  const gone = remove(add(data, 'categories', category('c3')), 'categories', 'c3', t(5));
  for (const categoryId of ['nope', 'c3']) {
    assert.equal(S.convertToTransfer(gone, 'e1', { otherAccountId: 'a2', chargeCents: 5, chargeCategoryId: categoryId },
      t(10)).code, 'bad-category');
    assert.equal(S.convertToEntry(gone, 'x1', { accountId: 'a1', splits: [{ categoryId, amountCents: -10000 }] },
      t(10)).code, 'bad-category');
  }
});

test('missingReferences lists live records that point at nothing', () => {
  assert.deepEqual(S.missingReferences(everything()), []);
  const data = register({ entries: [entry('q', { accountId: 'ghost',
    splits: [{ categoryId: 'nope', amountCents: -2500 }] })] });
  const expected = [
    { collection: 'entries', id: 'q', target: 'accounts', targetId: 'ghost' },
    { collection: 'entries', id: 'q', target: 'categories', targetId: 'nope' },
  ];
  assert.deepEqual(S.missingReferences(data), expected);
  assert.deepEqual(S.missingReferences(remove(data, 'entries', 'q', t(10))), []);
});

test('closedWithBalance warns of money in closed accounts and leaves them closed', () => {
  const close = (data, id) => withRecord(data, 'accounts', id, r => S.closeAccount(r, { closedDate: '2026-03-01' }, t(20)));
  const closed = close(close(register(), 'a1'), 'a2');
  assert.deepEqual(S.closedWithBalance(closed), []);
  assert.deepEqual(S.closedWithBalance(add(register(), 'entries', entry('n'))), [], 'an open account');
  const late = add(register(), 'entries', entry('n', {}, t(15)));
  const { result } = both(closed, late);
  assert.deepEqual(S.closedWithBalance(result), [{ accountId: 'a1', balanceCents: -2500 }]);
  assert.equal(find(result, 'accounts', 'a1').status, 'closed');
  assert.deepEqual(S.closedWithBalance(remove(result, 'accounts', 'a3', t(30))).length, 1);
});

// ---------------------------------------------------------------- minor groups and re-imports

const liveOf = data => liveIds(data, manifest).get('entries');
const addAll = (data, found) => found.reduce((d, one) => add(d, 'entries', one.record), data);

test('bank IDs, posted dates and row order never restore a deleted record; a status mark does', () => {
  const base = register({ entries: [entry('e1'), transfer('x1')] });
  const gone = remove(remove(base, 'entries', 'e1', t(10)), 'entries', 'x1', t(10));
  for (const [id, changes] of [
    ['e1', bank('fitid', 'F')], ['e1', bank('txId', 'T')], ['e1', { postedDate: '2026-02-03' }], ['e1', { sortOrder: 2 }],
    ['x1', bank('fromFitid', 'F', ...FROM)], ['x1', bank('fromTxId', 'T', ...FROM)],
    ['x1', bank('toFitid', 'F', ...TO)], ['x1', bank('toTxId', 'T', ...TO)],
    ['x1', { fromPostedDate: '2026-02-03' }], ['x1', { toPostedDate: '2026-02-03' }],
    ['x1', { fromSortOrder: 2 }], ['x1', { toSortOrder: 2 }],
  ]) {
    const { result } = both(gone, edit(base, 'entries', id, changes, t(20)));
    assert.equal(liveOf(result).has(id), false, Object.keys(changes)[0]);
    assert.equal(find(result, 'entries', id)[Object.keys(changes)[0]], Object.values(changes)[0], 'the value is kept');
  }
  assert.equal(liveOf(both(gone, mark(base, 'e1', 'status', 'cleared', t(20))).result).has('e1'), true);
});

test('one bank ID cannot erase the other', () => {
  const base = register({ entries: [entry('e1'), transfer('x1')] });
  const a = edit(edit(base, 'entries', 'e1', bank('fitid', 'F'), t(10)), 'entries', 'x1',
    { ...bank('fromFitid', 'F', ...FROM), ...bank('toTxId', 'T2', ...TO) }, t(10));
  const b = edit(edit(base, 'entries', 'e1', bank('txId', 'T'), t(20)), 'entries', 'x1',
    { ...bank('fromTxId', 'T', ...FROM), ...bank('toFitid', 'F2', ...TO) }, t(20));
  const { result } = both(a, b);
  const e1 = find(result, 'entries', 'e1');
  const x1 = find(result, 'entries', 'x1');
  assert.deepEqual([e1.fitid, e1.txId, x1.fromFitid, x1.fromTxId, x1.toFitid, x1.toTxId], ['F', 'T', 'F', 'T', 'F2', 'T2']);
});

test('a bank ID that arrives for a deleted entry is a new entry, the same on every device', async () => {
  const base = register({ entries: [entry('e1', { memo: 'm' })] });
  const gone = remove(base, 'entries', 'e1', t(10));
  const imported = edit(base, 'entries', 'e1', { ...bank('fitid', 'F1'), postedDate: '2026-02-02' }, t(20));
  const { result } = both(gone, imported);
  const found = S.reimports(result);
  assert.equal(found.length, 1);
  const [{ oldId, record }] = found;
  assert.equal(oldId, 'e1');
  assert.deepEqual(
    [record.id, record.type, record.accountId, record.amountCents, record.date, record.payee, record.memo, record.fitid,
      record.postedDate, record.splits, record.reimportedFrom],
    ['reimp:e1', 'entry', 'a1', -2500, '2026-02-01', 'Example Grocer', 'm', 'F1', '2026-02-02',
      [{ categoryId: 'c1', amountCents: -2500, memo: '' }], 'e1']);
  assert.equal(effectiveMark(record, entries, 'status'), 'cleared');
  // Built from the data alone, so two devices make one record with nothing to ask.
  const added = addAll(result, found);
  assert.equal(parse(serialize(added), manifest).ok, true);
  const two = both(added, addAll(both(imported, gone).result, S.reimports(result)));
  assert.equal(two.ab.conflicts.length, 0);
  assert.deepEqual([...liveOf(two.result)], ['reimp:e1']);
  assert.deepEqual(S.reimports(added), []);
  assert.deepEqual(S.doubleCounted(added), []);
  const { store } = await storeWith(result);
  const done = await store.change(d => addAll(d, S.reimports(d)));
  assert.equal(done.written, true, done.message);
});

test('a re-import never overrides what was done to it, and is not added again once deleted', () => {
  const base = register({ entries: [entry('e1')] });
  const merged = both(remove(base, 'entries', 'e1', t(10)), attach(base, 'e1', { fitid: 'F1' }, t(20))).result;
  const fresh = addAll(merged, S.reimports(merged));
  const edited = edit(fresh, 'entries', 'reimp:e1', { memo: 'mine' }, t(30));
  assert.equal(find(both(edited, fresh).result, 'entries', 'reimp:e1').memo, 'mine');
  const deleted = remove(fresh, 'entries', 'reimp:e1', t(30));
  assert.deepEqual(S.reimports(deleted), []);
  // A device that makes it again, without having seen the deletion, does not bring it back.
  assert.equal(liveOf(both(deleted, fresh).result).has('reimp:e1'), false);
  // Nor does a later import on a device that missed that deletion too.
  const again = both(deleted, attach(fresh, 'reimp:e1', { txId: 'T1' }, t(40))).result;
  assert.equal(liveOf(again).has('reimp:e1'), false);
  assert.deepEqual(S.reimports(again), []);
});

test('no re-import where a live record already has that bank ID on that account', () => {
  const base = register({ entries: [entry('e1'), entry('e2')] });
  const merged = both(remove(base, 'entries', 'e1', t(10)), attach(base, 'e1', { fitid: 'F1', txId: 'T1' }, t(20))).result;
  assert.equal(S.reimports(merged).length, 1);
  for (const ids of [{ fitid: 'F1' }, { txId: 'T1' }]) {
    assert.deepEqual(S.reimports(attach(merged, 'e2', ids, t(30))), []);
  }
  for (const over of [bank('fromFitid', 'F1', ...FROM), { fromAccountId: 'a2', toAccountId: 'a1', ...bank('toTxId', 'T1', 10000, 'a1') }]) {
    assert.deepEqual(S.reimports(add(merged, 'entries', transfer('x9', over))), []);
  }
  // Another account is another transaction; the other kind of ID is the same one.
  assert.equal(S.reimports(edit(merged, 'entries', 'e2', { accountId: 'a2', ...bank('fitid', 'F1', -2500, 'a2') }, t(30))).length, 1);
  assert.deepEqual(S.reimports(attach(merged, 'e2', { txId: 'F1' }, t(30))), []);
  // Two deleted records with one bank ID make one new entry.
  const both2 = both(remove(remove(base, 'entries', 'e1', t(10)), 'entries', 'e2', t(10)),
    edit(attach(base, 'e1', { fitid: 'F1' }, t(20)), 'entries', 'e2', bank('fitid', 'F1'), t(20))).result;
  assert.deepEqual(S.reimports(both2).map(r => r.record.id), ['reimp:e1']);
  assert.deepEqual(S.reimports(remove(addAll(both2, S.reimports(both2)), 'entries', 'reimp:e1', t(30))), []);
});

test('an ID that was there before the deletion is not re-imported', () => {
  const data = register({ entries: [entry('e1', bank('fitid', 'F1'))] });
  assert.deepEqual(S.reimports(remove(data, 'entries', 'e1', t(10))), []);
});

test('each side of a deleted transfer that got a bank ID becomes its own entry', () => {
  const base = register({ entries: [transfer('x1', { chargeCents: 100, chargeCategoryId: 'c2', memo: 'm' })] });
  const gone = remove(base, 'entries', 'x1', t(10));
  const imported = edit(base, 'entries', 'x1', { ...bank('fromFitid', 'FF', ...FROM), ...bank('toTxId', 'TT', 9900, 'a2'),
    toPostedDate: '2026-02-04' }, t(20));
  const { result } = both(gone, imported);
  const found = S.reimports(result);
  assert.deepEqual(found.map(f => [f.record.id, f.side, f.record.accountId, f.record.amountCents, f.record.fitid,
    f.record.txId, f.record.postedDate, f.record.splits.length]), [
    ['reimp:x1:from', 'from', 'a1', -10000, 'FF', undefined, undefined, 0],
    ['reimp:x1:to', 'to', 'a2', 9900, undefined, 'TT', '2026-02-04', 0],
  ]);
  const one = both(gone, edit(base, 'entries', 'x1', bank('toFitid', 'F', 9900, 'a2'), t(20))).result;
  assert.deepEqual(S.reimports(one).map(f => f.record.id), ['reimp:x1:to']);
});

test('a converted record is re-imported only when nothing converted from it is live', () => {
  const base = register({ entries: [entry('e1')] });
  const there = converted(base, t(10)).data;
  const imported = attach(base, 'e1', { fitid: 'F1' }, t(20));
  const merged = both(there, imported).result;
  assert.deepEqual([...liveOf(merged)], ['conv:e1']);
  assert.deepEqual(S.reimports(merged), []);
  // Converted on further: the successor two steps on is live.
  assert.deepEqual(S.reimports(both(back(there, 'conv:e1', t(12)), imported).result), []);
  const dead = both(remove(there, 'entries', 'conv:e1', t(15)), imported).result;
  assert.deepEqual(S.reimports(dead).map(f => f.record.id), ['reimp:e1']);
});

test('a revived original beside its re-import counts twice, and is reported', () => {
  const base = register({ entries: [entry('e1')] });
  const merged = both(remove(base, 'entries', 'e1', t(10)), attach(base, 'e1', { fitid: 'F1' }, t(20))).result;
  const fresh = addAll(merged, S.reimports(merged));
  const revived = both(fresh, mark(base, 'e1', 'status', 'cleared', t(30))).result;
  assert.deepEqual(S.doubleCounted(revived), [{ oldId: 'e1', newId: 'reimp:e1' }]);
  // Converted on, it is still found.
  const onward = converted(revived, t(40), { otherAccountId: 'a2' }, 'reimp:e1').data;
  assert.deepEqual(S.doubleCounted(onward), [{ oldId: 'e1', newId: 'conv:reimp:e1' }]);
});

// ---------------------------------------------------------------- bank IDs and what the bank said

test('a bank ID is never without what the bank said', async () => {
  for (const [record, field] of [[entry('e1'), 'fitid'], [entry('e1'), 'txId'], [transfer('x1'), 'fromFitid'],
    [transfer('x1'), 'fromTxId'], [transfer('x1'), 'toFitid'], [transfer('x1'), 'toTxId']]) {
    const whole = bank(field, 'F1');
    assert.deepEqual(entries.validate({ ...record, ...whole }), []);
    for (const key of Object.keys(whole)) {
      assert.notDeepEqual(entries.validate({ ...record, ...whole, [key]: undefined }), [], `without ${key}`);
      assert.notDeepEqual(entries.validate({ ...record, [key]: whole[key] }), [], `only ${key}`);
    }
    for (const bad of [{ [field]: '' }, { [`${field}Cents`]: 1.5 }, { [`${field}AccountId`]: '' }]) {
      assert.notDeepEqual(entries.validate({ ...record, ...whole, ...bad }), []);
    }
  }
  assert.throws(() => entry('e1', { fitid: 'F1' }), /fitid/);
  const { store } = await storeWith(register({ entries: [entry('e1')] }));
  assert.equal((await store.change(d => edit(d, 'entries', 'e1', { fitid: 'F1' }, NOW))).ok, false);
});

test('attachBankId stores the ID with the cents and account, on the side of that account', () => {
  const given = { fitid: 'F1', txId: 'T1', cents: -2600, accountId: 'a1' };
  const made = S.attachBankId(entry('e1'), given, t(10));
  assert.deepEqual([made.fitid, made.fitidCents, made.fitidAccountId, made.txId, made.txIdCents, made.txIdAccountId],
    ['F1', -2600, 'a1', 'T1', -2600, 'a1']);
  assert.deepEqual([made.amountCents, made.updatedAt, made.fitidUpdatedAt], [-2500, t(2), t(10)]);
  const to = S.attachBankId(transfer('x1'), { fitid: 'F2', cents: 9900, accountId: 'a2' }, t(10));
  assert.deepEqual([to.toFitid, to.toFitidCents, to.toFitidAccountId, to.fromFitid], ['F2', 9900, 'a2', undefined]);
  for (const bad of [{ cents: undefined }, { cents: 1.5 }, { accountId: undefined }, { accountId: 'a3' },
    { fitid: undefined, txId: undefined }, { fitid: ' ' }]) {
    assert.throws(() => S.attachBankId(entry('e1'), { ...given, ...bad }, t(10)), /bank ID/, JSON.stringify(bad));
  }
  // The same ID again may bring a new amount. Another ID would erase the first.
  assert.equal(S.attachBankId(made, { ...given, cents: -2700 }, t(20)).fitidCents, -2700);
  assert.throws(() => S.attachBankId(made, { ...given, fitid: 'F9' }, t(20)), /bank ID/);
});

test('what the bank said does not break a reconciled mark or follow an edit', () => {
  const marked = mark(register({ entries: [entry('e1')] }), 'e1', 'status', 'reconciled', t(5));
  const attached = attach(marked, 'e1', { fitid: 'F1', cents: -9999 }, t(10));
  assert.equal(effectiveMark(find(attached, 'entries', 'e1'), entries, 'status'), 'reconciled');
  const moved = find(edit(attached, 'entries', 'e1', { accountId: 'a3', amountCents: -1, splits: [] }, t(20)), 'entries', 'e1');
  assert.deepEqual([moved.fitidCents, moved.fitidAccountId], [-9999, 'a1']);
});

test('conversion carries what the bank said unchanged', () => {
  const base = attach(register({ entries: [entry('e1')] }), 'e1', { fitid: 'F1', cents: -2400 }, t(5));
  const done = converted(base, t(10));
  const made = find(done.data, 'entries', 'conv:e1');
  assert.deepEqual([made.fromFitid, made.fromFitidCents, made.fromFitidAccountId], ['F1', -2400, 'a1']);
  assert.deepEqual(done.dropped.map(d => d.field), ['payee', 'splits']);
  const again = find(back(done.data, 'conv:e1', t(20)), 'entries', 'conv:conv:e1');
  assert.deepEqual([again.fitid, again.fitidCents, again.fitidAccountId], ['F1', -2400, 'a1']);
});

test('a re-import uses what the bank said, not the deleted record as merged', () => {
  const base = register({ entries: [entry('e1')] });
  const imported = attach(base, 'e1', { fitid: 'F1' }, t(20));
  const only = (gone, other = imported) => {
    const { result } = both(gone, other);
    const found = S.reimports(result);
    assert.equal(found.length, 1);
    assert.equal(parse(serialize(addAll(result, found)), manifest).ok, true);
    return found[0];
  };
  const cents = only(remove(edit(base, 'entries', 'e1', { amountCents: -9999, splits: [] }, t(9)), 'entries', 'e1', t(10)));
  assert.deepEqual([cents.record.accountId, cents.record.amountCents, cents.record.splits], ['a1', -2500, []]);
  const moved = only(remove(edit(base, 'entries', 'e1', { accountId: 'a3' }, t(9)), 'entries', 'e1', t(10)));
  assert.deepEqual([moved.record.accountId, moved.record.amountCents, moved.record.splits.length], ['a1', -2500, 1]);
  assert.equal(moved.dropped, undefined);
  // Splits that no longer add up are left out, and that is said.
  const resplit = only(remove(edit(base, 'entries', 'e1', { amountCents: -10,
    splits: [{ categoryId: 'c2', amountCents: -10 }] }, t(9)), 'entries', 'e1', t(10)));
  assert.deepEqual([resplit.record.amountCents, resplit.record.splits], [-2500, []]);
  assert.deepEqual(resplit.dropped.map(d => d.field), ['splits']);
  // A transfer side.
  const x = register({ entries: [transfer('x1')] });
  const side = only(remove(edit(x, 'entries', 'x1', { amountCents: 7, toAccountId: 'a3' }, t(9)), 'entries', 'x1', t(10)),
    attach(x, 'x1', { fitid: 'F2', accountId: 'a2' }, t(20)));
  assert.deepEqual([side.record.id, side.record.accountId, side.record.amountCents], ['reimp:x1:to', 'a2', 10000]);
});

test('two bank IDs that disagree: the later one decides, and the other is not lost silently', () => {
  const gone = remove(register({ entries: [entry('e1')] }), 'entries', 'e1', t(10));
  const late = fields => S.reimports(withRecord(gone, 'entries', 'e1', r => ({ ...r, ...fields })))[0];
  const F = { ...bank('fitid', 'F1'), fitidUpdatedAt: t(20) };
  const cents = late({ ...F, ...bank('txId', 'T1', -2600), txIdUpdatedAt: t(21) });
  assert.deepEqual([cents.record.amountCents, cents.record.fitid, cents.record.fitidCents, cents.record.txId],
    [-2600, 'F1', -2500, 'T1']);
  assert.deepEqual(cents.dropped.map(d => d.field), ['fitidCents', 'splits']);
  const other = late({ ...F, ...bank('txId', 'T1', -2500, 'a2'), txIdUpdatedAt: t(19) });
  assert.deepEqual([other.record.accountId, other.record.fitid, other.record.txId], ['a1', 'F1', undefined]);
  assert.deepEqual(other.dropped.map(d => [d.field, d.value]), [['txId', { id: 'T1', cents: -2500, accountId: 'a2' }]]);
});

test('duplicateBankIds finds one bank transaction on two live records', () => {
  const F = bank('fitid', 'F1');
  const data = register({ entries: [entry('e1', F), entry('e2', F), transfer('x1', bank('fromFitid', 'F1', ...FROM)),
    entry('other', bank('fitid', 'F1', -2500, 'a2')), entry('kind', bank('txId', 'F1')), entry('gone', F)] });
  const live = remove(data, 'entries', 'gone', t(10));
  assert.deepEqual(S.duplicateBankIds(live), [{ accountId: 'a1', bankId: 'F1', ids: ['e1', 'e2', 'kind', 'x1'] }]);
  assert.deepEqual(S.duplicateBankIds(['e2', 'x1', 'kind'].reduce((d, id) => remove(d, 'entries', id, t(11)), live)), []);
  // By the bank's account: moving one of them does not hide it.
  assert.equal(S.duplicateBankIds(edit(live, 'entries', 'e2', { accountId: 'a3' }, t(12)))[0].ids.length, 4);
  assert.deepEqual(S.duplicateBankIds({}), []);
});

// ---------------------------------------------------------------- one family, counted twice

test('a conversion and a re-import of one record count twice, and are reported', () => {
  const base = register({ entries: [entry('e1')] });
  const merged = both(remove(base, 'entries', 'e1', t(10)), attach(base, 'e1', { fitid: 'F1' }, t(20))).result;
  const fresh = addAll(merged, S.reimports(merged));
  for (const at of [5, 15, 30]) {
    const { result } = both(fresh, converted(base, t(at)).data);
    assert.equal(S.accountBalanceCents(result, 'a1'), -5000);
    assert.deepEqual(S.doubleCounted(result), [{ oldId: 'conv:e1', newId: 'reimp:e1' }]);
    // The same money, also after one of them was moved.
    assert.equal(S.doubleCounted(edit(result, 'entries', 'reimp:e1', { accountId: 'a3' }, t(50))).length, 1);
    assert.deepEqual(S.doubleCounted(remove(result, 'entries', 'reimp:e1', t(50))), []);
  }
});

test('the two sides of one transfer are not a double count, until one stands for both', () => {
  const base = register({ entries: [transfer('x1')] });
  const imported = edit(base, 'entries', 'x1', { ...bank('fromFitid', 'FF', ...FROM), ...bank('toFitid', 'FT', ...TO) }, t(20));
  const merged = both(remove(base, 'entries', 'x1', t(10)), imported).result;
  const sides = addAll(merged, S.reimports(merged));
  assert.deepEqual(liveEntries(sides), ['reimp:x1:from', 'reimp:x1:to']);
  assert.deepEqual(S.doubleCounted(sides), []);
  const whole = converted(sides, t(30), { otherAccountId: 'a2' }, 'reimp:x1:from').data;
  assert.deepEqual(S.doubleCounted(whole), [{ oldId: 'conv:reimp:x1:from', newId: 'reimp:x1:to' }]);
  // Converted to an entry on one side: that side again is a double count, the other is not.
  const kept = both(sides, back(base, 'x1', t(9), 'a1')).result;
  assert.deepEqual(S.doubleCounted(kept), [{ oldId: 'conv:x1', newId: 'reimp:x1:from' }]);
  // Also where it was moved to another account since.
  assert.equal(S.doubleCounted(edit(kept, 'entries', 'conv:x1', { accountId: 'a3' }, t(40))).length, 1);
});

test('a transfer side is skipped only if a live successor touches its account', () => {
  const base = register({ entries: [transfer('x1')] });
  const kept = back(base, 'x1', t(10), 'a1');
  const from = attach(base, 'x1', { fitid: 'F1' }, t(20));
  const to = attach(base, 'x1', { fitid: 'F2', accountId: 'a2' }, t(20));
  assert.deepEqual(S.reimports(both(kept, from).result), []);
  const { result } = both(kept, to);
  const added = addAll(result, S.reimports(result));
  assert.deepEqual(liveEntries(added), ['conv:x1', 'reimp:x1:to']);
  assert.deepEqual([S.accountBalanceCents(added, 'a1'), S.accountBalanceCents(added, 'a2')], [-10000, 10000]);
  assert.deepEqual(S.doubleCounted(added), []);
  // A successor of the other side's re-import, made into a transfer, stands for this side too.
  const one = both(remove(base, 'entries', 'x1', t(10)), from).result;
  const joined = converted(addAll(one, S.reimports(one)), t(30), { otherAccountId: 'a2' }, 'reimp:x1:from').data;
  assert.deepEqual(S.reimports(both(joined, to).result), []);
});

test('an entry whose money now stands on the other account does not hide its own bank transaction', () => {
  const base = register({ entries: [entry('e1')] });
  const there = back(converted(base, t(10)).data, 'conv:e1', t(12), 'a2');
  const { result } = both(there, attach(base, 'e1', { fitid: 'F1' }, t(20)));
  assert.deepEqual(liveEntries(result), ['conv:conv:e1']);
  const added = addAll(result, S.reimports(result));
  assert.deepEqual(liveEntries(added), ['conv:conv:e1', 'reimp:e1']);
  assert.deepEqual([S.accountBalanceCents(added, 'a1'), S.accountBalanceCents(added, 'a2')], [-2500, 2500]);
  assert.deepEqual(S.doubleCounted(added), []);
  // The same line, only moved to another account, still stands for it.
  const moved = edit(back(converted(base, t(10)).data, 'conv:e1', t(12), 'a1'), 'entries', 'conv:conv:e1', { accountId: 'a3' }, t(13));
  assert.deepEqual(S.reimports(both(moved, attach(base, 'e1', { fitid: 'F1' }, t(20))).result), []);
});

// ---------------------------------------------------------------- amounts a merge does not keep

// The dropped amounts of merging `a` and `b`, checked to be the same told from either side.
const droppedOf = (a, b, last) => {
  const text = last && serialize(last);
  const { result, ab } = both(a, b);
  assert.deepEqual(ab.warnings.filter(w => /amounts/.test(w.message)), [], 'not said by the merge itself');
  const found = S.droppedAmounts(a, b, result, text);
  assert.deepEqual(S.droppedAmounts(b, a, result, text), found);
  return found;
};

test('a dropped amount is said where it is not the one last synced', () => {
  const base = register({ entries: [entry('e1'), transfer('x1')] });
  const corrected = edit(base, 'entries', 'e1', { amountCents: -9999, splits: [] }, t(10));
  const memo = edit(base, 'entries', 'e1', { memo: 'later' }, t(20));
  const [found, ...more] = droppedOf(corrected, memo, base);
  assert.deepEqual([found.collection, found.id, found.field, found.kept, found.dropped, found.was, more.length],
    ['entries', 'e1', 'amountCents', -2500, -9999, -2500, 0]);
  // An ordinary edit that the other copy has not had yet.
  assert.deepEqual(droppedOf(base, corrected, base), []);
  // Changed on both: the one that is not kept is said.
  const both2 = edit(base, 'entries', 'e1', { amountCents: -1, splits: [] }, t(20));
  assert.deepEqual(droppedOf(corrected, both2, base).map(w => [w.kept, w.dropped]), [[-1, -9999]]);
  // On a record that is gone, the removal is what is shown.
  assert.deepEqual(droppedOf(corrected, remove(base, 'entries', 'e1', t(20)), base), []);
});

test('every amount field follows the same rule', () => {
  const data = everything();
  const rule = find(data, 'recurringRules', 'r1').template;
  const start = attach(data, 'e1', { fitid: 'F1' }, t(3));
  for (const [name, id, field, one, two] of [
    ['accounts', 'a1', 'openingBalanceCents', { openingBalanceCents: 1 }, { openingBalanceCents: 2 }],
    ['accounts', 'a1', 'creditLimitCents', { creditLimitCents: 500 }, { name: 'Renamed' }],
    ['accounts', 'a1', 'targetCents', { targetCents: 500 }, { name: 'Renamed' }],
    ['annualBudgets', 'ab:2026:c1', 'annualCents', { annualCents: 1 }, { remainderMonth: 2 }],
    ['budgetMonths', 'bm:2026-03:c1', 'budgetedCents', { budgetedCents: 1 }, { budgetedCents: 2 }],
    ['entries', 'x1', 'amountCents', { amountCents: 500 }, { memo: 'm' }],
    ['entries', 'x1', 'chargeCents', { chargeCents: 5 }, { memo: 'm' }],
    ['entries', 'e1', 'fitidCents', { fitidCents: -7 }, { fitidCents: -8 }],
    ['statementCheckpoints', 'k1', 'endingBalanceCents', { endingBalanceCents: 1 }, { statementDate: '2026-02-01' }],
    ['recurringRules', 'r1', 'template.amountCents', { template: { accountId: 'a3', amountCents: -1 } }, { interval: 2 }],
    ['recurringRules', 'r1', 'template.chargeCents', { template: { ...rule, chargeCents: 4 } }, { interval: 2 }],
  ]) {
    const a = edit(start, name, id, one, t(10));
    const b = edit(start, name, id, two, t(20));
    assert.deepEqual(droppedOf(a, b, start).map(w => [w.collection, w.id, w.field]), [[name, id, field]], field);
    assert.deepEqual(droppedOf(start, a, start), [], `${field}: only one copy changed`);
  }
  // A limit taken away, where the other copy's older one comes back.
  const limited = edit(start, 'accounts', 'a1', { creditLimitCents: 500 }, t(5));
  const found = droppedOf(edit(limited, 'accounts', 'a1', { creditLimitCents: undefined }, t(10)),
    edit(limited, 'accounts', 'a1', { name: 'Renamed' }, t(20)), limited);
  assert.deepEqual(found.map(w => [w.kept, w.dropped]), [[500, undefined]]);
  // An account that is live only because an entry uses it still counts.
  const used = remove(edit(start, 'accounts', 'a1', { openingBalanceCents: 1 }, t(10)), 'accounts', 'a1', t(30));
  assert.equal(droppedOf(used, edit(start, 'accounts', 'a1', { openingBalanceCents: 2 }, t(20)), start).length, 1);
});

test('dropped split amounts are said, also where the total is the last synced one', () => {
  const two = (first, second, memo = '') => [
    { categoryId: 'c1', amountCents: first, memo }, { categoryId: 'c2', amountCents: second, memo: '' },
  ];
  const base = register({ entries: [entry('e1', { splits: two(-2000, -500) })] });
  const moved = edit(base, 'entries', 'e1', { splits: two(-1000, -1500) }, t(10));
  assert.deepEqual(droppedOf(moved, edit(base, 'entries', 'e1', { memo: 'later' }, t(20)), base).map(w => w.field), ['splits']);
  assert.deepEqual(droppedOf(base, moved, base), []);
  const total = edit(base, 'entries', 'e1', { amountCents: -3000, splits: two(-2000, -1000) }, t(20));
  assert.deepEqual(droppedOf(moved, total, base).map(w => w.field), ['splits']);
  // A total that is said speaks for its splits. Split memos and order are not amounts.
  assert.deepEqual(droppedOf(edit(total, 'entries', 'e1', { memo: 'x' }, t(21)),
    edit(moved, 'entries', 'e1', { memo: 'y' }, t(30)), base).map(w => w.field), ['amountCents']);
  for (const splits of [two(-2000, -500, 'note'), two(-2000, -500).reverse()]) {
    assert.deepEqual(droppedOf(edit(base, 'entries', 'e1', { splits }, t(10)),
      edit(base, 'entries', 'e1', { memo: 'later' }, t(20)), base), []);
  }
  const data = everything();
  const template = { ...find(data, 'recurringRules', 'r1').template, splits: [{ categoryId: 'c1', amountCents: -500 }] };
  assert.deepEqual(droppedOf(edit(data, 'recurringRules', 'r1', { template }, t(10)),
    edit(data, 'recurringRules', 'r1', { interval: 2 }, t(20)), data).map(w => w.field), ['template.splits']);
});

test('with no earlier copy there is one summary, and a record new since then is said by itself', async () => {
  const base = register({ entries: [entry('e1'), entry('e2'), entry('same')] });
  const change = (memo, at) => ['e1', 'e2'].reduce((d, id) => edit(d, 'entries', id,
    { amountCents: -at, splits: [], memo }, t(at)), base);
  const [a, b] = [change('a', 10), change('b', 20)];
  const { result } = both(a, b);
  for (const text of [undefined, null, '{broken', serialize({ ...base, fileId: 'file-2' })]) {
    const [one, ...more] = S.droppedAmounts(a, b, result, text);
    assert.equal(more.length, 0);
    assert.equal(one.summary, true);
    assert.equal(one.count, 2);
    assert.deepEqual(one.records, [{ collection: 'entries', id: 'e1' }, { collection: 'entries', id: 'e2' }]);
    assert.deepEqual(S.droppedAmounts(base, base, base, text), []);
  }
  assert.deepEqual(S.droppedAmounts(a, b, result, serialize(register())).map(w => [w.id, w.was]),
    [['e1', undefined], ['e2', undefined]]);
  // A charge of nothing on a record the earlier copy did not have.
  const x = [register({ entries: [transfer('n')] }),
    register({ entries: [transfer('n', { chargeCents: 5, chargeCategoryId: 'c1' }, t(9))] })];
  assert.deepEqual(droppedOf(...x, register()).map(w => w.field), ['chargeCents']);
  // As the app calls it.
  const { store } = await storeWith(a);
  assert.equal((await store.setLastSaved('drive', serialize(base))).ok, true);
  const last = await store.getLastSaved('drive', 'file-1');
  const review = await store.previewMerge(serialize(b));
  assert.deepEqual(S.droppedAmounts(a, b, review.result, last.text).map(w => w.id), ['e1', 'e2']);
});

test('a split with no category does not make a merge throw', () => {
  for (const splits of [[{ amountCents: 1 }], [{ amountCents: 1 }, { categoryId: 'c1', amountCents: 2 }]]) {
    const base = register({ entries: [{ ...transfer('x1'), splits }] });
    assert.deepEqual(entries.validate(base.entries[0]), []);
    const other = edit(base, 'entries', 'x1', { memo: 'q', splits: [{ amountCents: 9 }] }, t(9));
    assert.doesNotThrow(() => both(base, other));
    assert.equal(droppedOf(other, edit(base, 'entries', 'x1', { memo: 'z' }, t(20)), base).length, 1);
  }
});

// ---------------------------------------------------------------- generated cases

// Balances worked out apart from the app's own function, from the records' own times (entries are never referenced).
function expectBalances(data, label) {
  for (const { id, openingBalanceCents } of data.accounts) {
    let sum = openingBalanceCents;
    for (const r of data.entries) {
      if (!selfLive(r, entries)) continue;
      if (r.accountId === id) sum += r.amountCents;
      if (r.fromAccountId === id) sum -= r.amountCents;
      if (r.toAccountId === id) sum += r.amountCents - (r.chargeCents ?? 0);
    }
    assert.equal(S.accountBalanceCents(data, id), sum, `${label}: ${id}`);
  }
}

const rootOf = id => id.replace(/^(conv:)+/, '');
const families = data => {
  const found = new Map();
  for (const id of liveEntries(data)) found.set(rootOf(id), [...(found.get(rootOf(id)) ?? []), id]);
  return found;
};

// The IDs a live record came from, read from its own ID.
const lineOf = id => {
  const line = [id];
  for (let at = id; /^(conv|reimp):/.test(at);) line.push(at = at.replace(/^(conv|reimp):/, '').replace(/:(from|to)$/, ''));
  return line;
};
const accountsHeld = r => (r.type === 'entry' ? [r.accountId] : [r.fromAccountId, r.toAccountId]);

// Every live record of a conversion family with another is counted twice, and nothing else is.
function expectDoubleCounted(data, label) {
  const want = [];
  for (const ids of families(data).values()) {
    const chain = ids.sort((a, b) => a.length - b.length);
    chain.forEach((newId, i) => chain.slice(0, i).forEach(oldId => want.push(`${oldId}>${newId}`)));
  }
  assert.deepEqual(S.doubleCounted(data).map(d => `${d.oldId}>${d.newId}`).sort(), want.sort(), label);
}

const random = start => {
  let seed = start;
  return n => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
};


test('generated copies merge the same in either order and repeating changes nothing', () => {
  const pick = random(12345);
  const base = register({ entries: [entry('e1'), entry('e2'), transfer('x1'), transfer('x2')] });
  const step = (data, at) => {
    // Any record, converted and deleted ones too.
    const id = data.entries[pick(data.entries.length)].id;
    const record = find(data, 'entries', id);
    const isTransfer = record.type === 'transfer';
    const group = isTransfer ? ['from', 'to'][pick(2)] : 'status';
    switch (pick(9)) {
      case 6: case 7: {
        // An import on this copy: only what it holds as live.
        if (!liveOf(data).has(id)) return data;
        const accountId = isTransfer ? record[`${['from', 'to'][pick(2)]}AccountId`] : record.accountId;
        // Another ID of the same kind on this record is refused.
        return attachOrNot(data, id, { fitid: `F${pick(4)}`, accountId }, at);
      }
      case 0: return mark(data, id, group, ['unreconciled', 'cleared', 'reconciled'][pick(3)], at);
      case 1: return edit(data, 'entries', id, isTransfer
        ? { amountCents: 1 + pick(500) } : { amountCents: pick(500), splits: [] }, at);
      case 2: return edit(data, 'entries', id, { memo: `m${pick(3)}` }, at);
      case 3: return edit(data, 'entries', id, isTransfer ? { toSortOrder: pick(9) } : { sortOrder: pick(9) }, at);
      case 4: return remove(data, 'entries', id, at);
      case 5: return edit(data, 'accounts', `a${1 + pick(3)}`, { name: `N${pick(3)}` }, at);
      default: {
        const done = isTransfer
          ? S.convertToEntry(data, id, { accountId: record.fromAccountId }, at)
          : S.convertToTransfer(data, id, { otherAccountId: ['a2', 'a3'][pick(2)] }, at);
        return done.ok ? done.data : data;
      }
    }
  };
  // Half the cases start from a register that already counts one conversion twice.
  const twice = merge(S.convertToTransfer(base, 'e1', { otherAccountId: 'a2' }, t(8)).data,
    edit(base, 'entries', 'e1', { memo: 'late' }, t(9)), manifest, { now: NOW }).result;
  assert.equal(S.doubleCounted(twice).length, 1);
  let reached = 0;
  let made = 0;
  for (let round = 0; round < 600; round += 1) {
    const copies = [0, 1].map(() => {
      // There, each copy first removes one of the two, which may or may not be the same one.
      let data = round % 2 ? remove(twice, 'entries', ['e1', 'conv:e1'][pick(2)], t(10 + pick(6))) : base;
      for (let i = pick(round % 2 ? 2 : 5); i >= 0; i -= 1) data = step(data, t(10 + pick(6)));
      return data;
    });
    const { result } = both(...copies);
    assert.equal(parse(serialize(result), manifest).ok, true, `round ${round}`);
    expectBalances(result, `round ${round}`);
    expectDoubleCounted(result, `round ${round}`);
    const [mine, theirs, kept] = [...copies, result].map(families);
    const lost = [...mine.keys()].filter(root => theirs.has(root) && !kept.has(root));
    // Only converted families are reported; a plain record deleted on each side cannot vanish from a merge.
    assert.deepEqual(S.lostConversions(...copies, result).map(one => rootOf(one.ids[0])).sort(), lost.sort(),
      `round ${round}`);
    reached += lost.length;
    const found = S.reimports(result);
    const added = addAll(result, found);
    assert.equal(parse(serialize(added), manifest).ok, true, `round ${round}`);
    assert.deepEqual(S.reimports(added), [], `round ${round}`);
    for (const { record } of found) assert.notEqual(effectiveMark(record, entries, 'status'), 'reconciled');
    made += found.length;
  }
  assert.ok(made > 0, 'the cases reach a re-import');
  assert.ok(reached > 0, 'the cases reach a lost conversion family');
});

test('generated conversions never move money in the account they stay in, unless it is reported', () => {
  const pick = random(777);
  const base = register({ entries: [entry('e1'), entry('e2', { amountCents: -700, splits: [] }), transfer('x1')] });
  const step = (data, at) => {
    const ids = liveEntries(data);
    const id = ids[pick(ids.length)];
    const record = find(data, 'entries', id);
    const done = record.type === 'transfer'
      ? S.convertToEntry(data, id, { accountId: 'a1' }, at)
      : S.convertToTransfer(data, id, { otherAccountId: ['a2', 'a3'][pick(2)] }, at);
    return done.ok ? done.data : data;
  };
  const start = S.accountBalanceCents(base, 'a1');
  let doubled = 0;
  for (let round = 0; round < 600; round += 1) {
    const copies = [0, 1].map(() => {
      let data = base;
      let at = 10;
      for (let i = pick(4); i >= 0; i -= 1) data = step(data, t(at += 1 + pick(5)));
      return data;
    });
    const { result } = both(...copies);
    expectBalances(result, `round ${round}`);
    expectDoubleCounted(result, `round ${round}`);
    assert.equal(families(result).size, 3, `round ${round}: a record vanished`);
    if (S.doubleCounted(result).length) doubled += 1;
    else assert.equal(S.accountBalanceCents(result, 'a1'), start, `round ${round}`);
  }
  assert.ok(doubled > 0, 'the cases reach a double count');
});

// A merge as the app does it: conflicts settled, then re-imports added.
function syncCopies(a, b, clock) {
  let settled = 0;
  let choices = {};
  let merged = merge(a, b, manifest, { now: t(clock()) });
  for (let i = 0; unresolved(merged.report).length; i += 1) {
    assert.ok(i < 9, 'conflicts keep coming');
    // The same version from either side.
    for (const c of unresolved(merged.report)) {
      settled += 1;
      choices = { ...choices, [c.key]: JSON.stringify(c.base) < JSON.stringify(c.incoming) ? 'base' : 'incoming' };
    }
    merged = merge(a, b, manifest, { now: t(clock()), choices });
  }
  const found = S.reimports(merged.result);
  const data = addAll(merged.result, found);
  assert.deepEqual(S.reimports(data), [], 'a second run adds more');
  assert.equal(parse(serialize(data), manifest).ok, true);
  return { data, found, settled };
}

test('generated devices: no double count or missing bank transaction goes unreported, and all end alike', () => {
  const pick = random(4242);
  const reached = { sibling: 0, duplicate: 0, reimport: 0, bankDiffers: 0, besideSuccessor: 0, conflict: 0 };
  // Worked out from the IDs and accounts alone.
  const check = (data, label) => {
    const live = data.entries.filter(r => selfLive(r, entries));
    const said = new Set(S.doubleCounted(data).flatMap(d => [`${d.oldId}|${d.newId}`, `${d.newId}|${d.oldId}`]));
    const sameId = new Set(S.duplicateBankIds(data).flatMap(d => d.ids.flatMap(a => d.ids.map(b => `${a}|${b}`))));
    const keys = r => ['fitid', 'fromFitid', 'toFitid'].filter(f => r[f]).map(f => `${r[`${f}AccountId`]}|${r[f]}`);
    live.forEach((a, i) => live.slice(0, i).forEach(b => {
      const pair = `${a.id}|${b.id}`;
      const [mine, theirs] = [lineOf(a.id), lineOf(b.id)];
      const sides = /^reimp:/.test(a.id) && /^reimp:/.test(b.id) && mine[1] === theirs[1];
      if (mine.at(-1) === theirs.at(-1) && !sides && accountsHeld(a).some(x => accountsHeld(b).includes(x))) {
        assert.ok(said.has(pair), `${label}: ${pair} is counted twice, unreported`);
        if (!mine.includes(b.id) && !theirs.includes(a.id)) reached.sibling += 1;
      }
      if (keys(a).some(key => keys(b).includes(key))) {
        assert.ok(sameId.has(pair), `${label}: ${pair} share a bank ID, unreported`);
        reached.duplicate += 1;
      }
    }));
    // A late bank ID on a deleted record is on some entry by now, or a live one of its family stands for it.
    const held = new Set(data.entries.filter(r => live.includes(r) || r.reimportedFrom).flatMap(keys));
    for (const old of data.entries.filter(r => !live.includes(r) && !r.reimportedFrom)) {
      for (const [field, side] of [['fitid', ''], ['fromFitid', 'from'], ['toFitid', 'to']]) {
        const late = old[field] && old[`${field}UpdatedAt`] > old.deletedAt;
        const accountId = old[`${field}AccountId`];
        if (!late || held.has(`${accountId}|${old[field]}`) || find(data, 'entries', `reimp:${old.id}${side && `:${side}`}`)) continue;
        const family = live.filter(r => lineOf(r.id).includes(old.id));
        const own = [accountId, side ? old[`${side}AccountId`] : old.accountId];
        assert.ok(family.some(r => accountsHeld(r).some(x => own.includes(x)) || (!side && (r.type === 'transfer'
          || r.amountCents * old[`${field}Cents`] >= 0))), `${label}: ${old[field]} is nowhere`);
      }
    }
    expectBalances(data, label);
  };
  // What each bank transaction was, by its ID.
  const bankSaid = new Map();
  for (let round = 0; round < 500; round += 1) {
    const base = register({ entries: [entry('e1'), transfer('x1')] });
    let devices = [base, base, base];
    let now = 10;
    const clock = () => (now += pick(4));
    const sync = (a, b, label) => {
      const { data, found, settled } = syncCopies(a, b, clock);
      reached.conflict += settled;
      for (const { oldId, record } of found) {
        const old = find(data, 'entries', oldId);
        reached.reimport += 1;
        assert.deepEqual([record.accountId, record.amountCents], bankSaid.get(record.fitid), `${label}: ${record.id}`);
        if (old.type === 'entry' && (old.amountCents !== record.amountCents || old.accountId !== record.accountId)) {
          reached.bankDiffers += 1;
        }
        const beside = data.entries.some(r => r.id !== record.id && selfLive(r, entries) && lineOf(r.id).includes(oldId));
        if (beside && old.type === 'transfer') reached.besideSuccessor += 1;
      }
      check(data, label);
      return data;
    };
    for (let step = 0; step < 12; step += 1) {
      const label = `round ${round}.${step}`;
      const i = pick(3);
      const j = (i + 1 + pick(2)) % 3;
      const action = pick(9);
      if (action < 2) {
        const data = sync(devices[i], devices[j], label);
        devices = devices.map((d, k) => (k === i || k === j ? data : d));
        continue;
      }
      const data = devices[i];
      const live = data.entries.filter(r => selfLive(r, entries));
      if (!live.length) continue;
      const record = live[pick(live.length)];
      const at = t(clock());
      const isTransfer = record.type === 'transfer';
      let next = data;
      if (action === 2) next = remove(data, 'entries', record.id, at);
      if (action === 3 || action === 4 || action === 5) {
        // One bank transaction for each account of each original; action 5 is a row that was not matched.
        const accountId = accountsHeld(record)[pick(isTransfer ? 2 : 1)];
        const fitid = `F-${lineOf(record.id).at(-1)}-${accountId}`;
        const cents = !isTransfer ? record.amountCents
          : accountId === record.fromAccountId ? -record.amountCents : record.amountCents - (record.chargeCents ?? 0);
        const key = `${round}:${fitid}`;
        if (!bankSaid.has(key)) bankSaid.set(key, [accountId, cents]);
        bankSaid.set(fitid, bankSaid.get(key));
        const said = bankSaid.get(key)[1];
        if (action === 5) {
          next = add(data, 'entries', entry(`row-${round}-${step}`, { amountCents: said, accountId, splits: [],
            ...bank('fitid', fitid, said, accountId) }, at));
        } else next = attachOrNot(data, record.id, { fitid, accountId, cents: said }, at);
      }
      if (action === 6) {
        const done = isTransfer
          ? S.convertToEntry(data, record.id, { accountId: accountsHeld(record)[pick(2)] }, at)
          : S.convertToTransfer(data, record.id, { otherAccountId: record.accountId === 'a3' ? 'a2' : 'a3' }, at);
        if (done.ok) next = done.data;
      }
      if (action === 7) next = edit(data, 'entries', record.id, { memo: `m${pick(3)}` }, at);
      if (action === 8) {
        next = edit(data, 'entries', record.id, isTransfer ? { amountCents: 1 + pick(500) }
          : pick(2) ? { amountCents: -1 - pick(500), splits: [] } : { accountId: `a${1 + pick(3)}` }, at);
      }
      devices[i] = next;
    }
    for (let pass = 0; pass < 3; pass += 1) {
      const all = sync(sync(devices[0], devices[1], `round ${round} end`), devices[2], `round ${round} end`);
      devices = [all, sync(devices[1], all, `round ${round} end`), sync(devices[2], all, `round ${round} end`)];
    }
    const sorted = devices.map(d => merge(d, d, manifest, { now: NOW }).result);
    assert.deepEqual(sorted[0], sorted[1], `round ${round}: devices differ`);
    assert.deepEqual(sorted[1], sorted[2], `round ${round}: devices differ`);
  }
  for (const [name, count] of Object.entries(reached)) assert.ok(count > 0, `the cases reach ${name}`);
});

test('generated syncs: amounts are said when lost, and only then', () => {
  const pick = random(99);
  const ids = Array.from({ length: 30 }, (_, i) => `n${i}`);
  const start = register({ entries: ids.map(id => entry(id)) });
  const amounts = data => new Map([
    ...data.entries.map(r => [`${r.id} amountCents`, r.amountCents]),
    ...data.accounts.map(r => [`${r.id} openingBalanceCents`, r.openingBalanceCents]),
  ]);
  for (const together of [false, true]) {
    let file = start;
    const devices = [start, start];
    const last = [start, start];
    let now = 100;
    let lost = 0;
    const change = i => {
      for (let n = 0; n < 5; n += 1) {
        const at = t(now += 1);
        const id = ids[pick(ids.length)];
        devices[i] = pick(6) === 0
          ? edit(devices[i], 'accounts', 'a1', pick(2) ? { openingBalanceCents: pick(900) } : { openingDate: '2026-01-02' }, at)
          : edit(devices[i], 'entries', id, pick(2) ? { amountCents: -1 - pick(900), splits: [] } : { memo: `m${pick(99)}` }, at);
      }
    };
    for (let round = 0; round < 120; round += 1) {
      const i = round % 2;
      if (together) change(1 - i);
      else {
        // Opened before editing: what was read is then the last synced copy.
        devices[i] = merge(devices[i], file, manifest, { now: NOW }).result;
        last[i] = file;
      }
      change(i);
      const { result } = merge(devices[i], file, manifest, { now: NOW });
      const said = S.droppedAmounts(devices[i], file, result, serialize(last[i]));
      const [mine, theirs, was, kept] = [devices[i], file, last[i], result].map(amounts);
      const want = [...kept.keys()].filter(key => [mine, theirs].some(
        copy => copy.get(key) !== was.get(key) && copy.get(key) !== kept.get(key)));
      assert.deepEqual(said.filter(w => w.field !== 'splits').map(w => `${w.id} ${w.field}`).sort(), want.sort(), `round ${round}`);
      lost += want.length;
      file = result;
      devices[i] = result;
      last[i] = result;
    }
    assert.equal(lost > 0, together);
  }
});
