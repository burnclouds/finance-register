// Slice 16 task 1: schema version 4, the records of paychecks and of payers that are never transfers. Invented data only.
// The version 3 files in fixtures/ were made by the committed build (5262600) before any of the schema was changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse, serialize } from '../app/kit/envelopes.js';
import { deleteRecord, editRecord, effectiveMark, liveIds, merge, selfLive, setMark } from '../app/kit/merge.js';
import { shapeOf } from '../app/kit/records.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import * as budget from '../app/js/budget.js';
import * as R from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { addOtherHalf } from '../app/js/setup.js';
import { figuresOf } from './fixtures/slice-9-figures.js';

const { manifest } = S;
const spec = name => manifest.collections[name];
const read = name => readFileSync(new URL(`fixtures/slice-16-${name}.json`, import.meta.url), 'utf8');
const expected = () => JSON.parse(read('v3-expected'));
const loaded = name => {
  const found = parse(read(name), manifest);
  assert.equal(found.ok, true, found.message);
  return found;
};
const figures = data => JSON.parse(JSON.stringify(figuresOf(data, { budget, schema: S, merge: { liveIds, effectiveMark } })));
const sats = data => Object.fromEntries(data.accounts.filter(a => a.type === 'bitcoin')
  .map(a => [a.id, S.accountSats(data, a.id)]));
const t = n => new Date(Date.UTC(2026, 8, 1, 0, 0, n)).toISOString();
let clock = Date.UTC(2026, 4, 1);
const now = () => new Date(clock += 1000);
const both = (a, b) => merge(a, b, manifest, { now: t(9000) });

// ---------------------------------------------------------------- the upgrade

test('the schema version and the shape of the data are pinned together', () => {
  assert.deepEqual([S.SCHEMA_VERSION, shapeOf(manifest), S.KIT_VERSION], [4, '4d9b67417d01d59c', '0.8.0']);
});

test('a version 3 file opens as version 4 with every figure and mark as before, no warnings, the same every time', () => {
  for (const name of ['v3', 'v3-a', 'v3-b']) {
    const found = loaded(name);
    assert.deepEqual([found.upgradedFrom, found.data.schemaVersion, found.warnings], [3, 4, []]);
    assert.equal(serialize(found.data), serialize(loaded(name).data));
    // Nothing but the four empty lists: no setting, no category flag, no record touched.
    const { paychecks, notTransfers, employers, yearLimits, ...rest } = found.data;
    assert.deepEqual([paychecks, notTransfers, employers, yearLimits], [[], [], [], []]);
    assert.deepEqual({ ...rest, schemaVersion: 3 }, JSON.parse(read(name)));
  }
  const { data } = loaded('v3');
  assert.deepEqual(figures(data), expected().figures);
  assert.deepEqual(sats(data), expected().sats);
});

test('two upgraded copies merge without a new conflict', () => {
  const merged = both(loaded('v3-a').data, loaded('v3-b').data);
  assert.deepEqual(merged.report.conflicts.map(c => [c.collection, c.id, c.group]), expected().conflicts);
  assert.deepEqual(figures(merged.result), expected().merged);
  assert.deepEqual(sats(merged.result), expected().mergedSats);
});

test('a malformed version 3 file keeps the code it was refused with', () => {
  const bad = {
    'entries is not a list': copy => { copy.entries = 3; },
    'categories is null': copy => { copy.categories = null; },
    'settings is a number': copy => { copy.settings = 7; },
    'a category is null': copy => { copy.categories.push(null); },
    'two entries with one ID': copy => { copy.entries.push(copy.entries[0]); },
    'a category without a name': copy => { delete copy.categories[0].name; },
    'a category with a bad time': copy => { copy.categories[0].updatedAt = 'yesterday'; },
    'an amount that is not cents': copy => { copy.entries[0].amountCents = 1.5; },
  };
  assert.deepEqual(Object.keys(bad), Object.keys(expected().refusals));
  for (const [name, change] of Object.entries(bad)) {
    const copy = JSON.parse(read('v3'));
    change(copy);
    assert.equal(parse(JSON.stringify(copy), manifest).code ?? 'ok', expected().refusals[name], name);
  }
  // A list that is there and is not one is refused, not replaced by the upgrade.
  for (const name of ['paychecks', 'notTransfers', 'employers', 'yearLimits']) {
    for (const value of [null, 3]) {
      assert.equal(parse(JSON.stringify({ ...JSON.parse(read('v3')), [name]: value }), manifest).code, 'malformed');
    }
  }
});

