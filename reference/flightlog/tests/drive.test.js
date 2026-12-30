// Google Drive, against a pretend Google. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createDrive, readConfig, SCOPE } from '../app/js/drive.js';
import { openFromDrive, saveToDrive, createOnDrive, saveFirstToDrive, driveMemory } from '../app/js/drivebook.js';
import { openStore, memoryBackend } from '../app/js/store.js';
import { serialize } from '../app/js/files.js';
import { linkId } from '../app/js/keep.js';
import { remove, withMark } from '../app/js/merge.js';
import { renameAirport } from '../app/js/rename.js';
import { describeChanges, editRecord, strippedLines } from '../app/js/view.js';
import { fakeDrive, fakeGoogle } from './fakedrive.js';
import { book, flight } from './fixtures.js';

const CONFIG = { clientId: 'client-x' };
const LATER = '2026-02-01T00:00:00.000Z';
const NOW = Date.parse('2026-03-01T00:00:00Z');
const ids = b => b.flights.map(f => f.id).sort();
const withFlights = (...list) => book({ flights: list.map(id => (typeof id === 'string' ? flight({ id, total: 1 }) : id)) });
const { driveChecks: checks } = await openStore(memoryBackend());
const quick = { wait: async () => {}, now: () => NOW, checks };

function setup({ server = fakeDrive(), google = fakeGoogle(), time = { now: NOW } } = {}) {
  const scripts = [];
  const drive = createDrive(CONFIG, {
    fetch: server.fetch, google: () => google, now: () => time.now,
    loadScript: async src => { scripts.push(src); },
  });
  return { server, google, scripts, drive, time };
}
const kind = expected => error => {
  assert.equal(error.kind, expected, error.stack);
  return true;
};

test('Drive is off unless the client ID is filled in', async () => {
  const from = (body, ok = true) => readConfig(async () => ({ ok, json: async () => JSON.parse(body) }));
  assert.deepEqual(await from('{"clientId":" client-x "}'), CONFIG);
  for (const body of ['{}', '[]', '{"clientId":""}', '{"clientId":{}}', '{"apiKey":"k","appId":"1"}']) {
    assert.equal(await from(body), null, body);
  }
  assert.equal(await from(readFileSync(new URL('../app/drive-config.json', import.meta.url), 'utf8')), null);
});

test('Drive settings that cannot be read are not taken for Drive being off', async () => {
  const answer = (body, ok = true) => async () => ({ ok, json: async () => JSON.parse(body) });
  await assert.rejects(readConfig(answer(JSON.stringify(CONFIG), false)));
  await assert.rejects(readConfig(answer('<html>')));
  await assert.rejects(readConfig(answer('null')));
  await assert.rejects(readConfig(async () => { throw new TypeError('offline'); }));
});

test('Drive settings that never come are given up', async () => {
  const never = new Promise(() => {});
  await assert.rejects(readConfig(() => never, 5), /did not answer/);
  await assert.rejects(readConfig(async () => ({ ok: true, json: () => never }), 5), /did not answer/);
});

test('settings left from the file picker do no harm', async () => {
  const old = { clientId: 'client-x', apiKey: 'key-x', appId: '123' };
  assert.deepEqual(await readConfig(async () => ({ ok: true, json: async () => old })), CONFIG);
});

test('nothing of Google is loaded until something is asked of it', async () => {
  const { drive, scripts, google } = setup();
  assert.deepEqual([scripts, google.asked, drive.signedIn()], [[], 0, false]);
  await drive.connect();
  assert.equal(google.options.scope, 'https://www.googleapis.com/auth/drive.file');
  assert.equal(SCOPE, google.options.scope);
  assert.equal(google.asked, 1);
  await drive.connect();
  assert.equal(google.asked, 1);
});

test('the token is asked for again when little of its time is left', async () => {
  const { drive, google, time } = setup();
  await drive.connect();
  time.now += 3590 * 1000;
  await drive.connect();
  assert.equal(google.asked, 2);
});

test('sign out revokes the token and forgets it', async () => {
  const { drive, google } = setup();
  await drive.connect();
  drive.signOut();
  assert.deepEqual(google.revoked, ['token-1']);
  assert.equal(drive.signedIn(), false);
  await assert.rejects(drive.head('a'), kind('signin'));
});

test('sign-in problems are told apart', async () => {
  const cases = [
    [o => o.error_callback({ type: 'popup_failed_to_open' }), 'popup'],
    [o => o.error_callback({ type: 'popup_closed' }), 'signin'],
    [o => o.callback({ error: 'access_denied' }), 'signin'],
    [o => o.callback({ access_token: 't', expires_in: 3600, scope: 'email' }), 'scope'],
  ];
  for (const [answer, expected] of cases) {
    const { drive, google } = setup();
    google.answer = answer;
    await assert.rejects(drive.connect(), kind(expected));
    assert.equal(drive.signedIn(), false);
  }
});

test('waiting for Google can be given up, and a late answer is not used', async () => {
  const { drive, google } = setup();
  google.answer = () => {};
  const waiting = drive.connect();
  await new Promise(setImmediate);
  drive.cancel();
  await assert.rejects(waiting, kind('cancelled'));
  google.options.callback({ access_token: 'late', expires_in: 3600, scope: SCOPE });
  assert.equal(drive.signedIn(), false);
});

test('waiting for the list can be given up', async () => {
  const google = fakeGoogle();
  const drive = createDrive(CONFIG, {
    google: () => google, loadScript: async () => {},
    fetch: (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  });
  await drive.connect();
  const listing = drive.list();
  await new Promise(setImmediate);
  drive.cancel();
  await assert.rejects(listing, kind('cancelled'));
});

test('a save given up between two tries does not go on', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  server.before = ({ method }) => (method === 'PUT' ? { status: 412, body: '' } : null);
  const wait = async () => { drive.cancel(); server.before = () => null; };
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'b'), { ...quick, wait }), kind('cancelled'));
  assert.equal(server.files.get('f1').revisions.length, 1);
  await saveToDrive(drive, 'f1', withFlights('a', 'b'), quick);
  assert.equal(server.files.get('f1').revisions.length, 2);
});

