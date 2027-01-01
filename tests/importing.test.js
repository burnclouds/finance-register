// Slice 5 task 2: matching and applying a bank import. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { deleteRecord, editRecord, liveIds, merge, setMark, effectiveMark } from '../app/kit/merge.js';
import { openStore, memoryBackend } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import { applyImport, findProfile, planImport, profileId, saveProfile } from '../app/js/importing.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';

const { manifest } = S;
const entries = manifest.collections.entries;
const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const NOW = t(100_000);
const LATER = t(200_000);

const account = (id, over = {}) => S.makeAccount(
  { name: `Account ${id}`, type: 'checking', openingBalanceCents: 0, openingDate: '2026-01-01', ...over }, t(1), id,
);
const category = (id, name = `Category ${id}`) => S.makeCategory({ name }, t(1), id);
const entry = (id, over = {}, at = t(2)) => S.makeEntry(
  { accountId: 'a1', date: '2026-02-01', payee: 'Example Grocer', amountCents: -2500, ...over }, at, id,
);
const split = (categoryId, amountCents) => ({ categoryId, amountCents, memo: '' });
const register = (over = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('a1'), account('a2')],
  categories: [category('c1'), category('c2')],
  ...over,
});
const row = (over = {}) => ({ line: 2, date: '2026-02-02', payee: 'Example Grocer', memo: '', cents: -2500, ...over });

const find = (data, id) => data.entries.find(r => r.id === id);
const liveEntries = data => data.entries.filter(r => liveIds(data, manifest).get('entries').has(r.id));
const sum = data => liveEntries(data).length;

// Plan and apply, taking the default for each row unless a choice is given.
function run(data, rows, choices = {}, now = NOW, extra = {}, accountId = 'a1') {
  const plan = planImport(data, accountId, rows);
  assert.equal(plan.ok, true, plan.message);
  const result = applyImport(data, plan, choices, now, { importId: `i-${now}`, ...extra });
  assert.equal(result.ok, true, result.message);
  return { plan, result, data: result.data };
}
const classes = (data, rows) => planImport(data, 'a1', rows).items.map(i => i.class);
const merged = (a, b) => merge(a, b, manifest, { now: t(900_000) });
const withReimports = data => ({ ...data, entries: [...data.entries, ...S.reimports(data).map(r => r.record)] });

test('a new row becomes a cleared entry, and the same file again is already imported', () => {
  const rows = [row({ fitid: 'F1' }), row({ txId: 'T1', cents: -700 }), row({ cents: -900, payee: 'Cafe' })];
  const { data } = run(register(), rows);
  assert.equal(sum(data), 3);
  for (const record of liveEntries(data)) {
    assert.equal(effectiveMark(record, entries, 'status'), 'cleared');
    assert.equal(record.postedDate, '2026-02-02');
    assert.deepEqual(entries.validate(record), []);
  }
  assert.deepEqual(classes(data, rows.slice(0, 2)), ['imported', 'imported']);
  // Without the bank's ID it has one made from the row.
  const again = planImport(data, 'a1', rows);
  assert.equal(again.items[2].class, 'imported');
  assert.ok(S.isRowId(data.entries.find(r => r.amountCents === rows[2].cents).txId));
});

test('two devices importing one file do not double', () => {
  const rows = [row({ fitid: 'F1' }), row({ cents: -700 }), row({ cents: -700 }), row({ fitid: 'R', cents: -5 }),
    row({ fitid: 'R', cents: -5 }), row({ fitid: 'R', cents: -6 })];
  const choices = { 4: 'add' };
  const one = run(register(), rows, choices, NOW).data;
  const two = run(register(), rows, choices, LATER).data;
  for (const [a, b] of [[one, two], [two, one]]) {
    const { result, report } = merged(a, b);
    assert.equal(sum(result), 6);
    assert.deepEqual(report.conflicts, []);
    // Only the notes for Undo differ, which the review does not list.
    assert.deepEqual(report.skipped.filter(o => o.group !== 'imported'), []);
  }
});

test('a repeat within one file: asked for an ID, two real purchases without one', () => {
  const plan = planImport(register(), 'a1', [row({ fitid: 'R' }), row({ fitid: 'R' }), row({ cents: -1 }), row({ cents: -1 })]);
  assert.deepEqual(plan.items.map(i => i.default), ['add', null, 'add', 'add']);
  assert.equal(plan.items[1].repeatedId, true);
  const { data, result } = run(register(), plan.rows, { 1: 'add' });
  assert.equal(sum(data), 4);
  assert.equal(result.duplicateBankIds.length, 1);
  assert.deepEqual(classes(data, plan.rows.slice(0, 2)), ['imported', 'imported']);
});

test('same ID with another amount is flagged, and does not take the exact row its record', () => {
  const { data } = run(register(), [row({ fitid: 'F1' })]);
  const plan = planImport(data, 'a1', [row({ fitid: 'F1', cents: -2600 }), row({ fitid: 'F1' })]);
  assert.deepEqual(plan.items.map(i => i.class), ['changed-amount', 'imported']);
  assert.equal(plan.items[0].default, null);
  const refusal = applyImport(data, plan, {}, LATER);
  assert.deepEqual([refusal.ok, refusal.code, refusal.undecided], [false, 'undecided', [0]]);
  assert.equal(applyImport(data, plan, { 0: 'match' }, LATER).code, 'bad-choice');
  assert.equal(applyImport(data, plan, { 0: 'add' }, LATER).added, 1);
});

test('possible and may-be rows: same payee first, each entry takes one row, aliases count', () => {
  const data = register({
    entries: [entry('e1', { date: '2026-02-01' }), entry('e2', { date: '2026-02-05', payee: 'Corner Shop', amountCents: -300 })],
    aliases: [S.makeAlias({ name: 'EXMPL GRC 42', sameAs: 'Example Grocer' }, t(3))],
  });
  const plan = planImport(data, 'a1', [
    row({ payee: 'SOMETHING ELSE' }), row({ payee: 'EXMPL GRC 42', date: '2026-02-03' }),
    row({ payee: 'CRNR', cents: -300, date: '2026-02-08' }), row({ cents: -300, date: '2026-02-09', payee: 'x' }),
  ]);
  assert.deepEqual(plan.items.map(i => i.class), ['new', 'possible', 'maybe', 'new']);
  assert.equal(plan.items[0].nearTaken, true);
  assert.equal(plan.items[1].target.id, 'e1');
});

