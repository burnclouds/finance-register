// Start a new register, Open another register and Remove data from this device: the logic, with fake files, locks and
// pickers. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serializeCopy } from '../app/kit/envelopes.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { openSaving } from '../app/js/saving.js';
import { clearKept } from '../app/js/drafts.js';
import { anotherLines, leaveLines } from '../app/js/savewording.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

function fakeFile(name, text = '') {
  const disk = { name, text, hooks: {} };
  disk.handle = () => ({
    name,
    disk,
    requestPermission: async () => 'granted',
    isSameEntry: async other => other?.disk === disk,
    async getFile() {
      await disk.hooks.read?.(disk);
      const held = disk.text;
      return { name, text: async () => held };
    },
    async createWritable() {
      await disk.hooks.createWritable?.(disk);
      let buffer = '';
      return {
        write: async part => { buffer += part; },
        close: async () => { disk.text = buffer; },
        abort: async () => {},
      };
    },
  });
  return disk;
}

// Web Locks that really exclude.
function fakeLocks() {
  let chain = Promise.resolve();
  const locks = {
    held: 0,
    request(name, work) {
      const done = chain.then(async () => {
        locks.held += 1;
        try {
          return await work();
        } finally {
          locks.held -= 1;
        }
      });
      chain = done.catch(() => {});
      return done;
    },
  };
  return locks;
}

const abortError = () => Object.assign(new Error('cancelled'), { name: 'AbortError' });

function device({ pickers = true, initial } = {}) {
  const inner = memoryBackend(initial);
  const control = { failKey: null, failClear: false };
  const backend = {
    ...inner,
    async transact(keys, work) {
      return inner.transact(keys, read => {
        const done = work(read);
        if (control.failClear && done.clear) throw new Error('disk full');
        const names = Object.keys(done.writes ?? {});
        if (control.failKey && names.some(n => control.failKey(n, done.writes[n]))) throw new Error('disk full');
        return done;
      });
    },
  };
  const locks = fakeLocks();
  const tab = () => {
    const store = openStore({ manifest: S.manifest, backend, now });
    const env = { calls: [] };
    const downloads = [];
    const seen = { forgot: 0, left: 0 };
    let choose = null;
    if (pickers) {
      const pick = () => {
        env.calls.push('picker');
        if (!choose) return Promise.reject(abortError());
        return Promise.resolve(choose.handle());
      };
      env.showOpenFilePicker = () => pick().then(h => [h]);
      env.showSaveFilePicker = () => pick();
    }
    const saving = openSaving({
      store, env, locks, folder: '/t/', now, download: (text, name) => downloads.push({ text, name }),
      forget: () => { seen.forgot += 1; assert.equal(locks.held, 1, 'forgotten under the lock'); return true; },
      left: () => { seen.left += 1; },
    });
    const t = {
      store, saving, env, downloads, seen,
      choose: disk => { choose = disk; },
      async ok(command, input) {
        const result = await R.run(store, command, input, now());
        assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
        return result;
      },
      data: async () => (await store.load()).data,
      text: async () => (await store.exportText()).text,
      status: () => saving.status(),
      async plan() {
        const plan = await saving.leaving();
        assert.ok(plan.ok, `${plan.code} ${plan.message}`);
        return plan;
      },
      async another(disk) {
        const plan = await this.plan();
        choose = disk;
        return plan.chooseAnother();
      },
    };
    return t;
  };
  return { tab, control, backend: inner, locks };
}

const opening = { type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' };

async function register(fileId, accountName, payee) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId }))).ok);
  const account = await R.run(store, R.addAccount, { ...opening, name: accountName }, now());
  if (payee) {
    assert.ok((await R.run(store, R.addEntry,
      { accountId: account.id, date: '2026-02-01', payee, amountCents: -700 }, now())).ok);
  }
  return (await store.exportText()).text;
}

