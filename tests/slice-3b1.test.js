// Open, Quick Save, Save as, Save a copy, downloads and the button, with fake files, locks and pickers.
// Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serialize, serializeCopy } from '../app/kit/envelopes.js';
import { deleteRecord, editRecord } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { datedName } from '../app/js/files.js';
import { openSaving } from '../app/js/saving.js';
import { reviewIntro, reviewSections } from '../app/js/savewording.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

// ---------------------------------------------------------------- fakes

// A file whose contents change only on close(). `disk.hooks` can fail or interfere at each step.
function fakeFile(name, text = '') {
  const disk = { name, text, hooks: {}, log: [], permission: 'granted' };
  const step = async (what, ...args) => {
    disk.log.push(what);
    await disk.hooks[what]?.(disk, ...args);
  };
  disk.handle = () => ({
    name,
    disk,
    async requestPermission() {
      disk.log.push('permission');
      return disk.permission;
    },
    async isSameEntry(other) {
      return other?.disk === disk;
    },
    async getFile() {
      await step('read');
      const held = disk.text;
      return { name, text: async () => held };
    },
    async createWritable() {
      await step('createWritable');
      let buffer = '';
      let aborted = false;
      return {
        async write(part) {
          await step('write');
          buffer += part;
        },
        async close() {
          await step('close');
          assert.ok(!aborted);
          disk.text = buffer;
          await step('closed');
        },
        async abort() {
          aborted = true;
          disk.log.push('abort');
        },
      };
    },
  });
  return disk;
}

// Web Locks that really exclude.
function fakeLocks() {
  const chains = new Map();
  const locks = {
    held: 0,
    request(name, work) {
      const done = (chains.get(name) ?? Promise.resolve()).then(async () => {
        locks.held += 1;
        assert.equal(locks.held, 1);
        try {
          return await work();
        } finally {
          locks.held -= 1;
        }
      });
      chains.set(name, done.catch(() => {}));
      return done;
    },
  };
  return locks;
}

const abortError = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });

// One device: a backend, and tabs on it that share locks.
function device({ pickers = true } = {}) {
  const inner = memoryBackend();
  const control = { failKey: null };
  const backend = {
    ...inner,
    async transact(keys, work) {
      return inner.transact(keys, read => {
        const done = work(read);
        const names = Object.keys(done.writes ?? {});
        if (control.failKey && names.some(n => control.failKey(n, done.writes[n]))) throw new Error('disk full');
        return done;
      });
    },
  };
  const locks = fakeLocks();
  const tab = () => {
    const store = openStore({ manifest: S.manifest, backend, now });
    const env = {};
    const downloads = [];
    let choose = null;
    if (pickers) {
      const pick = () => {
        env.calls.push('picker');
        if (!choose) return Promise.reject(abortError());
        return Promise.resolve(choose.handle());
      };
      env.showOpenFilePicker = () => pick().then(h => [h]);
      env.showSaveFilePicker = options => {
        env.suggested = options.suggestedName;
        return pick();
      };
    }
    env.calls = [];
    const saving = openSaving({
      store, env, locks, folder: '/t/', now, download: (text, name) => downloads.push({ text, name }),
    });
    const t = {
      store, saving, env, downloads,
      choose: disk => { choose = disk; },
      async ok(command, input) {
        const result = await R.run(store, command, input, now());
        assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
        return result;
      },
      data: async () => (await store.load()).data,
      text: async () => (await store.exportText()).text,
      status: () => saving.status(),
      async open(disk) {
        choose = disk;
        return saving.open();
      },
      async saveAs(disk) {
        choose = disk;
        return saving.saveAs();
      },
    };
    return t;
  };
  return { tab, control, backend: inner, locks };
}

