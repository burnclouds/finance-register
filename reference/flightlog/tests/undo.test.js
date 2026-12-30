// The list of unsaved changes, and undoing one so that it stays undone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { changeLines, undoChange, lineTitles, lineFields, stays, wouldDouble } from '../app/js/undo.js';
import { openStore, memoryBackend } from '../app/js/store.js';
import { parseBook } from '../app/js/model.js';
import { serialize } from '../app/js/files.js';
import { merge, remove, same, withMark } from '../app/js/merge.js';
import { linkId } from '../app/js/keep.js';
import { applyEdits, editRecord } from '../app/js/view.js';
import { renameAirport } from '../app/js/rename.js';
import { addAirport } from '../app/js/flightform.js';
import { book, flight } from './fixtures.js';

const T = '2026-03-01T00:00:00.000Z';
const LATER = '2026-03-02T00:00:00.000Z';
const at = record => ({ ...record, updated: T });
const person = (id, name) => ({ id, updated: T, name, student: true, instructor: false, safetyPilot: false });
const prior = (id, extra = {}) => ({ id, updated: T, aircraftId: 'ac:N1TEST', total: 5, note: id, ...extra });
const content = ({ updated, source, ...rest }) => rest;
const LISTS = ['aircraft', 'airports', 'people', 'flights', 'prior'];
const plain = b => [content(b.pilot), ...LISTS.map(list => Object.fromEntries(b[list].map(r => [r.id, content(r)])))];

// As the store gives the entries last saved.
async function savedOf(b) {
  const store = await openStore(memoryBackend());
  await store.markExported(b);
  return store.lastSaved(b);
}
const clone = b => parseBook(serialize(b));
const lineOf = (b, saved, id) => changeLines(b, saved).find(line => line.id === id);
const undo = (b, saved, id) => undoChange(b, saved, lineOf(b, saved, id));

// Undoes it as the app does, and holds it against every copy that may come back: the one with the change, and the
// one last saved, whichever is merged into which.
async function staysUndone(before, changed, id, { all = true } = {}) {
  const [old, next] = [clone(before), clone(changed)];
  const saved = await savedOf(old);
  const others = changeLines(next, saved).length;
  const store = await openStore(memoryBackend());
  await store.save(next);
  const line = lineOf(next, saved, id);
  assert.ok(line, `${id} is not in the list`);
  const { book: undone } = await store.change(latest => undoChange(latest, saved, line));
  assert.equal(changeLines(undone, saved).length, others - 1);
  if (all) assert.deepEqual(plain(undone), plain(old));
  const expected = plain(undone);
  for (const copy of [next, old]) {
    for (const [a, b] of [[undone, copy], [copy, undone]]) {
      const merged = merge(a, b);
      assert.deepEqual(plain(merged.book), copy === next || all ? expected : plain(merged.book));
      assert.deepEqual(merged.conflicts, []);
      assert.deepEqual(plain(merge(merged.book, next).book), plain(merged.book));
    }
  }
  return undone;
}

const put = (b, list, record) => ({ ...b, [list]: [...b[list].filter(r => r.id !== record.id), record] });

test('nothing differs from itself, and a new change time alone is no change', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const saved = await savedOf(b);
  assert.deepEqual(changeLines(b, saved), []);
  assert.deepEqual(changeLines({ ...b, flights: b.flights.map(at) }, saved), []);
});

test('with no record of a save there is no list', () => {
  assert.equal(changeLines(book(), null), null);
  assert.throws(() => undoChange(book(), null, { key: 'x' }), /not known/);
});

