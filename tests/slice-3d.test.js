// Google Drive as a place to open and save, against a pretend Drive. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serialize, serializeCopy } from '../app/kit/envelopes.js';
import { editRecord } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { createDrive, openDriveSetup, readConfig, SCOPE } from '../app/js/drive.js';
import { openSaving } from '../app/js/saving.js';
import { anotherLines, leaveLines, replaceIntro, targetLine, unsavedText } from '../app/js/savewording.js';
import { fakeDrive, fakeGoogle } from './fakedrive.js';

// Nothing here may reach the network.
globalThis.fetch = async url => { throw new Error(`A real request was tried: ${url}`); };

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

// One device with a pretend Google. `on: false` has no client ID.
function device({ pickers = false, on = true, drive = fakeDrive(), fileId = 'file-1' } = {}) {
  const backend = memoryBackend();
  const store = openStore({ manifest: S.manifest, backend, now });
  const google = fakeGoogle(drive);
  let time = 0;
  const client = createDrive({ clientId: 'client-1' }, {
    fetch: drive.fetch, loadScript: async () => {}, google: () => google, now: () => time,
  });
  const state = { on };
  const env = {};
  const downloads = [];
  let choose = null;
  if (pickers) {
    env.showOpenFilePicker = () => Promise.resolve([choose.handle()]);
    env.showSaveFilePicker = () => Promise.resolve(choose.handle());
  }
  const saving = openSaving({
    store, env, folder: '/t/', now, download: (text, name) => downloads.push({ text, name }),
    drive: {
      state: () => (state.on === true ? 'on' : state.on || 'off'),
      client: () => (state.on === true ? client : null),
      load: async () => {},
    },
  });
  const d = {
    store, saving, backend, drive, google, client, env, downloads, state, fileId,
    pass: ms => { time += ms; },
    choose: disk => { choose = disk; },
    async ok(command, input) {
      const result = await R.run(store, command, input, now());
      assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
      return result;
    },
    data: async () => (await store.load()).data,
    text: async () => (await store.exportText()).text,
    status: () => saving.status(),
    files: () => store.getDevice('files'),
    target: async () => {
      const files = await store.getDevice('files');
      return files?.known.find(one => one.id === files.current) ?? null;
    },
  };
  return d;
}