// A register with one account and one entry, saved to a file that Quick Save uses.
async function saved(options) {
  const d = device(options);
  const t = d.tab();
  assert.ok((await t.store.create(S.createRegister({ fileId: 'file-old' }))).ok);
  const account = (await t.ok(R.addAccount, { ...opening, name: 'Old Checking' })).id;
  await t.ok(R.addEntry, { accountId: account, date: '2026-02-01', payee: 'Old Shop', amountCents: -1000 });
  const file = fakeFile('old.json');
  t.choose(file);
  assert.equal((await t.saving.saveAs()).stage, 'done');
  await t.status();
  return { d, t, account, file };
}

const otherFile = async (name = 'other.json') => fakeFile(name, await register('file-new', 'New Savings', 'New Shop'));
const broken = '{"app":"finance-register","fileId":"file-new", broken';
const dump = d => JSON.stringify(d.backend.dump(), (key, value) => (key === 'handle' ? undefined : value));
const names = data => data.accounts.map(a => a.name);

// Nothing of the old register is left in the browser, under any key, and there is nothing to undo.
async function nothingOldLeft(d, t) {
  const left = Object.entries(d.backend.dump())
    .filter(([, value]) => /Old Checking|Old Shop|old\.json|file-old/.test(JSON.stringify(value)))
    .map(([key]) => key);
  assert.deepEqual(left, []);
  assert.deepEqual(Object.keys(d.backend.dump()).filter(key => !/^(data$|device:|lastSaved:)/.test(key)), []);
  assert.equal((await t.store.undoInfo()).code, 'nothing-to-undo');
}

// ---------------------------------------------------------------- the shared step

test('the shared step says what is unsaved and where the rest is, and changes nothing', async () => {
  const { d, t, account } = await saved();
  let before = dump(d);
  let plan = await t.plan();
  assert.deepEqual([plan.state, plan.colour, plan.unsaved, plan.target.name], ['ready', 'blue', 0, 'old.json']);
  assert.equal(plan.mark, await t.text());
  assert.equal(dump(d), before);
  await t.ok(R.addEntry, { accountId: account, date: '2026-02-02', payee: 'Later', amountCents: -1 });
  await t.status();
  before = dump(d);
  plan = await t.plan();
  assert.deepEqual([plan.colour, plan.unsaved], ['yellow', 1]);
  assert.equal(dump(d), before);
});

test('with nothing stored there is nothing to leave', async () => {
  const t = device().tab();
  assert.equal((await t.saving.leaving()).code, 'empty');
});

test('both questions say that the old register goes for good', async () => {
  const { t } = await saved();
  const gone = /permanently removed from it\. This cannot be undone/;
  const plan = await t.plan();
  for (const kind of ['new', 'another']) assert.match(leaveLines(plan, kind).join('\n'), gone);
  const found = await t.another(await otherFile());
  assert.match(anotherLines(found.another, found.another.now).join('\n'), gone);
});

test('for unreadable data, the questions say the raw copy is the only one that will be left', async () => {
  const t = device({ initial: { data: broken } }).tab();
  const plan = await t.plan();
  const only = /copy of that raw text is the only copy that will be left/;
  for (const kind of ['new', 'another', 'remove']) assert.match(leaveLines(plan, kind).join('\n'), only);
  const found = await t.another(await otherFile());
  assert.match(anotherLines(found.another, found.another.now).join('\n'), only);
});

// ---------------------------------------------------------------- Start new

test('Start new puts an empty register with no target in place of the data', async () => {
  const { d, t, file } = await saved();
  await t.store.setDevice('savedDownload', { fileId: 'file-old', text: await t.text() });
  await t.store.setDevice('opened', { fileId: 'file-old', text: await t.text() });
  const written = file.text;
  const result = await (await t.plan()).startNew();
  assert.equal(result.ok, true, result.message);
  assert.deepEqual([result.stage, result.left], ['left', true]);
  const data = await t.data();
  assert.notEqual(data.fileId, 'file-old');
  assert.deepEqual([data.accounts, data.entries, data.categories], [[], [], []]);
  const status = await t.status();
  assert.deepEqual([status.colour, status.unsaved, status.target], ['yellow', 0, null]);
  assert.equal(await t.store.getDevice('savedDownload'), null);
  assert.equal(await t.store.getDevice('opened'), null);
  assert.equal(await t.store.getDevice('download'), null);
  assert.deepEqual((await t.store.getDevice('files')).known, []);
  assert.equal((await t.saving.quickSave()).code, 'no-target');
  assert.equal(file.text, written, 'no file is touched');
  assert.deepEqual([t.seen.forgot, t.seen.left], [1, 1]);
  await nothingOldLeft(d, t);
});