const RECORDS = {
  flights: flight({ id: 'new', updated: T, date: '2026-02-03', to: 'BBB', total: 1.4 }),
  aircraft: { id: 'ac:N9TEST', updated: T, tail: 'N9TEST', model: 'Testplane', category: 'SEL' },
  airports: { id: 'ap:DDD', updated: T, code: 'DDD', name: 'DDD Field', state: 'OH', lat: 39, lon: -85, aliases: ['XDD'] },
  people: person('p:new', 'Pat Example'),
  prior: prior('old hours'),
};
for (const [list, record] of Object.entries(RECORDS)) {
  if (['flights', 'prior'].includes(list)) test(`${list}: an added one is taken out, and stays out`, async () => {
    const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
    const undone = await staysUndone(b, put(b, list, record), record.id);
    assert.ok(undone.deleted.some(d => d.id === record.id));
  });
  test(`${list}: a changed one gets its saved values back, and keeps them`, async () => {
    const b = put(book({ flights: [flight({ id: 'f1', total: 1 })] }), list, { ...record, updated: '2026-01-01T00:00:00.000Z', extra: { b: 1, a: 2 } });
    const { extra, ...rest } = record;
    const undone = await staysUndone(b, put(b, list, { ...rest, notes: 'typed', updated: T }), record.id);
    assert.deepEqual(undone[list].find(r => r.id === record.id).extra, { b: 1, a: 2 });
  });
  test(`${list}: a deleted one comes back, and stays`, async () => {
    const b = put(book({ flights: [flight({ id: 'f1', total: 1 })] }), list, record);
    const undone = await staysUndone(b, remove(b, record.id, LATER), record.id);
    assert.equal(undone.deleted.some(d => d.id === record.id), false);
  });
}

test('pilot details go back, also to none', async () => {
  const b = book();
  const edited = applyEdits(b, { pilot: { birthDate: '1980-01-01', ratings: { Instrument: true } } }, new Date(T));
  await staysUndone(b, edited, 'pilot');
  const again = applyEdits(edited, { pilot: { birthDate: '1981-01-01' } }, new Date(LATER));
  const undone = await staysUndone(edited, again, 'pilot');
  assert.equal(undone.pilot.birthDate, '1980-01-01');
});

test('an undo takes no more than the change did: a later edit in another copy still wins', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const changed = put(b, 'flights', { ...b.flights[0], total: 2, updated: T });
  const added = put(changed, 'flights', RECORDS.flights);
  const saved = await savedOf(b);
  const undone = undo(undo(added, saved, 'f1'), saved, 'new');
  const elsewhere = { ...added, flights: added.flights.map(f => ({ ...f, notes: 'edited there', updated: LATER })) };
  assert.deepEqual(merge(undone, elsewhere).book.flights.map(f => f.notes), ['edited there', 'edited there']);
});

test('the fields keep the order they have in the logbook', async () => {
  const b = put(book(), 'flights', flight({ id: 'f1', total: 1, custom: { Zulu: 'z', Alpha: 'a' } }));
  const next = put(b, 'flights', { ...b.flights[0], notes: 'typed', updated: T });
  const undone = undo(next, await savedOf(b), 'f1');
  assert.deepEqual(Object.keys(undone.flights[0]), Object.keys(b.flights[0]));
  assert.deepEqual(Object.keys(undone.flights[0].custom), ['Zulu', 'Alpha']);
});

const refuses = (b, saved, id, why) => assert.throws(() => undo(b, saved, id), error => {
  for (const one of [why].flat()) assert.match(error.message, one);
  return true;
});

test('an added aircraft, airport or person stays, with the reason, used or not: another device may have the same', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const saved = await savedOf(b);
  let next = b;
  for (const list of ['aircraft', 'airports', 'people']) next = put(next, list, RECORDS[list]);
  next = put(next, 'flights', { ...RECORDS.flights, aircraftId: 'ac:N9TEST', to: 'DDD', studentIds: ['p:new'] });
  assert.equal(stays(lineOf(next, saved, 'new')), null);
  const undone = undo(next, saved, 'new');
  for (const id of ['ac:N9TEST', 'ap:DDD', 'p:new']) {
    for (const one of [next, undone]) {
      assert.match(stays(lineOf(one, saved, id)), /another device may already use (it|them).*does no harm/i);
      refuses(one, saved, id, /another device may already use/i);
    }
  }
  // The flight that another device logged with them meanwhile keeps them.
  const other = put({ ...next, flights: b.flights }, 'flights', { ...next.flights.at(-1), id: 'theirs' });
  for (const merged of [merge(undone, other).book, merge(other, undone).book]) {
    assert.ok(merged.flights.some(f => f.id === 'theirs'));
    for (const list of ['aircraft', 'airports', 'people']) assert.ok(merged[list].some(r => r.id === RECORDS[list].id), list);
  }
  // Changed or deleted ones keep their Undo.
  const known = await savedOf(next);
  assert.equal(stays(lineOf(put(next, 'aircraft', { ...RECORDS.aircraft, model: 'Other', updated: LATER }), known, 'ac:N9TEST')), null);
  assert.equal(stays(lineOf(remove(next, 'ac:N9TEST', LATER), known, 'ac:N9TEST')), null);
});

