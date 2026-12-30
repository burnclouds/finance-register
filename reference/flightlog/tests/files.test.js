import test from 'node:test';
import assert from 'node:assert/strict';

import { parseBook, emptyBook } from '../app/js/model.js';
import { merge, remove } from '../app/js/merge.js';
import { openStore, memoryBackend, indexedDBBackend } from '../app/js/store.js';
import {
  serialize, openBook, openBooks, saveBook, canSaveOver, isPhoneCopy,
} from '../app/js/files.js';
import { book, flight } from './fixtures.js';

const LATER = '2026-02-01T00:00:00.000Z';
const ids = b => b.flights.map(f => f.id).sort();
const abortError = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });

// Contents change only on close(), as with a real FileSystemWritableFileStream.
function fakeHandle(text, fail = {}) {
  const handle = {
    name: 'logbook.json',
    text,
    writes: 0,
    aborted: false,
    async getFile() {
      if (fail.getFile) throw new Error('gone');
      const snapshot = handle.text;
      return { name: handle.name, text: async () => snapshot };
    },
    async createWritable() {
      if (fail.createWritable) throw abortError();
      handle.writes += 1;
      let pending = '';
      return {
        async write(data) {
          if (fail.write) throw new Error('disk full');
          pending += data;
        },
        async close() {
          if (fail.close) throw new Error('disk full');
          handle.text = pending;
        },
        async abort() { handle.aborted = true; },
      };
    },
  };
  if (fail.permission) handle.requestPermission = async () => 'denied';
  if (fail.expired) handle.requestPermission = async () => { throw new Error('SecurityError'); };
  return handle;
}

// Just enough of a page for a download or a file input.
function fakeEnv(extra = {}) {
  const downloads = [];
  const blobs = new Map();
  const env = {
    downloads,
    pick: [],
    inputs: [],
    File,
    Blob,
    URL: {
      createObjectURL(blob) {
        const url = `blob:${blobs.size}`;
        blobs.set(url, blob);
        return url;
      },
      revokeObjectURL() {},
    },
    setTimeout: fn => fn(),
    document: {
      body: { append() {} },
      createElement(tag) {
        const element = { tag, style: {}, listeners: {}, remove() {} };
        element.addEventListener = (type, fn) => { element.listeners[type] = fn; };
        element.click = () => {
          if (tag === 'a') downloads.push({ name: element.download, blob: blobs.get(element.href) });
          else {
            env.inputs.push(element);
            element.files = env.pick;
            element.listeners[env.pick.length ? 'change' : 'cancel']();
          }
        };
        return element;
      },
    },
    ...extra,
  };
  return env;
}

const textFile = (name, text) => ({ name, text: async () => text });

test('serialize round-trips and refuses a book that could not be reopened', () => {
  const b = book({ flights: [flight({ total: 1.2 })] });
  assert.deepEqual(parseBook(serialize(b)), b);
  assert.throws(() => serialize(book({ flights: [flight({ total: NaN })] })), /damaged/);
});

const only = (...flights) => book({ flights, aircraft: [], airports: [] });

test('a saved book loads from a second store and is unshared until exported', async () => {
  const backend = memoryBackend();
  const first = await openStore(backend);
  assert.equal(await first.load(), null);
  const b = only(flight({ total: 1 }));
  await first.save(b);

  const second = await openStore(backend);
  const loaded = await second.load();
  assert.deepEqual(loaded, b);
  assert.equal(second.unsharedCount(loaded), 1);
  await second.markExported(loaded);
  assert.equal(second.unsharedCount(loaded), 0);
  assert.equal((await openStore(backend)).unsharedCount(loaded), 0);
});

const DRIVE = { drive: 'f1' };

test('a save to this device does not count as one to Google Drive, nor the other way round', async () => {
  const backend = memoryBackend();
  const store = await openStore(backend);
  const b = only(flight({ id: 'a', total: 1 }), flight({ id: 'b', total: 1 }));
  await store.save(b);
  await store.markExported(b);
  assert.deepEqual([store.unsharedCount(b), store.unsharedCount(b, DRIVE)], [0, 2]);
  assert.deepEqual([store.hasExport(), store.hasExport(DRIVE)], [true, false]);
  const more = only(...b.flights, flight({ id: 'c', total: 1 }));
  await store.markExported(more, DRIVE);
  assert.deepEqual([store.unsharedCount(more), store.unsharedCount(more, DRIVE)], [1, 0]);
  const second = await openStore(backend);
  assert.deepEqual([second.unsharedCount(more), second.unsharedCount(more, DRIVE)], [1, 0]);
});