test('Start new is refused when the data changed after the question', async () => {
  const { d, t, account } = await saved();
  const plan = await t.plan();
  await d.tab().ok(R.addEntry, { accountId: account, date: '2026-02-02', payee: 'Meanwhile', amountCents: -1 });
  const before = dump(d);
  const result = await plan.startNew();
  assert.equal(result.code, 'stale');
  assert.equal(dump(d), before);
  assert.deepEqual([t.seen.forgot, t.seen.left], [0, 0]);
});

test('Start new is refused when another tab removed the data after the question', async () => {
  const { d, t } = await saved();
  const plan = await t.plan();
  assert.equal((await (await d.tab().plan()).remove()).ok, true);
  assert.equal((await plan.startNew()).code, 'stale');
  assert.deepEqual(d.backend.dump(), {});
});

test('a failed swap loses nothing and keeps the target', async () => {
  const { d, t } = await saved();
  const before = dump(d);
  const plan = await t.plan();
  d.control.failKey = key => key === 'data';
  const result = await plan.startNew();
  assert.equal(result.ok, false);
  assert.notEqual(result.left, true);
  d.control.failKey = null;
  assert.equal(dump(d), before);
  assert.equal(t.seen.forgot, 0);
  assert.equal((await t.status()).colour, 'blue');
});

// ---------------------------------------------------------------- Open another

test('Open another swaps the data, takes the file as the target and carries nothing over', async () => {
  const { d, t, file } = await saved();
  const written = file.text;
  const other = await otherFile();
  const found = await t.another(other);
  assert.equal(found.ok, true, found.message);
  assert.equal(found.stage, 'another');
  assert.deepEqual([found.another.name, found.another.accounts, found.another.entries, found.another.becomesTarget],
    ['other.json', ['New Savings'], 1, true]);
  assert.deepEqual(names(await t.data()), ['Old Checking'], 'nothing changes before the confirm');
  const result = await found.another.confirm();
  assert.equal(result.ok, true, result.message);
  assert.deepEqual([result.stage, result.left, result.target.name], ['left', true, 'other.json']);
  assert.deepEqual(names(await t.data()), ['New Savings']);
  assert.equal((await t.data()).fileId, 'file-new');
  const status = await t.status();
  assert.deepEqual([status.colour, status.unsaved, status.target.name], ['blue', 0, 'other.json']);
  const text = other.text;
  const quick = await t.saving.quickSave();
  assert.equal(quick.stage, 'done', 'no question: the file is the baseline');
  assert.equal(other.text, text);
  assert.equal(file.text, written);
  assert.equal((await t.store.getDevice('files')).known.length, 1);
  await nothingOldLeft(d, t);
});

test('a pending mark of the old target does not carry over', async () => {
  const { t, file } = await saved();
  file.text = '';
  assert.equal((await t.saving.quickSave()).code, 'empty-file');
  assert.equal((await t.status()).colour, 'yellow');
  const found = await t.another(await otherFile());
  assert.equal((await found.another.confirm()).ok, true);
  assert.equal((await t.status()).colour, 'blue');
});

test('cancelling the picker, or the confirmation, changes nothing', async () => {
  const { d, t } = await saved();
  const before = dump(d);
  assert.equal((await t.another(null)).code, 'cancelled');
  assert.equal(dump(d), before);
  const found = await t.another(await otherFile());
  assert.equal(found.another.cancel().code, 'cancelled');
  assert.equal(dump(d), before);
  assert.equal(t.seen.forgot, 0);
});