test('many flights are counted and not all named', async () => {
  const b = book();
  const next = { ...editRecord(b, 'airports', 'ap:BBB', { aliases: ['QQQ'] }, new Date(T)),
    flights: Array.from({ length: 30 }, (_, i) => flight({ id: `n${i}`, to: 'QQQ', total: 1 })) };
  refuses(next, await savedOf(b), 'ap:BBB', /and 28 more/);
});

test('an undo that puts a flight there twice is told beforehand', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1, date: '2026-01-05' }), flight({ id: 'f2', total: 3 })] });
  const saved = await savedOf(b);
  const again = flight({ id: 'again', total: 1.1, date: '2026-01-05', updated: LATER });
  const gone = put(remove(b, 'f1', T), 'flights', again);
  assert.deepEqual(wouldDouble(gone, lineOf(gone, saved, 'f1'), saved), ['Flight 5 Jan 2026, AAA to AAA, N1TEST, 1.1 h']);
  assert.deepEqual(wouldDouble(remove(b, 'f1', T), lineOf(remove(b, 'f1', T), saved, 'f1'), saved), []);
  const moved = put(put(b, 'flights', { ...b.flights[0], date: '2026-01-06', updated: T }), 'flights', again);
  assert.equal(wouldDouble(moved, lineOf(moved, saved, 'f1'), saved).length, 1);
  // Twice already, before the undo.
  const both = put(put(b, 'flights', { ...b.flights[0], notes: 'typed', updated: T }), 'flights', again);
  assert.deepEqual(wouldDouble(both, lineOf(both, saved, 'f1'), saved), []);
  assert.deepEqual(wouldDouble(both, lineOf(both, saved, 'again'), saved), []);
});

test('an other code: taken out again and put back, unless a new flight uses it', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 }), flight({ id: 'f2', to: 'QQQ', total: 1 })] });
  const withCode = editRecord(b, 'airports', 'ap:BBB', { aliases: ['QQQ'] }, new Date(T));
  // f2 had no airport at the last save either.
  await staysUndone(b, withCode, 'ap:BBB');
  const without = editRecord(withCode, 'airports', 'ap:BBB', { aliases: [] }, new Date(LATER));
  await staysUndone(withCode, without, 'ap:BBB');
  const used = put(withCode, 'flights', flight({ id: 'new', to: 'QQQ', total: 1, updated: T }));
  refuses(used, await savedOf(b), 'ap:BBB', [/QQQ/, /Undo that first/]);
});

test('an airport comes back only while its codes are free', async () => {
  const b = put(book(), 'airports', RECORDS.airports);
  const gone = remove(b, 'ap:DDD', T);
  const taken = editRecord(gone, 'airports', 'ap:AAA', { aliases: ['XDD'] }, new Date(LATER));
  refuses(taken, await savedOf(b), 'ap:DDD', /XDD is already a code of AAA/);
});

test('a flight comes back only with the aircraft, people and airports it had', async () => {
  let b = book();
  for (const list of ['aircraft', 'airports', 'people']) b = put(b, list, RECORDS[list]);
  b = put(b, 'flights', { ...RECORDS.flights, aircraftId: 'ac:N9TEST', to: 'DDD', studentIds: ['p:new'] });
  const saved = await savedOf(b);
  let next = remove(b, 'new', LATER);
  for (const id of ['ac:N9TEST', 'ap:DDD', 'p:new']) next = remove(next, id, LATER);
  refuses(next, saved, 'new', [/N9TEST/, /Undo that first/]);
  next = undo(next, saved, 'ac:N9TEST');
  refuses(next, saved, 'new', /Pat Example/);
  next = undo(next, saved, 'p:new');
  refuses(next, saved, 'new', /DDD/);
  next = undo(undo(next, saved, 'ap:DDD'), saved, 'new');
  assert.deepEqual(plain(next), plain(b));
});