test('a record kept before Drive had its own proves nothing about Drive', async () => {
  const backend = memoryBackend();
  const old = await openStore(backend);
  const b = only(flight({ id: 'a', total: 1 }));
  await old.save(b);
  await old.markExported(b);
  // As an earlier version leaves it: the one record, whatever kind of file it was for.
  await backend.discard(['exported-drive'], () => {});
  const store = await openStore(backend);
  assert.deepEqual([store.unsharedCount(b), store.unsharedCount(b, DRIVE)], [0, 1]);
});

test('once a Drive file is remembered, a record from before Drive had its own proves nothing about this device either', async () => {
  const backend = memoryBackend();
  const b = only(flight({ id: 'a', total: 1 }));
  let file = null;
  const open = () => openStore(backend, { driveFile: () => file });
  const store = await open();
  await store.markExported(b);
  file = { id: 'f1' };
  // One of this version is for files on this device, whatever is remembered.
  assert.deepEqual(store.unsaved(b), { lines: [], count: 0, rest: false });
  // As an earlier version leaves it.
  await backend.update('exported', known => Object.fromEntries(Object.entries(known).filter(([name]) => name === 'pilot' || name.startsWith('['))));
  const old = await open();
  assert.deepEqual([old.unsaved(b).lines, old.unsaved(b).count, old.lastSaved(b), old.hasExport()], [null, old.unsharedCount(b), null, false]);
  assert.ok(old.unsharedCount(b) > 0);
  // It was in some file all the same.
  assert.equal(old.inNoFile(b), 0);
  file = null;
  assert.deepEqual(old.unsaved(b), { lines: [], count: 0, rest: false });
  // Drive has a record of its own for this logbook: it was used, even if its file is no longer remembered.
  await old.markExported(b, DRIVE);
  assert.equal(old.unsaved(b).lines, null);
  await old.markExported(b);
  assert.deepEqual(old.unsaved(b), { lines: [], count: 0, rest: false });
});

test('the Drive record is for one file and one logbook', async () => {
  const store = await openStore(memoryBackend());
  const b = only(flight({ id: 'a', total: 1 }));
  await store.markExported(b, DRIVE);
  assert.equal(store.unsharedCount(b, { drive: 'f2' }), 1);
  assert.equal(store.unsharedCount(b, { drive: null }), 1);
  assert.equal(store.hasExport({ drive: null }), false);
  assert.equal(store.unsharedCount({ ...b, bookId: 'another' }, DRIVE), 1);
});

test('what is in no file at all is told apart from what one place lacks', async () => {
  const store = await openStore(memoryBackend());
  const [a, c, d] = ['a', 'c', 'd'].map(id => flight({ id, total: 1 }));
  await store.markExported(only(a));
  await store.markExported(only(c), DRIVE);
  assert.equal(store.inNoFile(only(a, c)), 0);
  assert.equal(store.inNoFile(only(a, c, d)), 1);
  assert.equal(store.inNoFile(only({ ...a, total: 2 }, c)), 1);
  assert.equal(store.inNoFile({ ...only(c), bookId: 'another' }), 1);
});

test('the entries as last saved can be had for each place, and are null with no record', async () => {
  const store = await openStore(memoryBackend());
  const b = book({ flights: [flight({ id: 'a', total: 1 })], deleted: [{ id: 'gone', updated: '2026-01-02T00:00:00.000Z' }] });
  assert.equal(store.lastSaved(b), null);
  await store.markExported(b, DRIVE);
  assert.equal(store.lastSaved(b), null);
  const saved = store.lastSaved(b, DRIVE);
  for (const list of ['aircraft', 'airports', 'people', 'flights', 'prior', 'deleted']) assert.deepEqual(saved[list], b[list]);
  assert.deepEqual(saved.pilot, b.pilot);
  assert.equal(store.lastSaved(b, { drive: 'f2' }), null);
  assert.equal(store.lastSaved({ ...b, bookId: 'another' }, DRIVE), null);
});

test('removing the logbook takes the Drive record too, and another tab sees a new one', async () => {
  const backend = memoryBackend();
  const store = await openStore(backend);
  const other = await openStore(backend);
  const b = only(flight({ id: 'a', total: 1 }));
  await store.save(b);
  await store.markExported(b, DRIVE);
  await other.readRecords();
  assert.equal(other.unsharedCount(b, DRIVE), 0);
  await store.remove(b);
  assert.equal(store.hasExport(DRIVE), false);
  assert.equal(await backend.get('exported-drive'), undefined);
});