const bad = {
  empty: ['', 'empty-file'],
  malformed: ['{ not json', 'malformed'],
  'from another app': [JSON.stringify({ app: 'something-else', fileId: 'x', schemaVersion: 1 }), 'wrong-app'],
  'from a newer version': [JSON.stringify({ app: S.APP_ID, fileId: 'x', schemaVersion: 99 }), 'newer-version'],
  'with a bad record': [JSON.stringify({
    app: S.APP_ID, fileId: 'x', schemaVersion: 1, accounts: [{ id: 'a' }],
  }), 'invalid-record'],
};
for (const [what, [text, code]] of Object.entries(bad)) {
  test(`a file that is ${what} changes nothing`, async () => {
    const { d, t } = await saved();
    const before = dump(d);
    const result = await t.another(fakeFile('bad.json', text));
    assert.equal(result.code, code, result.message);
    assert.match(result.message, /bad\.json/);
    assert.equal(dump(d), before);
  });
}

test('a file that cannot be read changes nothing', async () => {
  const { d, t } = await saved();
  const before = dump(d);
  const file = await otherFile();
  file.hooks.read = () => { throw new Error('gone'); };
  assert.equal((await t.another(file)).code, 'unreadable');
  assert.equal(dump(d), before);
});

test('a file of the same register is not another: it is to be opened', async () => {
  const { t, file } = await saved();
  const before = await t.text();
  const result = await t.another(file);
  assert.equal(result.code, 'same-register');
  assert.match(result.message, /Open a file/);
  assert.equal(await t.text(), before);
  assert.equal((await t.status()).colour, 'blue');
});

test('picking the target and finding it behind or unreadable turns the button yellow', async () => {
  for (const spoil of [file => { file.text = ''; }, file => { file.hooks.read = () => { throw new Error('gone'); }; }]) {
    const { t, file } = await saved();
    spoil(file);
    assert.equal((await t.another(file)).ok, false);
    assert.equal((await t.status()).colour, 'yellow');
  }
});

test('a file that changes while the question is open is shown again, and nothing changes', async () => {
  const { d, t } = await saved();
  const file = await otherFile();
  const found = await t.another(file);
  file.text = await register('file-third', 'Third Cash');
  const before = dump(d);
  const again = await found.another.confirm();
  assert.equal(again.changed, true);
  assert.deepEqual(again.another.accounts, ['Third Cash']);
  assert.equal(dump(d), before);
  assert.equal((await again.another.confirm()).ok, true);
  assert.deepEqual(names(await t.data()), ['Third Cash']);
});

test('a file emptied while the question is open changes nothing', async () => {
  const { d, t } = await saved();
  const file = await otherFile();
  const found = await t.another(file);
  file.text = '';
  const before = dump(d);
  assert.equal((await found.another.confirm()).code, 'empty-file');
  assert.equal(dump(d), before);
});

test('data that changed after the shared step stops Open another', async () => {
  const { d, t, account } = await saved();
  const found = await t.another(await otherFile());
  await d.tab().ok(R.addEntry, { accountId: account, date: '2026-02-02', payee: 'Meanwhile', amountCents: -1 });
  const before = dump(d);
  assert.equal((await found.another.confirm()).code, 'stale');
  assert.equal(dump(d), before);
});

test('a saved copy takes the place of the data but is not somewhere to save to', async () => {
  const { t } = await saved();
  const { data } = parse(await register('file-new', 'New Savings'), S.manifest);
  const found = await t.another(fakeFile('copy.json', serializeCopy(data, { at: now() })));
  assert.equal(found.another.isCopy, true);
  assert.equal(found.another.becomesTarget, false);
  const result = await found.another.confirm();
  assert.equal(result.target, null);
  const status = await t.status();
  assert.deepEqual([status.colour, status.target], ['yellow', null]);
  assert.equal((await t.saving.quickSave()).code, 'no-target');
});

test('without pickers the file is taken in, is not a target, and is not unsaved', async () => {
  const d = device({ pickers: false });
  const t = d.tab();
  assert.ok((await t.store.create(S.createRegister({ fileId: 'file-old' }))).ok);
  await t.ok(R.addAccount, { ...opening, name: 'Old Checking' });
  const plan = await t.plan();
  const found = await plan.anotherFrom({ name: 'o.json', text: await register('file-new', 'New Savings', 'New Shop') });
  assert.equal(found.another.becomesTarget, false);
  const result = await found.another.confirm();
  assert.equal(result.ok, true, result.message);
  const status = await t.status();
  assert.deepEqual([status.colour, status.unsaved, status.target], ['blue', 0, null]);
});