test('version 3 data stored on the device loads with the same figures and is written as version 4', async () => {
  const store = openStore({ manifest, backend: memoryBackend({ data: read('v3') }), now });
  const found = await store.load();
  assert.equal(found.state, 'ready');
  assert.deepEqual(figures(found.data), expected().figures);
  const { id } = found.data.categories[0];
  const result = await R.run(store, R.editCategory, { id, name: 'Renamed' }, now());
  assert.equal(result.ok, true, result.message);
  assert.equal(JSON.parse((await store.exportText()).text).schemaVersion, 4);
});

test('the committed version 3 build refuses a version 4 file on open, preview and load', async t2 => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'old-build-'));
  t2.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('sh', ['-c', 'git -C "$0" archive 5262600 app | tar x -C "$1"', root, dir]);
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const old = await import(join(dir, 'app/js/schema.js'));
  const envelopes = await import(join(dir, 'app/kit/envelopes.js'));
  const stores = await import(join(dir, 'app/kit/store.js'));
  assert.equal(old.SCHEMA_VERSION, 3);
  const text = serialize(loaded('v3').data);
  assert.equal(envelopes.parse(text, old.manifest).code, 'newer-version');
  const holding = stores.openStore({ manifest: old.manifest, backend: stores.memoryBackend({ data: read('v3') }), now });
  assert.equal((await holding.previewMerge(text)).code, 'newer-version');
  assert.equal((await holding.previewReplace(text)).code, 'newer-version');
  const stored = stores.openStore({ manifest: old.manifest, backend: stores.memoryBackend({ data: text }), now });
  const state = await stored.load();
  assert.deepEqual([state.state, state.code], ['readonly', 'newer-version']);
});

// ---------------------------------------------------------------- the records

const account = (id, type = 'checking') => S.makeAccount(
  { name: `Example ${id}`, type, openingBalanceCents: 100000, openingDate: '2026-01-01' }, t(1), id,
);
const category = (id, more = {}) => S.makeCategory({ name: `Example ${id}`, ...more }, t(1), id);
const entry = (id, accountId, amountCents, more = {}) => S.makeEntry(
  { accountId, date: '2026-03-13', payee: 'Example Employer', amountCents, ...more }, t(2), id,
);
const LINES = [
  { kind: 'earning', label: 'Salary', amountCents: 300000, categoryId: 'pay' },
  { kind: 'tax', label: 'Federal', amountCents: 40000, categoryId: 'tax' },
  { kind: 'pretax', label: 'Health', amountCents: 0, categoryId: 'tax' },
  { kind: 'posttax', label: 'Refund', amountCents: -500 },
  { kind: 'retirement', label: 'TSP', amountCents: 15000 },
  { kind: 'employer', label: 'Match', amountCents: 7500 },
];
const paycheck = (fields = {}, id = 'pay:2026-03-13:example employer:1') => S.makePaycheck(
  { date: '2026-03-13', employer: 'Example Employer', lines: LINES, ...fields }, t(2), id,
);
const register = (more = {}) => ({
  ...S.createRegister({ fileId: 'file-16' }),
  accounts: [account('a1'), account('a2', 'savings')],
  categories: [category('pay', { kind: 'income' }), category('tax')],
  ...more,
});
const reread = data => {
  const found = parse(serialize(data), manifest);
  assert.equal(found.ok, true, found.message);
  return found;
};
const change = (data, name, id, fields, time = t(10)) => ({
  ...data, [name]: data[name].map(r => (r.id === id ? editRecord(r, fields, spec(name), time) : r)),
});
const gone = (data, name, id, time = t(10)) => ({
  ...data, [name]: data[name].map(r => (r.id === id ? deleteRecord(r, spec(name), time) : r)),
});
const find = (data, name, id) => data[name].find(r => r.id === id);
const live = (data, name, id) => liveIds(data, manifest).get(name).has(id);

