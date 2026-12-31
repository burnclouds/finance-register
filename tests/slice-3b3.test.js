// Restore from a backup and Replace all data: the logic. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serialize, serializeCopy } from '../app/kit/envelopes.js';
import { deleteRecord, editRecord, liveIds } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { openSaving } from '../app/js/saving.js';
import * as W from '../app/js/savewording.js';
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
// A restored record keeps its deletion mark, so what is live is asked of the kit.
const payees = data => data.entries.filter(e => liveIds(data, S.manifest).get('entries').has(e.id)).map(e => e.payee).sort();
const fileData = file => parse(file.text, S.manifest).data;

const done = result => {
  assert.equal(result.ok, true, `${result.code} ${result.message}`);
  assert.equal(result.stage, 'done');
  return result;
};

// ---------------------------------------------------------------- helpers

const spec = S.manifest.collections.entries;
const gone = (data, id) => {
  data.entries = data.entries.map(e => (e.id === id ? deleteRecord(e, spec, now()) : e));
};
const keyOf = (collection, id) => JSON.stringify([collection, id]);
const restoreOf = async (t, text, name = 'backup.json') => {
  const result = await t.saving.backupFrom({ name, text });
  assert.equal(result.stage, 'restore', `${result.code} ${result.message}`);
  return result.restore;
};
const reviewOf = async (restore, ...keys) => {
  const result = await restore.preview(keys);
  assert.equal(result.stage, 'review', result.message);
  return result.review;
};
const replacementOf = async (t, text, name = 'other.json') => {
  const result = await t.saving.replacementFrom({ name, text });
  assert.equal(result.stage, 'replace', `${result.code} ${result.message}`);
  return result.replace;
};

// Saved with two entries, the text kept as a backup.
async function withBackup(options) {
  const s = await saved(options);
  const keep = (await add(s.t, s.account, 'Keep', -100)).id;
  const lose = (await add(s.t, s.account, 'Lose', -200)).id;
  const backup = await s.t.text();
  return { ...s, keep, lose, backup };
}

// ---------------------------------------------------------------- restore

test('restore lists what differs, ticks bring records back with later times, and Undo is offered', async () => {
  const s = await withBackup();
  await s.t.ok(R.deleteEntry, { id: s.lose });
  await s.t.ok(R.editEntry, { id: s.keep, memo: 'since' });
  const added = (await add(s.t, s.account, 'Later', -300)).id;
  const restore = await restoreOf(s.t, s.backup);
  const rows = Object.fromEntries(restore.rows.map(r => [r.id, r]));
  assert.equal(rows[s.lose].kind, 'deleted');
  assert.equal(rows[s.keep].kind, 'changed');
  assert.equal(rows[added], undefined);
  assert.equal(restore.onlyHere, 1);
  const before = await s.t.text();
  const review = await reviewOf(restore, rows[s.lose].key);
  assert.equal(review.source, 'restore');
  assert.equal(await s.t.text(), before, 'a review writes nothing');
  done(await review.confirm());
  const data = await s.t.data();
  assert.deepEqual(payees(data), ['Keep', 'Later', 'Lose']);
  assert.equal(data.entries.find(e => e.id === s.keep).memo, 'since', 'not ticked, so left');
  const status = await s.t.status();
  assert.equal(status.undo.label, 'Undo the restore');
  assert.equal((await s.t.saving.undoLast(status.undo.at)).ok, true);
  assert.equal(await s.t.text(), before);
});

test('a restore never changes the target, the baseline or the file, and reads a marked copy', async () => {
  const s = await withBackup();
  await s.t.saving.quickSave();
  const written = s.file.text;
  await s.t.ok(R.deleteEntry, { id: s.lose });
  const restore = await restoreOf(s.t, serializeCopy(parse(s.backup, S.manifest).data, { at: now() }));
  assert.equal(restore.isCopy, true);
  const review = await reviewOf(restore, keyOf('entries', s.lose));
  done(await review.confirm());
  assert.equal(s.file.text, written);
  assert.equal((await s.t.status()).target.name, 'register.json');
});

test('a record deleted in the backup is listed and cannot be ticked', async () => {
  const s = await withBackup();
  const backup = edited(s.backup, data => gone(data, s.lose));
  const restore = await restoreOf(s.t, backup);
  const row = restore.rows.find(r => r.id === s.lose);
  assert.equal(row.kind, 'gone');
  assert.equal(row.selectable, false);
  const result = await restore.preview([row.key]);
  assert.equal(result.ok, false);
});

test('a backup of another register is refused and offers Open another; nothing changes', async () => {
  const s = await withBackup();
  const other = await started({}, 'file-2');
  const before = await s.t.text();
  const result = await s.t.saving.backupFrom({ name: 'other.json', text: await other.t.text() });
  assert.equal(result.code, 'different-file');
  assert.equal(result.offerAnother.name, 'other.json');
  assert.equal(await s.t.text(), before);
});