test('a failure writing the data loses nothing', async () => {
  const { d, t } = await saved();
  const found = await t.another(await otherFile());
  const before = dump(d);
  d.control.failKey = key => key === 'data';
  const result = await found.another.confirm();
  assert.equal(result.ok, false);
  assert.notEqual(result.left, true);
  d.control.failKey = null;
  assert.equal(dump(d), before);
  assert.equal(t.seen.forgot, 0);
});

for (const [what, fails] of [
  ['the baseline', key => key.startsWith('lastSaved:') && key.includes('file-new')],
  ['the target', (key, value) => key === 'device:files' && value.current !== null],
]) {
  test(`a failure writing ${what} leaves the old data, target and baseline as they were`, async () => {
    const { d, t, file } = await saved();
    const written = file.text;
    const found = await t.another(await otherFile());
    const before = dump(d);
    d.control.failKey = fails;
    const result = await found.another.confirm();
    d.control.failKey = null;
    assert.equal(result.ok, false);
    assert.notEqual(result.left, true);
    assert.equal(dump(d), before);
    const status = await t.status();
    assert.deepEqual([status.colour, status.target.name], ['blue', 'old.json']);
    assert.equal(file.text, written);
    assert.deepEqual([t.seen.forgot, t.seen.left], [0, 0]);
  });
}

// ---------------------------------------------------------------- a save at the same time, and other tabs

test('leaving waits for a save under way; the old file gets the old data only', async () => {
  const { t, account, file } = await saved();
  await t.ok(R.addEntry, { accountId: account, date: '2026-02-02', payee: 'Late', amountCents: -1 });
  const plan = await t.plan();
  let letGo;
  file.hooks.createWritable = () => new Promise(resolve => { letGo = resolve; });
  const saving = t.saving.quickSave();
  // The save holds the lock, waiting on the file, before the leave is asked for.
  for (let i = 0; i < 200 && !letGo; i += 1) await new Promise(resolve => setImmediate(resolve));
  const leaving = plan.startNew();
  for (let i = 0; i < 50; i += 1) await new Promise(resolve => setImmediate(resolve));
  assert.equal(t.seen.forgot, 0);
  letGo();
  assert.equal((await saving).stage, 'done');
  assert.equal((await leaving).ok, true);
  assert.deepEqual(parse(file.text, S.manifest).data.entries.map(e => e.payee).sort(), ['Late', 'Old Shop']);
});

test('a second tab cannot write old data to the old file, or new data over it', async () => {
  const { d, t, account, file } = await saved();
  const second = d.tab();
  await second.saving.start();
  file.text = `${file.text}\n`;
  const asked = await second.saving.quickSave();
  assert.equal(asked.stage, 'review');
  const written = file.text;
  const found = await t.another(await otherFile());
  assert.equal((await found.another.confirm()).ok, true);
  assert.equal((await asked.review.confirm()).code, 'target-changed');
  assert.equal(file.text, written);
  assert.deepEqual(names(await t.data()), ['New Savings']);
  const late = await R.run(second.store, R.addEntry,
    { accountId: account, date: '2026-02-02', payee: 'Stale', amountCents: -1 }, now());
  assert.equal(late.ok, false);
});

test('an Open review of another tab does not write old data back after a removal', async () => {
  const { d, t, file } = await saved();
  const second = d.tab();
  second.choose(file);
  const asked = await second.saving.open();
  assert.equal((await (await t.plan()).remove()).ok, true);
  const again = await asked.review.confirm();
  assert.notEqual(again.stage, 'done');
  assert.deepEqual(d.backend.dump(), {});
  assert.equal((await second.store.setDevice('files', { current: null, known: [] })).code, 'empty');
});