test('answers from Google become plain kinds of problem', async () => {
  const cases = [
    [401, 'authError', 'signin'], [403, 'insufficientFilePermissions', 'refused'], [404, 'notFound', 'missing'],
    [403, 'userRateLimitExceeded', 'busy'], [429, 'rateLimitExceeded', 'busy'], [503, 'backendError', 'busy'],
    [403, 'storageQuotaExceeded', 'full'], [403, 'accessNotConfigured', 'setup'], [400, 'badRequest', 'other'],
  ];
  for (const [status, reason, expected] of cases) {
    const { drive, server } = setup();
    server.before = () => ({ status, body: JSON.stringify({ error: { errors: [{ reason }] } }) });
    await drive.connect();
    await assert.rejects(drive.head('a'), kind(expected));
    assert.equal(drive.signedIn(), expected !== 'signin');
  }
  const { drive, server } = setup();
  server.before = () => ({ status: 0 });
  await drive.connect();
  await assert.rejects(drive.head('a'), kind('offline'));
});

// A chooser that notes what it was offered and takes the file with this ID; null is Cancel.
const chooser = (pick = null) => {
  const offered = [];
  const choose = async files => {
    offered.push(files.map(f => f.id));
    return pick;
  };
  return { offered, choose };
};

test('the list holds every JSON file the app can see, newest first, over all its pages', async () => {
  let at = Date.parse('2026-01-01T00:00:00Z');
  const { drive, server } = setup({ server: fakeDrive({ now: () => at += 86400000 }) });
  server.add('old', 'a.json', '{}');
  server.add('doc', 'A doc.json', 'x', { mimeType: 'application/vnd.google-apps.document' });
  server.add('text', 'notes.txt', 'x', { mimeType: 'text/plain' });
  server.add('bin', 'b.json', '{}', { trashed: true });
  server.add('byName', 'C.JSON', '{}', { mimeType: 'application/octet-stream' });
  server.add('byType', 'renamed', '{}');
  server.add('unseen', 'u.json', '{}', { hidden: true });
  server.add('huge', 'h.json', 'x', { size: 9e9 });
  await drive.connect();
  const files = await drive.list();
  assert.deepEqual(files.map(f => [f.id, f.name]), [['byType', 'renamed'], ['byName', 'C.JSON'], ['old', 'a.json']]);
  assert.equal(files.at(-1).modified, '2026-01-02T00:00:00.000Z');
  assert.ok(server.calls.length >= 3);
});

test('a chosen file is opened, and Cancel or an empty list opens nothing', async () => {
  const { drive, server } = setup();
  const empty = chooser();
  assert.equal(await openFromDrive(drive, null, empty), null);
  assert.deepEqual(empty.offered, [[]]);
  server.add('f1', 'my logbook.json', serialize(withFlights('a')));
  assert.equal(await openFromDrive(drive, null, chooser()), null);
  const opened = await openFromDrive(drive, null, chooser('f1'));
  assert.deepEqual([opened.id, opened.name, ids(opened.book)], ['f1', 'my logbook.json', ['a']]);
});

test('the remembered file opens without the list, and with it if it is gone', async () => {
  const { drive, server } = setup();
  server.add('f1', 'logbook.json', serialize(withFlights('a')));
  const unasked = chooser();
  assert.equal((await openFromDrive(drive, { id: 'f1', name: 'x' }, unasked)).id, 'f1');
  assert.deepEqual(unasked.offered, []);
  const asked = chooser('f1');
  assert.equal((await openFromDrive(drive, { id: 'gone', name: 'x' }, asked)).id, 'f1');
  assert.deepEqual(asked.offered, [['f1']]);
  server.before = () => ({ status: 0 });
  await assert.rejects(openFromDrive(drive, { id: 'f1', name: 'x' }, unasked), kind('offline'));
  await assert.rejects(openFromDrive(drive, null, unasked), kind('offline'));
  assert.deepEqual(unasked.offered, []);
});

test('files that are not a usable logbook are not opened', async () => {
  const { drive, server } = setup();
  server.add('other', 'x.json', '{"app":"else"}');
  server.add('doc', 'A doc', 'x', { mimeType: 'application/vnd.google-apps.document' });
  server.add('bin', 'x.json', serialize(withFlights('a')), { trashed: true });
  server.add('huge', 'x.mp4', 'x', { size: 9e9 });
  await assert.rejects(openFromDrive(drive, { id: 'other' }, chooser()), /not a Flightlog logbook/);
  await assert.rejects(openFromDrive(drive, { id: 'doc' }, chooser()), kind('document'));
  await assert.rejects(openFromDrive(drive, { id: 'bin' }, chooser()), kind('trashed'));
  await assert.rejects(openFromDrive(drive, { id: 'huge' }, chooser()), kind('large'));
});

test('a save writes the one file in place, against its ETag, and keeps its name', async () => {
  const { drive, server } = setup();
  server.add('f1', 'renamed.json', serialize(withFlights('a')));
  const result = await saveToDrive(drive, 'f1', withFlights('a', 'b'), quick);
  assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'b']);
  assert.equal(server.puts().length, 1);
  assert.equal(server.puts()[0].headers['If-Match'], '"2"');
  assert.deepEqual(result.file, { id: 'f1', name: 'renamed.json' });
  assert.equal(server.files.size, 1);
});