async function started(options) {
  const d = device(options);
  assert.ok((await d.store.create(S.createRegister({ fileId: d.fileId }))).ok);
  d.account = (await d.ok(R.addAccount,
    { type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01', name: 'Example Checking' })).id;
  return d;
}
const add = (d, payee) => d.ok(R.addEntry, { accountId: d.account, date: '2026-02-01', payee, amountCents: -1000 });

// A register saved to a new Drive file, which Quick Save then uses.
async function saved(options) {
  const d = await started(options);
  assert.ok((await d.saving.setGoes('drive')).ok);
  done(await d.saving.driveSaveAs());
  d.file = d.drive.only();
  return d;
}

const done = result => {
  assert.equal(result.ok, true, `${result.code} ${result.message}`);
  assert.equal(result.stage, 'done');
  return result;
};
const review = result => {
  assert.equal(result.ok, true, `${result.code} ${result.message}`);
  assert.equal(result.stage, 'review');
  return result.review;
};
const refused = (result, code) => {
  assert.equal(result.ok, false);
  if (code) assert.equal(result.code, code, result.message);
  return result;
};

const payees = data => data.entries.filter(e => e.deletedAt === undefined).map(e => e.payee).sort();
const inDrive = (d, id = d.file.id) => payees(parse(d.drive.text(id), S.manifest).data);
// The file's text as another device would leave it after adding an entry.
function withEntry(text, accountId, payee) {
  const { data } = parse(text, S.manifest);
  data.entries.push(S.makeEntry({ accountId, date: '2026-02-02', payee, amountCents: -500 }, now(), `e-${payee}`));
  return serialize(data);
}
// Every key and value the browser holds, as text.
const held = d => JSON.stringify(d.backend.dump());

// ---------------------------------------------------------------- settings and sign-in

const answering = (status, body) => async () => ({ ok: status < 300, status, json: async () => JSON.parse(body) });

test('the settings file: a client ID turns Drive on; none or a blank one off; a failure is not "off"', async () => {
  assert.deepEqual(await readConfig(answering(200, '{"clientId":" abc "}')), { clientId: 'abc' });
  assert.equal(await readConfig(answering(200, '{"clientId":""}')), null);
  assert.equal(await readConfig(answering(404, '')), null);
  await assert.rejects(readConfig(answering(500, '')));
  await assert.rejects(readConfig(answering(200, 'not json')));
  await assert.rejects(readConfig(async () => { throw new TypeError('offline'); }));
});

test('without a client ID nothing is asked of Google; offline is unknown and can be tried again', async () => {
  const off = openDriveSetup({ fetch: answering(404, '') });
  await off.ready;
  assert.deepEqual([off.state(), off.client()], ['off', null]);
  let online = false;
  const asked = [];
  const setup = openDriveSetup({
    fetch: async url => {
      asked.push(url);
      if (!online) throw new TypeError('offline');
      return answering(200, '{"clientId":"c"}')();
    },
  });
  await setup.ready;
  assert.deepEqual([setup.state(), setup.client()], ['unknown', null]);
  online = true;
  await setup.load();
  assert.equal(setup.state(), 'on');
  assert.ok(setup.client());
  assert.deepEqual([...new Set(asked)], ['drive-config.json']);
});

test('only drive.file is asked for, and no Drive action before a click touches Google', async () => {
  const d = await started();
  await d.status();
  await d.saving.start();
  assert.deepEqual([d.drive.calls.length, d.google.asked], [0, 0]);
  await d.saving.driveList();
  assert.equal(SCOPE, 'https://www.googleapis.com/auth/drive.file');
  assert.equal(d.google.scope, SCOPE);
});

test('a refused or closed sign-in saves nothing and says why', async () => {
  const d = await started();
  d.google.answer = options => options.error_callback({ type: 'popup_closed' });
  refused(await d.saving.driveSaveAs());
  d.google.answer = options => options.callback({ access_token: 'x', expires_in: 3600, scope: 'other' });
  assert.match(refused(await d.saving.driveSaveAs()).message, /permission/);
  assert.equal(d.drive.files.size, 0);
  assert.equal(await d.target(), null);
});

test('the token is never stored, exported or said', async () => {
  const d = await saved();
  await add(d, 'One');
  done(await d.saving.quickSave());
  done(await d.saving.driveSaveCopy());
  await d.saving.saveCopy();
  for (const text of [held(d), await d.text(), d.downloads[0].text, ...[...d.drive.files.keys()].map(id => d.drive.text(id))]) {
    assert.ok(!text.includes(d.drive.token));
  }
  d.drive.token = 'token-secret-2';
  await add(d, 'Two');
  const result = refused(await d.saving.quickSave());
  assert.ok(!JSON.stringify(result).includes('token-secret'));
});

// ---------------------------------------------------------------- Save as, copy, and the setting

test('"Quick Save goes to" is a setting that saves nothing; with no Drive file Quick Save asks for Save as', async () => {
  const d = await started();
  assert.ok((await d.saving.setGoes('drive')).ok);
  assert.equal(d.drive.calls.length, 0);
  const status = await d.status();
  assert.deepEqual([status.destination, status.drive, status.target], ['drive', 'on', null]);
  assert.match(targetLine(status), /Google Drive/);
  const result = refused(await d.saving.quickSave(), 'no-target');
  assert.equal(result.drive, true);
  assert.equal(d.downloads.length, 0, 'no download in place of Drive');
});

test('Save as makes a new Drive file, checks it, and Quick Save then writes it without file pickers', async () => {
  const d = await saved();
  assert.equal(d.drive.text(d.file.id), await d.text());
  assert.match(d.file.title, /^finance-register-.*\.json$/);
  const entry = await d.target();
  assert.equal(entry.drive, d.file.id);
  assert.deepEqual(structuredClone(entry), entry, 'only plain values are kept');
  assert.equal((await d.status()).colour, 'blue');
  await add(d, 'Example Shop');
  assert.equal((await d.status()).colour, 'yellow');
  done(await d.saving.quickSave());
  assert.deepEqual(inDrive(d), ['Example Shop']);
  assert.equal(d.downloads.length, 0);
  assert.equal((await d.status()).colour, 'blue');
  assert.match(targetLine(await d.status()), /in Google Drive/);
  const put = d.drive.puts().at(-1);
  assert.match(put.headers['If-Match'], /^"\d+"$/);
});

test('a second Save as leaves the first file alone and names it', async () => {
  const d = await saved();
  await add(d, 'One');
  const result = done(await d.saving.driveSaveAs());
  assert.equal(result.oldName, d.file.title);
  assert.equal(d.drive.files.size, 2);
  assert.deepEqual(inDrive(d), []);
});

test('a lost answer while making the file is not made twice', async () => {
  const d = await started();
  d.drive.after = call => (call.method === 'POST' ? { status: 0, body: '' } : null);
  refused(await d.saving.driveSaveAs());
  assert.equal(await d.target(), null);
  d.drive.after = () => null;
  done(await d.saving.driveSaveAs());
  assert.equal(d.drive.files.size, 1);
  assert.equal((await d.target()).drive, d.drive.only().id);
});

test('Save a copy to Drive is marked, changes no target, and is never written by Quick Save', async () => {
  const d = await saved();
  const before = await d.target();
  const result = done(await d.saving.driveSaveCopy());
  const copy = [...d.drive.files.values()].find(f => f.title === result.name);
  assert.ok(parse(d.drive.text(copy.id), S.manifest).copy);
  assert.deepEqual(await d.target(), before);
  // Opened, it is still not somewhere to save to.
  const opened = review(await d.saving.driveOpen({ id: copy.id, name: copy.title }));
  done(await opened.confirm());
  assert.deepEqual(await d.target(), before);
});

test('choosing this device keeps the Drive file for later', async () => {
  const d = await saved();
  assert.ok((await d.saving.setGoes('device')).ok);
  assert.equal((await d.status()).target, null);
  await add(d, 'One');
  const result = done2(await d.saving.quickSave());
  assert.equal(result.stage, 'downloaded');
  assert.deepEqual(inDrive(d), []);
  assert.ok((await d.saving.setGoes('drive')).ok);
  assert.equal((await d.target()).drive, d.file.id);
  done(await d.saving.quickSave());
  assert.deepEqual(inDrive(d), ['One']);
});

// ---------------------------------------------------------------- Open

test('Open from Drive adopts on an empty device, targets the file, and works without pickers', async () => {
  const first = await saved();
  await add(first, 'From one');
  done(await first.saving.quickSave());
  const d = device({ drive: first.drive });
  const list = await d.saving.driveList();
  assert.equal(list.stage, 'drive-list');
  assert.deepEqual(list.files.map(f => f.id), [first.file.id]);
  done(await review(await d.saving.driveOpen(list.files[0])).confirm());
  assert.deepEqual(payees(await d.data()), ['From one']);
  assert.equal((await d.target()).drive, first.file.id);
  assert.equal((await d.status()).destination, 'drive');
  assert.equal((await d.status()).colour, 'blue');
});

test('a Drive file of another register is refused and never written', async () => {
  const d = await saved();
  const other = await saved({ fileId: 'file-2', drive: d.drive });
  const id = (await other.target()).drive;
  const before = d.drive.text(id);
  const result = refused(await d.saving.driveOpen({ id, name: 'other.json' }), 'different-file');
  assert.ok(result.offerAnother);
  // The target itself turns into another register.
  d.drive.write(d.file.id, before);
  await add(d, 'One');
  refused(await d.saving.quickSave(), 'different-file');
  assert.equal(d.drive.text(d.file.id), before);
  assert.equal((await d.status()).colour, 'yellow');
});

test('a copy, a trashed file, an empty file and unreadable text are never written', async () => {
  for (const spoil of [
    d => d.drive.write(d.file.id, serializeCopy(parse(d.drive.text(d.file.id), S.manifest).data)),
    d => { d.drive.files.get(d.file.id).trashed = true; },
    d => d.drive.write(d.file.id, ''),
    d => d.drive.write(d.file.id, '{broken'),
    d => d.drive.files.delete(d.file.id),
  ]) {
    const d = await saved();
    await add(d, 'One');
    spoil(d);
    const result = refused(await d.saving.quickSave());
    assert.ok(result.message);
    assert.equal(d.drive.puts().length, 0);
    assert.equal((await d.status()).colour, 'yellow');
  }
});

// ---------------------------------------------------------------- Quick Save

test('changes in Drive are reviewed first, and merged and written on confirm', async () => {
  const d = await saved();
  await add(d, 'Here');
  d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
  const asked = review(await d.saving.quickSave());
  assert.equal(d.drive.puts().length, 0);
  asked.cancel();
  assert.deepEqual(payees(await d.data()), ['Here']);
  done(await review(await d.saving.quickSave()).confirm());
  assert.deepEqual(inDrive(d), ['Here', 'There']);
  assert.deepEqual(payees(await d.data()), ['Here', 'There']);
});

test('a save by someone else between the check and the write gets a 412 and is not overwritten', async () => {
  const d = await saved();
  await add(d, 'Here');
  let once = true;
  d.drive.before = call => {
    if (call.method === 'PUT' && once) {
      once = false;
      d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
    }
    return null;
  };
  const asked = review(await d.saving.quickSave());
  assert.deepEqual(inDrive(d), ['There']);
  done(await asked.confirm());
  assert.deepEqual(inDrive(d), ['Here', 'There']);
});

test('if Google ignored the condition, the version written over is kept, offered for merging, and survives a reload', async () => {
  const d = await saved();
  d.drive.ignoreMatch = true;
  await add(d, 'Here');
  let once = true;
  d.drive.before = call => {
    if (call.method === 'PUT' && once) {
      once = false;
      d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
    }
    return null;
  };
  const asked = review(await d.saving.quickSave());
  assert.equal(asked.source, 'drive-version');
  const lost = d.drive.files.get(d.file.id).revisions.at(-2);
  assert.equal(lost.pinned, true);
  assert.equal((await d.status()).colour, 'yellow');
  // Cancelled: it is asked again, and nothing is written meanwhile.
  asked.cancel();
  const writes = d.drive.puts().length;
  const again = review(await d.saving.quickSave());
  assert.equal(again.source, 'drive-version');
  assert.equal(d.drive.puts().length, writes);
  const merged = done(await again.confirm());
  assert.equal(merged.merged, true);
  assert.deepEqual(payees(await d.data()), ['Here', 'There']);
  assert.equal((await d.status()).colour, 'yellow');
  done(await d.saving.quickSave());
  assert.deepEqual(inDrive(d), ['Here', 'There']);
  assert.equal((await d.status()).colour, 'blue');
});

test('a lost answer to a write is said as "may have been", stays yellow, and the next save settles it', async () => {
  const d = await saved();
  await add(d, 'Here');
  d.drive.after = () => ({ status: 0, body: '' });
  const result = refused(await d.saving.quickSave(), 'not-verified');
  assert.match(result.message, /may/);
  assert.equal((await d.status()).colour, 'yellow');
  d.drive.after = () => null;
  const next = await d.saving.quickSave();
  if (next.stage === 'review') done(await next.review.confirm());
  else done(next);
  assert.equal((await d.status()).colour, 'blue');
  assert.equal((await d.target()).after, undefined);
});

test('a write that cannot be checked is checked at the next save', async () => {
  const d = await saved();
  d.drive.ignoreMatch = true;
  await add(d, 'Here');
  let once = true;
  d.drive.before = call => {
    if (call.method === 'PUT' && once) {
      once = false;
      d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
    }
    return /\/revisions\?/.test(call.url) ? { status: 500, body: '{}' } : null;
  };
  const first = done(await d.saving.quickSave());
  assert.equal(first.unchecked, true);
  assert.ok((await d.target()).after);
  d.drive.before = () => null;
  assert.equal(review(await d.saving.quickSave()).source, 'drive-version');
});

test('a file that reads back differently is not counted as saved', async () => {
  const d = await saved();
  await add(d, 'Here');
  d.drive.after = () => {
    d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'After'));
    return null;
  };
  refused(await d.saving.quickSave(), 'not-verified');
  assert.equal((await d.status()).colour, 'yellow');
});

test('offline says so, keeps the target, and nothing is lost', async () => {
  const d = await saved();
  await add(d, 'Here');
  d.drive.offline = true;
  const result = refused(await d.saving.quickSave());
  assert.match(result.message, /online|reached/);
  assert.equal((await d.status()).colour, 'yellow');
  assert.equal((await d.target()).drive, d.file.id);
  d.drive.offline = false;
  done(await d.saving.quickSave());
  assert.deepEqual(inDrive(d), ['Here']);
});

test('with Drive turned off or unreadable, a Drive target is kept and nothing is saved elsewhere', async () => {
  for (const off of ['off', 'unknown']) {
    const d = await saved({ pickers: false });
    await add(d, 'Here');
    d.state.on = off;
    const result = refused(await d.saving.quickSave(), 'drive');
    assert.match(result.message, /Google Drive/);
    assert.equal(d.downloads.length, 0);
    const status = await d.status();
    assert.deepEqual([status.destination, status.drive, status.colour], ['drive', off, 'yellow']);
    assert.equal(status.target.name, d.file.title);
  }
});

test('the sign-in running out mid-save saves nothing; the next press asks again', async () => {
  const d = await saved();
  await add(d, 'Here');
  const good = d.drive.token;
  d.drive.token = 'token-secret-new';
  refused(await d.saving.quickSave());
  assert.equal(d.drive.puts().length, 0);
  assert.equal((await d.status()).colour, 'yellow');
  const asked = d.google.asked;
  done(await d.saving.quickSave());
  assert.equal(d.google.asked, asked + 1);
  assert.notEqual(good, d.drive.token);
});

test('a review left until the sign-in ran out signs in again from the confirm click', async () => {
  const d = await saved();
  d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
  const asked = review(await d.saving.quickSave());
  d.pass(2 * 3600 * 1000);
  const before = d.google.asked;
  const running = asked.confirm();
  assert.equal(d.google.asked, before + 1, 'in the click itself');
  done(await running);
  const opened = review(await d.saving.driveOpen({ id: d.file.id, name: 'x' }));
  d.pass(2 * 3600 * 1000);
  const count = d.google.asked;
  const confirming = opened.confirm();
  assert.equal(d.google.asked, count + 1);
  done(await confirming);
});

test('the undo and the unsaved list work with a Drive target as with a file', async () => {
  const d = await saved();
  await add(d, 'Here');
  const listed = await d.saving.changes();
  assert.equal(listed.canUndo, true);
  assert.equal(listed.lines.length, 1);
  assert.ok((await d.saving.undoChange(listed, listed.lines[0])).ok);
  assert.deepEqual(payees(await d.data()), []);
});

// ---------------------------------------------------------------- leaving

test('Open another register from Drive takes the file as the target; a new register keeps the setting', async () => {
  const d = await saved();
  const other = await saved({ fileId: 'file-2', drive: d.drive });
  const id = (await other.target()).drive;
  const refusal = refused(await d.saving.driveOpen({ id, name: 'other.json' }), 'different-file');
  const plan = await d.saving.leaving();
  const second = await plan.anotherFrom(refusal.offerAnother);
  assert.equal(second.stage, 'another');
  assert.equal((await second.another.confirm()).ok, true);
  assert.equal((await d.data()).fileId, 'file-2');
  assert.equal((await d.target()).drive, id);
  assert.deepEqual(structuredClone(await d.target()), await d.target());
  const fresh = await d.saving.leaving();
  assert.equal((await fresh.startNew()).ok, true);
  assert.equal((await d.status()).destination, 'drive');
  assert.equal(await d.target(), null);
});

test('removing the data forgets the sign-in', async () => {
  const d = await saved();
  assert.equal(d.client.signedIn(), true);
  assert.equal((await (await d.saving.leaving()).remove()).ok, true);
  assert.equal(d.client.signedIn(), false);
});

function done2(result) {
  assert.equal(result.ok, true, `${result.code} ${result.message}`);
  return result;
}

test('with Quick Save set to Drive and no file there, a downloaded copy does not turn the button blue', async () => {
  const d = await started();
  await d.saving.quickSave();
  const { download } = await d.status();
  assert.ok((await d.saving.confirmDownload(download.id)).ok);
  assert.equal((await d.status()).colour, 'blue');
  assert.ok((await d.saving.setGoes('drive')).ok);
  assert.equal((await d.status()).colour, 'yellow');
});

test('a refusal by Drive while making a file says none was made', async () => {
  const d = await started();
  d.drive.before = call => (call.method === 'POST'
    ? { status: 403, body: '{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}' } : null);
  const result = refused(await d.saving.driveSaveAs(), 'not-written');
  assert.match(result.message, /full.*No file was made/);
});

test('if Google’s script does not give its sign-in, it says Google could not be reached', async () => {
  const client = createDrive({ clientId: 'c' }, { loadScript: async () => {}, google: () => undefined });
  await assert.rejects(client.connect(), { kind: 'offline' });
});

// A Drive target whose other save was written over, at the review that merges it.
async function writtenOver() {
  const d = await saved();
  d.drive.ignoreMatch = true;
  await add(d, 'Here');
  let once = true;
  d.drive.before = call => {
    if (call.method === 'PUT' && once) {
      once = false;
      d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
    }
    return null;
  };
  d.asked = review(await d.saving.quickSave());
  return d;
}

test('undoing the merge of a written-over version does not lose it: it is offered again', async () => {
  const d = await writtenOver();
  done(await d.asked.confirm());
  const { undo } = await d.status();
  const undone = await d.saving.undoLast(undo.at);
  assert.equal(undone.ok, true);
  assert.equal(undone.version, true);
  assert.deepEqual(payees(await d.data()), ['Here']);
  const again = review(await d.saving.quickSave());
  assert.equal(again.source, 'drive-version');
  done(await again.confirm());
  done(await d.saving.quickSave());
  assert.deepEqual(inDrive(d), ['Here', 'There']);
  assert.equal((await d.target()).lost, undefined);
});

test('a conflict in a written-over version answered "keep this device’s" is not asked again', async () => {
  const spec = S.manifest.collections.entries;
  const at = now();
  const change = (data, memo) => {
    data.entries = data.entries.map(e => editRecord(e, { memo }, spec, at));
  };
  const d = await saved();
  await add(d, 'Shop');
  done(await d.saving.quickSave());
  // Both change the memo at the same moment; theirs lands between our check and our write.
  const { data: theirs } = parse(d.drive.text(d.file.id), S.manifest);
  change(theirs, 'theirs');
  await d.store.change(data => { change(data, 'mine'); return data; });
  d.drive.ignoreMatch = true;
  let once = true;
  d.drive.before = call => {
    if (call.method === 'PUT' && once) {
      once = false;
      d.drive.write(d.file.id, serialize(theirs));
    }
    return null;
  };
  const asked = review(await d.saving.quickSave());
  assert.equal(asked.conflicts.length, 1);
  done(await asked.choose({ [asked.conflicts[0].key]: 'base' }).review.confirm());
  done(await d.saving.quickSave());
  assert.equal((await d.target()).lost, undefined);
  assert.equal((await d.status()).colour, 'blue');
});

test('opening the file again does not turn the button blue while a version waits to be merged', async () => {
  const d = await writtenOver();
  d.asked.cancel();
  const opened = await d.saving.driveOpen({ id: d.file.id, name: 'x' });
  done(await review(opened).confirm());
  assert.equal((await d.target()).lost.length, 1);
  assert.equal((await d.status()).colour, 'yellow');
});

test('a save that can no longer be checked is said before anything else is written', async () => {
  const d = await saved();
  await add(d, 'Here');
  d.drive.after = () => ({ status: 0, body: '' });
  refused(await d.saving.quickSave(), 'not-verified');
  d.drive.after = () => null;
  const base = (await d.target()).after;
  const file = d.drive.files.get(d.file.id);
  file.revisions = file.revisions.filter(r => r.id !== base);
  d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
  const result = refused(await d.saving.quickSave(), 'unchecked');
  assert.match(result.message, /can no longer be checked.*Try again/);
  assert.equal(review(await d.saving.quickSave()).source, 'quick-save');
});

// ---------------------------------------------------------------- what Drive still holds (review findings 2, 5, 6)

const notes = async d => (await d.files()).known.flatMap(one => one.lost ?? []);
const revisionList = call => /\/revisions\?/.test(call.url);
const failure = { status: 500, body: '{}' };

test('an earlier unchecked write is still checked when a later one is written over', async () => {
  const d = await saved();
  d.drive.ignoreMatch = true;
  let puts = 0;
  let lists = 0;
  d.drive.before = call => {
    if (call.method === 'PUT') {
      puts += 1;
      d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, `There${puts}`));
    }
    if (!revisionList(call)) return null;
    lists += 1;
    // The check after the first save, and the one before the second.
    return lists <= 2 ? failure : null;
  };
  await add(d, 'Here');
  assert.equal(done(await d.saving.quickSave()).unchecked, true);
  const base = (await d.target()).after;
  await add(d, 'Again');
  const second = review(await d.saving.quickSave());
  assert.equal((await d.target()).after, base, 'still to be checked');
  d.drive.before = () => null;
  done(await second.confirm());
  const third = review(await d.saving.quickSave());
  assert.equal(third.source, 'drive-version');
  done(await third.confirm());
  done(await d.saving.quickSave());
  assert.deepEqual(inDrive(d), ['Again', 'Here', 'There1', 'There2']);
  assert.equal((await d.target()).after, undefined);
  assert.deepEqual(await notes(d), []);
});