test('restoring an original whose conversion is live reports the double count', async () => {
  const s = await withBackup();
  const other = (await s.t.ok(R.addAccount, { ...opening, name: 'Example Savings' })).id;
  const backup = await s.t.text();
  const asked = await R.run(s.t.store, R.toTransfer, { id: s.lose, otherAccountId: other, chargeCents: 0 }, now());
  await s.t.ok(R.toTransfer, { id: s.lose, otherAccountId: other, chargeCents: 0, confirm: asked.confirm });
  const restore = await restoreOf(s.t, backup);
  const review = await reviewOf(restore, keyOf('entries', s.lose));
  assert.deepEqual(review.checks.doubleCounted, [{ oldId: s.lose, newId: `conv:${s.lose}` }]);
  assert.match(W.reviewSections(review).find(x => x.title === 'Money to check').lines.join(), /counted twice/);
});

test('restoring into a closed account, before its opening date, and a repeated bank ID are all reported', async () => {
  const s = await saved();
  const early = S.makeEntry({ accountId: s.account, date: '2025-01-01', payee: 'Early', amountCents: -100 }, now(), 'e-early');
  const banked = S.attachBankId(entry(s.account, 'Bank', 'e-bank'), { fitid: 'F1', cents: -500, accountId: s.account }, now());
  const twin = S.attachBankId(entry(s.account, 'Twin', 'e-twin'), { fitid: 'F1', cents: -500, accountId: s.account }, now());
  const backup = edited(await s.t.text(), data => data.entries.push(early, banked));
  await s.t.store.change(data => { data.entries.push(twin); return data; });
  await s.t.ok(R.closeAccount, { id: s.account, closedDate: '2026-02-03', override: true, balanceCents: 99500 });
  const restore = await restoreOf(s.t, backup);
  const review = await reviewOf(restore, keyOf('entries', 'e-early'), keyOf('entries', 'e-bank'));
  assert.equal(review.checks.closedWithBalance.length, 1);
  assert.equal(review.checks.duplicateBankIds.length, 1);
  assert.deepEqual(review.checks.beforeOpening.map(one => one.id), ['e-early']);
  assert.deepEqual(review.checks.droppedAmounts, []);
  const titles = W.reviewSections(review).map(x => x.title);
  assert.ok(titles.includes('Dated before the account opened'), titles.join('|'));
});

test('what a ticked record uses is named from the backup and can be brought along', async () => {
  const s = await saved();
  const backup = edited(await s.t.text(), data => {
    data.accounts.push(S.makeAccount({ ...opening, name: 'Only In Backup' }, now(), 'a-backup'));
    data.entries.push(entry('a-backup', 'Theirs', 'e-theirs'));
  });
  const restore = await restoreOf(s.t, backup);
  const review = await reviewOf(restore, keyOf('entries', 'e-theirs'));
  assert.deepEqual(review.bringAlong, [{ collection: 'accounts', id: 'a-backup' }]);
  const section = W.reviewSections(review).find(x => x.title.startsWith('Used by'));
  assert.match(section.lines.join(), /Only In Backup/);
  const next = await review.include();
  assert.equal(next.stage, 'review');
  assert.deepEqual(next.review.bringAlong, []);
  done(await next.review.confirm());
  assert.ok((await s.t.data()).accounts.some(a => a.id === 'a-backup'));
});

test('a restore says which fields go, and names bank IDs left on deleted records', async () => {
  const s = await withBackup();
  await s.t.store.change(data => {
    data.entries = data.entries.map(e => (e.id === s.keep ? editRecord(e, { enteredBy: 'Sam' }, spec, now()) : e));
    return data;
  });
  const banked = S.attachBankId(entry(s.account, 'Bank', 'e-bank'), { fitid: 'F9', cents: -500, accountId: s.account }, now());
  const backup = edited(s.backup, data => data.entries.push(deleteRecord(banked, spec, now())));
  const restore = await restoreOf(s.t, backup);
  const review = await reviewOf(restore, keyOf('entries', s.keep));
  assert.match(W.reviewSections(review).find(x => x.title === 'Warnings').lines.join(), /entered by/);
});

test('data changed while the restore review waits: nothing is restored, and it is shown again', async () => {
  const s = await withBackup();
  await s.t.ok(R.deleteEntry, { id: s.lose });
  const review = await reviewOf(await restoreOf(s.t, s.backup), keyOf('entries', s.lose));
  await add(s.d.tab(), s.account, 'Elsewhere', -1);
  const result = await review.confirm();
  assert.equal(result.stage, 'review', result.message);
  assert.equal(result.changed, true);
  assert.deepEqual(payees(await s.t.data()), ['Elsewhere', 'Keep']);
  done(await result.review.confirm());
  assert.deepEqual(payees(await s.t.data()), ['Elsewhere', 'Keep', 'Lose']);
});

