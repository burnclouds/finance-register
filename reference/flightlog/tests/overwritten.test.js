// What a save wrote over in the file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keptOver, overwritten } from '../app/js/overwritten.js';
import { changeLines, undoChange } from '../app/js/undo.js';
import { saveBook, serialize } from '../app/js/files.js';
import { parseBook } from '../app/js/model.js';
import { openStore, memoryBackend } from '../app/js/store.js';
import { createDrive } from '../app/js/drive.js';
import { saveToDrive } from '../app/js/drivebook.js';
import { merge, remove } from '../app/js/merge.js';
import { applyEdits } from '../app/js/view.js';
import { fakeDrive, fakeGoogle } from './fakedrive.js';
import { book, flight } from './fixtures.js';

const at = day => new Date(`2026-02-0${day}T00:00:00.000Z`);
const base = book({ flights: [flight({ id: 'f1', total: 1 }), flight({ id: 'f2', total: 2 })] });
async function savedOf(b) {
  const store = await openStore(memoryBackend());
  await store.markExported(b);
  return store.lastSaved(b);
}
const total = (b, id, value, day) => ({ ...b, flights: b.flights.map(f => (f.id === id ? { ...f, total: value, updated: at(day).toISOString() } : f)) });
const pilot = (b, birthDate, day) => applyEdits(b, { pilot: { birthDate } }, at(day));

// A file on this device that can be saved over, holding `b`.
function fileOf(b) {
  let text = serialize(b);
  return {
    name: 'l.json',
    getFile: async () => new File([text], 'l.json'),
    createWritable: async () => ({ write: async t => { text = t; }, close: async () => {}, abort: async () => {} }),
    book: () => parseBook(text),
  };
}
async function saveOver(mine, inFile, saved) {
  const file = fileOf(inFile);
  const result = await saveBook(mine, file);
  return { file: file.book(), ...overwritten(result, mine, saved) };
}

test('undone pilot details that blank newer ones in the file are named', async () => {
  const saved = await savedOf(base);
  const typed = pilot(base, '1980-01-01', 5);
  const line = changeLines(typed, saved)[0];
  const undone = undoChange(typed, saved, line);
  const { file, replaced, removed } = await saveOver(undone, pilot(base, '1970-07-07', 3), saved);
  assert.equal(file.pilot.birthDate, base.pilot.birthDate);
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].title, 'Pilot details');
  assert.match(replaced[0].fields[0].before, /1970/);
  assert.deepEqual(removed, []);
});

test('an edit of what the file still holds as last saved is not named, and one of what changed there is', async () => {
  const saved = await savedOf(base);
  const mine = total(remove(base, 'f2', at(5)), 'f1', 5, 5);
  assert.deepEqual((({ replaced, removed }) => [replaced, removed])(await saveOver(mine, base, saved)), [[], []]);
  const { replaced, removed } = await saveOver(mine, total(total(base, 'f1', 3, 2), 'f2', 4, 2), saved);
  assert.deepEqual(replaced.map(r => r.fields), [[{ label: 'Total', before: '3', after: '5' }]]);
  assert.equal(removed.length, 1);
  assert.match(removed[0], /4\.0 h/);
  // The file's newer change stands, so nothing of it was written over.
  assert.deepEqual((await saveOver(total(base, 'f1', 5, 5), total(base, 'f1', 3, 6), saved)).replaced, []);
  // With no record of a save, every one is named.
  assert.equal((await saveOver(mine, base, null)).replaced.length, 1);
});

test('a flight that only the file knows was deleted is not named as taken out by this save', async () => {
  const saved = await savedOf(base);
  assert.deepEqual((await saveOver(base, remove(base, 'f1', at(3)), saved)).removed, []);
});

const checksOf = async () => (await openStore(memoryBackend())).driveChecks;
function setup() {
  const server = fakeDrive();
  const drive = createDrive({ clientId: 'client-x' }, {
    fetch: server.fetch, google: () => fakeGoogle(), now: () => Date.parse('2026-03-01T00:00:00Z'), loadScript: async () => {},
  });
  return { server, drive };
}

test('a save to Drive names what it wrote over, also in a version it went over', async () => {
  const saved = await savedOf(base);
  const { server, drive } = setup();
  server.add('d1', 'l.json', serialize(total(base, 'f1', 3, 2)));
  const mine = total(total(base, 'f1', 5, 5), 'f2', 6, 5);
  // Google may let a write through that it should have refused.
  server.ignoreMatch = true;
  let raced = false;
  server.before = ({ method }) => {
    if (method === 'PUT' && !raced) {
      raced = true;
      server.write('d1', serialize(total(total(base, 'f1', 3, 2), 'f2', 4, 3)));
    }
    return null;
  };
  const result = await saveToDrive(drive, 'd1', mine, { checks: await checksOf(), wait: async () => {} });
  const { replaced } = overwritten(result, mine, saved);
  assert.deepEqual(replaced.map(r => r.fields[0].before).sort(), ['3', '4']);
});