test('the fixed IDs', () => {
  assert.equal(S.paycheckStem('2026-03-13', '  Example   EMPLOYER '), 'pay:2026-03-13:example employer');
  assert.equal(S.paycheckDepositStem('pay:x:1', 'a1', 'deposit', 500), 'paydep:pay:x:1:a1:d:500');
  assert.equal(S.paycheckDepositStem('pay:x:1', 'a1', 'employee', 500), 'paydep:pay:x:1:a1:e:500');
  assert.equal(S.paycheckDepositStem('pay:x:1', 'a1', 'match', -5), 'paydep:pay:x:1:a1:m:-5');
  assert.equal(S.makeNotTransfer({ name: 'Example  Payer' }, t(1)).id, 'nottransfer:example payer');
});

test('a register with every new record and field round trips', () => {
  const data = register({
    entries: [entry('e1', 'a1', 245000, { paycheckId: 'pay:2026-03-13:example employer:1' })],
    paychecks: [paycheck({ memo: 'Invented' })],
    notTransfers: [S.makeNotTransfer({ name: 'Example Payer' }, t(1))],
  });
  data.categories.push(category('gross', { onlyIn: 'gross' }), category('net', { kind: 'income', onlyIn: 'takeHome' }));
  data.settings = editRecord(data.settings, { budgetReading: 'gross' }, manifest.singletons.settings, t(3));
  assert.deepEqual(reread(data).data, data);
  assert.equal(find(data, 'entries', 'e1').payUpdatedAt, t(2));
  assert.equal(find(data, 'categories', 'gross').onlyInUpdatedAt, t(1));
  assert.equal('onlyInUpdatedAt' in find(data, 'categories', 'tax'), false);
  assert.equal(data.settings.budgetReadingUpdatedAt, t(3));
  assert.equal(data.settings.updatedAt, '1970-01-01T00:00:00.000Z');
});

test('the checks of the new records are loose, strict on types, and never throw', () => {
  const good = paycheck();
  const errors = fields => spec('paychecks').validate({ ...good, ...fields });
  const line = fields => errors({ lines: [{ kind: 'tax', label: 'x', amountCents: 1, ...fields }] });
  // No earning, gross below zero and no category are the command's to judge.
  for (const fields of [{ lines: [] }, { lines: [LINES[1]] }, { memo: undefined }]) assert.deepEqual(errors(fields), []);
  assert.deepEqual(line({ label: '', amountCents: -1 }), []);
  for (const fields of [{ date: '2026-02-30' }, { employer: ' ' }, { memo: 3 }, { lines: undefined }, { lines: 5 },
    { lines: [null] }, { lines: [7] }]) assert.notDeepEqual(errors(fields), [], JSON.stringify(fields));
  for (const fields of [{ kind: 'bonus' }, { amountCents: 1.5 }, { amountCents: '1' }, { label: undefined },
    { categoryId: '' }, { categoryId: 4 }, { kind: 'retirement', categoryId: 'tax' },
    { kind: 'employer', categoryId: 'tax' }]) assert.notDeepEqual(line(fields), [], JSON.stringify(fields));
  for (const junk of [{ id: 'z' }, { id: 'z', lines: 5 }, { id: 'z', lines: [null] }]) {
    assert.doesNotThrow(() => spec('paychecks').validate(junk));
    for (const { from, ids } of manifest.references) if (from === 'paychecks') assert.doesNotThrow(() => ids(junk));
  }
  assert.deepEqual(spec('notTransfers').validate(S.makeNotTransfer({ name: 'A' }, t(1))), []);
  for (const record of [{ id: 'x', name: 'A' }, { id: 'nottransfer:', name: 'A' }, { id: 'nottransfer:a' }]) {
    assert.notDeepEqual(spec('notTransfers').validate(record), []);
  }
  assert.throws(() => category('c', { onlyIn: 'both' }), /onlyIn/);
  assert.notDeepEqual(manifest.singletons.settings.validate({ budgetReading: 'net' }), []);
  assert.notDeepEqual(spec('entries').validate({ ...entry('e', 'a1', 1), paycheckId: '' }), []);
});