test('match attaches the ID and posted date, clears, and leaves a reconciled mark and the rest', () => {
  const held = setMark(entry('e2', { amountCents: -300 }), entries, 'status', 'reconciled', t(5));
  const data = register({ entries: [entry('e1', { memo: 'mine', splits: [split('c1', -2500)] }), held] });
  const { data: next } = run(data, [row({ fitid: 'F1', payee: 'GRC' }), row({ txId: 'T2', cents: -300 })],
    { 0: 'match', 1: 'match' });
  const one = find(next, 'e1');
  assert.deepEqual([one.payee, one.date, one.memo, one.fitid, one.fitidCents, one.postedDate],
    ['Example Grocer', '2026-02-01', 'mine', 'F1', -2500, '2026-02-02']);
  assert.deepEqual(one.splits, [split('c1', -2500)]);
  assert.equal(effectiveMark(one, entries, 'status'), 'cleared');
  assert.equal(effectiveMark(find(next, 'e2'), entries, 'status'), 'reconciled');
  assert.equal(find(next, 'e2').txId, 'T2');
});

test('transfers match each side by its effect and take that side’s ID', () => {
  const move = S.makeTransfer({
    fromAccountId: 'a1', toAccountId: 'a2', amountCents: 10000, chargeCents: 500, chargeCategoryId: 'c1', date: '2026-02-01',
  }, t(2), 'x1');
  const data = register({ entries: [move] });
  const out = run(data, [row({ fitid: 'OUT', cents: -10000, payee: 'PAYMENT' })], { 0: 'match' });
  assert.equal(out.plan.items[0].class, 'maybe');
  const into = run(out.data, [row({ fitid: 'IN', cents: 9500 })], { 0: 'match' }, LATER, {}, 'a2');
  const record = find(into.data, 'x1');
  assert.deepEqual([record.fromFitid, record.toFitid, record.fromStatus, record.toStatus],
    ['OUT', 'IN', 'cleared', 'cleared']);
  assert.equal(classes(into.data, [row({ fitid: 'OUT', cents: -10000 })])[0], 'imported');
});

test('a row for a converted record finds its replacement', () => {
  const { data } = run(register(), [row({ fitid: 'F1' })]);
  const id = liveEntries(data)[0].id;
  const converted = S.convertToTransfer(data, id, { otherAccountId: 'a2' }, LATER);
  assert.equal(converted.ok, true);
  assert.ok(!converted.dropped.some(d => d.field === 'imports'));
  const [item] = planImport(converted.data, 'a1', [row({ fitid: 'F1' })]).items;
  assert.deepEqual([item.class, item.target.id], ['imported', converted.id]);
});

test('an ID left on the replaced record is carried to the re-import', () => {
  const start = register({ entries: [entry('e1')] });
  const csv = run(start, [row({ txId: 'T1' })], { 0: 'match' }).data;
  const gone = { ...csv, entries: csv.entries.map(r => deleteRecord(r, entries, LATER)) };
  const ofx = S.attachBankId(start.entries[0], { fitid: 'F1', cents: -2500, accountId: 'a1' }, t(300_000));
  const both = withReimports(merged(gone, { ...start, entries: [ofx] }).result);
  const reimport = liveEntries(both)[0];
  assert.equal(reimport.reimportedFrom, 'e1');
  const lacking = { ...both, entries: both.entries.map(r => (r.id === reimport.id
    ? editRecord(r, { txId: undefined, txIdCents: undefined, txIdAccountId: undefined }, entries, t(400_000)) : r)) };
  const { data, result } = run(lacking, [row({ txId: 'T1' })], {}, t(500_000));
  assert.equal(result.carried, 1);
  assert.equal(find(data, reimport.id).txId, 'T1');
});

test('a record moved to another account is asked about, not added', () => {
  const { data } = run(register(), [row({ fitid: 'F1' })]);
  const moved = { ...data, entries: data.entries.map(r => editRecord(r, { accountId: 'a2' }, entries, LATER)) };
  const [item] = planImport(moved, 'a1', [row({ fitid: 'F1' })]).items;
  assert.deepEqual([item.class, item.default], ['moved', null]);
});

test('a row matching only a deleted entry is added as new and says so', () => {
  const { data } = run(register(), [row({ fitid: 'F1' }), row({ cents: -40 })]);
  const gone = { ...data, entries: data.entries.map(r => deleteRecord(r, entries, LATER)) };
  const plan = planImport(gone, 'a1', [row({ fitid: 'F1' }), row({ cents: -40 })]);
  assert.deepEqual(plan.items.map(i => [i.class, i.deletedBefore, i.default]), [['new', true, 'add'], ['new', true, 'add']]);
  const { data: next } = run(gone, plan.rows, {}, t(300_000));
  assert.equal(next.entries.length, 4);
  assert.equal(sum(next), 2);
});

test('a skipped repeating bill is not a deleted entry', () => {
  const skipped = { ...entry('rec:r1:2026-02-01'), deletedAt: '1970-01-01T00:00:00.001Z' };
  for (const key of ['updatedAt', 'createdAt']) skipped[key] = '1970-01-01T00:00:00.000Z';
  const [item] = planImport(register({ entries: [skipped] }), 'a1', [row()]).items;
  assert.equal(item.deletedBefore, undefined);
});

test('item 30: an import never revives a deleted record; the bank listing it adds a new one', () => {
  const start = register({ entries: [entry('e1')] });
  const gone = { ...start, entries: [deleteRecord(start.entries[0], entries, t(10))] };
  const imported = run(start, [row({ fitid: 'F1' })], { 0: 'match' }).data;
  for (const [a, b] of [[gone, imported], [imported, gone]]) {
    const { result } = merged(a, b);
    assert.equal(sum(result), 0);
    const after = withReimports(result);
    assert.equal(sum(after), 1);
    assert.equal(S.reimports(after).length, 0);
  }
  // Also where the record already had a status of its own.
  const unmarked = setMark(setMark(start.entries[0], entries, 'status', 'cleared', t(3)), entries, 'status', 'unreconciled', t(4));
  const was = { ...start, entries: [unmarked] };
  const matched = run(was, [row()], { 0: 'match' }).data;
  assert.equal(sum(merged({ ...was, entries: [deleteRecord(unmarked, entries, t(10))] }, matched).result), 0);
});

test('a second device importing the same file keeps the first one’s edits and deletions', () => {
  const rows = [row({ fitid: 'F1' }), row({ fitid: 'F2', cents: -10 })];
  const first = run(register(), rows).data;
  const [a, b] = first.entries;
  const edited = { ...first, entries: [editRecord(a, { memo: 'kept' }, entries, LATER), deleteRecord(b, entries, LATER)] };
  const second = run(register(), rows, {}, t(300_000)).data;
  for (const [x, y] of [[edited, second], [second, edited]]) {
    const { result, report } = merged(x, y);
    assert.deepEqual(report.conflicts, []);
    assert.equal(find(result, a.id).memo, 'kept');
    assert.equal(sum(result), 1);
    // The bank still lists the deleted one: it comes back as a new entry, once.
    assert.equal(S.reimports(result).length, 1);
  }
});