test('a record with an old change time merged after an export is unshared', async () => {
  const store = await openStore(memoryBackend());
  const b = only(flight({ total: 1 }));
  await store.markExported(b);
  const phone = only(flight({ total: 2, updated: '2020-01-01T00:00:00.000Z' }));
  assert.equal(store.unsharedCount(merge(b, phone).book), 1);
});

test('an export made with a fast clock does not hide later flights', async () => {
  const store = await openStore(memoryBackend());
  const fast = flight({ total: 1, updated: '2030-01-01T00:00:00.000Z' });
  await store.markExported(only(fast));
  assert.equal(store.unsharedCount(only(fast, flight({ total: 2 }))), 1);
});

test('nothing is unshared right after opening a file, whatever the key order', async () => {
  const store = await openStore(memoryBackend());
  const opened = book({ flights: [flight({ total: 1 })] });
  await store.markExported(opened);
  const reordered = structuredClone(opened);
  reordered.flights = reordered.flights.map(f => Object.fromEntries(Object.entries(f).reverse()));
  assert.equal(store.unsharedCount(reordered), 0);
});

test('different content with the same change time is unshared', async () => {
  const store = await openStore(memoryBackend());
  const one = flight({ total: 1, notes: 'file' });
  await store.markExported(only(one));
  assert.equal(store.unsharedCount(only({ ...one, notes: 'device' })), 1);
});

test('a newer export replaces the older baseline', async () => {
  const store = await openStore(memoryBackend());
  const one = only(flight({ total: 1 }));
  const two = only(flight({ total: 2 }));
  await store.markExported(one);
  await store.markExported(two);
  assert.equal(store.unsharedCount(two), 0);
  assert.equal(store.unsharedCount(one), 1);
});

test('unsharedCount counts an edited pilot record and deletions', async () => {
  const store = await openStore(memoryBackend());
  const b = only(flight({ total: 1 }));
  assert.equal(store.unsharedCount(b), 1);
  await store.markExported(b);
  const after = remove(b, b.flights[0].id, LATER);
  after.pilot.updated = LATER;
  assert.equal(store.unsharedCount(after), 2);
});

// Just enough of IndexedDB to watch the connection being opened and dropped.
function fakeFactory() {
  const values = new Map();
  const factory = {
    connections: [],
    open() {
      const request = {};
      const db = {
        closed: false,
        close() { db.closed = true; },
        transaction() {
          if (db.closed) throw new Error('InvalidStateError');
          const transaction = {
            objectStore: () => ({
              get(key) {
                const get = {};
                queueMicrotask(() => {
                  get.result = values.get(key);
                  get.onsuccess();
                  transaction.oncomplete();
                });
                return get;
              },
            }),
          };
          return transaction;
        },
      };
      factory.connections.push(db);
      queueMicrotask(() => {
        request.result = db;
        request.onsuccess();
      });
      return request;
    },
  };
  return factory;
}

test('a closed or outdated database connection is opened again', async () => {
  const factory = fakeFactory();
  const backend = indexedDBBackend(factory);
  await backend.get('book');
  await backend.get('book');
  assert.equal(factory.connections.length, 1);

  factory.connections[0].closed = true;
  factory.connections[0].onclose();
  await backend.get('book');
  assert.equal(factory.connections.length, 2);

  factory.connections[1].onversionchange();
  assert.equal(factory.connections[1].closed, true);
  await backend.get('book');
  assert.equal(factory.connections.length, 3);
});

test('a stale second tab does not erase what the first saved', async () => {
  const backend = memoryBackend();
  const a = await openStore(backend);
  const b = await openStore(backend);
  const one = flight({ total: 1 });
  const two = flight({ total: 2 });
  await Promise.all([a.save(book({ flights: [one] })), b.save(book({ flights: [two] }))]);
  assert.deepEqual(ids(await a.load()), [one.id, two.id].sort());
});

test('saving keeps deletions and returns the merged book', async () => {
  const store = await openStore(memoryBackend());
  const b = book({ flights: [flight({ total: 1 })] });
  await store.save(b);
  const deleted = remove(b, b.flights[0].id, LATER);
  const result = await store.save(deleted);
  assert.equal(result.book.flights.length, 0);
  assert.equal(result.removed, 1);
  assert.equal((await store.save(b)).book.flights.length, 0);
});