test('Save a copy to Drive tried again after a lost answer makes one copy', async () => {
  const d = await saved();
  d.drive.after = call => (call.method === 'POST' ? { status: 0, body: '' } : null);
  refused(await d.saving.driveSaveCopy());
  d.drive.after = () => null;
  const result = done(await d.saving.driveSaveCopy());
  assert.equal(d.drive.files.size, 2);
  assert.equal(result.secondFile, false);
  // The next copy is a new one.
  done(await d.saving.driveSaveCopy());
  assert.equal(d.drive.files.size, 3);
});

test('a copy retried after the data changed says an older one was also made', async () => {
  const d = await saved();
  d.drive.after = call => (call.method === 'POST' ? { status: 0, body: '' } : null);
  refused(await d.saving.driveSaveCopy());
  d.drive.after = () => null;
  await add(d, 'Later');
  const result = done(await d.saving.driveSaveCopy());
  assert.equal(result.secondFile, true);
  assert.equal(d.drive.files.size, 3);
});

test('Save as to Drive offers a written-over version first, and makes no file until it is merged', async () => {
  const d = await writtenOver();
  d.asked.cancel();
  const offered = review(await d.saving.driveSaveAs());
  assert.equal(offered.source, 'drive-version');
  assert.equal(d.drive.files.size, 1);
  done(await offered.confirm());
  done(await d.saving.driveSaveAs());
  const made = [...d.drive.files.keys()].at(-1);
  assert.equal(d.drive.files.size, 2);
  assert.deepEqual(payees(parse(d.drive.text(made), S.manifest).data), ['Here', 'There']);
  assert.deepEqual(await notes(d), []);
  assert.equal((await d.status()).colour, 'blue');
});