test('splits come from the last entry for the payee; the choice can override', () => {
  const past = entry('e1', { date: '2026-01-05', amountCents: -100, splits: [split('c1', -100)] });
  const two = entry('e2', { date: '2026-01-05', payee: 'Two', amountCents: -100, splits: [split('c1', -40), split('c2', -60)] });
  const data = register({ entries: [past, two], categories: [category('c1'), category('c2'), category('c3', 'Transfer')] });
  const rows = [row(), row({ payee: 'Two' }), row({ cents: -9 }), row({ cents: -8 })];
  const { plan, data: next } = run(data, rows, { 2: { action: 'add', categoryId: 'c2' }, 3: { categoryId: null } });
  assert.deepEqual(plan.items.map(i => i.categoryId), ['c1', null, 'c1', 'c1']);
  const by = cents => liveEntries(next).find(r => r.amountCents === cents && r.date === '2026-02-02' && r.payee === 'Example Grocer');
  assert.deepEqual(by(-2500).splits, [split('c1', -2500)]);
  assert.deepEqual(by(-9).splits, [split('c2', -9)]);
  assert.deepEqual(by(-8).splits, []);
  for (const bad of ['c3', 'nope']) {
    assert.equal(applyImport(data, plan, { 0: { categoryId: bad } }, NOW).code, 'bad-category');
  }
});

test('pending rows are left out unless asked for, take no entry and get no ID', () => {
  const data = register({ entries: [entry('e1')] });
  const rows = [row({ txId: 'P1', pending: true }), row({ txId: 'T1' })];
  const plan = planImport(data, 'a1', rows);
  assert.deepEqual(plan.items.map(i => [i.class, i.default]), [['new', 'skip'], ['possible', null]]);
  const added = run(data, rows, { 0: 'add', 1: 'match' }).data;
  const pending = added.entries.find(r => r.id !== 'e1');
  assert.deepEqual([pending.txId, pending.postedDate, effectiveMark(pending, entries, 'status')],
    [undefined, undefined, 'unreconciled']);
});

test('before the opening date, and accounts that cannot take an import', () => {
  const [item] = planImport(register(), 'a1', [row({ date: '2025-12-31' })]).items;
  assert.equal(item.beforeOpening, true);
  assert.equal(planImport(register(), 'zz', []).code, 'bad-account');
  const closed = register({ accounts: [S.closeAccount(account('a1'), { closedDate: '2026-02-01' }, t(5)), account('a2')] });
  assert.equal(planImport(closed, 'a1', []).code, 'closed-account');
});

test('a changed register refuses the import and names the rows', () => {
  const data = register();
  const plan = planImport(data, 'a1', [row(), row({ cents: -1 })]);
  const now = register({ entries: [entry('e1')] });
  const result = applyImport(now, plan, {}, NOW);
  assert.deepEqual([result.ok, result.code, result.changed, result.data], [false, 'changed', [0], undefined]);
  // The same class on another entry is a change too.
  const first = planImport(now, 'a1', [row()]);
  const other = register({ entries: [entry('e9')] });
  assert.equal(applyImport(other, first, { 0: 'match' }, NOW).code, 'changed');
});

test('import profiles: fixed ID, OFX without columns, older files and profiles still load', () => {
  const header = ['Date', 'Description', 'Amount'];
  const mapping = { dateCol: 'Date', payeeCol: 'Description', amountCol: 'Amount', dateFormat: 'MM/DD/YYYY', invertSign: false };
  let data = saveProfile(register(), { institution: 'Example Bank', header, mapping }, NOW).data;
  data = saveProfile(data, { institution: ' example  bank ', header, mapping: { ...mapping, memoCol: 'Description' } }, LATER).data;
  assert.equal(data.importProfiles.length, 1);
  assert.equal(findProfile(data, 'EXAMPLE BANK', header).memoCol, 'Description');
  assert.equal(data.importProfiles[0].id, profileId('Example Bank', header));
  const ofx = saveProfile(data, { institution: 'Example Bank' }, NOW).data;
  assert.equal(findProfile(ofx, 'Example Bank').format, 'ofx');
  assert.equal(ofx.importProfiles.length, 2);
  const old = S.makeImportProfile({ institution: 'Old Bank', dateCol: 'Date', payeeCol: 'Description',
    amountCol: 'Amount', dateFormat: 'YYYY-MM-DD' }, t(1), 'random-1');
  assert.equal(findProfile(register({ importProfiles: [old] }), 'old bank', header).id, 'random-1');
  const spec = manifest.collections.importProfiles;
  assert.notDeepEqual(spec.validate({ id: 'p', institution: 'X' }), []);
  assert.equal(saveProfile(data, { institution: 'X', header, mapping: {} }, NOW).ok, false);
});

// ---------------------------------------------------------------- one Undo

async function stored(data) {
  const store = openStore({ manifest, backend: memoryBackend() });
  assert.equal((await store.create(data)).ok, true);
  return store;
}
const read = async store => (await store.load()).data;
// An Undo's result is written with the saved copy it goes back to.
async function write(store, next, saved) {
  const done = await store.change(() => next, { saved });
  assert.equal(done.ok, true, done.message);
}
function undo(data, saved, id) {
  const line = changeLines(data, saved).find(l => l.id === id);
  const result = undoLine(data, saved, line);
  assert.equal(result.ok, true, result.message);
  return result.data;
}

test('one Undo takes back a whole import, and only what the import did', async () => {
  const saved = register({ entries: [entry('saved', { amountCents: -100 }), entry('edited', { amountCents: -200 })] });
  const store = await stored(saved);
  // Unsaved before the import: an entry typed by hand, and an edit to a saved one.
  await write(store, { ...saved, entries: [saved.entries[0],
    editRecord(saved.entries[1], { memo: 'mine' }, entries, t(50)), entry('typed', { amountCents: -300 }, t(50))] });
  const rows = [row({ fitid: 'A', cents: -100 }), row({ fitid: 'B', cents: -200 }), row({ txId: 'C', cents: -300 }),
    row({ fitid: 'D', cents: -400 }), row({ cents: -500 })];
  const { data } = run(await read(store), rows, { 0: 'match', 1: 'match', 2: 'match' });
  await write(store, data);

  const lines = changeLines(await read(store), saved).filter(l => l.collection === 'entries');
  assert.equal(lines.length, 5);
  for (const line of lines) assert.equal(line.together.length, 5);

  await write(store, undo(await read(store), saved, 'saved'), saved);
  const after = await read(store);
  assert.deepEqual(liveEntries(after).map(r => r.id).sort(), ['edited', 'saved', 'typed']);
  for (const record of liveEntries(after)) {
    assert.equal(effectiveMark(record, entries, 'status'), 'unreconciled');
    assert.deepEqual([record.fitid, record.txId, record.postedDate, record.imports], [undefined, undefined, undefined, undefined]);
  }
  assert.equal(find(after, 'edited').memo, 'mine');
  assert.deepEqual(changeLines(after, saved).map(l => [l.id, l.kind]).sort(), [['edited', 'changed'], ['typed', 'added']]);
  assert.equal(S.reimports(after).length, 0);
  // The same file again: the undone rows are as if never imported.
  const again = run(after, [rows[3]], {}, t(300_000));
  assert.deepEqual([again.plan.items[0].class, again.plan.items[0].deletedBefore], ['new', undefined]);
  await write(store, again.data);
});