test('the old register’s 15-minute clock does not outline the new one, in any tab', async () => {
  const { d, t, account } = await saved();
  await t.ok(R.addEntry, { accountId: account, date: '2026-02-02', payee: 'Unsaved', amountCents: -1 });
  const second = d.tab();
  await t.status();
  await second.status();
  clock += 16 * 60 * 1000;
  assert.equal((await t.status()).outline, true);
  assert.equal((await second.status()).outline, true);
  assert.equal((await (await t.plan()).startNew()).ok, true);
  // Another tab's late write of the old clock.
  await t.store.setDevice('dirtySince', { fileId: 'file-old', at: new Date(clock - 20 * 60 * 1000).toISOString() });
  for (const tab of [t, second]) {
    const status = await tab.status();
    assert.deepEqual([status.colour, status.outline], ['yellow', false]);
  }
});

test('a swap of unreadable data that fails changes nothing for Start new', async () => {
  const d = device({ initial: { data: broken, 'device:files': { current: null, known: [{ id: 'k' }] } } });
  const t = d.tab();
  const plan = await t.plan();
  const before = dump(d);
  d.control.failKey = key => key === 'data';
  assert.equal((await plan.startNew()).ok, false);
  assert.equal(dump(d), before);
});

// The target now holds another register.
async function takenOver(t, file) {
  file.text = await register('file-new', 'New Savings', 'New Shop');
  assert.equal((await t.status()).colour, 'blue', 'not seen yet');
}

test('a target found to hold another register turns yellow, and the second question says so', async () => {
  const { t, file } = await saved();
  await takenOver(t, file);
  const plan = await t.plan();
  assert.equal(plan.colour, 'blue');
  const found = await t.another(file);
  assert.equal(found.stage, 'another');
  assert.equal(found.another.now.colour, 'yellow');
  const lines = anotherLines(found.another, found.another.now).join('\n');
  assert.match(lines, /old\.json may not hold all of this register/);
  assert.doesNotMatch(lines, /held all of this register/);
  found.another.cancel();
  assert.equal((await t.status()).colour, 'yellow');
});

test('a target that takes another register while the question waits is marked on the re-read', async () => {
  const { file: again, t: second } = await saved();
  const found = await second.another(again);
  assert.equal(found.code, 'same-register');
  again.text = await register('file-new', 'New Savings');
  const first = await second.another(again);
  again.text = await register('file-third', 'Third Cash');
  const reread = await first.another.confirm();
  assert.equal(reread.changed, true);
  assert.equal(reread.another.now.colour, 'yellow');
  assert.equal((await second.status()).colour, 'yellow');
});

// Data that cannot be read, with the file it was saved to still remembered.
async function unreadableWithTarget() {
  const { d, t, file } = await saved();
  const good = file.text;
  await d.backend.transact(['data'], () => ({ writes: { data: '{"fileId":"file-old", broken' }, result: 1 }));
  const copy = fakeFile('copy.json', serializeCopy(parse(good, S.manifest).data, { at: now() }));
  return { d, t, copy };
}

test('a swap of unreadable data keeps no target, baseline or undo of what was there', async () => {
  const { d, t, copy } = await unreadableWithTarget();
  const result = await (await t.another(copy)).another.confirm();
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(Object.keys(d.backend.dump()).sort(), ['data', 'device:files']);
  assert.deepEqual((await t.store.getDevice('files')).known, []);
});

test('a swap of unreadable data that fails keeps the data and the old target', async () => {
  const { d, t, copy } = await unreadableWithTarget();
  const found = await t.another(copy);
  const before = dump(d);
  d.control.failKey = key => key === 'device:files';
  const result = await found.another.confirm();
  d.control.failKey = null;
  assert.equal(result.ok, false);
  assert.notEqual(result.left, true);
  assert.equal(dump(d), before);
});

// ---------------------------------------------------------------- Remove

test('Remove clears everything and touches no file', async () => {
  const { d, t, file } = await saved();
  const written = file.text;
  const result = await (await t.plan()).remove();
  assert.deepEqual([result.ok, result.stage, result.left, result.cleared], [true, 'left', true, true]);
  assert.deepEqual(d.backend.dump(), {});
  assert.equal(file.text, written);
  assert.deepEqual([t.seen.forgot, t.seen.left], [1, 1]);
  assert.equal((await t.status()).state, 'empty');
});