test('changes made in the file meanwhile are merged, deletions included', async () => {
  const { drive, server } = setup();
  const start = withFlights('a', 'gone', 'same');
  server.add('f1', 'l.json', serialize(start));
  const theirs = remove(start, 'gone', LATER);
  theirs.flights.push(flight({ id: 'theirs', total: 2 }));
  theirs.flights.find(f => f.id === 'same').notes = 'theirs, same moment';
  server.write('f1', serialize(theirs));
  const mine = structuredClone(start);
  mine.flights.push(flight({ id: 'mine', total: 3 }));
  mine.flights.find(f => f.id === 'same').notes = 'mine, same moment';
  const result = await saveToDrive(drive, 'f1', mine, quick);
  const saved = JSON.parse(server.text('f1'));
  assert.deepEqual(ids(saved), ['a', 'mine', 'same', 'theirs']);
  assert.equal(saved.flights.find(f => f.id === 'same').notes, 'theirs, same moment');
  assert.deepEqual([result.added, result.removed, result.conflicts.length], [1, 1, 1]);
  assert.deepEqual(ids(result.book), ids(saved));
});

test('a save by someone else between the look and the write is not overwritten', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  let left = 2;
  server.before = ({ method }) => {
    if (method === 'PUT' && left) server.write('f1', serialize(withFlights('a', `other-${left--}`)));
    return null;
  };
  await saveToDrive(drive, 'f1', withFlights('a', 'mine'), quick);
  // The second other save replaced the first one itself; what counts is that ours kept the newest.
  assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'mine', 'other-1']);
  assert.equal(server.puts().length, 3);
});

test('a file that never stops changing is given up on, unwritten', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  server.before = ({ method }) => {
    if (method === 'PUT') server.write('f1', serialize(withFlights('a', 'other')));
    return null;
  };
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'mine'), quick), kind('changing'));
  assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'other']);
});

test('content older than the revision it is said to be is not merged with', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  let changed = false;
  server.before = ({ url }) => {
    if (!url.includes('alt=media') || changed) return null;
    changed = true;
    const old = server.text('f1');
    server.write('f1', serialize(withFlights('a', 'other')));
    return { status: 200, body: old };
  };
  await saveToDrive(drive, 'f1', withFlights('a', 'mine'), quick);
  assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'mine', 'other']);
});

test('a save that got through though its answer was lost is not made twice', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  server.after = () => ({ status: 0 });
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'b'), quick), kind('offline'));
  server.after = () => null;
  const result = await saveToDrive(drive, 'f1', withFlights('a', 'b'), quick);
  assert.deepEqual(ids(result.book), ['a', 'b']);
  assert.equal(server.files.get('f1').revisions.length, 2);
});

test('if Google ignores the ETag, the save it lost is found and merged back', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  server.ignoreMatch = true;
  let left = 1;
  server.before = ({ method }) => {
    if (method === 'PUT' && left--) server.write('f1', serialize(withFlights('a', 'other')));
    return null;
  };
  const result = await saveToDrive(drive, 'f1', withFlights('a', 'mine'), quick);
  assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'mine', 'other']);
  assert.deepEqual(ids(result.book), ['a', 'mine', 'other']);
});

// A Drive that ignores If-Match, with someone else saving `book` just before our first write.
async function goneOver(theirs) {
  const { drive, server, google } = setup();
  const store = await openStore(memoryBackend());
  server.add('f1', 'l.json', serialize(withFlights('a')));
  server.ignoreMatch = true;
  let lost;
  server.before = ({ method }) => {
    if (method === 'PUT' && !lost) lost = server.write('f1', serialize(theirs));
    return null;
  };
  const options = { ...quick, checks: store.driveChecks };
  return { drive, server, google, options, store, lost: () => lost };
}
const revisionRead = ({ url }) => /revisions\/.*alt=media/.test(url);

test('only one version of the API is used', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  await saveToDrive(drive, 'f1', withFlights('a', 'b'), quick);
  await createOnDrive(drive, withFlights('a'), {}, quick);
  assert.deepEqual(server.calls.filter(c => !c.url.includes('/drive/v2/')), []);
});

test('a save that cannot be checked says so, and is checked at the next one', async () => {
  for (const spoil of ['list', 'mine', 'base']) {
    const { drive, server, options, store } = await goneOver(withFlights('a', 'other'));
    const gate = server.before;
    server.before = call => gate(call) ?? (spoil === 'list' && call.url.includes('/revisions?')
      ? { status: 500, body: '' } : null);
    server.after = () => {
      if (spoil === 'mine') server.unlisted.add(server.files.get('f1').revisions.at(-1).id);
      return null;
    };
    if (spoil === 'base') server.unlisted.add(server.files.get('f1').revisions[0].id);
    const result = await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options);
    assert.equal(result.unchecked, true, spoil);
    assert.equal((await store.driveChecks.list('f1', 'book-test')).length, 1);
    server.before = () => null;
    server.after = () => null;
    server.unlisted.clear();
    const next = await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options);
    assert.equal(next.unchecked, false);
    assert.deepEqual(ids(next.book), ['a', 'mine', 'other'], spoil);
    assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'mine', 'other']);
    assert.deepEqual(await store.driveChecks.list('f1', 'book-test'), []);
  }
});

test('saves that never can be checked do not pile up', async () => {
  const { drive, server, options, store } = await goneOver(withFlights('a'));
  server.before = ({ url }) => (url.includes('/revisions?') ? { status: 500, body: '' } : null);
  for (const last of ['b', 'c', 'd']) {
    assert.equal((await saveToDrive(drive, 'f1', withFlights('a', last), options)).unchecked, true);
  }
  assert.equal((await store.driveChecks.list('f1', 'book-test')).length, 1);
});