test('each new group merges apart from the rest of its record', () => {
  const base = register({ paychecks: [paycheck()] });
  const settings = (data, fields, time) => ({
    ...data, settings: editRecord(data.settings, fields, manifest.singletons.settings, time),
  });
  const a = change(settings(base, { weekStart: 'monday' }, t(20)), 'categories', 'tax', { name: 'Renamed' }, t(20));
  const b = change(settings(base, { budgetReading: 'gross' }, t(10)), 'categories', 'tax', { onlyIn: 'gross' }, t(10));
  const { result, report } = both(a, b);
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual([result.settings.weekStart, result.settings.budgetReading], ['monday', 'gross']);
  assert.deepEqual([find(result, 'categories', 'tax').name, find(result, 'categories', 'tax').onlyIn], ['Renamed', 'gross']);
  // A paycheck is one group: the later version whole.
  const id = paycheck().id;
  const one = change(base, 'paychecks', id, { memo: 'one' }, t(10));
  const two = change(base, 'paychecks', id, { lines: [LINES[0]] }, t(20));
  const merged = find(both(one, two).result, 'paychecks', id);
  assert.deepEqual([merged.memo, merged.lines], [undefined, [LINES[0]]]);
});

// ---------------------------------------------------------------- links and references

test('linking a reconciled entry keeps its mark', () => {
  const marked = setMark(entry('e1', 'a1', 245000), spec('entries'), 'status', 'reconciled', t(3));
  const linked = editRecord(marked, { paycheckId: 'pay:x:1' }, spec('entries'), t(4));
  assert.equal(effectiveMark(linked, spec('entries'), 'status'), 'reconciled');
  assert.deepEqual([linked.updatedAt, linked.payUpdatedAt], [t(2), t(4)]);
});

test('linking never restores a deleted entry', () => {
  const base = register({ entries: [entry('e1', 'a1', 245000)] });
  const linked = change(base, 'entries', 'e1', { paycheckId: 'pay:x:1' }, t(20));
  const merged = both(gone(base, 'entries', 'e1', t(10)), linked).result;
  assert.equal(live(merged, 'entries', 'e1'), false);
  assert.equal(selfLive(find(merged, 'entries', 'e1'), spec('entries')), false);
});

test('a live deposit does not revive a deleted paycheck, and a paycheck keeps its categories', () => {
  const id = paycheck().id;
  const data = register({ paychecks: [paycheck()], entries: [entry('e1', 'a1', 245000, { paycheckId: id })] });
  assert.equal(live(gone(data, 'paychecks', id), 'paychecks', id), false);
  assert.equal(live(gone(data, 'paychecks', id), 'entries', 'e1'), true);
  assert.equal(live(gone(data, 'categories', 'tax'), 'categories', 'tax'), true);
  assert.equal(live(gone(gone(data, 'paychecks', id), 'categories', 'tax'), 'categories', 'tax'), false);
  const lost = register({ categories: [], paychecks: [paycheck()] });
  assert.deepEqual(S.missingReferences(lost).map(m => [m.collection, m.target, m.targetId]),
    [['paychecks', 'categories', 'pay'], ['paychecks', 'categories', 'tax']]);
});

// ---------------------------------------------------------------- amounts and re-imports