test('a rename is listed, cannot be undone here, and leaves other changes undoable', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1, to: 'BBB' })] });
  const saved = await savedOf(b);
  const target = { ...RECORDS.airports, aliases: [] };
  let next = renameAirport(b, 'ap:BBB', target, new Date(T));
  next = put(next, 'flights', RECORDS.flights);
  const lines = changeLines(next, saved);
  assert.equal(lineOf(next, saved, 'ap:BBB').rename.to, 'DDD');
  assert.ok(lineOf(next, saved, 'ap:DDD').rename);
  assert.equal(lines.length, 3);
  for (const id of ['ap:BBB', 'ap:DDD']) refuses(next, saved, id, /rename/);
  assert.deepEqual(undo(next, saved, 'new').flights.map(f => f.id), ['f1']);
  // Into an airport that was there already, and with the rename itself saved.
  const into = renameAirport(b, 'ap:BBB', b.airports[2], new Date(T));
  assert.ok(lineOf(into, saved, 'ap:CCC').rename);
  const named = editRecord(into, 'airports', 'ap:CCC', { name: 'Typed' }, new Date(LATER));
  await staysUndone(into, named, 'ap:CCC');
  // Taking the old code out ends the rename: no plain change either.
  const ended = editRecord(into, 'airports', 'ap:CCC', { aliases: [] }, new Date(LATER));
  refuses(ended, await savedOf(into), 'ap:CCC', /rename/);
});

const row = n => ({ Date: '2026-01-01', 'Aircraft ID': 'N1TEST', Remarks: `row ${n}` });
// As links.js of the modern version links an entry to a flight, and takes the last link away.
function link(b, id, n, now) {
  const f = b.flights.find(one => one.id === id);
  const { garmin, garminRow, garminBefore = [] } = f.imported ?? {};
  const was = { ...(garmin && { key: garmin }), ...(garminRow && { row: garminRow }) };
  const next = { ...f, updated: now, imported: { garmin: `k${n}`, garminRow: row(n), garminBefore: [...garminBefore, was] } };
  return { ...put(b, 'flights', next),
    deleted: withMark(b.deleted, linkId('garmin', id, { key: `k${n}`, row: row(n) }), false, now, f.updated) };
}
function unlink(b, id, now) {
  const f = b.flights.find(one => one.id === id);
  const { garmin, garminRow, garminBefore } = f.imported;
  const { imported, ...rest } = f;
  const { key, row: old } = garminBefore.at(-1);
  const left = { ...(key && { garmin: key, garminRow: old }), ...(garminBefore.length > 1 && { garminBefore: garminBefore.slice(0, -1) }) };
  return { ...put(b, 'flights', { ...rest, updated: now, ...(key && { imported: left }) }),
    deleted: withMark(b.deleted, linkId('garmin', id, { key: garmin, row: garminRow }), true, now, f.updated) };
}

test('a match with an imported entry is undone with its mark, and so is taking one out', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const one = link(b, 'f1', 1, T);
  const two = link(one, 'f1', 2, LATER);
  await staysUndone(b, one, 'f1');
  await staysUndone(b, two, 'f1');
  await staysUndone(one, two, 'f1');
  const later = ['2026-03-03T00:00:00.000Z', '2026-03-04T00:00:00.000Z', '2026-03-05T00:00:00.000Z', '2026-03-06T00:00:00.000Z'];
  const less = unlink(two, 'f1', later[0]);
  const none = unlink(less, 'f1', later[1]);
  await staysUndone(two, less, 'f1');
  await staysUndone(two, none, 'f1');
  // The same two the other way round.
  await staysUndone(two, link(link(none, 'f1', 2, later[2]), 'f1', 1, later[3]), 'f1');
  for (const [x, y] of [[3, 4], [4, 3], [5, 6], [6, 5]]) {
    const pair = link(link(b, 'f1', x, T), 'f1', y, LATER);
    const turned = link(link(unlink(unlink(pair, 'f1', later[0]), 'f1', later[1]), 'f1', y, later[2]), 'f1', x, later[3]);
    await staysUndone(pair, turned, 'f1');
  }
  await staysUndone(two, remove(two, 'f1', later[0]), 'f1');
});