test('a save gone over is pinned and remembered until it is merged, whatever stops that', async () => {
  const stops = {
    offline: () => ({ status: 0 }),
    busy: () => ({ status: 503, body: '' }),
    signin: () => ({ status: 401, body: '' }),
    cancelled: drive => { drive.cancel(); return { status: 0 }; },
  };
  for (const [name, stop] of Object.entries(stops)) {
    const { drive, server, options, lost } = await goneOver(withFlights('a', 'other'));
    const gate = server.before;
    server.before = call => gate(call) ?? (revisionRead(call) ? stop(drive) : null);
    await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'mine'), options), error => {
      assert.equal(error.kind, name);
      assert.deepEqual(error.replaced.map(r => r.revision), [lost().id]);
      return true;
    });
    assert.equal(lost().pinned, true);
    server.before = () => null;
    const result = await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options);
    assert.deepEqual(ids(result.book), ['a', 'mine', 'other'], name);
    assert.deepEqual(await options.checks.list('f1', 'book-test'), []);
  }
});

test('a save gone over survives running out of tries', async () => {
  const { drive, server, options, lost } = await goneOver(withFlights('a', 'other'));
  const gate = server.before;
  server.before = call => {
    if (call.method === 'PUT' && lost()) return { status: 412, body: '' };
    return gate(call);
  };
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'mine'), options), kind('changing'));
  server.before = () => null;
  assert.deepEqual(ids((await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options)).book), ['a', 'mine', 'other']);
});

test('a save gone over by one whose answer was lost is found by the next', async () => {
  const { drive, server, options } = await goneOver(withFlights('a', 'other'));
  server.after = () => ({ status: 0 });
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'mine'), options), kind('offline'));
  server.after = () => null;
  assert.deepEqual(ids((await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options)).book), ['a', 'mine', 'other']);
});

test('if what was gone over is no version of this logbook, that is told, with where it is', async () => {
  const { drive, server, options, lost } = await goneOver({ ...withFlights('z'), bookId: 'someone-else' });
  const result = await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options);
  assert.deepEqual(result.unmerged.map(r => [r.revision, r.why]), [[lost().id, 'other']]);
  assert.equal(lost().pinned, true);
  assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'mine']);
  assert.deepEqual((await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options)).unmerged, []);
});

test('what has to be checked is dropped with the logbook, and never applied to another', async () => {
  const store = await openStore(memoryBackend());
  await store.save(withFlights('a'));
  await store.driveChecks.add({ file: 'f1', bookId: 'book-test', revision: 'r1', after: true });
  assert.deepEqual(await store.driveChecks.list('f1', 'other'), []);
  assert.deepEqual(await store.driveChecks.list('f2', 'book-test'), []);
  await store.remove(await store.load());
  assert.deepEqual(await store.driveChecks.list('f1', 'book-test'), []);
});

test('the sign-in can be forgotten here without withdrawing it everywhere', async () => {
  const { drive, google } = setup();
  await drive.connect();
  drive.forget();
  assert.deepEqual([google.revoked, drive.signedIn()], [[], false]);
});

test('a new file waiting to be made for one logbook is not used for another', async () => {
  const { drive, server } = setup();
  const attempt = {};
  server.after = () => ({ status: 0 });
  await assert.rejects(createOnDrive(drive, withFlights('a'), attempt, quick), kind('offline'));
  server.after = () => null;
  const result = await createOnDrive(drive, { ...withFlights('b'), bookId: 'second' }, attempt, quick);
  assert.equal(server.files.size, 2);
  assert.equal(JSON.parse(server.text(result.file.id)).bookId, 'second');
});

test('a file that is not this logbook is never written over', async () => {
  const { drive, server } = setup();
  const contents = ['', 'not json', '{}', '{"app":"flightlog","schema":2}',
    serialize({ ...withFlights('z'), bookId: 'someone-else' })];
  for (const text of contents) {
    server.add('f1', 'l.json', text);
    await assert.rejects(saveToDrive(drive, 'f1', withFlights('a'), quick), /was not changed/);
    assert.equal(server.text('f1'), text);
  }
  server.add('f1', 'l.json', serialize(withFlights('a')), { trashed: true });
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'b'), quick), kind('trashed'));
  assert.equal(server.puts().length, 0);
});

test('without a usable ETag nothing is written', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  server.before = ({ url }) => (url.includes('etag')
    ? { status: 200, body: JSON.stringify({ id: 'f1', title: 'l.json', headRevisionId: 'rev-1', etag: 'W/"1"' }) } : null);
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'b'), quick), kind('other'));
  assert.equal(server.puts().length, 0);
});

test('a version is pinned when none was in the last 30 days', async () => {
  const { drive, server } = setup();
  const file = server.add('f1', 'l.json', serialize(withFlights('a')));
  await saveToDrive(drive, 'f1', withFlights('a', 'b'), quick);
  assert.deepEqual(file.revisions.map(r => r.pinned), [false, true]);
  await saveToDrive(drive, 'f1', withFlights('a', 'b', 'c'), quick);
  assert.deepEqual(file.revisions.map(r => r.pinned), [false, true, false]);
  await saveToDrive(drive, 'f1', withFlights('a', 'b', 'c', 'd'), { ...quick, now: () => NOW + 31 * 86400000 });
  assert.deepEqual(file.revisions.map(r => r.pinned), [false, true, false, true]);
});

test('a save stands though the version could not be pinned', async () => {
  const { drive, server } = setup();
  server.add('f1', 'l.json', serialize(withFlights('a')));
  server.before = ({ url }) => (url.includes('/revisions') ? { status: 500, body: '' } : null);
  const result = await saveToDrive(drive, 'f1', withFlights('a', 'b'), quick);
  assert.equal(result.pinned, false);
  assert.deepEqual(ids(JSON.parse(server.text('f1'))), ['a', 'b']);
});