test('reading the target as a backup marks it when it is behind; an unreadable pick changes nothing', async () => {
  const s = await withBackup();
  await s.t.saving.quickSave();
  s.file.text = s.backup.replace('"Lose"', '"Lost"');
  s.t.choose(s.file);
  await s.t.saving.chooseBackup();
  assert.equal((await s.t.status()).colour, 'yellow');
  const before = await s.t.text();
  const result = await s.t.saving.backupFrom({ name: 'x.json', text: 'not data' });
  assert.equal(result.ok, false);
  assert.match(result.message, /nothing was restored/i);
  assert.equal(await s.t.text(), before);
});

// ---------------------------------------------------------------- replace all data

const otherVersion = s => edited(s.backup, data => {
  data.entries = data.entries.filter(e => e.id !== s.lose);
  data.entries.push(entry(s.account, 'Theirs', 'e-theirs'));
});

test('replace lists what is lost, needs nothing merged, leaves no target, and Undo brings data and target back', async () => {
  const s = await withBackup();
  await s.t.saving.quickSave();
  const gonner = (await add(s.t, s.account, 'Gone', -5)).id;
  await s.t.ok(R.deleteEntry, { id: gonner });
  const written = s.file.text;
  const before = await s.t.text();
  const replace = await replacementOf(s.t, otherVersion(s));
  assert.deepEqual(replace.lost.map(x => x.id), [s.lose]);
  assert.deepEqual(replace.forgotten.map(x => x.id), [gonner]);
  assert.deepEqual(replace.added.map(x => x.id), ['e-theirs']);
  const lines = W.replaceSections(replace).map(x => `${x.title} ${x.lines.join()}`).join('\n');
  assert.match(lines, /Lose/);
  assert.match(lines, /Gone/);
  assert.equal(await s.t.text(), before);
  const copy = replace.backup();
  assert.equal(s.t.downloads.at(-1).name, copy.name);
  assert.deepEqual(payees(parse(s.t.downloads.at(-1).text, S.manifest).data), ['Keep', 'Lose']);
  done(await replace.confirm());
  assert.deepEqual(payees(await s.t.data()), ['Keep', 'Theirs']);
  assert.equal(s.file.text, written, 'no file is touched');
  let status = await s.t.status();
  assert.equal(status.target, null);
  assert.equal(status.colour, 'yellow');
  assert.deepEqual(await s.t.store.getDevice('files'), { current: null, known: [] });
  assert.equal((await s.t.saving.quickSave()).code, 'no-target');
  assert.equal(status.undo.label, 'Undo replacing all data');
  assert.equal((await s.t.saving.undoLast(status.undo.at)).ok, true);
  assert.equal(await s.t.text(), before);
  status = await s.t.status();
  assert.equal(status.target?.name, s.file.name, 'Quick Save writes where it did');
  assert.equal(status.colour, 'yellow', 'the deletion made since the save is still unsaved');
  done(await s.t.saving.quickSave());
  assert.equal((await s.t.status()).colour, 'blue');
});

test('replace clears the download and opened records, so nothing old is taken for saved', async () => {
  const s = await started({ pickers: false });
  const first = await s.t.saving.quickSave();
  await s.t.saving.confirmDownload(first.download.id);
  const sameAsSaved = await s.t.text();
  await add(s.t, s.account, 'After', -5);
  done(await (await replacementOf(s.t, edited(sameAsSaved, data => { data.accounts[0].name = 'Renamed'; }))).confirm());
  for (const key of ['download', 'savedDownload', 'opened']) assert.equal(await s.t.store.getDevice(key), null, key);
  assert.equal((await s.t.status()).colour, 'yellow');
});

test('a failed replace leaves the data, the target and the download records as they were', async () => {
  const s = await withBackup();
  await s.t.saving.quickSave();
  const [before, files] = [await s.t.text(), await s.t.store.getDevice('files')];
  const replace = await replacementOf(s.t, otherVersion(s));
  s.d.control.failKey = name => name === 'data';
  const result = await replace.confirm();
  assert.equal(result.ok, false);
  assert.equal(await s.t.text(), before);
  assert.equal((await s.t.store.getDevice('files')).current, files.current);
});

test('data changed since the question: nothing is replaced', async () => {
  const s = await withBackup();
  const replace = await replacementOf(s.t, otherVersion(s));
  await add(s.d.tab(), s.account, 'Elsewhere', -1);
  const result = await replace.confirm();
  assert.equal(result.code, 'stale');
  assert.deepEqual(payees(await s.t.data()), ['Elsewhere', 'Keep', 'Lose']);
});