test('Remove is refused when the data changed after the copy was offered', async () => {
  const { d, t, account } = await saved();
  const plan = await t.plan();
  await d.tab().ok(R.addEntry, { accountId: account, date: '2026-02-02', payee: 'Meanwhile', amountCents: -1 });
  const before = dump(d);
  assert.equal((await plan.remove()).code, 'stale');
  assert.equal(dump(d), before);
  assert.equal(t.seen.forgot, 0);
});

test('a removal that fails removes nothing', async () => {
  const { d, t } = await saved();
  const before = dump(d);
  const plan = await t.plan();
  d.control.failClear = true;
  assert.equal((await plan.remove()).ok, false);
  d.control.failClear = false;
  assert.equal(dump(d), before);
  assert.equal(t.seen.forgot, 0);
});

// ---------------------------------------------------------------- unreadable stored data


test('unreadable data can be removed, with its raw text as the backup', async () => {
  const d = device({ initial: { data: broken } });
  const t = d.tab();
  const plan = await t.plan();
  assert.deepEqual([plan.state, plan.mark, plan.canSwap], ['readonly', broken, true]);
  assert.equal((await plan.remove()).ok, true);
  assert.deepEqual(d.backend.dump(), {});
});

test('unreadable data can be replaced by a new register, or by a file even of the same register', async () => {
  for (const act of [
    async t => (await t.plan()).startNew(),
    async t => (await t.another(await otherFile())).another.confirm(),
  ]) {
    const d = device({ initial: { data: broken } });
    const t = d.tab();
    const result = await act(t);
    assert.equal(result.ok, true, result.message);
    assert.equal((await t.store.load()).state, 'ready');
  }
});

test('stored data that is not text can only be removed', async () => {
  const d = device({ initial: { data: { odd: true } } });
  const t = d.tab();
  const plan = await t.plan();
  assert.equal(plan.canSwap, false);
  assert.equal((await plan.startNew()).code, 'cannot-swap');
  assert.equal((await plan.remove()).ok, true);
  assert.deepEqual(d.backend.dump(), {});
});

// ---------------------------------------------------------------- the browser's own storage

const storage = entries => {
  const memory = new Map(entries);
  return {
    getItem: k => memory.get(k) ?? null,
    setItem: (k, v) => memory.set(k, v),
    removeItem: k => memory.delete(k),
    key: i => [...memory.keys()][i] ?? null,
    get length() { return memory.size; },
    keys: () => [...memory.keys()],
  };
};

test('only this app’s keys for this folder are cleared', () => {
  const mine = ['draft:new', 'failed', 'filters', 'lastAccount', 'register', 'something-later']
    .map(k => [`gonkulator:finance-register:/t/:${k}`, '1']);
  const others = ['gonkulator:finance-register:/t/sub/:filters', 'gonkulator:finance-register:/other/:failed',
    'gonkulator:flightlog:/t/:failed', 'unrelated'];
  globalThis.localStorage = storage([...mine, ...others.map(k => [k, '1'])]);
  globalThis.sessionStorage = storage([...mine, ...others.map(k => [k, '1'])]);
  assert.equal(clearKept('/t/'), true);
  assert.deepEqual(globalThis.localStorage.keys(), others);
  assert.deepEqual(globalThis.sessionStorage.keys(), others);
});

test('storage that refuses is reported', () => {
  globalThis.localStorage = { get length() { throw new Error('blocked'); } };
  globalThis.sessionStorage = storage([]);
  assert.equal(clearKept('/t/'), false);
});

test('Remove data clears legacy import keys before a register opens', () => {
  for (const name of ['localStorage', 'sessionStorage']) {
    globalThis[name] = storage([['register:last-import:a', '1'], ['register:last-import:b', '2'], ['other', '3']]);
  }
  assert.ok(clearKept('/t/'));
  assert.deepEqual(localStorage.keys(), ['other']);
  assert.deepEqual(sessionStorage.keys(), ['other']);
});

test('Remove data clears the device dismissal for the register', async () => {
  const { d, t } = await saved();
  const key = 'keeping:file-old';
  await t.store.setDevice(key, { period: null }, { fileId: 'file-old' });
  assert.deepEqual(await t.store.getDevice(key), { period: null });
  assert.ok((await (await t.plan()).remove()).ok);
  assert.equal(await d.tab().store.getDevice(key), null);
});