test('the first save creates one file, even if the answer was lost', async () => {
  const { drive, server } = setup();
  const attempt = {};
  server.after = () => ({ status: 0 });
  await assert.rejects(createOnDrive(drive, withFlights('a'), attempt, quick), kind('offline'));
  server.after = () => null;
  const result = await createOnDrive(drive, withFlights('a', 'b'), attempt, quick);
  assert.equal(server.files.size, 1);
  assert.equal(result.file.name, 'logbook.json');
  assert.deepEqual(ids(JSON.parse(server.text(result.file.id))), ['a', 'b']);
  assert.ok(server.files.get(result.file.id).revisions.at(-1).pinned);
  assert.deepEqual(attempt, {});
});

// The first save on a device that remembers no Drive file.
function first(drive, book, { confirm = true, pick = null, attempt = {} } = {}) {
  const asked = [];
  const offered = [];
  const options = {
    ...quick,
    choose: async files => { offered.push(files.map(f => f.id)); return pick; },
    confirm: async found => { asked.push(found); return confirm; },
  };
  return { asked, offered, attempt, result: saveFirstToDrive(drive, book, attempt, options) };
}
const posts = server => server.calls.filter(c => c.method === 'POST').length;

test('a first save uses the one file that already holds this logbook, whatever its name', async () => {
  const { drive, server } = setup();
  server.add('other', 'logbook.json', serialize({ ...withFlights('z'), bookId: 'someone-else' }));
  server.add('mine', 'renamed.json', serialize(withFlights('a')));
  const { result, asked, offered } = first(drive, withFlights('b'));
  const done = await result;
  assert.deepEqual([done.file, done.found, ids(done.book)], [{ id: 'mine', name: 'renamed.json' }, true, ['a', 'b']]);
  assert.deepEqual(ids(JSON.parse(server.text('mine'))), ['a', 'b']);
  assert.deepEqual([asked, offered, posts(server), server.files.size], [[], [], 0, 2]);
});

test('with several files holding this logbook the pilot chooses, and Cancel writes nothing', async () => {
  const { drive, server } = setup();
  server.add('one', 'logbook.json', serialize(withFlights('a')));
  server.add('two', 'copy.json', serialize(withFlights('b')));
  server.add('other', 'x.json', serialize({ ...withFlights('z'), bookId: 'someone-else' }));
  const cancelled = first(drive, withFlights('c'));
  assert.equal(await cancelled.result, null);
  assert.deepEqual([cancelled.offered[0].toSorted(), cancelled.asked, server.puts().length, posts(server)],
    [['one', 'two'], [], 0, 0]);
  const chosen = first(drive, withFlights('c'), { pick: 'two' });
  assert.equal((await chosen.result).file.id, 'two');
  assert.deepEqual(ids(JSON.parse(server.text('two'))), ['b', 'c']);
  assert.deepEqual(ids(JSON.parse(server.text('one'))), ['a']);
});

test('with no file for this logbook one is made only if the pilot says so', async () => {
  const { drive, server } = setup();
  server.add('other', 'logbook.json', serialize({ ...withFlights('z'), bookId: 'someone-else' }));
  server.add('broken', 'broken.json', 'not json');
  server.add('phone', 'logbook-phone-20260101-000000.json', serialize(withFlights('a')));
  const no = first(drive, withFlights('a'), { confirm: false });
  assert.equal(await no.result, null);
  assert.deepEqual(no.asked, [{ others: ['logbook.json'], unreadable: ['broken.json'] }]);
  assert.equal(posts(server), 0);
  const done = await first(drive, withFlights('a')).result;
  assert.equal(done.file.name, 'logbook.json');
  assert.equal(server.files.size, 4);
});

test('a file of this logbook that this version cannot use is not doubled', async () => {
  const { drive, server } = setup();
  server.add('newer', 'logbook.json', JSON.stringify({ app: 'flightlog', schema: 99, bookId: 'book-test' }));
  await assert.rejects(first(drive, withFlights('a')).result, /was not changed/);
  assert.equal(posts(server), 0);
});

test('a search that fails makes no file', async () => {
  for (const [spoil, expected] of [[url => url.includes('maxResults'), 'offline'], [url => url.includes('alt=media'), 'offline']]) {
    const { drive, server } = setup();
    server.add('mine', 'logbook.json', serialize(withFlights('a')));
    server.before = ({ url }) => (spoil(url) ? { status: 0 } : null);
    const attempt = first(drive, withFlights('a'));
    await assert.rejects(attempt.result, kind(expected));
    assert.deepEqual([attempt.asked, posts(server)], [[], 0]);
  }
});

test('a file deleted during the search is passed over', async () => {
  const { drive, server } = setup();
  server.add('gone', 'g.json', serialize(withFlights('a')));
  server.before = ({ url }) => (url.includes('/files/gone') ? { status: 404, body: '' } : null);
  const attempt = first(drive, withFlights('a'), { confirm: false });
  assert.equal(await attempt.result, null);
  assert.deepEqual(attempt.asked, [{ others: [], unreadable: [] }]);
});

test('a first save tried again after a lost answer makes one file', async () => {
  for (const listed of [true, false]) {
    const { drive, server } = setup();
    const attempt = {};
    server.after = () => ({ status: 0 });
    await assert.rejects(first(drive, withFlights('a'), { attempt }).result, kind('offline'));
    server.after = () => null;
    // The list may be a moment behind.
    const made = [...server.files.values()][0];
    made.hidden = !listed;
    server.before = ({ method }) => { if (method === 'POST') made.hidden = false; return null; };
    const again = first(drive, withFlights('a', 'b'), { attempt });
    const done = await again.result;
    assert.deepEqual([server.files.size, done.file.id, again.asked], [1, made.id, []], String(listed));
    assert.deepEqual(ids(JSON.parse(server.text(made.id))), ['a', 'b']);
    assert.deepEqual(attempt, {});
  }
});