test('a blank stored book adopts an opened book, but a different book is refused', async () => {
  const store = await openStore(memoryBackend());
  await store.save(emptyBook());
  await store.save(book({ flights: [flight({ total: 1 })] }));
  assert.equal((await store.load()).bookId, 'book-test');
  await assert.rejects(store.save(book({ bookId: 'other' })), /different logbook/);
  await assert.rejects(store.save(emptyBook()), /different logbook/);
  assert.equal((await store.load()).flights.length, 1);
});

test('unreadable stored data is never overwritten', async () => {
  const backend = memoryBackend();
  await backend.update('book', () => '{ broken');
  const store = await openStore(backend);
  await assert.rejects(store.load(), /not valid JSON/);
  await assert.rejects(store.save(book()), /not valid JSON/);
  assert.equal(await backend.get('book'), '{ broken');
});

test('a damaged book is not stored', async () => {
  const backend = memoryBackend();
  const store = await openStore(backend);
  await assert.rejects(store.save(book({ flights: [flight({ total: NaN })] })), /damaged/);
  assert.equal(await backend.get('book'), undefined);
});

test('saveBook writes both the file\'s flights and the app\'s', async () => {
  const mine = flight({ total: 1 });
  const theirs = flight({ total: 2 });
  const handle = fakeHandle(serialize(book({ flights: [theirs] })));
  const result = await saveBook(book({ flights: [mine] }), handle);
  assert.equal(result.how, 'written');
  assert.equal(result.added, 1);
  assert.deepEqual(ids(parseBook(handle.text)), [mine.id, theirs.id].sort());
  assert.deepEqual(ids(result.book), ids(parseBook(handle.text)));
});

test('saveBook reports newer file records, and keeps the file\'s version of a conflict', async () => {
  const old = flight({ id: 'newer', total: 1 });
  const newer = { ...old, total: 1.5, updated: LATER };
  const mine = flight({ id: 'clash', total: 1, notes: 'mine' });
  const theirs = { ...mine, notes: 'theirs' };
  const handle = fakeHandle(serialize(book({ flights: [newer, theirs] })));
  const result = await saveBook(book({ flights: [old, mine] }), handle);
  assert.deepEqual(result.replaced, [{ id: 'newer' }]);
  assert.deepEqual(result.conflicts, [{ id: 'clash', kept: theirs, dropped: mine }]);
  const written = parseBook(handle.text);
  assert.deepEqual(written.flights, result.book.flights);
  assert.equal(written.flights.find(f => f.id === 'clash').notes, 'theirs');
});

test('saveBook reports a record the file had deleted', async () => {
  const b = book({ flights: [flight({ total: 1 })] });
  const handle = fakeHandle(serialize(remove(b, b.flights[0].id, LATER)));
  const result = await saveBook(b, handle);
  assert.equal(result.removed, 1);
  assert.equal(parseBook(handle.text).flights.length, 0);
});

test('saveBook writes into an empty new file', async () => {
  const handle = fakeHandle('');
  const b = book({ flights: [flight({ total: 1 })] });
  await saveBook(b, handle);
  assert.deepEqual(parseBook(handle.text), b);
});

test('saveBook writes nothing over a file it cannot safely merge', async () => {
  const mine = book({ flights: [flight({ total: 1 })] });
  const twice = book({ flights: [flight({ id: 'x', total: 1 }), flight({ id: 'x', total: 2 })] });
  const cases = [
    [fakeHandle('not json'), mine, /not valid JSON/],
    [fakeHandle('  \n'), mine, /not valid JSON/],
    [fakeHandle('{"app":"other"}'), mine, /not a Flightlog/],
    [fakeHandle(serialize(book({ bookId: 'other' }))), mine, /different logbook/],
    [fakeHandle(serialize(book({ bookId: 'other' }))), emptyBook(), /different logbook/],
    [fakeHandle(serialize(mine)), emptyBook(), /different logbook/],
    [fakeHandle(JSON.stringify(twice)), mine, /same ID/],
    [fakeHandle(serialize(mine), { getFile: true }), mine, /could not be read/],
    [fakeHandle(serialize(mine), { permission: true }), mine, /not allowed/],
    [fakeHandle(serialize(mine), { expired: true }), mine, /not allowed/],
    [fakeHandle(serialize(mine), { createWritable: true }), mine, /could not be written/],
  ];
  for (const [handle, b, message] of cases) {
    const before = handle.text;
    await assert.rejects(saveBook(b, handle), message);
    assert.equal(handle.text, before);
    assert.equal(handle.writes, 0);
  }
});