const opening = { type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' };

// A register on a new device, with one account.
async function started(options, fileId = 'file-1') {
  const d = device(options);
  const t = d.tab();
  assert.ok((await t.store.create(S.createRegister({ fileId }))).ok);
  const account = (await t.ok(R.addAccount, { ...opening, name: 'Example Checking' })).id;
  return { d, t, account };
}

const add = (t, accountId, payee, amountCents = -1000) => t.ok(R.addEntry,
  { accountId, date: '2026-02-01', payee, amountCents });

// The register saved to a new file, which Quick Save then uses.
async function saved(options) {
  const s = await started(options);
  const file = fakeFile('register.json');
  const result = await s.t.saveAs(file);
  assert.equal(result.stage, 'done', result.message);
  return { ...s, file };
}

// The data of a text, changed as another device would.
function edited(text, edit) {
  const { data } = parse(text, S.manifest);
  edit(data);
  return serialize(data);
}
const entry = (accountId, payee, id, amountCents = -500) => S.makeEntry(
  { accountId, date: '2026-02-02', payee, amountCents }, now(), id);
const payees = data => data.entries.filter(e => e.deletedAt === undefined).map(e => e.payee).sort();
const fileData = file => parse(file.text, S.manifest).data;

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

// ---------------------------------------------------------------- status and memory

test('a new register is yellow; Save as makes it blue, sets the target and names the old one', async () => {
  const { t, account } = await started();
  let status = await t.status();
  assert.deepEqual([status.colour, status.unsaved, status.target], ['yellow', 1, null]);
  const file = fakeFile('a.json');
  const first = done(await t.saveAs(file));
  assert.equal(first.oldName, null);
  assert.equal(first.target.name, 'a.json');
  assert.match(t.env.suggested, /^finance-register-\d{4}-\d\d-\d\d-\d{6}\.json$/);
  assert.equal(file.text, await t.text());
  status = await t.status();
  assert.deepEqual([status.colour, status.unsaved, status.target.name], ['blue', 0, 'a.json']);
  await add(t, account, 'Example Shop');
  status = await t.status();
  assert.deepEqual([status.colour, status.unsaved, status.differences.onlyHere], ['yellow', 1, 1]);
  const second = done(await t.saveAs(fakeFile('b.json')));
  assert.equal(second.oldName, 'a.json');
  assert.equal(parse(file.text, S.manifest).data.entries.length, 0, 'the old file is left as it is');
});

// A text as written before covers were recorded.
const beforeCovers = text => {
  const data = JSON.parse(text);
  delete data.budgetCovers;
  return JSON.stringify(data);
};

test('Quick Save onto a file from before covers asks nothing and writes the list', async () => {
  const first = await saved();
  // As the earlier version wrote it, opened here for the first time.
  const file = fakeFile('register.json', beforeCovers(first.file.text));
  const t = device().tab();
  done(await review(await t.open(file)).confirm());
  await add(t, first.account, 'One');
  done(await t.saving.quickSave());
  assert.deepEqual(JSON.parse(file.text).budgetCovers, []);
  assert.deepEqual(payees(fileData(file)), ['One']);
});

test('opening a file from before covers does not say a list was missing', async () => {
  const { t, account, file } = await saved();
  const other = fakeFile('other.json', beforeCovers(edited(file.text, data => {
    data.entries.push(entry(account, 'Elsewhere', 'e-else'));
  })));
  const shown = review(await t.open(other));
  assert.equal(shown.added.length, 1);
  assert.doesNotMatch(JSON.stringify(reviewSections(shown)), /had no list of/);
});

test('the outline shows after 20 changes or 15 minutes', async () => {
  const { t, account } = await saved();
  await add(t, account, 'One');
  assert.equal((await t.status()).outline, false);
  clock += 15 * 60 * 1000;
  assert.equal((await t.status()).outline, true);
  done(await t.saving.quickSave());
  assert.equal((await t.status()).outline, false);
  for (let i = 0; i < 20; i += 1) await add(t, account, `Shop ${i}`);
  assert.equal((await t.status()).outline, true);
});

test('the button is green while a save writes', async () => {
  const { t, account, file } = await saved();
  await add(t, account, 'One');
  let seen;
  file.hooks.write = async () => { seen = await t.status(); };
  done(await t.saving.quickSave());
  assert.equal(seen.colour, 'green');
  assert.equal(seen.writing, true);
});

test('the target survives a reload, and a target of another register is not used', async () => {
  const { d, file } = await saved();
  const again = d.tab();
  assert.equal((await again.saving.start()).ok, true);
  assert.equal((await again.status()).target.name, 'register.json');
  done(await again.saving.quickSave());
  assert.equal(file.text, await again.text());
});

test('cancelling a picker changes nothing', async () => {
  const { t } = await saved();
  const before = await t.text();
  t.choose(null);
  assert.equal((await t.saving.open()).code, 'cancelled');
  assert.equal((await t.saving.saveAs()).code, 'cancelled');
  assert.equal(await t.text(), before);
  assert.equal((await t.status()).target.name, 'register.json');
});

// ---------------------------------------------------------------- Quick Save

test('permission is asked before any read, lock or merge', async () => {
  const { d, t, file } = await saved();
  const order = [];
  file.hooks.read = () => order.push(`read, locked ${d.locks.held}`);
  const target = file.log.length;
  const running = t.saving.quickSave();
  assert.deepEqual(file.log.slice(target), ['permission'], 'asked in the click itself');
  done(await running);
  assert.ok(order.length && order.every(line => line === 'read, locked 1'));
});

test('without permission, or without a target, nothing happens', async () => {
  const { t, file } = await saved();
  const before = file.text;
  file.permission = 'denied';
  assert.equal((await t.saving.quickSave()).code, 'no-permission');
  assert.equal(file.text, before);
  const other = await started();
  assert.equal((await other.t.saving.quickSave()).code, 'no-target');
});

test('local changes over an unchanged file are written with no question', async () => {
  const { t, account, file } = await saved();
  await add(t, account, 'Example Shop');
  const result = done(await t.saving.quickSave());
  assert.equal(result.saved.name, 'register.json');
  assert.equal(file.text, await t.text());
  assert.equal((await t.status()).colour, 'blue');
});

test('changes in the file are reviewed, the lock is free meanwhile, and cancel records nothing', async () => {
  const { d, t, account, file } = await saved();
  await add(t, account, 'Here');
  file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
  const fileBefore = file.text;
  const dataBefore = await t.text();
  const dump = () => JSON.stringify(d.backend.dump(), (k, v) => (k === 'handle' ? undefined : v));
  await t.status();
  const stored = dump();
  const asked = review(await t.saving.quickSave());
  assert.deepEqual(asked.added.map(a => a.id), ['e-there']);
  assert.equal(d.locks.held, 0);
  assert.equal(asked.cancel().code, 'cancelled');
  assert.equal(file.text, fileBefore);
  assert.equal(await t.text(), dataBefore);
  assert.equal(dump(), stored);

  const result = done(await review(await t.saving.quickSave()).confirm());
  assert.equal(result.dataChanged, true);
  assert.deepEqual(payees(await t.data()), ['Here', 'There']);
  assert.deepEqual(payees(fileData(file)), ['Here', 'There']);
  assert.equal((await t.status()).colour, 'blue');
});

test('text that differs from the last synced text is reviewed even with nothing listed', async () => {
  const { t, file } = await saved();
  file.text = `${file.text}\n`;
  const asked = review(await t.saving.quickSave());
  assert.deepEqual([asked.added, asked.changed, asked.removed, asked.restored, asked.conflicts], [[], [], [], [], []]);
  done(await asked.confirm());
});

test('after an undone merge the same changes are offered again, not written and not called deletions', async () => {
  const { t, account, file } = await saved();
  file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
  done(await review(await t.saving.quickSave()).confirm());
  // The write made file and data alike; a later change elsewhere is merged by Open and then undone.
  file.text = edited(file.text, data => data.entries.push(entry(account, 'Later', 'e-later')));
  done(await review(await t.open(file)).confirm());
  assert.equal((await t.store.undo()).ok, true);
  const status = await t.status();
  assert.deepEqual(status.differences, { changed: 0, onlyHere: 0, onlyThere: 1 });
  const before = file.text;
  const asked = review(await t.saving.quickSave());
  assert.deepEqual(asked.added.map(a => a.id), ['e-later']);
  assert.deepEqual(asked.removed, []);
  assert.equal(file.text, before);
});

test('undo of a merge, then another device\'s later edit, merges without loss', async () => {
  const { t, account, file } = await saved();
  const { id } = await add(t, account, 'Original');
  done(await t.saving.quickSave());
  const spec = S.manifest.collections.entries;
  const change = (text, changes) => edited(text, data => {
    data.entries = data.entries.map(e => (e.id === id ? editRecord(e, changes, spec, now()) : e));
  });
  file.text = change(file.text, { memo: 'first' });
  done(await review(await t.saving.quickSave()).confirm());
  file.text = change(file.text, { memo: 'second' });
  done(await review(await t.open(file)).confirm());
  assert.equal((await t.store.undo()).ok, true);
  file.text = change(file.text, { memo: 'third' });
  done(await review(await t.saving.quickSave()).confirm());
  assert.equal((await t.data()).entries[0].memo, 'third');
  assert.equal(fileData(file).entries[0].memo, 'third');
});

test('a target that cannot be written is left as it is', async () => {
  const { t, account, file } = await saved();
  await add(t, account, 'Here');
  const good = file.text;
  const cases = {
    'empty-file': '',
    malformed: 'not json',
    'different-file': serialize(S.createRegister({ fileId: 'someone-else' })),
    'newer-version': good.replace('"schemaVersion": 1', '"schemaVersion": 2'),
    'is-copy': serializeCopy(parse(good, S.manifest).data),
  };
  for (const [code, text] of Object.entries(cases)) {
    file.text = text;
    const result = await t.saving.quickSave();
    assert.equal(result.code, code, result.message);
    assert.equal(file.text, text);
    assert.equal((await t.status()).colour, 'yellow');
  }
  file.text = good;
  file.hooks.read = () => { throw new Error('gone'); };
  assert.equal((await t.saving.quickSave()).code, 'unreadable');
  assert.equal(file.text, good);
});

test('data removed or damaged by another tab is said, and the file is left alone', async () => {
  const { d, t, file } = await saved();
  const before = file.text;
  await d.backend.transact([], () => ({ writes: { data: 'garbled' } }));
  assert.equal((await t.saving.quickSave()).code, 'read-only');
  assert.equal((await t.status()).state, 'readonly');
  await d.backend.transact([], () => ({ writes: { data: undefined } }));
  const two = d.tab();
  await two.saving.start();
  assert.equal((await t.saving.quickSave()).code, 'empty');
  assert.equal((await t.status()).state, 'empty');
  assert.equal(file.text, before);
});

test('a blank register never takes over another register\'s file, and the refusal names both', async () => {
  const d = device();
  const t = d.tab();
  await t.store.create(S.createRegister({ fileId: 'blank' }));
  const file = fakeFile('mine.json');
  done(await t.saveAs(file));
  const other = await started({}, 'other');
  file.text = await other.t.text();
  const result = await t.saving.quickSave();
  assert.equal(result.code, 'different-file');
  assert.deepEqual([result.current.fileId, result.other.fileId], ['blank', 'other']);
  assert.deepEqual([result.other.name, result.other.accounts], ['mine.json', ['Example Checking']]);
});

// A save with a local change waiting, broken at one step.
const steps = {
  'reading the file': ({ file }) => { file.hooks.read = () => { throw new Error('gone'); }; },
  'applying the merge': ({ d }) => { d.control.failKey = key => key === 'data'; },
  'recording what was read': ({ d }) => { d.control.failKey = key => key.startsWith('lastSaved:'); },
  'marking the write': ({ d }) => { d.control.failKey = key => key === 'device:files'; },
  'createWritable': ({ file }) => { file.hooks.createWritable = () => { throw new Error('no'); }; },
  write: ({ file }) => { file.hooks.write = () => { throw new Error('no'); }; },
  'reading just before close': ({ file }) => {
    file.hooks.write = () => { file.hooks.read = () => { throw new Error('gone'); }; };
  },
  close: ({ file }) => { file.hooks.close = () => { throw new Error('no'); }; },
  'reading back': ({ file }) => {
    file.hooks.closed = () => { file.hooks.read = () => { throw new Error('gone'); }; };
  },
  'what is read back': ({ file }) => { file.hooks.closed = () => { file.text = `${file.text} `; }; },
  'recording what was written': ({ d, file }) => {
    file.hooks.closed = () => { d.control.failKey = key => key.startsWith('lastSaved:'); };
  },
  'clearing the mark': ({ d, file }) => {
    file.hooks.closed = () => { d.control.failKey = key => key === 'device:files'; };
  },
};
for (const [step, breakIt] of Object.entries(steps)) {
  test(`a failure at ${step} loses nothing, stays yellow, and a retry finishes`, async () => {
    const s = await saved();
    const { d, t, account, file } = s;
    // Something from the file too, so that the merge has a write of its own.
    file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
    await add(t, account, 'Here');
    const asked = review(await t.saving.quickSave());
    const oldFile = file.text;
    const dataBefore = await t.text();
    breakIt(s);
    const result = await asked.confirm();
    assert.equal(result.ok, false, 'it says it failed');
    if (await t.text() !== dataBefore) assert.equal(result.dataChanged, true, 'the screens must read the data again');
    file.hooks = {};
    d.control.failKey = null;
    const data = await t.data();
    assert.ok(payees(data).includes('Here'));
    const whole = parse(file.text, S.manifest);
    assert.ok(whole.ok);
    assert.ok(file.text === oldFile || payees(whole.data).join() === 'Here,There' || file.text === `${await t.text()} `);
    assert.ok(payees(whole.data).includes('There'));
    assert.equal((await t.status()).colour, 'yellow');
    let retry = await t.saving.quickSave();
    if (retry.stage === 'review') retry = await retry.review.confirm();
    done(retry);
    assert.deepEqual(payees(await t.data()), ['Here', 'There']);
    assert.deepEqual(payees(fileData(file)), ['Here', 'There']);
    assert.equal((await t.status()).colour, 'blue');
  });
}

test('a file that changes just before close is not written over, and is reviewed again', async () => {
  const { t, account, file } = await saved();
  await add(t, account, 'Here');
  const outside = edited(file.text, data => data.entries.push(entry(account, 'Sync program', 'e-sync')));
  file.hooks.write = () => {
    delete file.hooks.write;
    file.text = outside;
  };
  const result = await t.saving.quickSave();
  assert.equal(result.changed, true);
  assert.equal(file.text, outside);
  assert.ok(file.log.includes('abort'));
  assert.equal((await t.status()).colour, 'yellow');
  done(await review(result).confirm());
  assert.deepEqual(payees(fileData(file)), ['Here', 'Sync program']);
});

test('a file that changes while the review waits is reviewed again', async () => {
  const { t, account, file } = await saved();
  file.text = edited(file.text, data => data.entries.push(entry(account, 'One', 'e-1')));
  const asked = review(await t.saving.quickSave());
  file.text = edited(file.text, data => data.entries.push(entry(account, 'Two', 'e-2')));
  const again = await asked.confirm();
  assert.equal(again.changed, true);
  assert.deepEqual(payees(await t.data()), []);
  assert.deepEqual(review(again).added.map(a => a.id), ['e-1', 'e-2']);
});

test('an entry written while the review waits is kept', async () => {
  const { d, t, account, file } = await saved();
  file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
  const asked = review(await t.saving.quickSave());
  await add(d.tab(), account, 'Second tab');
  let result = await asked.confirm();
  if (result.stage === 'review') result = await result.review.confirm();
  done(result);
  assert.deepEqual(payees(await t.data()), ['Second tab', 'There']);
  assert.deepEqual(payees(fileData(file)), ['Second tab', 'There']);
});

test('two tabs: saves take turns, and a target switched elsewhere is not switched back', async () => {
  const { d, t, account, file } = await saved();
  const two = d.tab();
  await two.saving.start();
  await add(t, account, 'Here');
  const [a, b] = await Promise.all([t.saving.quickSave(), two.saving.quickSave()]);
  done(a);
  done(b);
  // A review is open in one tab while the other does Save as.
  file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
  const asked = review(await t.saving.quickSave());
  const next = fakeFile('next.json');
  done(await two.saveAs(next));
  const before = file.text;
  const result = await asked.confirm();
  assert.equal(result.code, 'target-changed');
  assert.match(result.message, /next\.json/);
  assert.equal(file.text, before);
  assert.equal((await t.status()).target.name, 'next.json');
});

test('a tab that has not heard of the switch refuses once, then uses the new file', async () => {
  const { d, t, file } = await saved();
  const two = d.tab();
  await two.saving.start();
  const next = fakeFile('next.json');
  done(await t.saveAs(next));
  const before = file.text;
  assert.equal((await two.saving.quickSave()).code, 'target-changed');
  done(await two.saving.quickSave());
  assert.equal(file.text, before);
});

test('a re-import is added on the way, and is listed beforehand as ending undo', async () => {
  const { t, account, file } = await saved();
  const { id } = await add(t, account, 'Imported');
  done(await t.saving.quickSave());
  const gone = (await t.text());
  await t.ok(R.deleteEntry, { id });
  done(await t.saving.quickSave());
  // The other device imports the bank's row for it, after the deletion.
  file.text = edited(gone, data => {
    data.entries = data.entries.map(e => S.attachBankId(e, { fitid: 'F1', cents: -1000, accountId: account }, now()));
  });
  const asked = review(await t.saving.quickSave());
  assert.equal(asked.checks.reimports.length, 1);
  assert.equal(asked.endsUndo, true);
  const result = done(await asked.confirm());
  assert.equal(result.reimported.length, 1);
  assert.equal(result.endedUndo, true);
  assert.equal(fileData(file).entries.filter(e => e.reimportedFrom === id).length, 1);
});

// ---------------------------------------------------------------- Save as and Save a copy

test('Save as never writes a file that holds something', async () => {
  const { t } = await saved();
  const full = fakeFile('full.json', 'precious');
  assert.equal((await t.saveAs(full)).code, 'not-empty');
  assert.equal(full.text, 'precious');
  assert.equal((await t.status()).target.name, 'register.json');
});

test('a failed Save as leaves the target and the old file', async () => {
  const { d, t, account, file } = await saved();
  await add(t, account, 'Here');
  const before = file.text;
  for (const breakIt of [
    disk => { disk.hooks.close = () => { throw new Error('no'); }; },
    disk => { disk.hooks.closed = () => { disk.text = 'garbled'; }; },
    () => { d.control.failKey = key => key.startsWith('lastSaved:'); },
    () => { d.control.failKey = key => key === 'device:files'; },
  ]) {
    const next = fakeFile('next.json');
    breakIt(next);
    assert.equal((await t.saveAs(next)).ok, false);
    d.control.failKey = null;
    assert.equal(file.text, before);
    const status = await t.status();
    assert.deepEqual([status.target.name, status.colour], ['register.json', 'yellow']);
  }
});

test('an Open that fails after the merge says the data changed', async () => {
  const { d, t, account } = await started();
  const file = fakeFile('a.json', edited(await t.text(), data => data.entries.push(entry(account, 'There', 'e-there'))));
  const asked = review(await t.open(file));
  d.control.failKey = key => key.startsWith('lastSaved:');
  const result = await asked.confirm();
  assert.deepEqual([result.ok, result.dataChanged], [false, true]);
  assert.deepEqual(payees(await t.data()), ['There']);
});

test('the button still says yellow when its clock cannot be stored', async () => {
  const { d, t, account } = await saved();
  await add(t, account, 'Here');
  d.control.failKey = key => key === 'device:dirtySince';
  assert.equal((await t.status()).colour, 'yellow');
  clock += 15 * 60 * 1000;
  assert.equal((await t.status()).outline, true);
});

test('Save as onto the current file, emptied by the picker, is yellow if the write fails', async () => {
  const { t, file } = await saved();
  file.text = '';
  file.hooks.createWritable = () => { throw new Error('no'); };
  assert.equal((await t.saveAs(file)).ok, false);
  assert.equal((await t.status()).colour, 'yellow');
  file.hooks = {};
  assert.equal(done(await t.saveAs(file)).reusedKnown, true);
  assert.equal((await t.status()).colour, 'blue');
});

test('Save a copy downloads a marked copy and changes nothing', async () => {
  const { d, t, account, file } = await saved();
  await add(t, account, 'Here');
  await t.status();
  const stored = () => JSON.stringify(d.backend.dump(), (k, v) => (k === 'handle' ? undefined : v));
  const before = stored();
  const result = await t.saving.saveCopy();
  assert.equal(result.stage, 'downloaded');
  assert.match(result.name, /^finance-register-copy-/);
  assert.ok(parse(t.downloads[0].text, S.manifest).copy);
  assert.equal(stored(), before);
  assert.notEqual(file.text, await t.text());
  assert.equal((await t.status()).download, null);
});

test('a dated name uses local time to the second', () => {
  assert.equal(datedName(new Date(2026, 0, 2, 3, 4, 5), 'copy-'), 'finance-register-copy-2026-01-02-030405.json');
});

// ---------------------------------------------------------------- no pickers

test('a download stays yellow until "Got it", which is for that download only', async () => {
  const { t, account } = await started({ pickers: false });
  const first = await t.saving.quickSave();
  assert.equal(first.stage, 'downloaded');
  assert.equal(t.downloads[0].text, await t.text());
  assert.equal(parse(t.downloads[0].text, S.manifest).copy, null);
  let status = await t.status();
  assert.deepEqual([status.pickers, status.colour, status.download.confirmed], [false, 'yellow', false]);
  const second = await t.saving.saveAs();
  assert.equal((await t.saving.confirmDownload(first.download.id)).code, 'another-download');
  assert.equal((await t.status()).colour, 'yellow');
  assert.equal((await t.saving.confirmDownload(second.download.id)).ok, true);
  status = await t.status();
  assert.deepEqual([status.colour, status.unsaved, status.download.confirmed], ['blue', 0, true]);
  await add(t, account, 'Here');
  await t.saving.quickSave();
  status = await t.status();
  assert.deepEqual([status.colour, status.unsaved], ['yellow', 1]);
});

test('a download that fails records nothing', async () => {
  const { d, t } = await started({ pickers: false });
  d.control.failKey = key => key === 'device:download';
  assert.equal((await t.saving.quickSave()).ok, false);
  assert.equal((await t.status()).download, null);
});

test('without pickers Open takes text, and sets no target and no baseline', async () => {
  const { d, t, account } = await started({ pickers: false });
  assert.equal((await t.saving.open()).code, 'no-pickers');
  const text = edited(await t.text(), data => data.entries.push(entry(account, 'There', 'e-there')));
  const asked = review(await t.saving.openText({ name: 'x.json', text }));
  const result = done(await asked.confirm());
  assert.deepEqual([result.target, result.offerSwitch], [null, null]);
  assert.ok(!Object.keys(d.backend.dump()).some(k => k.startsWith('lastSaved:')));
});

// ---------------------------------------------------------------- Open

test('Open sets the target only when there is none, else offers to switch', async () => {
  const { t, account } = await started();
  const a = fakeFile('a.json', await t.text());
  const first = done(await review(await t.open(a)).confirm());
  assert.equal(first.target.name, 'a.json');
  assert.equal(first.offerSwitch, null);
  const b = fakeFile('b.json', edited(a.text, data => data.entries.push(entry(account, 'B', 'e-b'))));
  const second = done(await review(await t.open(b)).confirm());
  assert.equal(second.target.name, 'a.json');
  assert.deepEqual([second.offerSwitch.name, second.offerSwitch.current], ['b.json', 'a.json']);
  assert.equal((await t.saving.useAsTarget(second.offerSwitch.id)).ok, true);
  assert.equal((await t.status()).target.name, 'b.json');
  done(await t.saving.quickSave());
});

test('a known file is matched by the file itself, and uses its own last synced text', async () => {
  const { t, account, file } = await saved();
  await add(t, account, 'Here');
  done(await t.saving.quickSave());
  const spec = S.manifest.collections.entries;
  file.text = edited(file.text, data => {
    data.entries = data.entries.map(e => editRecord(e, { amountCents: -2000 }, spec, now()));
  });
  const asked = review(await t.open(file));
  assert.equal(asked.checks.droppedAmounts.length, 0, 'an ordinary correction against its own last text');
  const stranger = fakeFile('register.json', file.text);
  const other = review(await t.open(stranger));
  assert.equal(other.checks.droppedAmounts.length, 1);
  assert.equal(other.checks.droppedAmounts[0].summary, true);
});

test('cancelling an Open changes nothing; a copy is merged but never a target', async () => {
  const { t, account } = await started();
  const { data } = parse(edited(await t.text(), d => d.entries.push(entry(account, 'B', 'e-b'))), S.manifest);
  const copy = fakeFile('copy.json', serializeCopy(data));
  const before = await t.text();
  const asked = review(await t.open(copy));
  assert.equal(asked.isCopy, true);
  asked.cancel();
  assert.equal(await t.text(), before);
  const result = done(await review(await t.open(copy)).confirm());
  assert.deepEqual([result.target, result.offerSwitch], [null, null]);
  assert.deepEqual(payees(await t.data()), ['B']);
});

test('Open adopts on an empty store, sets the target, and undo returns to nothing', async () => {
  const source = await started();
  const file = fakeFile('a.json', await source.t.text());
  const t = device().tab();
  const asked = review(await t.open(file));
  assert.equal(asked.kind, 'adopt');
  const result = done(await asked.confirm());
  assert.equal(result.target.name, 'a.json');
  assert.equal((await t.status()).colour, 'blue');
  assert.equal((await t.store.undo()).ok, true);
  assert.equal((await t.status()).state, 'empty');
});

test('Open refuses another register, a newer version and a damaged file', async () => {
  const { t } = await started();
  const other = await started({}, 'other');
  const result = await t.open(fakeFile('other.json', await other.t.text()));
  assert.equal(result.code, 'different-file');
  assert.deepEqual([result.current.fileId, result.other.fileId, result.other.name], ['file-1', 'other', 'other.json']);
  const newer = (await t.text()).replace('"schemaVersion": 1', '"schemaVersion": 2');
  assert.equal((await t.open(fakeFile('n.json', newer))).code, 'newer-version');
  assert.equal((await t.open(fakeFile('m.json', '{'))).code, 'malformed');
});

test('conflicts are chosen until none are left', async () => {
  const { t, account } = await started();
  const { id } = await add(t, account, 'Shop');
  const spec = S.manifest.collections.entries;
  const at = now();
  const change = (data, memo) => {
    data.entries = data.entries.map(e => editRecord(e, { memo }, spec, at));
  };
  const theirs = edited(await t.text(), data => change(data, 'theirs'));
  await t.store.change(data => { change(data, 'mine'); return data; });
  const asked = review(await t.saving.openText({ name: 'x.json', text: theirs }));
  assert.equal(asked.conflicts.length, 1);
  assert.equal(asked.canConfirm, false);
  assert.equal((await asked.confirm()).code, 'unresolved-conflicts');
  const chosen = asked.choose({ [asked.conflicts[0].key]: 'incoming' });
  assert.equal(chosen.review.canConfirm, true);
  done(await chosen.review.confirm());
  assert.equal((await t.data()).entries.find(e => e.id === id).memo, 'theirs');
});

test('a conflict choice on a Quick Save review is what gets written', async () => {
  const { t, account, file } = await saved();
  await add(t, account, 'Shop');
  done(await t.saving.quickSave());
  const spec = S.manifest.collections.entries;
  const at = now();
  const change = (data, memo) => {
    data.entries = data.entries.map(e => editRecord(e, { memo }, spec, at));
  };
  file.text = edited(file.text, data => change(data, 'theirs'));
  await t.store.change(data => { change(data, 'mine'); return data; });
  const asked = review(await t.saving.quickSave());
  done(await asked.choose({ [asked.conflicts[0].key]: 'incoming' }).review.confirm());
  assert.equal(fileData(file).entries[0].memo, 'theirs');
});

// ---------------------------------------------------------------- the checks, one each

// Two copies of one register; each is changed, then `theirs` is opened over `mine`.
async function compareCopies({ setup = async () => ({}), mine = () => {}, theirs = () => {} }) {
  const { t, account } = await started();
  const second = (await t.ok(R.addAccount, { ...opening, name: 'Example Savings', openingBalanceCents: 0 })).id;
  const made = await setup(t, { account, second });
  const ids = { account, second, ...made };
  const base = await t.text();
  const incoming = edited(base, data => theirs(data, ids));
  const changed = await t.store.change(data => { mine(data, ids); return data; });
  assert.equal(changed.ok, true, changed.message);
  return { t, ids, review: review(await t.saving.openText({ name: 'x.json', text: incoming })) };
}
const oneEntry = async (t, { account }) => ({ id: (await add(t, account, 'Shop')).id });
const spec = () => S.manifest.collections.entries;
// `theirs` is worked out before `mine`, so what must come after is timed ahead of the clock.
const hour = () => new Date(clock + 3600000);
const drop = (data, id, at = now()) => {
  data.entries = data.entries.map(e => (e.id === id ? deleteRecord(e, spec(), at) : e));
};
const convert = (data, { id, second }) => Object.assign(data,
  S.convertToTransfer(data, id, { otherAccountId: second }, now()).data);
const bank = (data, { id, account }, at = now()) => {
  data.entries = data.entries.map(e => (e.id === id
    ? S.attachBankId(e, { fitid: 'F1', cents: -1000, accountId: account }, at) : e));
};

test('check: money counted twice', async () => {
  const c = await compareCopies({
    setup: oneEntry,
    mine: (data, ids) => convert(data, ids),
    theirs: (data, { id }) => {
      data.entries = data.entries.map(e => editRecord(e, { memo: 'edited later' }, spec(), new Date(clock + 60000)));
      assert.ok(id);
    },
  });
  assert.deepEqual(c.review.checks.doubleCounted, [{ oldId: c.ids.id, newId: `conv:${c.ids.id}` }]);
});

test('check: one bank transaction on two records, and only when it is new', async () => {
  const both = (data, ids) => {
    const other = S.makeEntry({ accountId: ids.account, date: '2026-02-02', payee: 'Again', amountCents: -1000 }, now(), 'dup');
    data.entries.push(S.attachBankId(other, { fitid: 'F1', cents: -1000, accountId: ids.account }, now()));
  };
  const c = await compareCopies({ setup: oneEntry, mine: bank, theirs: both });
  assert.equal(c.review.checks.duplicateBankIds.length, 1);
  const again = await compareCopies({
    setup: async (t, ids) => {
      const made = await oneEntry(t, ids);
      await t.store.change(data => { bank(data, { ...ids, ...made }); both(data, ids); return data; });
      return made;
    },
  });
  assert.deepEqual(again.review.checks.duplicateBankIds, [], 'already so in the current data');
});

test('check: a conversion lost from both sides', async () => {
  const c = await compareCopies({
    setup: oneEntry,
    mine: (data, { id }) => drop(data, id),
    theirs: (data, ids) => {
      convert(data, ids);
      drop(data, `conv:${ids.id}`);
    },
  });
  assert.equal(c.review.checks.lostConversions.length, 0, 'the other copy holds nothing live');
  const d = await compareCopies({
    setup: async (t, ids) => {
      const made = await oneEntry(t, ids);
      await t.store.change(data => { convert(data, { ...ids, ...made }); return data; });
      return made;
    },
    mine: (data, { id }) => {
      drop(data, `conv:${id}`);
      data.entries = data.entries.map(e => (e.id === id
        ? editRecord(e, { memo: 'back' }, spec(), new Date(clock += 1000)) : e));
    },
    theirs: (data, { id }) => drop(data, id, hour()),
  });
  assert.equal(d.review.checks.lostConversions.length, 1);
});

test('check: a closed account that holds money', async () => {
  const c = await compareCopies({
    mine: (data, { second }) => {
      data.accounts = data.accounts.map(a => (a.id === second
        ? S.closeAccount(a, { closedDate: '2026-03-01' }, now()) : a));
    },
    theirs: (data, { second }) => data.entries.push(entry(second, 'Late', 'e-late', -700)),
  });
  assert.deepEqual(c.review.checks.closedWithBalance, [{ accountId: c.ids.second, balanceCents: -700 }]);
});

test('check: an amount that is not kept', async () => {
  const c = await compareCopies({
    setup: oneEntry,
    mine: (data, { id }) => {
      data.entries = data.entries.map(e => editRecord(e, { amountCents: -2000 }, spec(), new Date(clock + 60000)));
      assert.ok(id);
    },
    theirs: data => {
      data.entries = data.entries.map(e => editRecord(e, { amountCents: -3000 }, spec(), now()));
    },
  });
  assert.equal(c.review.checks.droppedAmounts.length, 1);
});

const deletedThenImported = {
  setup: oneEntry,
  mine: (data, { id }) => drop(data, id),
  theirs: (data, ids) => bank(data, ids, hour()),
};

test('check: a re-import, with what it drops, added on confirm', async () => {
  const c = await compareCopies({
    ...deletedThenImported,
    setup: async (t, ids) => {
      const category = (await t.ok(R.addCategory, { name: 'Food' })).id;
      const made = await t.ok(R.addEntry, {
        accountId: ids.account, date: '2026-02-01', payee: 'Shop', amountCents: -900, categoryId: category,
      });
      return { id: made.id };
    },
  });
  assert.equal(c.review.checks.reimports.length, 1);
  assert.equal(c.review.checks.reimports[0].dropped[0].field, 'splits');
  assert.equal(c.review.endsUndo, true);
  const result = done(await c.review.confirm());
  assert.equal(result.reimported.length, 1);
  assert.equal((await c.t.store.undoInfo()).code, 'changed');
});

test('check: a bank ID on a record deleted after an import is named', async () => {
  const c = await compareCopies({
    setup: async (t, ids) => {
      const made = await oneEntry(t, ids);
      await t.store.change(data => { bank(data, { ...ids, ...made }); return data; });
      return made;
    },
    theirs: (data, { id }) => drop(data, id),
  });
  assert.deepEqual(c.review.checks.deletedBankIds,
    [{ accountId: c.ids.account, bankId: 'F1', ids: [c.ids.id] }]);
  assert.deepEqual(c.review.checks.reimports, []);
});

test('check: a transaction not added again because its re-import was deleted', async () => {
  const c = await compareCopies({
    ...deletedThenImported,
    theirs: (data, ids) => {
      // That device deleted it, imported it, took the re-import, and deleted that too.
      drop(data, ids.id, hour());
      bank(data, ids, new Date(clock + 7200000));
      for (const one of S.reimports(data)) data.entries.push(one.record);
      drop(data, `reimp:${ids.id}`);
    },
  });
  assert.deepEqual(c.review.checks.notReAdded.map(n => n.bankId), ['F1']);
  assert.deepEqual(c.review.checks.deletedBankIds, []);
  assert.deepEqual(c.review.checks.reimports, []);
});

test('check: a reference to something that is not there, only when new', async () => {
  const c = await compareCopies({
    theirs: data => data.entries.push(entry('no-such-account', 'Lost', 'e-lost')),
  });
  assert.equal(c.review.checks.missingReferences.length, 1);
  const again = await compareCopies({
    setup: async t => {
      await t.store.change(data => { data.entries.push(entry('no-such-account', 'Lost', 'e-lost')); return data; });
      return {};
    },
  });
  assert.deepEqual(again.review.checks.missingReferences, []);
});

// ---------------------------------------------------------------- on load

test('re-imports left unwritten are added on load, and it says undo has ended', async () => {
  const c = await compareCopies(deletedThenImported);
  const { t } = c;
  // The merge is applied but the second write never happens.
  const merged = await t.store.previewMerge(serialize(c.review.incoming));
  await t.store.applyMerge(merged);
  const result = await t.saving.start();
  assert.equal(result.reimported.length, 1);
  assert.equal(result.endedUndo, true);
  assert.equal((await t.saving.start()).reimported.length, 0);
});

// ---------------------------------------------------------------- what a file opened without pickers holds is not unsaved

// A file of the register `fileId`, with one account for each name.
async function fileOf(fileId, ...names) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId }))).ok);
  for (const name of names) {
    assert.ok((await R.run(store, R.addAccount, {
      name, type: 'checking', openingBalanceCents: 100, openingDate: '2026-01-01',
    }, now())).ok);
  }
  return (await store.exportText()).text;
}
const addNamed = (t, name) => t.ok(R.addAccount, { name, type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' });
async function openFileText(t, name, text) {
  const found = await t.saving.openText({ name, text });
  assert.equal(found.stage, 'review', found.message);
  const done = await found.review.confirm();
  assert.equal(done.stage, 'done', done.message);
}
const shown = async t => {
  const { colour, unsaved } = await t.status();
  return { colour, unsaved };
};

test('without pickers, a file just opened on first run is not unsaved, and is no baseline', async () => {
  const d = device({ pickers: false });
  const t = d.tab();
  const written = [];
  d.control.failKey = key => { written.push(String(key)); return false; };
  await openFileText(t, 'example.json', await fileOf('file-a', 'Example One', 'Example Two'));
  assert.deepEqual(await shown(t), { colour: 'blue', unsaved: 0 });
  assert.deepEqual(written.filter(key => /saved/i.test(key) && !/savedDownload/.test(key)), []);
  assert.equal((await t.status()).download, null);
  await addNamed(t, 'Example Three');
  assert.deepEqual(await shown(t), { colour: 'yellow', unsaved: 1 });
});

test('without pickers, opening a file into local records counts only what the file does not hold', async () => {
  const d = device({ pickers: false });
  const t = d.tab();
  const text = await fileOf('file-a', 'Example One');
  await openFileText(t, 'example.json', text);
  await addNamed(t, 'Example Local');
  await openFileText(t, 'example.json', await fileOf('file-a', 'Example Other'));
  // Held by the second file: its account. Not held: the two others.
  assert.deepEqual(await shown(t), { colour: 'yellow', unsaved: 2 });
});

test('without pickers, opening an older file leaves data that was confirmed as downloaded saved', async () => {
  const d = device({ pickers: false });
  const t = d.tab();
  const older = await fileOf('file-a', 'Example One');
  await openFileText(t, 'older.json', older);
  await addNamed(t, 'Example Two');
  const saved = await t.saving.quickSave();
  assert.equal(saved.stage, 'downloaded', saved.message);
  assert.ok((await t.saving.confirmDownload(saved.download.id)).ok);
  assert.deepEqual(await shown(t), { colour: 'blue', unsaved: 0 });
  await openFileText(t, 'older.json', older);
  assert.deepEqual(await shown(t), { colour: 'blue', unsaved: 0 });
});

test('one bank transaction on two records is told the same way whatever order the records are in', () => {
  const entry = id => S.attachBankId(
    S.makeEntry({ accountId: 'account-1', date: '2026-02-02', payee: 'Example', amountCents: -1000 }, now(), id),
    { fitid: 'F1', cents: -1000, accountId: 'account-1' }, now(),
  );
  const data = ids => ({ ...S.createRegister({ fileId: 'file-a' }), entries: ids.map(entry) });
  assert.deepEqual(S.duplicateBankIds(data(['b', 'a'])), S.duplicateBankIds(data(['a', 'b'])));
});

// ---------------------------------------------------------------- a file seen not to hold the data

// One entry, saved, with nothing waiting; `old` is the file as it was before that entry.
async function synced() {
  const s = await saved();
  const old = s.file.text;
  const { id } = await add(s.t, s.account, 'Mine');
  done(await s.t.saving.quickSave());
  assert.equal((await s.t.status()).colour, 'blue');
  return { ...s, old, id };
}
const colour = async t => (await t.status()).colour;
// Back to blue only by a verified write.
async function saveAgain(t) {
  let result = await t.saving.quickSave();
  if (result.stage === 'review') result = await result.review.confirm();
  done(result);
  assert.equal(await colour(t), 'blue');
}

test('a file put back to an older version is yellow after cancel, and the review lists what it lacks', async () => {
  const { t, file, old, id } = await synced();
  const good = file.text;
  file.text = old;
  const asked = review(await t.saving.quickSave());
  assert.deepEqual(asked.checks.fileLacks, [{ collection: 'entries', id, missing: true }]);
  asked.cancel();
  assert.equal(await colour(t), 'yellow');
  assert.equal(file.text, old, 'nothing was written');
  file.text = good;
  await saveAgain(t);
});

test('a record the file holds in an older version is listed as that', async () => {
  const { t, file, id } = await synced();
  const before = file.text;
  const spec = S.manifest.collections.entries;
  await t.store.change(data => {
    data.entries = data.entries.map(e => editRecord(e, { memo: 'newer' }, spec, now()));
    return data;
  });
  done(await t.saving.quickSave());
  file.text = before;
  const asked = review(await t.saving.quickSave());
  assert.deepEqual(asked.checks.fileLacks, [{ collection: 'entries', id, missing: false }]);
  asked.cancel();
  assert.equal(await colour(t), 'yellow');
});

for (const [what, spoil, code] of [
  ['empty', () => '', 'empty-file'],
  ['malformed', () => '{', 'malformed'],
  ['another register', text => text.replace('file-1', 'file-9'), 'different-file'],
]) {
  test(`a target found to be ${what} is yellow, though nothing was waiting`, async () => {
    const { t, file } = await synced();
    const good = file.text;
    file.text = spoil(good);
    assert.equal((await t.saving.quickSave()).code, code);
    assert.equal(await colour(t), 'yellow');
    file.text = good;
    await saveAgain(t);
  });
}

test('a target that cannot be read is yellow', async () => {
  const { t, file } = await synced();
  file.hooks.read = () => { throw new Error('gone'); };
  assert.equal((await t.saving.quickSave()).code, 'unreadable');
  file.hooks = {};
  assert.equal(await colour(t), 'yellow');
  await saveAgain(t);
});

test('a file that changes on the re-read before writing stays yellow after cancel', async () => {
  const { t, file, old } = await synced();
  let reads = 0;
  file.hooks.read = () => {
    reads += 1;
    if (reads === 2) file.text = old;
  };
  const result = await t.saving.quickSave();
  assert.equal(result.changed, true);
  result.review.cancel();
  file.hooks = {};
  assert.equal(await colour(t), 'yellow');
  await saveAgain(t);
});

test('a file that only holds more than this device stays blue after cancel', async () => {
  const { t, account, file } = await synced();
  const spec = S.manifest.collections.entries;
  file.text = edited(file.text, data => {
    data.entries = data.entries.map(e => editRecord(e, { memo: 'theirs' }, spec, now()));
    data.entries.push(entry(account, 'There', 'e-there'));
  });
  const asked = review(await t.saving.quickSave());
  assert.deepEqual(asked.checks.fileLacks, []);
  asked.cancel();
  assert.equal(await colour(t), 'blue');
});

test('local changes are not listed as lacking from an unchanged file', async () => {
  const { t, account, file } = await synced();
  await add(t, account, 'Waiting');
  const spec = S.manifest.collections.entries;
  await t.store.change(data => {
    data.entries = data.entries.map(e => editRecord(e, { memo: 'local' }, spec, now()));
    return data;
  });
  file.text = `${file.text}\n`;
  assert.deepEqual(review(await t.saving.quickSave()).checks.fileLacks, []);
});

// ---------------------------------------------------------------- an Open review that waits, and Open of the target

const unreadable = () => { throw new Error('gone'); };
const newer = text => text.replace('"schemaVersion": 1', '"schemaVersion": 9');
const otherRegister = text => text.replace('file-1', 'file-9');
const asCopy = text => serializeCopy(parse(text, S.manifest).data);

// An Open review of the target, which holds something more than this device.
async function openWaiting() {
  const s = await synced();
  s.file.text = edited(s.file.text, data => data.entries.push(entry(s.account, 'There', 'e-there')));
  return { ...s, asked: review(await s.t.open(s.file)) };
}

test('a target put back while its Open review waits is reviewed again, and is yellow', async () => {
  const { t, file, old, id, asked } = await openWaiting();
  file.text = old;
  const again = await asked.confirm();
  assert.equal(again.changed, true);
  assert.deepEqual(payees(await t.data()), ['Mine'], 'nothing was merged');
  assert.deepEqual(review(again).checks.fileLacks, [{ collection: 'entries', id, missing: true }]);
  again.review.cancel();
  assert.equal(await colour(t), 'yellow');
  await saveAgain(t);
});

test('a target that gains more while its Open review waits is reviewed again', async () => {
  const { t, account, file, asked } = await openWaiting();
  file.text = edited(file.text, data => data.entries.push(entry(account, 'Later', 'e-later')));
  const again = await asked.confirm();
  assert.equal(again.changed, true);
  assert.deepEqual(review(again).added.map(a => a.id), ['e-later', 'e-there'].sort());
  done(await again.review.confirm());
  assert.deepEqual(payees(await t.data()), ['Later', 'Mine', 'There']);
  assert.equal(await colour(t), 'blue');
});

for (const [what, spoil, code] of [
  ['emptied', file => { file.text = ''; }, 'empty-file'],
  ['unreadable', file => { file.hooks.read = unreadable; }, 'unreadable'],
  ['made another register', file => { file.text = otherRegister(file.text); }, 'different-file'],
  ['damaged', file => { file.text = '{'; }, 'malformed'],
]) {
  test(`a target ${what} while its Open review waits is not merged, and is yellow`, async () => {
    const { t, file, asked } = await openWaiting();
    spoil(file);
    const result = await asked.confirm();
    assert.equal(result.code, code);
    file.hooks = {};
    assert.deepEqual(payees(await t.data()), ['Mine']);
    assert.equal(await colour(t), 'yellow');
  });
}

test('a first file emptied while its Open review waits is not adopted as the target', async () => {
  const source = await synced();
  const file = fakeFile('phone.json', source.file.text);
  const other = await started();
  const asked = review(await other.t.open(file));
  file.text = '';
  assert.equal((await asked.confirm()).code, 'empty-file');
  assert.equal((await other.t.status()).target, null);
  assert.equal(await colour(other.t), 'yellow');
});

for (const [what, spoil, code] of [
  ['empty', () => '', 'malformed'],
  ['damaged', () => '{', 'malformed'],
  ['another register', otherRegister, 'different-file'],
  ['a newer version', newer, 'newer-version'],
]) {
  test(`Open of a target that is ${what} is refused and leaves it yellow`, async () => {
    const { t, file } = await synced();
    const good = file.text;
    file.text = spoil(good);
    let told = 0;
    t.saving.onChange(() => { told += 1; });
    assert.equal((await t.open(file)).code, code);
    assert.ok(told, 'the button is told to repaint');
    assert.equal(await colour(t), 'yellow');
    file.text = good;
    await saveAgain(t);
  });
}

test('Open of a target that cannot be read leaves it yellow', async () => {
  const { t, file } = await synced();
  file.hooks.read = unreadable;
  assert.equal((await t.open(file)).code, 'unreadable');
  file.hooks = {};
  assert.equal(await colour(t), 'yellow');
  await saveAgain(t);
});

for (const [what, spoil] of [
  ['rolled back', (good, old) => old],
  ['a stale copy', (good, old) => asCopy(old)],
]) {
  for (const answer of ['cancel', 'confirm']) {
    test(`Open of a target that is ${what}, then ${answer}, leaves it yellow`, async () => {
      const { t, file, old } = await synced();
      file.text = spoil(file.text, old);
      const asked = review(await t.open(file));
      if (answer === 'cancel') asked.cancel();
      else done(await asked.confirm());
      assert.equal(await colour(t), 'yellow');
    });
  }
}

test('Open of a target that only holds more, then cancel, stays blue', async () => {
  const { t, asked } = await openWaiting();
  asked.cancel();
  assert.equal(await colour(t), 'blue');
});

// ---------------------------------------------------------------- Save as onto the current target

test('Save as onto the current target is yellow if the first read fails', async () => {
  const { t, file } = await synced();
  file.text = '';
  file.hooks.read = () => {
    file.hooks = {};
    unreadable();
  };
  assert.equal((await t.saveAs(file)).code, 'unreadable');
  assert.equal(await colour(t), 'yellow');
});

test('Save as onto a target that is not empty is yellow only if it does not hold the data', async () => {
  const { t, file } = await synced();
  assert.equal((await t.saveAs(file)).code, 'not-empty');
  assert.equal(await colour(t), 'blue');
  file.text = 'xx';
  assert.equal((await t.saveAs(file)).code, 'not-empty');
  assert.equal(await colour(t), 'yellow');
});

// ---------------------------------------------------------------- a deletion the file has lost

// The entry deleted and saved; `before` is the file as it was with the entry still there.
async function lostDeletion() {
  const s = await synced();
  const before = s.file.text;
  await s.t.ok(R.deleteEntry, { id: s.id });
  done(await s.t.saving.quickSave());
  s.file.text = before;
  return s;
}

for (const how of ['quickSave', 'open']) {
  test(`a lost deletion is told on ${how}, and leaves the target yellow`, async () => {
    const { t, file, id } = await lostDeletion();
    const asked = review(how === 'open' ? await t.open(file) : await t.saving.quickSave());
    assert.deepEqual(asked.checks.fileLacks, [{ collection: 'entries', id, missing: false, deleted: true }]);
    const sections = reviewSections(asked);
    const told = sections.find(one => one.title === 'Deletions the file has lost');
    assert.equal(told.lines.length, 1);
    assert.match(told.lines[0], /Mine/);
    assert.ok(!sections.some(one => one.title.startsWith('Missing from the file')));
    assert.match(reviewIntro(asked).join(' '), /lost 1 deletion/);
    assert.doesNotMatch(reviewIntro(asked).join(' '), /missing|older version|Nothing on this device/);
    asked.cancel();
    assert.equal(await colour(t), 'yellow');
    await saveAgain(t);
    assert.deepEqual(payees(fileData(file)), []);
  });
}

test('a deleted record that the file no longer has at all is told as a lost deletion', async () => {
  const { t, file, id } = await lostDeletion();
  file.text = edited(file.text, data => { data.entries = []; });
  const asked = review(await t.saving.quickSave());
  assert.deepEqual(asked.checks.fileLacks, [{ collection: 'entries', id, missing: true, deleted: true }]);
  const told = reviewSections(asked).find(one => one.title === 'Deletions the file has lost');
  assert.match(told.lines[0], /not in the file/);
});

test('a record changed again after its deletion is not a lost deletion', async () => {
  const { t, file, id } = await lostDeletion();
  const spec = S.manifest.collections.entries;
  clock += 60000;
  file.text = edited(file.text, data => {
    data.entries = data.entries.map(e => editRecord(e, { memo: 'back again' }, spec, now()));
  });
  const asked = review(await t.saving.quickSave());
  assert.deepEqual(asked.checks.fileLacks, []);
  assert.deepEqual([...asked.restored, ...asked.changed].some(one => one.id === id), true);
});