test('a file another device made meanwhile is used instead of the one still waiting', async () => {
  const { drive, server } = setup();
  const attempt = {};
  server.before = ({ method }) => (method === 'POST' ? { status: 0 } : null);
  await assert.rejects(first(drive, withFlights('a'), { attempt }).result, kind('offline'));
  server.before = () => null;
  server.add('theirs', 'logbook.json', serialize(withFlights('b')));
  assert.equal((await first(drive, withFlights('a'), { attempt }).result).file.id, 'theirs');
  assert.deepEqual([server.files.size, attempt], [1, {}]);
});

const storageOf = values => () => ({
  getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k),
});

test('only the last file’s id, name and logbook are remembered, for all versions alike, until forgotten', () => {
  const values = new Map();
  const at = (href, work) => {
    globalThis.location = { href };
    try { return work(driveMemory(storageOf(values))); } finally { delete globalThis.location; }
  };
  at('https://x.test/flightlog/sheet/', m => m.write({ id: 'f1', name: 'l.json', token: 'secret' }));
  assert.deepEqual([...values], [['flightlog-shared-drive:/flightlog/', '{"id":"f1","name":"l.json"}']]);
  assert.deepEqual(at('https://x.test/flightlog/faa/', m => m.read()), { id: 'f1', name: 'l.json' });
  assert.equal(at('https://x.test/other/faa/', m => m.read()), null);
  assert.deepEqual(at('https://x.test/flightlog/old/', m => m.read()), { id: 'f1', name: 'l.json' });
  assert.deepEqual(at('https://x.test/flightlog/classic/', m => m.read()), { id: 'f1', name: 'l.json' });
  at('https://x.test/flightlog/classic/', m => m.forget());
  assert.equal(values.size, 0);
  values.set('flightlog-shared-drive', '{"id":5}');
  assert.equal(driveMemory(storageOf(values)).read(), null);
});

test('storage that refuses only means it is remembered for this visit', () => {
  const memory = driveMemory(() => { throw new Error('SecurityError'); });
  assert.equal(memory.read(), null);
  memory.write({ id: 'f1', name: 'l.json' });
  assert.deepEqual(memory.read(), { id: 'f1', name: 'l.json' });
  memory.forget();
  assert.equal(memory.read(), null);
});

test('the page may reach only the Google addresses Drive needs', () => {
  const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  const policy = /Content-Security-Policy" content="([^"]*)"/.exec(html)[1];
  assert.deepEqual(policy.split('; ').sort(), [
    "base-uri 'none'",
    "connect-src 'self' https://www.googleapis.com https://oauth2.googleapis.com https://accounts.google.com/gsi/",
    "default-src 'self'",
    "form-action 'none'",
    'frame-src https://accounts.google.com/gsi/',
    "object-src 'none'",
    "script-src 'self' https://accounts.google.com/gsi/client",
  ]);
});

test('a check is kept while the list lags behind the current version, whatever then happens', async () => {
  for (const second of ['nothing new', 'saved', 'put fails']) {
    const { drive, server, options, store } = await goneOver(withFlights('a', 'other'));
    server.after = () => { server.unlisted.add(server.files.get('f1').revisions.at(-1).id); return null; };
    assert.equal((await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options)).unchecked, true);
    server.after = () => null;
    const mine = second === 'nothing new' ? withFlights('a', 'mine') : withFlights('a', 'mine', 'more');
    if (second === 'put fails') {
      const gate = server.before;
      server.before = call => (call.method === 'PUT'
        ? { status: 403, body: JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }) } : gate(call));
      await assert.rejects(saveToDrive(drive, 'f1', mine, options));
      server.before = gate;
    } else {
      assert.equal((await saveToDrive(drive, 'f1', mine, options)).unchecked, true, second);
    }
    assert.ok((await store.driveChecks.list('f1', 'book-test')).length, second);
    server.unlisted.clear();
    const last = await saveToDrive(drive, 'f1', mine, options);
    assert.ok(ids(last.book).includes('other'), second);
    assert.ok(ids(JSON.parse(server.text('f1'))).includes('other'), second);
    assert.deepEqual(await store.driveChecks.list('f1', 'book-test'), [], second);
  }
});

test('a check whose base is gone is not forgotten by a save that fails', async () => {
  const { drive, server } = setup();
  const store = await openStore(memoryBackend());
  const options = { ...quick, checks: store.driveChecks };
  server.add('f1', 'l.json', serialize(withFlights('a')));
  await store.driveChecks.add({ file: 'f1', bookId: 'book-test', revision: 'long-gone', after: true });
  server.before = ({ method }) => (method === 'PUT'
    ? { status: 403, body: JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }) } : null);
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'b'), options), kind('full'));
  server.before = () => null;
  assert.equal((await saveToDrive(drive, 'f1', withFlights('a', 'b'), options)).unchecked, true);
  assert.deepEqual(await store.driveChecks.list('f1', 'book-test'), []);
});

test('a new file that went to the trash after a lost answer is not tried for ever', async () => {
  const { drive, server } = setup();
  const attempt = {};
  server.after = () => ({ status: 0 });
  await assert.rejects(first(drive, withFlights('a'), { attempt }).result, kind('offline'));
  server.after = () => null;
  const [lost] = server.files.values();
  lost.trashed = true;
  await assert.rejects(first(drive, withFlights('a'), { attempt }).result, kind('trashed'));
  assert.deepEqual(attempt, {});
  const again = first(drive, withFlights('a'), { attempt });
  const done = await again.result;
  assert.notEqual(done.file.id, lost.id);
  assert.equal(again.asked.length, 1);
});