test('a save to Drive whose answer is lost carries what it may have written over', async () => {
  const saved = await savedOf(base);
  const { server, drive } = setup();
  server.add('d1', 'l.json', serialize(total(base, 'f1', 3, 2)));
  const mine = total(base, 'f1', 5, 5);
  server.after = ({ method }) => (method === 'PUT' ? { status: 0 } : null);
  await assert.rejects(saveToDrive(drive, 'd1', mine, { checks: await checksOf(), wait: async () => {} }), error => {
    assert.equal(overwritten(error.sent, mine, saved).replaced.length, 1);
    return true;
  });
});

// What opening `inFile` leaves in it, for a device that holds `mine`.
const opening = (mine, saved, ...inFiles) => {
  const book = inFiles.reduce((all, one) => merge(all, one).book, mine);
  return keptOver(book, inFiles.map((one, i) => ({ name: `${i + 1}.json`, book: one })), mine, saved);
};

test('opening a file names what it has and this device keeps out of it', async () => {
  const saved = await savedOf(base);
  const mine = remove(total(base, 'f1', 5, 5), 'f2', at(5));
  const [{ name, replaced, removed, restored }] = opening(mine, saved, total(total(base, 'f1', 7, 3), 'f2', 9, 3));
  assert.equal(name, '1.json');
  assert.deepEqual(replaced.map(r => r.fields), [[{ label: 'Total', before: '7', after: '5' }]]);
  assert.equal(removed.length, 1);
  assert.match(removed[0], /9\.0 h/);
  assert.deepEqual(restored, []);
});

test('opening a file names what was deleted in it and this device brings back', async () => {
  const saved = await savedOf(base);
  const mine = total(base, 'f1', 5, 5);
  const inFile = remove(base, 'f1', at(3));
  const [{ replaced, removed, restored }] = opening(mine, saved, inFile);
  assert.deepEqual([replaced, removed], [[], []]);
  assert.equal(restored.length, 1);
  assert.match(restored[0], /5\.0 h/);
  // A deletion that was there at the last save is no news, and one that is newer than the change stands.
  assert.deepEqual(opening(mine, await savedOf(inFile), inFile), []);
  assert.deepEqual(opening(mine, saved, remove(base, 'f1', at(6))), []);
});

test('opening a file names nothing where only one side changed, the file is newer, or both changed at one moment', async () => {
  const saved = await savedOf(base);
  const mine = remove(total(base, 'f1', 5, 5), 'f2', at(5));
  assert.deepEqual(opening(mine, saved, base), []);
  assert.deepEqual(opening(base, saved, total(base, 'f1', 7, 3)), []);
  assert.deepEqual(opening(mine, saved, total(base, 'f1', 7, 6)), []);
  // The report has a list of its own for these.
  assert.deepEqual(opening(mine, saved, total(base, 'f1', 7, 5)), []);
  assert.deepEqual(opening(mine, saved, mine), []);
});

test('once the opened file is recorded, neither the next opening nor the save names it again', async () => {
  const store = await openStore(memoryBackend());
  await store.markExported(base);
  const mine = total(base, 'f1', 5, 5);
  const inFile = total(base, 'f1', 7, 3);
  assert.equal(opening(mine, store.lastSaved(mine), inFile).length, 1);
  await store.markExported(inFile);
  assert.deepEqual(opening(mine, store.lastSaved(mine), inFile), []);
  assert.deepEqual((await saveOver(mine, inFile, store.lastSaved(mine))).replaced, []);
});

test('of several files, each is named with what it has', async () => {
  const saved = await savedOf(base);
  const mine = total(base, 'f1', 5, 5);
  const kept = opening(mine, saved, total(base, 'f1', 7, 3), base, total(base, 'f1', 6, 2));
  assert.deepEqual(kept.map(({ name, replaced }) => [name, replaced[0].fields[0].before]), [['1.json', '7'], ['3.json', '6']]);
});

test('a save names what was deleted in the file and is put back by a later change here', async () => {
  const saved = await savedOf(base);
  const mine = total(base, 'f1', 5, 5);
  const { file, replaced, removed, restored } = await saveOver(mine, remove(base, 'f1', at(3)), saved);
  assert.equal(file.flights.find(f => f.id === 'f1').total, 5);
  assert.deepEqual([replaced, removed], [[], []]);
  assert.equal(restored.length, 1);
  assert.match(restored[0], /5\.0 h/);
  // Nothing to name: an ordinary edit, a newer deletion that stands, and the undo of a deletion that was saved.
  assert.deepEqual((await saveOver(mine, base, saved)).restored, []);
  assert.deepEqual((await saveOver(mine, remove(base, 'f1', at(6)), saved)).restored, []);
  const gone = remove(base, 'f1', at(3));
  assert.deepEqual((await saveOver(mine, gone, await savedOf(gone))).restored, []);
});

test('a save to Drive names what it put back, also when its answer is lost', async () => {
  const saved = await savedOf(base);
  const mine = total(base, 'f1', 5, 5);
  const options = async () => ({ checks: await checksOf(), wait: async () => {} });
  for (const lost of [false, true]) {
    const { server, drive } = setup();
    server.add('d1', 'l.json', serialize(remove(base, 'f1', at(3))));
    if (lost) server.after = ({ method }) => (method === 'PUT' ? { status: 0 } : null);
    const result = await saveToDrive(drive, 'd1', mine, await options()).catch(error => error.sent);
    assert.equal(overwritten(result, mine, saved).restored.length, 1, `answer lost: ${lost}`);
  }
});