test('an unsaved import: its flights, and its marks as one line', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const imported = n => flight({ id: `g${n}`, updated: T, source: 'garmin', total: 1, date: `2026-02-0${n}`, imported: { garmin: `k${n}`, garminRow: row(n) } });
  const skip = (key, hidden, updated = T) => ({ id: `skip:garmin:${key}`, updated, hidden });
  const next = link({ ...b, flights: [...b.flights, imported(1), imported(2)], deleted: [skip('x', true), skip('y', true)] }, 'f1', 3, T);
  const saved = await savedOf(b);
  assert.deepEqual(changeLines(next, saved).map(l => l.kind).sort(), ['added', 'added', 'changed', 'marks']);
  assert.match(lineTitles(next, saved)(lineOf(next, saved, 'marks')), /2 imported entries marked “Not mine”/);
  await staysUndone(b, next, 'g1', { all: false });
  await staysUndone(b, next, 'f1', { all: false });
  const undone = await staysUndone(b, next, 'marks', { all: false });
  for (const merged of [merge(undone, next), merge(next, undone)]) {
    assert.deepEqual(merged.book.deleted.filter(d => d.id.startsWith('skip:')).map(d => d.hidden), [false, false]);
  }
  // One restored since the save is hidden again.
  const hidden = { ...b, deleted: [skip('x', true)] };
  const restored = { ...b, deleted: [skip('x', false, LATER)] };
  const back = undo(restored, await savedOf(hidden), 'marks');
  assert.equal(merge(restored, back).book.deleted[0].hidden, true);
});

test('what was removed before it was ever saved is no line', async () => {
  const b = book();
  const gone = remove(put(b, 'flights', RECORDS.flights), 'new', LATER);
  assert.deepEqual(changeLines(gone, await savedOf(b)), []);
});

test('an entry that another tab has saved, and this one does not know of yet, is not taken for deleted', async () => {
  const b = book();
  assert.deepEqual(changeLines(b, await savedOf(put(b, 'flights', RECORDS.flights))), []);
});

test('changed or saved elsewhere since the list was shown: refused', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const saved = await savedOf(b);
  const next = put(b, 'flights', { ...b.flights[0], total: 2, updated: T });
  const line = lineOf(next, saved, 'f1');
  const moved = /not as it was shown/;
  const elsewhere = put(b, 'flights', { ...b.flights[0], total: 3, updated: LATER });
  assert.throws(() => undoChange(elsewhere, saved, line), moved);
  assert.throws(() => undoChange(remove(next, 'f1', LATER), saved, line), moved);
  assert.throws(() => undoChange(b, saved, line), moved);
  assert.throws(() => undoChange(next, clone(next), line), moved);
  const other = await savedOf(put(b, 'flights', { ...b.flights[0], total: 9 }));
  assert.throws(() => undoChange(next, other, line), moved);
});

test('a repeated entry, whose undo a merge would not keep, is refused and changes nothing', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const twice = link(link(b, 'f1', 1, T), 'f1', 1, LATER);
  const three = link(twice, 'f1', 2, '2026-03-03T00:00:00.000Z');
  const copy = structuredClone(three);
  refuses(three, await savedOf(twice), 'f1', /cannot be undone completely/);
  assert.deepEqual(three, copy);
});

test('titles say what it is, and a change has its fields before and after', async () => {
  const b = put(book({ flights: [flight({ id: 'f1', total: 1 })] }), 'people', person('p:1', 'Pat Example'));
  const saved = await savedOf(b);
  let next = put(b, 'flights', { ...b.flights[0], total: 1.5, aircraftId: 'ac:N2TEST', updated: T });
  next = put(put(next, 'aircraft', RECORDS.aircraft), 'prior', prior('old hours'));
  const title = lineTitles(next, saved);
  assert.equal(title(lineOf(next, saved, 'f1')), 'Flight 1 Jan 2026, AAA to AAA, N2TEST, 1.5 h');
  assert.equal(title(lineOf(next, saved, 'ac:N9TEST')), 'Aircraft N9TEST');
  assert.deepEqual(lineFields(lineOf(next, saved, 'f1'), next, saved), [
    { label: 'Aircraft', before: 'N1TEST', after: 'N2TEST' }, { label: 'Total', before: '1', after: '1.5' }]);
  const all = lineFields(lineOf(next, saved, 'old hours'), next, saved);
  assert.deepEqual(all.map(f => [f.label, f.after]), [['Aircraft', 'N1TEST'], ['Total', '5'], ['Note', 'old hours']]);
});