// Another device's first save lands while ours is being made: after our confirm, or at our POST.
function race(when, { pick, spoil } = {}) {
  const { drive, server } = setup();
  const rival = () => server.files.has('theirs') || server.add('theirs', 'logbook.json', serialize(withFlights('b')));
  const offered = [];
  let posted = false;
  server.before = call => {
    if (when === 'post' && call.method === 'POST') rival();
    posted ||= call.method === 'POST';
    return posted && spoil?.(call) ? { status: 0 } : null;
  };
  const result = saveFirstToDrive(drive, withFlights('a'), {}, {
    ...quick,
    confirm: async () => { if (when === 'confirm') rival(); return true; },
    choose: async (files, about) => {
      offered.push({ ids: files.map(f => f.id).sort(), made: about?.made });
      return pick === 'mine' ? about.made : pick ?? null;
    },
  });
  return { server, offered, result };
}

test('a file another device made while ours was being confirmed is saved into', async () => {
  const { server, result } = race('confirm');
  const done = await result;
  assert.deepEqual([done.file.id, done.found, posts(server), server.files.size], ['theirs', true, 0, 1]);
  assert.deepEqual(ids(JSON.parse(server.text('theirs'))), ['a', 'b']);
});

test('two files made at once are told of, and the pilot settles on one', async () => {
  for (const pick of ['mine', 'theirs', null]) {
    const { server, offered, result } = race('post', { pick });
    const done = await result;
    const made = [...server.files.keys()].find(id => id !== 'theirs');
    assert.deepEqual(offered, [{ ids: [made, 'theirs'].sort(), made }]);
    assert.equal(server.files.size, 2, 'nothing is removed');
    assert.ok([...server.files.values()].every(f => !f.trashed));
    assert.equal(done.doubled, true);
    assert.equal(done.unsettled, pick === null);
    assert.equal(done.file.id, pick === 'theirs' ? 'theirs' : made);
    assert.deepEqual(ids(JSON.parse(server.text('theirs'))), pick === 'theirs' ? ['a', 'b'] : ['b']);
  }
});

test('if the look for a second file fails, the save still stands and says so', async () => {
  for (const spoil of [c => c.url.includes('maxResults'), c => c.url.includes('alt=media')]) {
    const { server, result } = race('never', { spoil });
    const done = await result;
    assert.equal(done.unsearched, true);
    assert.equal(server.files.size, 1);
  }
});

test('a remembered file is ignored for another logbook', () => {
  const values = new Map();
  for (const memory of [driveMemory(storageOf(values)), driveMemory(() => { throw new Error('SecurityError'); })]) {
    memory.write({ id: 'f1', name: 'l.json', bookId: 'one' });
    assert.equal(memory.read('two'), null);
    assert.equal(memory.read('one').id, 'f1');
    assert.equal(memory.read().id, 'f1');
    memory.write({ id: 'f1', name: 'l.json' });
    assert.equal(memory.read('two').id, 'f1');
  }
});

test('a check whose base is gone outlasts a retry whose write fails', async () => {
  const { drive, server, options, store } = await goneOver(withFlights('a', 'other'));
  await store.driveChecks.add({ file: 'f1', bookId: 'book-test', revision: 'long-gone', after: true });
  const gate = server.before;
  let puts = 0;
  server.before = call => (call.method === 'PUT' && ++puts > 1
    ? { status: 403, body: JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }) } : gate(call));
  await assert.rejects(saveToDrive(drive, 'f1', withFlights('a', 'mine'), options), kind('full'));
  server.before = () => null;
  assert.equal((await saveToDrive(drive, 'f1', withFlights('a', 'mine'), options)).unchecked, true);
  assert.deepEqual(await store.driveChecks.list('f1', 'book-test'), []);
});

test('a save keeps the options typed into the Drive file, and writes nothing when nothing changed', async () => {
  const { drive, server } = setup();
  const on = { correctionCheckbox: true };
  server.add('f1', 'l.json', serialize({ ...withFlights('a'), options: on }));
  const mine = { ...withFlights('a', 'b'), options: { correctionCheckbox: false } };
  const result = await saveToDrive(drive, 'f1', mine, quick);
  assert.deepEqual(JSON.parse(server.text('f1')).options, on);
  assert.deepEqual(result.book.options, on);
  await saveToDrive(drive, 'f1', mine, quick);
  assert.equal(server.puts().length, 1);
});

test('a save merges links and other codes with the file, and with a version it went over', async () => {
  const at = day => `2026-02-0${day}T00:00:00.000Z`;
  const plain = withFlights('a');
  const entry = { garmin: 'k', garminRow: { Date: '2026-01-01' }, garminBefore: [{}] };
  const mark = { id: linkId('garmin', 'a', { key: 'k', row: entry.garminRow }), updated: at(2), removed: false };
  const linked = { ...plain, flights: [{ ...plain.flights[0], imported: entry, updated: at(2) }], deleted: [mark] };
  const coded = editRecord(linked, 'airports', 'ap:AAA', { aliases: ['QX1'] }, new Date(at(2)));
  const edited = editRecord({ ...plain, flights: [{ ...plain.flights[0], notes: 'Mine', updated: at(3) }] },
    'airports', 'ap:AAA', { name: 'New' }, new Date(at(3)));
  const { drive, server, options } = await goneOver(coded);
  const { book: saved } = await saveToDrive(drive, 'f1', edited, options);
  assert.deepEqual(JSON.parse(server.text('f1')), saved);
  assert.deepEqual([saved.flights[0].imported, saved.flights[0].notes], [entry, 'Mine']);
  assert.deepEqual([saved.airports[0].aliases, saved.airports[0].name], [['QX1'], 'New']);
  // Taken out, they stay out, also against that older version.
  const { imported, ...bare } = saved.flights[0];
  const without = editRecord({ ...saved, flights: [{ ...bare, updated: at(4) }],
    deleted: withMark(saved.deleted, mark.id, true, new Date(at(4))) }, 'airports', 'ap:AAA', { aliases: [] }, new Date(at(4)));
  const again = await goneOver(coded);
  const { book: last } = await saveToDrive(again.drive, 'f1', without, again.options);
  assert.equal('imported' in last.flights[0], false);
  assert.deepEqual(last.airports[0].aliases, []);
  assert.deepEqual(JSON.parse(again.server.text('f1')), last);
});