test('Undo leaves a mark the user has since reconciled, and a second import joins the first', async () => {
  const saved = register({ entries: [entry('e1')] });
  const one = run(saved, [row({ txId: 'T1' })], { 0: 'match' }).data;
  const reconciled = { ...one, entries: [setMark(one.entries[0], entries, 'status', 'reconciled', LATER)] };
  const back = undo(reconciled, saved, 'e1');
  assert.equal(effectiveMark(back.entries[0], entries, 'status'), 'reconciled');
  assert.equal(back.entries[0].txId, undefined);

  const first = run(register(), [row({ txId: 'T1' })]).data;
  const second = run(first, [row({ fitid: 'F1' }), row({ cents: -7 })], { 0: 'match' }, LATER).data;
  const gone = undo(second, register(), liveEntries(second)[0].id);
  assert.equal(sum(gone), 0);
});

test('Undo on one device leaves the same import made on another as it is', () => {
  const start = register({ entries: [entry('e1', { amountCents: -100 })] });
  const rows = [row({ fitid: 'M', cents: -100 }), row({ fitid: 'A', cents: -200 }), row({ fitid: 'B', cents: -300 })];
  const phone = run(start, rows, { 0: 'match' }, t(1000)).data;
  const laptop = undo(run(start, rows, { 0: 'match' }, t(3000)).data, start, 'e1');
  assert.deepEqual(laptop.entries, start.entries);
  for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
    const { result, report } = merged(a, b);
    assert.equal(sum(result), 3);
    assert.equal(find(result, 'e1').fitid, 'M');
    assert.deepEqual(report.removed, []);
  }
});

// ---------------------------------------------------------------- one ID in CSV and in OFX

const csvRows = [row({ txId: 'B1' }), row({ txId: 'B2', cents: -700, payee: 'Cafe' })];
const ofxRows = [row({ fitid: 'B1' }), row({ fitid: 'B2', cents: -700, payee: 'Cafe' })];

test('the same ID of the other kind is already imported, and nothing is written', () => {
  for (const [first, then] of [[csvRows, ofxRows], [ofxRows, csvRows]]) {
    const { data } = run(register(), first);
    const { plan, result } = run(data, then, {}, LATER);
    assert.deepEqual(plan.items.map(i => [i.class, i.default, Boolean(i.carry)]),
      [['imported', 'skip', false], ['imported', 'skip', false]]);
    assert.deepEqual([result.added, result.matched, result.carried, result.skipped], [0, 0, 0, 2]);
    assert.deepEqual(result.data, data);
  }
});

test('the same ID of the other kind with another amount is flagged, and adding it is reported as twice', () => {
  for (const [first, then] of [[csvRows[0], ofxRows[0]], [ofxRows[0], csvRows[0]]]) {
    const { data } = run(register(), [first]);
    const rows = [{ ...then, cents: -2600 }];
    const { plan, result } = run(data, rows, { 0: 'add' }, LATER);
    assert.deepEqual([plan.items[0].class, plan.items[0].default], ['changed-amount', null]);
    assert.equal(result.duplicateBankIds.length, 1);
    assert.equal(result.duplicateBankIds[0].ids.length, 2);
  }
});

test('an entry matched in one format is found in the other; another ID of the other kind is still offered it', () => {
  const data = register({ entries: [entry('e1')] });
  const matched = run(data, [row({ txId: 'T1' })], { 0: 'match' }).data;
  const [again] = planImport(matched, 'a1', [row({ fitid: 'T1' })]).items;
  assert.deepEqual([again.class, again.target.id, again.carry], ['imported', 'e1', undefined]);
  // A bank may number its formats apart: the ID then goes under its own kind.
  const other = run(matched, [row({ fitid: 'F9' })], { 0: 'match' }, LATER);
  assert.equal(other.plan.items[0].class, 'possible');
  assert.deepEqual([find(other.data, 'e1').txId, find(other.data, 'e1').fitid], ['T1', 'F9']);
});

test('two devices importing one export in different formats make one record each row', () => {
  const one = run(register(), csvRows, {}, NOW).data;
  const two = run(register(), ofxRows, {}, LATER).data;
  assert.deepEqual(one.entries.map(r => r.id), two.entries.map(r => r.id));
  for (const [a, b] of [[one, two], [two, one]]) {
    const { result, report } = merged(a, b);
    assert.equal(sum(result), 2);
    assert.deepEqual(report.conflicts, []);
    for (const record of liveEntries(result)) {
      assert.equal(record.txId, record.fitid);
      assert.equal(effectiveMark(record, entries, 'status'), 'cleared');
    }
    assert.deepEqual(S.duplicateBankIds(result), []);
    assert.equal(S.reimports(result).length, 0);
    assert.deepEqual(classes(result, csvRows), ['imported', 'imported']);
    assert.deepEqual(classes(result, ofxRows), ['imported', 'imported']);
  }
});

test('formats that word a transaction differently still make one record, and the merge asks', () => {
  const one = run(register(), [row({ txId: 'B1', payee: 'GROCER 42' })], {}, NOW).data;
  const two = run(register(), [row({ fitid: 'B1', payee: 'Grocer', memo: 'card 42' })], {}, LATER).data;
  for (const [a, b] of [[one, two], [two, one]]) {
    const { result, report } = merged(a, b);
    assert.equal(sum(result), 1);
    assert.ok(report.conflicts.length > 0);
    const [record] = liveEntries(result);
    assert.deepEqual([record.txId, record.fitid, record.amountCents], ['B1', 'B1', -2500]);
    assert.equal(effectiveMark(record, entries, 'status'), 'cleared');
  }
});