test('a written-over version keeps the button yellow wherever Quick Save goes, and can be merged from there', async () => {
  const d = await writtenOver();
  d.asked.cancel();
  assert.ok((await d.saving.setGoes('device')).ok);
  const download = done2(await d.saving.quickSave()).download;
  assert.ok((await d.saving.confirmDownload(download.id)).ok);
  const status = await d.status();
  assert.equal(status.colour, 'yellow');
  assert.equal(status.waiting.length, 1);
  assert.equal(unsavedText(status), 'A written-over save is waiting');
  done(await review(await d.saving.mergeWaiting()).confirm());
  assert.deepEqual(payees(await d.data()), ['Here', 'There']);
  // While Undo could take the merge out again, it stays listed.
  assert.equal(done(await d.saving.mergeWaiting()).kept, true);
  const { undo } = await d.status();
  const undone = await d.saving.undoLast(undo.at);
  assert.equal(undone.version, true);
  done(await review(await d.saving.mergeWaiting()).confirm());
  await add(d, 'After');
  assert.equal(done(await d.saving.mergeWaiting()).kept, false);
  assert.deepEqual(await notes(d), []);
});

test('a merged version stays listed until a write of it is verified', async () => {
  const d = await writtenOver();
  done(await d.asked.confirm());
  d.drive.before = call => (call.method === 'PUT' ? failure : null);
  refused(await d.saving.quickSave());
  assert.equal((await notes(d)).length, 1);
  d.drive.before = () => null;
  done(await d.saving.quickSave());
  assert.deepEqual(await notes(d), []);
});