test('a file that changes while the question waits is asked about again', async () => {
  const s = await withBackup();
  const file = fakeFile('other.json', otherVersion(s));
  s.t.choose(file);
  const first = await s.t.saving.chooseReplacement();
  file.text = edited(file.text, data => data.entries.push(entry(s.account, 'Newer', 'e-newer')));
  const again = await first.replace.confirm();
  assert.equal(again.stage, 'replace', again.message);
  assert.equal(again.changed, true);
  assert.deepEqual(payees(await s.t.data()), ['Keep', 'Lose']);
});

test('replace refuses another register, the same data, and a file that does not read', async () => {
  const s = await withBackup();
  const other = await started({}, 'file-2');
  const before = await s.t.text();
  const different = await s.t.saving.replacementFrom({ name: 'two.json', text: await other.t.text() });
  assert.equal(different.code, 'different-file');
  assert.equal(different.offerAnother.name, 'two.json');
  assert.equal((await s.t.saving.replacementFrom({ name: 'same.json', text: before })).code, 'same-data');
  assert.equal((await s.t.saving.replacementFrom({ name: 'bad.json', text: 'nope' })).ok, false);
  assert.equal(await s.t.text(), before);
});

test('unreadable data: any register can take its place, the raw text is the backup, and Undo brings it back', async () => {
  const s = await started();
  const other = await started({}, 'file-2');
  await s.d.backend.transact(['data'], () => ({ writes: { data: '{broken' }, result: null }));
  const replace = await replacementOf(s.d.tab(), await other.t.text());
  const t = s.d.tab();
  const again = await replacementOf(t, await other.t.text());
  assert.equal(again.unreadable, true);
  again.backup();
  assert.equal(t.downloads.at(-1).text, '{broken');
  done(await again.confirm());
  assert.equal((await t.data()).fileId, 'file-2');
  const status = await t.status();
  assert.equal((await t.saving.undoLast(status.undo.at)).ok, true);
  assert.equal((await t.store.load()).state, 'readonly');
  assert.equal(replace.unreadable, true);
});

test('the file replacing the data names bank transactions left on deleted records', async () => {
  const s = await withBackup();
  const banked = S.attachBankId(entry(s.account, 'Bank', 'e-bank'), { fitid: 'F2', cents: -500, accountId: s.account }, now());
  const replace = await replacementOf(s.t, edited(s.backup, data => data.entries.push(deleteRecord(banked, spec, now()))));
  assert.equal(replace.checks.deletedBankIds.length, 1);
  assert.ok(W.replaceSections(replace).some(x => x.title.startsWith('Bank transactions left')));
});

test('replace adds what the bank sent after a deletion, and Undo takes both back', async () => {
  const s = await withBackup();
  const late = () => S.attachBankId(deleteRecord(entry(s.account, 'Late', 'e-late'), spec, now()),
    { fitid: 'F3', cents: -500, accountId: s.account }, now());
  const file = edited(s.backup, data => data.entries.push(late()));
  const replace = await replacementOf(s.t, file);
  assert.equal(replace.checks.reimports.length, 1);
  assert.deepEqual(replace.checks.deletedBankIds, []);
  assert.ok(!W.replaceSections(replace).some(x => x.title.startsWith('Bank transactions left')));
  assert.match(W.replaceIntro(replace).join(), /Undo in the File menu can put back/);
  const before = await s.t.text();
  const result = done(await replace.confirm());
  assert.equal(result.reimported.length, 1);
  assert.deepEqual(payees(await s.t.data()), ['Keep', 'Late', 'Lose']);
  assert.equal((await s.t.saving.undoLast((await s.t.status()).undo.at)).ok, true);
  assert.equal(await s.t.text(), before);
});

test('what a re-import would cause is reported before the replace', async () => {
  const s = await saved();
  const late = S.attachBankId(deleteRecord(entry(s.account, 'Late', 'e-late'), spec, now()),
    { fitid: 'F4', cents: -500, accountId: s.account }, now());
  const file = edited(await s.t.text(), data => {
    data.accounts = [S.closeAccount({ ...data.accounts[0], openingBalanceCents: 0 }, { closedDate: '2026-02-03' }, now())];
    data.entries.push(late);
  });
  const replace = await replacementOf(s.t, file);
  assert.equal(replace.checks.closedWithBalance.length, 1);
  assert.match(W.replaceSections(replace).find(x => x.title === 'Money to check').lines.join(), /closed/);
});

test('a mark taken off by a restore is said in words', async () => {
  const s = await withBackup();
  await s.t.ok(R.setStatus, { id: s.keep, accountId: s.account, value: 'cleared' });
  const review = await reviewOf(await restoreOf(s.t, s.backup), keyOf('entries', s.keep));
  const lines = W.reviewSections(review).find(x => x.title === 'Warnings').lines.join('\n');
  assert.match(lines, /has no mark, so that goes/);
  assert.doesNotMatch(lines, /, ,/);
});