test('formats that date a transaction a day apart make two records on two devices, named as one', () => {
  const one = run(register(), [row({ txId: 'B1', date: '2026-02-02' })], {}, NOW).data;
  const two = run(register(), [row({ fitid: 'B1', date: '2026-02-03' })], {}, LATER).data;
  const { result, report } = merged(one, two);
  assert.deepEqual([sum(result), report.conflicts], [2, []]);
  assert.deepEqual(S.duplicateBankIds(result).map(d => [d.bankId, d.ids.length]), [['B1', 2]]);
});

test('deleted, then imported in the other format: new, said so, and one record on two devices', () => {
  const { data } = run(register(), [csvRows[0]]);
  const gone = { ...data, entries: data.entries.map(r => deleteRecord(r, entries, LATER)) };
  const [item] = planImport(gone, 'a1', [ofxRows[0]]).items;
  assert.deepEqual([item.class, item.deletedBefore, item.default], ['new', true, 'add']);
  // Also where the payee differs, so that only the ID says it.
  assert.equal(planImport(gone, 'a1', [{ ...ofxRows[0], payee: 'x' }]).items[0].deletedBefore, true);
  const ofx = run(gone, [ofxRows[0]], {}, t(300_000)).data;
  const csv = run(gone, [csvRows[0]], {}, t(400_000)).data;
  assert.equal(ofx.entries[1].id, csv.entries[1].id);
  const { result } = merged(ofx, csv);
  assert.equal(sum(result), 1);
  assert.equal(S.reimports(result).length, 0);
  assert.deepEqual(S.duplicateBankIds(result), []);
  // The deleted one holds the ID too, and is not said to be left out.
  assert.deepEqual([S.deletedBankIds(result), S.notReAdded(result)], [[], []]);
});

test('deleted on one device, imported in the other format on another that had not heard: added once', () => {
  const { data } = run(register(), [csvRows[0]]);
  const gone = { ...data, entries: data.entries.map(r => deleteRecord(r, entries, LATER)) };
  const offline = run(register(), [ofxRows[0]], {}, t(300_000)).data;
  for (const [a, b] of [[gone, offline], [offline, gone]]) {
    const { result } = merged(a, b);
    assert.equal(sum(result), 0);
    const after = withReimports(result);
    assert.equal(sum(after), 1);
    assert.equal(S.reimports(after).length, 0);
    assert.deepEqual(classes(after, [csvRows[0]]), ['imported']);
    // Deleted again: said once, not once for each kind.
    const again = { ...after, entries: after.entries.map(r => deleteRecord(r, entries, t(500_000))) };
    for (const one of [...S.deletedBankIds(again), ...S.notReAdded(again)]) assert.equal(one.ids.length, new Set(one.ids).size);
  }
});

test('a late ID of the other kind on a deleted record adds nothing where a live record holds it', () => {
  const start = register({ entries: [entry('e1')] });
  const gone = { ...start, entries: [deleteRecord(start.entries[0], entries, t(10))] };
  const elsewhere = run(gone, [row({ fitid: 'B1' })]).data;
  const late = run(start, [row({ txId: 'B1' })], { 0: 'match' }, LATER).data;
  assert.equal(S.reimports(merged(gone, late).result).length, 1);
  assert.equal(S.reimports(merged(elsewhere, late).result).length, 0);
  assert.equal(sum(merged(elsewhere, late).result), 1);
});

test('Undo after a match in each format, merged, takes the ID off under both kinds', () => {
  const saved = register({ entries: [entry('e1')] });
  const one = run(saved, [row({ txId: 'B1' })], { 0: 'match' }).data;
  assert.equal(find(undo(one, saved, 'e1'), 'e1').txId, undefined);
  const two = run(saved, [row({ fitid: 'B1' })], { 0: 'match' }, LATER).data;
  for (const [a, b] of [[one, two], [two, one]]) {
    const { result } = merged(a, b);
    assert.deepEqual([find(result, 'e1').txId, find(result, 'e1').fitid], ['B1', 'B1']);
    const back = undo(result, saved, 'e1');
    const record = find(back, 'e1');
    assert.deepEqual([record.txId, record.fitid, record.postedDate, effectiveMark(record, entries, 'status')],
      [undefined, undefined, undefined, 'unreconciled']);
    assert.deepEqual(classes(back, [row({ fitid: 'B1' })]), ['possible']);
    assert.deepEqual(classes(back, [row({ txId: 'B1' })]), ['possible']);
  }
});

test('Undo keeps another ID under the other kind', () => {
  const saved = run(register({ entries: [entry('e1')] }), [row({ txId: 'T1' })], { 0: 'match' }).data;
  const next = run(saved, [row({ fitid: 'F9' })], { 0: 'match' }, LATER).data;
  const record = find(undo(next, saved, 'e1'), 'e1');
  assert.deepEqual([record.txId, record.fitid], ['T1', undefined]);
});

// ---------------------------------------------------------------- row IDs made by the app

const names = (data, rows, accountId = 'a1') => classes(data, rows).join(' ');

test('a row without a bank ID gets the same ID every time, and reads as imported after edits', () => {
  const rows = [row(), row({ payee: ' example  GROCER ' })];
  const data = run(register(), rows).data;
  const ids = data.entries.map(r => r.txId);
  assert.match(ids[0], /^app-row:2026-02-02:-2500:1:[0-9a-f]{16}$/);
  assert.equal(ids[1], ids[0].replace(':1:', ':2:'));
  assert.deepEqual(ids, run(register(), rows, {}, LATER).data.entries.map(r => r.txId));
  const edited = { ...data, entries: data.entries.map(r => editRecord(r, {
    date: '2026-03-20', payee: 'Other', amountCents: -1,
  }, entries, LATER)) };
  assert.equal(names(edited, rows), 'imported imported');
  // One more identical row than before adds only that one; an empty ID cell is the same as no column.
  const three = [...rows, row({ txId: '' })];
  assert.equal(names(data, three), 'imported imported new');
  const more = run(data, three, {}, LATER);
  assert.deepEqual([more.result.added, sum(more.data), more.result.duplicateBankIds], [1, 3, []]);
});

test('a rewritten description is offered, and once matched is not asked again, from either file', () => {
  const first = run(register(), [row()]).data;
  const rewritten = [row({ payee: 'EXMPL GRC 0042' })];
  const out = run(first, rewritten, { 0: 'match' }, LATER);
  assert.equal(out.plan.items[0].class, 'maybe');
  assert.deepEqual(out.plan.items[0].choices, ['match', 'add']);
  assert.equal(out.data.entries[0].txId, first.entries[0].txId);
  assert.equal(names(out.data, rewritten), 'imported');
  assert.equal(names(out.data, [row()]), 'imported');
});