test('what a removal takes out of a version gone over is told as well', async () => {
  const at = day => `2026-02-0${day}T00:00:00.000Z`;
  const coded = editRecord(withFlights('a'), 'airports', 'ap:AAA', { aliases: ['QX1'] }, new Date(at(2)));
  const without = editRecord(coded, 'airports', 'ap:AAA', { aliases: [] }, new Date(at(3)));
  const { drive, options } = await goneOver(editRecord(coded, 'airports', 'ap:AAA', { name: 'New' }, new Date(at(4))));
  const result = await saveToDrive(drive, 'f1', without, options);
  assert.deepEqual(result.book.airports[0].aliases, []);
  assert.equal(describeChanges(result, without).stripped.length, 1);
});

test('a save is told as done though what a removal took out is of a flight deleted since', async () => {
  const at = day => `2026-02-0${day}T00:00:00.000Z`;
  const row = { Date: '2026-01-01' };
  const id = linkId('garmin', 'a', { key: 'k', row });
  const plain = withFlights('a');
  const relinked = { ...plain, flights: [{ ...plain.flights[0], updated: at(5), imported: { garmin: 'k', garminRow: row, garminBefore: [{}] } }] };
  const undone = { ...plain, flights: [{ ...plain.flights[0], updated: at(3) }], deleted: withMark([], id, true, new Date(at(3))) };
  const { drive, server, options, lost } = await goneOver(relinked);
  // The first save goes over the relinked copy and cannot merge it back yet, so that is left for the next.
  server.write('f1', serialize(undone));
  const gate = server.before;
  server.before = call => (revisionRead(call) ? { status: 500, body: '' } : gate(call));
  await assert.rejects(saveToDrive(drive, 'f1', { ...undone, flights: [...undone.flights, flight({ id: 'b', total: 1 })] }, options));
  assert.ok(lost());
  server.before = () => null;
  const mine = remove(undone, 'a', new Date(at(6)));
  const result = await saveToDrive(drive, 'f1', mine, options);
  assert.equal(result.book.flights.some(f => f.id === 'a'), false);
  assert.equal(result.stripped.length, 1);
  assert.deepEqual(describeChanges(result, mine).stripped, []);
});

test('only what is still taken out in the final logbook is named', () => {
  const coded = withFlights('a');
  const mark = 'code:ap:AAA:QX1';
  const stripped = [{ id: 'ap:AAA', mark, code: 'QX1' }];
  const lines = deleted => strippedLines({ book: { ...coded, deleted }, stripped });
  assert.equal(lines([{ id: mark, updated: LATER, removed: true }]).length, 1);
  assert.deepEqual(lines([{ id: mark, updated: LATER, removed: false }]), []);
  assert.deepEqual(lines([]), []);
});

test('a save that fails after it wrote says what it took out of the file', async () => {
  const at = day => `2026-02-0${day}T00:00:00.000Z`;
  const coded = editRecord(withFlights('a'), 'airports', 'ap:AAA', { aliases: ['QX1'] }, new Date(at(2)));
  const without = editRecord(coded, 'airports', 'ap:AAA', { aliases: [] }, new Date(at(3)));
  const { drive, server, options, lost } = await goneOver(withFlights('a', 'other'));
  server.write('f1', serialize(editRecord(coded, 'airports', 'ap:AAA', { name: 'New' }, new Date(at(4)))));
  const gate = server.before;
  server.before = call => (call.method === 'PUT' && lost() ? { status: 412, body: '' } : gate(call));
  await assert.rejects(saveToDrive(drive, 'f1', without, options), error => {
    assert.equal(error.kind, 'changing');
    assert.match(strippedLines(error.sent)[0], /AAA.*QX1/);
    return true;
  });
  // Nothing written, nothing taken out.
  const none = setup();
  none.server.add('f1', 'l.json', serialize(editRecord(coded, 'airports', 'ap:AAA', { name: 'New' }, new Date(at(4)))));
  none.server.before = ({ method }) => (method === 'PUT' ? { status: 412, body: '' } : null);
  await assert.rejects(saveToDrive(none.drive, 'f1', without, quick), error => error.sent === undefined);
});

test('a save that merges back a copy of an airport renamed here carries its codes, and names what was not kept', async () => {
  const at = day => new Date(`2026-02-0${day}T00:00:00.000Z`);
  const mine = renameAirport(withFlights('a'), 'ap:AAA', book().airports[1], at(3));
  const theirs = editRecord(withFlights('a', flight({ id: 'q', from: 'QX1', total: 1 })), 'airports', 'ap:AAA', { aliases: ['QX1'], name: 'Typed' }, at(2));
  const { drive, options, lost } = await goneOver(theirs);
  const result = await saveToDrive(drive, 'f1', mine, options);
  assert.ok(lost());
  assert.deepEqual(result.book.airports.find(a => a.id === 'ap:BBB').aliases, ['AAA', 'QX1']);
  const { dropped } = describeChanges(result, mine);
  assert.ok(dropped.some(line => /AAA.*now BBB.*Typed/.test(line)), dropped.join());
  assert.ok(!dropped.some(line => /QX1/.test(line)), dropped.join());
});