test('a failed write or close leaves the file as it was', async () => {
  for (const fail of [{ write: true }, { close: true }]) {
    const before = serialize(book());
    const handle = fakeHandle(before, fail);
    await assert.rejects(saveBook(book({ flights: [flight({ total: 1 })] }), handle), /could not be written/);
    assert.equal(handle.text, before);
    assert.equal(handle.aborted, true);
  }
});

test('a download can be given another name', async () => {
  const env = fakeEnv();
  await saveBook(book({ flights: [flight({ total: 1 })] }), null, env, 'logbook-converted.json');
  assert.equal(env.downloads[0].name, 'logbook-converted.json');
});

test('saveBook without a handle downloads logbook.json', async () => {
  const env = fakeEnv();
  const b = book({ flights: [flight({ total: 1 })] });
  const result = await saveBook(b, null, env);
  assert.equal(result.how, 'downloaded');
  assert.deepEqual(result.conflicts, []);
  assert.equal(env.downloads[0].name, 'logbook.json');
  assert.deepEqual(parseBook(await env.downloads[0].blob.text()), b);
});

test('canSaveOver needs both pickers', () => {
  const picker = () => {};
  assert.equal(canSaveOver({ showOpenFilePicker: picker, showSaveFilePicker: picker }), true);
  assert.equal(canSaveOver({ showOpenFilePicker: picker }), false);
  assert.equal(canSaveOver({}), false);
});

test('openBook returns the handle from the picker, or null if cancelled', async () => {
  const b = book();
  const handle = fakeHandle(serialize(b));
  const env = fakeEnv({ showOpenFilePicker: async () => [handle], showSaveFilePicker: () => {} });
  assert.deepEqual(await openBook(env), { book: b, handle, name: 'logbook.json' });
  env.showOpenFilePicker = async () => { throw abortError(); };
  assert.equal(await openBook(env), null);
});

test('openBook falls back to a file input without a handle', async () => {
  const env = fakeEnv();
  assert.equal(await openBook(env), null);
  env.pick = [textFile('logbook.json', serialize(book()))];
  const opened = await openBook(env);
  assert.deepEqual([opened.handle, opened.name], [null, 'logbook.json']);
  env.pick = [textFile('bad.json', 'nope')];
  await assert.rejects(openBook(env), /not valid JSON/);
});

test('openBooks reads several files and reports the refused ones', async () => {
  const env = fakeEnv();
  assert.deepEqual(await openBooks(env), []);
  env.pick = [textFile('a.json.txt', serialize(book())), textFile('b.txt', 'nope')];
  const [good, bad] = await openBooks(env);
  assert.equal(env.inputs.at(-1).multiple, true);
  assert.deepEqual([good.name, good.book.bookId], ['a.json.txt', 'book-test']);
  assert.equal(bad.name, 'b.txt');
  assert.match(bad.error, /not valid JSON/);
});

test('openBooks takes several from the picker, with their handles', async () => {
  const env = fakeEnv();
  const handle = (name, text) => ({ name, getFile: async () => textFile(name, text) });
  const good = handle('a.json', serialize(book()));
  const gone = { name: 'gone.json', getFile: async () => { throw new Error('It is gone.'); } };
  let options;
  env.showSaveFilePicker = async () => {};
  env.showOpenFilePicker = async asked => {
    options = asked;
    return [good, gone];
  };
  const [one, two] = await openBooks(env);
  assert.deepEqual(options, { multiple: true });
  assert.deepEqual([one.name, one.handle, one.book.bookId], ['a.json', good, 'book-test']);
  assert.deepEqual([two.name, two.error], ['gone.json', 'It is gone.']);
  await openBooks(env, false);
  assert.deepEqual(options, { multiple: false });
  env.showOpenFilePicker = async () => { throw abortError(); };
  assert.deepEqual(await openBooks(env), []);
});

test('a copy shared from a phone is known by its name', () => {
  assert.equal(isPhoneCopy('logbook-phone-20261224-104601.json.txt'), true);
  assert.equal(isPhoneCopy('Logbook-Phone-20260101-000000 (1).json.txt'), true);
  assert.equal(isPhoneCopy('logbook.json'), false);
  assert.equal(isPhoneCopy(undefined), false);
});