test('an app-made ID does not stop an OFX or a real CSV ID, and the older file still reads as imported', () => {
  const first = run(register(), [row()]).data;
  for (const [real, kind] of [[row({ fitid: 'F1', payee: 'GRC' }), 'fitid'], [row({ txId: 'T1', payee: 'GRC' }), 'txId']]) {
    const out = run(first, [real], { 0: 'match' }, LATER);
    assert.equal(out.plan.items[0].class, 'maybe');
    assert.equal(sum(out.data), 1);
    assert.equal(out.data.entries[0][kind], kind === 'fitid' ? 'F1' : 'T1');
    assert.equal(names(out.data, [real]), 'imported');
    assert.equal(names(out.data, [row()]), 'imported');
    assert.deepEqual(entries.validate(out.data.entries[0]), []);
  }
  // Two IDs of the bank's still mean two transactions.
  const held = run(register(), [row({ txId: 'T1' })]).data;
  assert.equal(names(held, [row({ txId: 'T2' })]), 'new');
  // A row without an ID is offered against an entry that has the bank's, and remembered once matched.
  const matched = run(held, [row()], { 0: 'match' }, LATER).data;
  assert.equal(matched.entries[0].txId, 'T1');
  assert.equal(names(matched, [row()]), 'imported');
  assert.equal(names(matched, [row({ txId: 'T1' })]), 'imported');
});

test('a transfer side and a converted entry take and keep app-made IDs', () => {
  const move = S.makeTransfer({ fromAccountId: 'a1', toAccountId: 'a2', amountCents: 2500, date: '2026-02-01' }, t(2), 'x1');
  const rows = [row({ payee: 'PAYMENT' })];
  const out = run(register({ entries: [move] }), rows, { 0: 'match' });
  assert.ok(S.isRowId(find(out.data, 'x1').fromTxId));
  assert.equal(names(out.data, rows), 'imported');
  const real = run(out.data, [row({ txId: 'T1' })], { 0: 'match' }, LATER).data;
  assert.equal(find(real, 'x1').fromTxId, 'T1');
  assert.equal(names(real, rows), 'imported');
  const added = run(register(), [row()]).data;
  const converted = S.convertToTransfer(added, added.entries[0].id, { otherAccountId: 'a2' }, LATER);
  assert.equal(names(converted.data, [row()]), 'imported');
});

test('Undo puts back what each import found, one at a time or both together', async () => {
  const saved = register({ entries: [entry('e1')] });
  const one = run(saved, [row()], { 0: 'match' }).data;
  const two = run(one, [row({ txId: 'T1' })], { 0: 'match' }, LATER).data;
  // Both unsaved: nothing of either stays.
  const both = find(undo(two, saved, 'e1'), 'e1');
  assert.deepEqual([both.txId, both.txIdCents, both.imports, both.postedDate], [undefined, undefined, undefined, undefined]);
  // The first saved: the ID the app made comes back.
  const back = undo(two, one, 'e1');
  assert.equal(find(back, 'e1').txId, find(one, 'e1').txId);
  assert.equal(names(back, [row()]), 'imported');
  // A match that only remembered the row can be undone too.
  const rewritten = [row({ payee: 'GRC' })];
  const more = run(one, rewritten, { 0: 'match' }, LATER).data;
  assert.equal(names(undo(more, one, 'e1'), rewritten), 'maybe');
});

test('two devices with one file without IDs make one set; matched on one and added on the other is reported', () => {
  const rows = [row(), row(), row({ cents: -7 })];
  const one = run(register(), rows).data;
  const two = run(register(), rows, {}, LATER).data;
  for (const [a, b] of [[one, two], [two, one]]) {
    const { result, report } = merged(a, b);
    assert.equal(sum(result), 3);
    assert.deepEqual(report.conflicts, []);
    assert.deepEqual(S.duplicateBankIds(result), []);
  }
  const base = register({ entries: [entry('e1')] });
  const matched = run(base, [row()], { 0: 'match' }).data;
  const added = run(base, [row()], { 0: 'add' }, LATER).data;
  assert.equal(S.duplicateBankIds(merged(matched, added).result).length, 1);
  // Also where the match could only remember the row.
  const taken = register({ entries: [entry('e1', { txId: 'T1', txIdCents: -2500, txIdAccountId: 'a1' })] });
  const noted = run(taken, [row()], { 0: 'match' }).data;
  const other = run(taken, [row()], { 0: 'add' }, LATER).data;
  assert.equal(S.duplicateBankIds(merged(noted, other).result).length, 1);
});

test('an app-made ID that arrives for a deleted entry is added again once', () => {
  const start = register({ entries: [entry('e1')] });
  const gone = { ...start, entries: [deleteRecord(start.entries[0], entries, t(10))] };
  const imported = run(start, [row()], { 0: 'match' }).data;
  const after = withReimports(merged(gone, imported).result);
  assert.equal(sum(after), 1);
  assert.equal(S.reimports(after).length, 0);
  assert.equal(names(after, [row()]), 'imported');
});

test('a remembered row ID counts: the bank listing it again does not add it a second time', () => {
  const start = register({ entries: [entry('e1')] });
  const base = run(start, [row({ cents: -2500 })], { 0: 'add' }).data;
  const added = base.entries.find(r => r.id !== 'e1');
  // e1 is matched to the row, and a bank's ID then takes the place of the app's.
  const without = { ...base, entries: base.entries.map(r => (r.id === added.id ? deleteRecord(r, entries, t(10_000)) : r)) };
  const matched = run(run(without, [row()], { 0: 'match' }, LATER).data, [row({ txId: 'T1' })], { 0: 'match' }, t(300_000)).data;
  assert.equal(find(matched, 'e1').txId, 'T1');
  // Another device, without that, matches the row to the deleted record after it was deleted.
  const late = { ...base, entries: base.entries.map(r => (r.id === added.id
    ? S.attachBankId(editRecord(r, { txId: undefined, txIdCents: undefined, txIdAccountId: undefined }, entries, t(400_000)),
      { txId: added.txId, cents: -2500, accountId: 'a1' }, t(500_000)) : r)) };
  for (const [a, b] of [[matched, late], [late, matched]]) assert.deepEqual(S.reimports(merged(a, b).result), []);
});

test('a row matched to an entry moved from another account is not asked again', () => {
  const first = run(register(), [row()]).data;
  const moved = { ...first, entries: first.entries.map(r => editRecord(r, { accountId: 'a2' }, entries, LATER)) };
  const out = run(moved, [row()], { 0: 'match' }, t(300_000), {}, 'a2');
  assert.equal(out.plan.items[0].class, 'possible');
  assert.equal(planImport(out.data, 'a2', [row()]).items[0].class, 'imported');
});

// ---------------------------------------------------------------- beside a repeating item