test('an unchecked write to a file no longer used is checked at the next Save as to Drive', async () => {
  const d = await saved();
  d.drive.ignoreMatch = true;
  await add(d, 'Here');
  let once = true;
  d.drive.before = call => {
    if (call.method === 'PUT' && once) {
      once = false;
      d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
    }
    return revisionList(call) ? failure : null;
  };
  done(await d.saving.quickSave());
  d.drive.before = () => null;
  const offered = review(await d.saving.driveSaveAs());
  assert.equal(offered.source, 'drive-version');
  assert.equal(d.drive.files.size, 1);
});

test('leaving and Replace all data name a waiting version before it is forgotten', async () => {
  const d = await writtenOver();
  d.asked.cancel();
  const plan = await d.saving.leaving();
  for (const kind of ['new', 'another', 'remove']) {
    assert.match(leaveLines(plan, kind).join(' '), /written over.*forget.*Manage versions/i);
  }
  const other = await saved({ fileId: 'file-2', drive: d.drive });
  const id = (await other.target()).drive;
  const second = await plan.anotherFrom(refused(await d.saving.driveOpen({ id, name: 'o' }), 'different-file').offerAnother);
  assert.match(anotherLines(second.another, second.another.now).join(' '), /written over.*forget/i);
  const text = serialize(await d.data());
  const replacing = await d.saving.replacementFrom({ name: 'old.json', text: withEntry(text, d.account, 'Old') });
  assert.equal(replacing.stage, 'replace');
  assert.match(replaceIntro(replacing.replace).join(' '), /written over.*forget.*Manage versions/i);
});

test('a version found to be waiting after the question was asked stops the leaving', async () => {
  const d = await saved();
  d.drive.ignoreMatch = true;
  await add(d, 'Here');
  const early = await d.saving.leaving();
  let once = true;
  d.drive.before = call => {
    if (call.method === 'PUT' && once) {
      once = false;
      d.drive.write(d.file.id, withEntry(d.drive.text(d.file.id), d.account, 'There'));
    }
    return null;
  };
  review(await d.saving.quickSave());
  refused(await early.startNew(), 'stale');
  refused(await early.remove(), 'stale');
  assert.equal((await notes(d)).length, 1);
});

test('merging says so when the written-over version cannot be read, and keeps it listed', async () => {
  const d = await writtenOver();
  d.asked.cancel();
  d.drive.before = call => (/\/revisions\/[^?]+\?alt=media|\/revisions\/[^/?]+$/.test(call.url) && call.method === 'GET'
    ? failure : null);
  refused(await d.saving.mergeWaiting(), 'drive');
  assert.equal((await notes(d)).length, 1);
  d.drive.before = () => null;
  assert.equal(review(await d.saving.mergeWaiting()).source, 'drive-version');
});