test('an edit is made to the book as stored now, not as another tab last saw it', async () => {
  const backend = memoryBackend();
  const one = flight({ total: 1 });
  const a = await openStore(backend);
  await a.save(book({ flights: [one] }));
  const b = await openStore(backend);
  const theirs = flight({ total: 2 });
  await b.save(book({ flights: [theirs] }));
  let seen;
  const { book: kept } = await a.change(latest => {
    seen = ids(latest);
    return { ...latest, pilot: { ...latest.pilot, medicalClass: '3', updated: LATER } };
  });
  assert.deepEqual(seen, [one.id, theirs.id].sort());
  assert.deepEqual(ids(kept), seen);
  assert.equal((await b.load()).pilot.medicalClass, '3');
});

test('an edit cannot drop entries, and an edit of nothing writes nothing', async () => {
  const store = await openStore(memoryBackend());
  const one = flight({ total: 1 });
  await store.save(book({ flights: [one] }));
  assert.deepEqual(ids((await store.change(latest => ({ ...latest, flights: [] }))).book), [one.id]);
  assert.deepEqual(ids((await store.change(() => null)).book), [one.id]);
});

test('there is nothing to edit before a logbook is stored', async () => {
  const store = await openStore(memoryBackend());
  await assert.rejects(store.change(latest => latest), /no logbook/i);
  assert.equal(await store.load(), null);
});

test('loading again picks up what another tab has exported', async () => {
  const backend = memoryBackend();
  const a = await openStore(backend);
  const b = await openStore(backend);
  const mine = book({ flights: [flight({ total: 1 })] });
  await a.save(mine);
  assert.equal(a.hasExport(), false);
  await b.markExported(mine);
  const loaded = await a.load();
  assert.equal(a.hasExport(), true);
  assert.equal(a.unsharedCount(loaded), 0);
});

test('an edit that would be dropped as a conflict throws and stores nothing', async () => {
  const store = await openStore(memoryBackend());
  const one = flight({ total: 1 });
  await store.save(book({ flights: [one] }));
  // Changed without a new change time, so the merge cannot tell which is right.
  await assert.rejects(store.change(latest => ({ ...latest, flights: [{ ...one, total: 2 }] })), /not kept/i);
  assert.equal((await store.load()).flights[0].total, 1);
});

test('a change is reported as kept when only reading the export record afterwards fails', async () => {
  const real = memoryBackend();
  let broken = false;
  const store = await openStore({
    get: key => (broken ? Promise.reject(new Error('read failed')) : real.get(key)),
    update: real.update,
  });
  await store.save(book());
  broken = true;
  const added = flight({ total: 1 });
  const result = await store.change(latest => ({ ...latest, flights: [added] }));
  assert.deepEqual(ids(result.book), [added.id]);
});

const on = { correctionCheckbox: true };
const off = { correctionCheckbox: false };
const withFlight = options => book({ options, flights: [flight({ id: 'a' })] });

test('saving over a file keeps the options typed into it', async () => {
  const handle = fakeHandle(serialize(withFlight(on)));
  const result = await saveBook(withFlight(off), handle);
  assert.deepEqual(parseBook(handle.text).options, on);
  assert.deepEqual(result.book.options, on);
});

test('the device copy takes the options of the logbook file, and keeps its own otherwise', async () => {
  const store = await openStore(memoryBackend());
  await store.save(withFlight(off));
  assert.deepEqual((await store.save(withFlight(on))).book.options, off);
  assert.deepEqual((await store.save(withFlight(on), { fromFile: true })).book.options, on);
  assert.deepEqual((await store.load()).options, on);
  await store.change(latest => ({ ...latest, flights: [...latest.flights, flight({ id: 'b' })] }));
  assert.deepEqual((await store.load()).options, on);
  const { options, ...none } = withFlight(on);
  await store.save(none, { fromFile: true });
  assert.equal('options' in await store.load(), false);
});

test('an option typed into a still-blank logbook file is kept when saving over it', async () => {
  const blank = { ...emptyBook(), bookId: 'book-test', options: on };
  const handle = fakeHandle(serialize(blank));
  const result = await saveBook(withFlight(off), handle);
  assert.deepEqual(parseBook(handle.text).options, on);
  assert.deepEqual(result.book.options, on);
  assert.deepEqual(ids(result.book), ['a']);
});