const paid = (over = {}) => entry('rec:r1:2026-02-01', { splits: [split('c1', -2500)], ...over });
const dearer = over => row({ fitid: 'B1', cents: -2750, date: '2026-02-09', ...over });
const first = (data, over) => planImport(data, 'a1', [dearer(over)]).items[0];

test('a row near an accepted repeating entry with another amount or date is asked about', () => {
  const data = register({ entries: [paid()] });
  assert.deepEqual([first(data).class, first(data).default, first(data).choices],
    ['repeating', null, ['match-bank', 'match', 'add']]);
  assert.deepEqual(first(data, { cents: -2500 }).choices, ['match', 'add']);
  assert.equal(first(data, { date: '2026-02-12' }).class, 'new');
  assert.equal(first(data, { cents: 2750 }).class, 'new');
  assert.equal(first(data, { payee: 'Someone Else' }).class, 'new');
  assert.equal(first(data, { pending: true }).class, 'new');
  // Said to be a repeating item counts; a typed entry that is neither does not.
  assert.equal(first(register({ entries: [entry('e1', { answers: 'rec:r1:2026-02-01' })] })).class, 'repeating');
  assert.equal(first(register({ entries: [entry('e1')] })).class, 'new');
});

test('match keeps or takes the amount; either way the file then reads as imported', () => {
  const data = register({ entries: [paid()] });
  for (const [action, cents] of [['match', -2500], ['match-bank', -2750]]) {
    const { data: next, result } = run(data, [dearer()], { 0: action });
    const [record] = liveEntries(next);
    assert.deepEqual([liveEntries(next).length, record.amountCents, record.splits[0].amountCents, record.date],
      [1, cents, cents, '2026-02-01']);
    assert.equal(result.amountsChanged, action === 'match' ? 0 : 1);
    assert.equal(record.fitidCents, -2750);
    assert.deepEqual(classes(next, [dearer()]), ['imported']);
  }
});

test('a reconciled or split entry keeps its amount, and a change since the preview is noticed', () => {
  const marked = setMark(paid(), entries, 'status', 'reconciled', t(5));
  assert.deepEqual([first(register({ entries: [marked] })).choices, first(register({ entries: [marked] })).keeps],
    [['match', 'add'], 'reconciled']);
  const two = paid({ splits: [split('c1', -2000), split('c2', -500)] });
  assert.equal(first(register({ entries: [two] })).keeps, 'split');
  const data = register({ entries: [paid()] });
  const plan = planImport(data, 'a1', [dearer()]);
  for (const changed of [marked, editRecord(paid(), { amountCents: -2600, splits: [split('c1', -2600)] }, entries, LATER)]) {
    assert.equal(applyImport({ ...data, entries: [changed] }, plan, { 0: 'match-bank' }, LATER).code, 'changed');
  }
});

test('Undo puts the amount back, keeping a category chosen since; not once reconciled', () => {
  const saved = register({ entries: [paid()] });
  const { data } = run(saved, [dearer()], { 0: 'match-bank' });
  const back = list => undoLine(list, saved, changeLines(list, saved)[0]);
  const plain = back(data);
  assert.deepEqual([plain.ok, plain.data.entries[0].amountCents, plain.data.entries[0].splits[0].amountCents],
    [true, -2500, -2500]);
  assert.equal(plain.data.entries[0].fitid, undefined);
  const recategorised = { ...data,
    entries: [editRecord(data.entries[0], { splits: [split('c2', -2750)] }, entries, LATER)] };
  assert.deepEqual(back(recategorised).data.entries[0].splits, [split('c2', -2500)]);
  const marked = { ...data, entries: [setMark(data.entries[0], entries, 'status', 'reconciled', LATER)] };
  assert.equal(back(marked).data.entries[0].amountCents, -2750);
});

test('taking the bank’s amount never revives an entry deleted elsewhere, and two devices agree', () => {
  const start = register({ entries: [paid()] });
  const gone = { ...start, entries: [deleteRecord(start.entries[0], entries, t(10))] };
  const taken = run(start, [dearer()], { 0: 'match-bank' }).data;
  for (const [a, b] of [[gone, taken], [taken, gone]]) assert.equal(sum(merged(a, b).result), 0);
  const again = run(start, [dearer()], { 0: 'match-bank' }, LATER).data;
  for (const [a, b] of [[taken, again], [again, taken]]) {
    const { result, report } = merged(a, b);
    assert.deepEqual([sum(result), liveEntries(result)[0].amountCents, report.conflicts], [1, -2750, []]);
  }
});

test('among repeating entries of a payee the same amount is taken first', () => {
  const data = register({ entries: [
    entry('rec:r1:2026-02-08', { date: '2026-02-08', amountCents: -299 }),
    entry('rec:r2:2026-02-03', { date: '2026-02-03', amountCents: -999 }),
  ] });
  assert.equal(first(data, { cents: -999 }).target.id, 'rec:r2:2026-02-03');
});

// ---------------------------------------------------------------- an entry that moved accounts

const moveTo = (data, id, changes, at = LATER) => ({
  ...data, entries: data.entries.map(r => (r.id === id ? editRecord(r, changes, entries, at) : r)),
});

test('an entry moved to another account is offered, not added again, when that account’s file lists it', () => {
  const imported = run(register(), [row({ fitid: 'B-1' })], {}, NOW, {}, 'a2').data;
  const moved = moveTo(imported, liveEntries(imported)[0].id, { accountId: 'a1' });
  const own = [row({ fitid: 'A-1' })];
  const [item] = planImport(moved, 'a1', own).items;
  assert.deepEqual([item.class, item.default, item.choices], ['possible', null, ['match', 'add']]);
  const { data } = run(moved, own, { 0: 'match' }, LATER);
  assert.equal(sum(data), 1);
  assert.equal(data.entries[0].fitid, 'B-1', 'the other account’s ID is kept');
  assert.deepEqual(classes(data, own), ['imported']);
  assert.deepEqual(planImport(data, 'a2', [row({ fitid: 'B-1' })]).items.map(i => i.class), ['moved']);
});

test('Undo of a match on a moved entry forgets the ID it remembered', () => {
  const first = run(register(), [row({ fitid: 'B-1' })], {}, NOW, {}, 'a2').data;
  const saved = moveTo(first, liveEntries(first)[0].id, { accountId: 'a1' });
  const { data } = run(saved, [row({ fitid: 'A-1' })], { 0: 'match' }, t(300_000), { importId: 'again' });
  const back = undo(data, saved, saved.entries[0].id);
  assert.deepEqual(classes(back, [row({ fitid: 'A-1' })]), ['possible']);
});