test('thousands of changes are listed and undone without a long wait', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const cells = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`Column ${i}`, `cell ${i}`]));
  const many = Array.from({ length: 5000 }, (_, i) => flight({ id: `g${i}`, total: 1, updated: T, imported: { garmin: `k${i}`, garminRow: { ...cells, n: String(i) } } }));
  const next = { ...b, flights: [...b.flights, ...many] };
  const saved = await savedOf(b);
  const start = performance.now();
  const lines = changeLines(next, saved);
  const title = lineTitles(next, saved);
  assert.equal(new Set(lines.map(line => line.key)).size, 5000);
  lines.forEach(title);
  const listed = performance.now();
  assert.equal(undo(next, saved, 'g17').flights.length, 5000);
  const ended = performance.now();
  assert.ok(listed - start < 1500 && ended - listed < 5000, `${listed - start} ms, ${ended - listed} ms`);
});

test('the store counts lines where a save is known, and entries where it is not', async () => {
  const store = await openStore(memoryBackend());
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  assert.deepEqual(store.unsaved(b), { lines: null, count: store.unsharedCount(b), rest: false });
  await store.markExported(b);
  assert.deepEqual(store.unsaved(b), { lines: [], count: 0, rest: false });
  const target = { ...RECORDS.airports, aliases: [] };
  const renamed = renameAirport(b, 'ap:BBB', target, new Date(T));
  assert.equal(store.unsaved(renamed).count, 2);
  const added = put(b, 'flights', RECORDS.flights);
  const undone = undo(added, store.lastSaved(b), 'new');
  assert.deepEqual(store.unsaved(undone), { lines: [], count: 1, rest: true });
  assert.equal(store.inNoFile(undone), 1);
  assert.equal(store.inNoFile(added), 1);
  assert.ok(same(b, clone(b)));
});

test('what was undone or removed counts until it is saved, whatever the saved record knew of it', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const added = put(b, 'flights', RECORDS.flights);
  const changed = put(b, 'flights', { ...b.flights[0], total: 7, updated: T });
  const pilot = applyEdits(b, { pilot: { birthDate: '1980-01-01' } }, new Date(T));
  const saved = await savedOf(b);
  const marked = { ...b, deleted: [{ id: 'skip:garmin:x', updated: T, hidden: true }] };
  for (const one of [remove(added, 'new', LATER), undo(added, saved, 'new'), undo(changed, saved, 'f1'), undo(pilot, saved, 'pilot'),
    undo(marked, saved, 'marks')]) {
    const store = await openStore(memoryBackend());
    await store.markExported(b, { drive: 'd' });
    const place = { drive: 'd' };
    assert.deepEqual(store.unsaved(one, place), { lines: [], count: 1, rest: true });
    assert.equal(store.inNoFile(one), 1);
    // Beside a change it is told too, and counted as one.
    const more = store.unsaved(put(one, 'prior', prior('p')), place);
    assert.deepEqual([more.lines.length, more.rest], [1, one.deleted.some(d => d.id.startsWith('skip:')) ? false : true]);
    await store.markExported(one, place);
    assert.deepEqual(store.unsaved(one, place), { lines: [], count: 0, rest: false });
    assert.equal(store.inNoFile(one), 0);
  }
});

test('the marks of a listed change are not told apart from it', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const store = await openStore(memoryBackend());
  await store.markExported(b);
  const next = remove(link(b, 'f1', 1, T), 'f1', LATER);
  assert.equal(store.unsaved(link(b, 'f1', 1, T)).rest, false);
  assert.deepEqual([store.unsaved(next).lines.length, store.unsaved(next).count, store.unsaved(next).rest], [1, 1, false]);
});

test('deleted here, known to one file and never to the other: it is in neither', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const added = put(b, 'flights', RECORDS.flights);
  const store = await openStore(memoryBackend());
  await store.markExported(added);
  await store.markExported(b, { drive: 'd' });
  assert.equal(store.inNoFile(remove(added, 'new', LATER)), 1);
  assert.equal(store.unsaved(remove(added, 'new', LATER), { drive: 'd' }).count, 1);
});

test('nothing is worked out again for a logbook that has not changed', async () => {
  const b = book({ flights: [flight({ id: 'f1', total: 1 })] });
  const store = await openStore(memoryBackend());
  await store.markExported(b);
  let reads = 0;
  const watched = { ...b, get flights() { reads += 1; return b.flights; } };
  store.unsaved(watched);
  store.inNoFile(watched);
  const first = reads;
  // Read again at every return to the tab, and the same.
  await store.readRecords();
  store.unsaved(watched);
  store.inNoFile(watched);
  assert.equal(reads, first);
});