test('a paycheck amount that a merge does not keep is reported', () => {
  const id = paycheck().id;
  const base = register({ paychecks: [paycheck()] });
  const lines = (at, amountCents) => LINES.map((line, i) => (i === at ? { ...line, amountCents } : line));
  const mine = change(base, 'paychecks', id, { lines: lines(1, 41000) }, t(10));
  const theirs = change(base, 'paychecks', id, { lines: lines(4, 16000) }, t(20));
  const { result } = both(mine, theirs);
  const found = S.droppedAmounts(mine, theirs, result, serialize(base));
  assert.deepEqual(found.map(f => [f.collection, f.id, f.field]), [['paychecks', id, 'lines']]);
  assert.ok(found[0].dropped.some(row => row.includes(41000)) && !found[0].kept.some(row => row.includes(41000)));
  // The order of the lines and the memo are not amounts.
  const turned = change(base, 'paychecks', id, { memo: 'x', lines: [...LINES].reverse() }, t(20));
  const other = change(base, 'paychecks', id, { memo: 'y' }, t(10));
  assert.deepEqual(S.droppedAmounts(other, turned, both(other, turned).result, serialize(base)), []);
  // A kind, label or category that differs says the amount went elsewhere.
  for (const fields of [{ kind: 'posttax' }, { label: 'State' }, { categoryId: 'pay' }]) {
    const moved = change(base, 'paychecks', id, { lines: LINES.map((l, i) => (i === 1 ? { ...l, ...fields } : l)) }, t(10));
    const later = change(base, 'paychecks', id, { memo: 'z' }, t(20));
    const said = S.droppedAmounts(moved, later, both(moved, later).result, serialize(base));
    assert.equal(said.length, 1, JSON.stringify(fields));
  }
});

test('a deposit the bank lists again stays on its paycheck', () => {
  const id = paycheck().id;
  const base = register({ paychecks: [paycheck()], entries: [entry('e1', 'a1', 245000, { paycheckId: id })] });
  const deleted = gone(base, 'entries', 'e1', t(10));
  const old = S.attachBankId(deleted.entries[0], { fitid: 'F1', cents: 245000, accountId: 'a1' }, t(20));
  const data = { ...deleted, entries: [old] };
  const [again] = S.reimports(data);
  assert.equal(again.record.paycheckId, id);
  assert.equal(again.dropped, undefined);
  reread({ ...data, entries: [old, again.record] });
});

// ---------------------------------------------------------------- conversions

test('the three conversions refuse a linked entry, whether or not its paycheck is there', () => {
  const link = { paycheckId: 'pay:gone:1' };
  const data = register({ entries: [entry('out', 'a1', -500), entry('in', 'a2', 500)] });
  const withLink = (which, from = data) => change(from, 'entries', which, link);
  const refused = result => {
    assert.deepEqual([result.ok, result.code, result.message], [false, 'in-paycheck', 'Take it off the paycheck first.']);
  };
  for (const which of ['out', 'in']) {
    refused(S.convertToTransfer(withLink(which), which, { otherAccountId: which === 'out' ? 'a2' : 'a1' }, t(30)));
    refused(S.convertPairToTransfer(withLink(which), { outId: 'out', inId: 'in', noteId: 'n' }, t(30)));
  }
  // The other half added by hand, then the entry that turns out to be it.
  const one = register({ entries: [entry('out', 'a1', -500)] });
  const made = addOtherHalf(one, { entryId: 'out', otherAccountId: 'a2' }, t(20));
  assert.equal(made.ok, true, made.message);
  const later = { ...made.data, entries: [...made.data.entries, entry('in', 'a2', 500)] };
  assert.equal(S.joinEntryToTransfer(later, { transferId: made.transferId, entryId: 'in', noteId: 'n' }, t(30)).ok, true);
  refused(S.joinEntryToTransfer(withLink('in', later), { transferId: made.transferId, entryId: 'in', noteId: 'n' }, t(30)));
  refused(R.toTransfer(withLink('out'), { id: 'out', otherAccountId: 'a2' }, t(30)));
  // Taken off again, it converts.
  const freed = change(withLink('out'), 'entries', 'out', { paycheckId: undefined }, t(20));
  assert.equal(S.convertToTransfer(freed, 'out', { otherAccountId: 'a2' }, t(30)).ok, true);
});