test('a transfer whose other side was retargeted is offered to that account’s file', () => {
  const imported = run(register({ accounts: [account('a1'), account('a2'), account('a3')] }),
    [row({ fitid: 'B-1', cents: 2500 })], {}, NOW, {}, 'a2').data;
  const transfer = S.makeTransfer(
    { fromAccountId: 'a1', toAccountId: 'a3', amountCents: 2500, date: '2026-02-02' }, t(3), 'move',
  );
  const moved = { ...imported, entries: [{ ...transfer, toFitid: 'B-1', toFitidCents: 2500, toFitidAccountId: 'a2',
    toFitidUpdatedAt: t(3) }] };
  const [item] = planImport(moved, 'a3', [row({ fitid: 'C-1', cents: 2500 })]).items;
  assert.deepEqual([item.class, item.default], ['maybe', null]);
});

test('a repeating entry that moved accounts is still asked about', () => {
  const imported = run(register(), [row({ fitid: 'B-1' })], {}, NOW, {}, 'a2').data;
  const moved = { ...imported, entries: imported.entries.map(r => ({
    ...r, accountId: 'a1', answers: 'rec:r1:2026-02-01', answersUpdatedAt: t(4),
  })) };
  const [item] = planImport(moved, 'a1', [row({ fitid: 'A-1', cents: -2700 })]).items;
  assert.deepEqual([item.class, item.default], ['repeating', null]);
});

// ---------------------------------------------------------------- a bank ID used again

const march = row({ date: '2026-03-01', payee: 'Example Gym', cents: -3000, fitid: '77' });
const april = { ...march, date: '2026-04-01' };
const shape = plan => plan.items.map(i => [i.class, i.choices, i.default]);

test('a bank ID and amount used again more than 3 days later can be added or skipped, with no default', () => {
  const { data } = run(register(), [march]);
  const plan = planImport(data, 'a1', [april]);
  assert.deepEqual(shape(plan), [['reused-id', ['skip', 'add'], null]]);
  assert.equal(plan.items[0].dateDiffers, true);
  assert.equal(applyImport(data, plan, {}, LATER).code, 'undecided');
  assert.equal(applyImport(data, plan, { 0: 'skip' }, LATER).skipped, 1);
  const added = applyImport(data, plan, { 0: 'add' }, LATER, { importId: 'april' });
  assert.equal(sum(added.data), 2);
  // A month apart: the ID used again, not one transaction twice.
  assert.equal(added.duplicateBankIds.length, 0);
  // Each row now finds its own entry, whichever comes first.
  for (const rows of [[march, april], [april, march], [april], [march]]) {
    const again = planImport(added.data, 'a1', rows);
    assert.deepEqual(again.items.map(i => [i.class, i.target.date]), rows.map(r => ['imported', r.date]));
  }
});

test('the 3 days: the same ID within them is imported; beyond them it is asked about', () => {
  const { data } = run(register(), [march]);
  assert.deepEqual(classes(data, [{ ...march, date: '2026-03-04' }]), ['imported']);
  assert.deepEqual(classes(data, [{ ...march, date: '2026-03-05' }]), ['reused-id']);
});

test('a newest-first file gives the old entry to the row of its date', () => {
  const { data } = run(register(), [march]);
  const plan = planImport(data, 'a1', [april, march]);
  assert.deepEqual(shape(plan), [['new', ['add', 'skip'], null], ['imported', ['skip'], 'skip']]);
});

test('an edited date, or an ID the app made, does not ask again', () => {
  for (const one of [march, { ...march, fitid: undefined }]) {
    const { data } = run(register(), [one]);
    const edited = moveTo(data, data.entries[0].id, { date: '2026-04-20' });
    assert.deepEqual(classes(edited, [one]), ['imported']);
  }
});

test('a used-again ID still finds an entry typed for it, and can still be skipped', () => {
  const imported = run(register(), [march]).data;
  const data = { ...imported,
    entries: [...imported.entries, entry('typed', { date: '2026-04-01', payee: 'Example Gym', amountCents: -3000 })] };
  const plan = planImport(data, 'a1', [april]);
  assert.deepEqual(shape(plan), [['possible', ['match', 'add', 'skip'], null]]);
  assert.equal(plan.items[0].target.id, 'typed');
});

// ---------------------------------------------------------------- payees by group

test('payees that differ only in numbering count as the same', () => {
  const was = entry('was', { payee: 'NETFLIX.COM 4471029', date: '2026-02-02' });
  const data = register({ entries: [was] });
  const next = row({ payee: 'NETFLIX.COM 8812290', fitid: 'N' });
  assert.deepEqual(classes(data, [next]), ['possible']);
  assert.deepEqual(classes(register({ entries: [{ ...was, payee: 'CHECK 101' }] }), [row({ payee: 'CHECK 102' })]),
    ['maybe']);
  const repeating = register({ entries: [{ ...was, id: 'rec:r1:2026-02-02' }] });
  assert.deepEqual(classes(repeating, [{ ...next, date: '2026-02-08', cents: -2700 }]), ['repeating']);
  const gone = { ...data, entries: [deleteRecord(was, entries, t(10))] };
  assert.equal(planImport(gone, 'a1', [next]).items[0].deletedBefore, true);
});

test('the payee as written is preferred over another of its group', () => {
  const data = register({ entries: [
    entry('other', { payee: 'EXAMPLE MART 2002', date: '2026-02-02' }),
    entry('exact', { payee: 'EXAMPLE MART 1001', date: '2026-02-01' }),
  ] });
  assert.equal(planImport(data, 'a1', [row({ payee: 'Example Mart 1001' })]).items[0].target.id, 'exact');
});

// ---------------------------------------------------------------- size

test('planning a large file against a large register stays quick', () => {
  const day = i => new Date(Date.UTC(2020, 0, 1 + (i % 1500))).toISOString().slice(0, 10);
  const data = register({ entries: Array.from({ length: 10_000 }, (_, i) => entry(`e${i}`,
    { date: day(i), amountCents: -(100 + (i % 4000)), payee: `Example Shop ${i % 50}` })) });
  const rows = Array.from({ length: 3000 }, (_, i) => row({ date: day(i), cents: -(100 + i), fitid: `F${i}` }));
  const began = performance.now();
  assert.equal(planImport(data, 'a1', rows).items.length, 3000);
  const took = performance.now() - began;
  assert.ok(took < 2500, `took ${Math.round(took)} ms`);
});

test('a manually entered coin movement still needs an explicit choice', () => {
  const data = register({ entries: [entry('coin', { sats: 400, amountCents: 0 })] });
  const plan = planImport(data, 'a1', [row({ coinOnly: true, bitcoin: true, sats: 400, cents: 0 })]);
  assert.deepEqual(shape(plan), [['entered', ['skip', 'add'], null]]);
});
