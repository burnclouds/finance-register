// The list of unsaved changes, its per-line Undo, and the one-step Undo of a merge. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serialize } from '../app/kit/envelopes.js';
import { deleteRecord, editRecord, effectiveMark, liveIds, merge } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { openSaving } from '../app/js/saving.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { lineDetail, lineTitle, undoQuestion } from '../app/js/savewording.js';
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
const review = result => {
  assert.equal(result.ok, true, `${result.code} ${result.message}`);
  assert.equal(result.stage, 'review');
  return result.review;
};

// ---------------------------------------------------------------- status and memory
const spec = S.manifest.collections;
const listed = async t => {
  const found = await t.saving.changes();
  assert.equal(found.ok, true, found.message);
  return found;
};
const brief = lines => lines.map(l => `${l.kind} ${l.collection} ${l.now?.payee ?? l.now?.name ?? l.was?.payee ?? l.was?.name ?? ''}`).sort();
const lineOf = (found, id) => found.lines.find(l => l.id === id);
const undo = async (t, id, found) => {
  found ??= await listed(t);
  const line = lineOf(found, id);
  assert.ok(line, `no line for ${id}`);
  return t.saving.undoChange(found, line);
};
const refusedWith = async (t, id, code, found) => {
  const before = await t.text();
  const result = await undo(t, id, found);
  assert.equal(result.ok, false, 'it was undone');
  assert.equal(result.code, code, result.message);
  assert.ok(result.message.length > 20, 'a plain reason');
  assert.equal(await t.text(), before, 'nothing changed');
};
const record = async (t, collection, id) => (await t.data())[collection].find(r => r.id === id);
const resave = async t => done(await t.saving.quickSave());

// ---------------------------------------------------------------- the list

test('the list has a line for each record whose values differ, and the count is its length', async () => {
  const { t, account } = await saved();
  const one = (await add(t, account, 'Kept')).id;
  const two = (await add(t, account, 'Gone')).id;
  await resave(t);
  assert.deepEqual((await listed(t)).lines, []);
  await t.ok(R.editEntry, { id: one, memo: 'new' });
  await t.ok(R.deleteEntry, { id: two });
  await add(t, account, 'Added');
  const brief2 = (await add(t, account, 'Never')).id;
  await t.ok(R.deleteEntry, { id: brief2 });
  const found = await listed(t);
  assert.deepEqual(brief(found.lines), ['added entries Added', 'changed entries Kept', 'deleted entries Gone']);
  assert.equal((await t.status()).unsaved, found.lines.length);
  assert.equal(found.canUndo, true);
});

test('change times alone are no line: the button is yellow with nothing to list', async () => {
  const { t, account } = await saved();
  const { id } = await add(t, account, 'Same');
  await resave(t);
  await t.ok(R.editEntry, { id, memo: 'x' });
  await t.ok(R.editEntry, { id, memo: '' });
  assert.deepEqual((await listed(t)).lines, []);
  const status = await t.status();
  assert.deepEqual([status.colour, status.unsaved], ['yellow', 0]);
});

test('settings are listed as Changed, and can be put back', async () => {
  const { t } = await saved();
  assert.ok((await t.store.change(data => ({
    ...data, settings: editRecord(data.settings, { weekStart: 'monday' }, S.manifest.singletons.settings, now()),
  }))).ok);
  const found = await listed(t);
  assert.deepEqual(found.lines.map(l => [l.kind, l.collection]), [['changed', 'settings']]);
  assert.equal((await t.saving.undoChange(found, found.lines[0])).ok, true);
  assert.equal((await t.data()).settings.weekStart, 'sunday');
  assert.deepEqual((await listed(t)).lines, []);
});

// ---------------------------------------------------------------- undo of a line

test('undoing an add marks it deleted, and holds against the copy that had it', async () => {
  const { t, account } = await saved();
  const { id } = await add(t, account, 'Added');
  const before = parse(await t.text(), S.manifest).data;
  const result = await undo(t, id);
  assert.equal(result.ok, true, result.message);
  const after = await record(t, 'entries', id);
  assert.equal(Date.parse(after.deletedAt), Date.parse(after.updatedAt) + 1, 'just after the change undone');
  assert.deepEqual((await listed(t)).lines, []);
  const next = parse(await t.text(), S.manifest).data;
  for (const merged of [merge(next, before, S.manifest), merge(before, next, S.manifest)]) {
    assert.ok(merged.result.entries.find(e => e.id === id).deletedAt);
  }
});

test('undoing a change or a deletion puts the saved values back, and a later edit elsewhere still wins', async () => {
  const { t, account, file } = await saved();
  const one = (await add(t, account, 'One')).id;
  const two = (await add(t, account, 'Two')).id;
  await resave(t);
  await t.ok(R.editEntry, { id: one, memo: 'mine', payee: 'Renamed' });
  await t.ok(R.deleteEntry, { id: two });
  const had = parse(await t.text(), S.manifest).data;
  assert.equal((await undo(t, one)).ok, true);
  assert.equal((await undo(t, two)).ok, true);
  assert.deepEqual(payees(await t.data()), ['One', 'Two']);
  assert.equal((await record(t, 'entries', one)).memo, '');
  assert.ok((await record(t, 'entries', two)).deletedAt, 'the deletion mark stays');
  assert.deepEqual((await listed(t)).lines, []);
  const next = parse(await t.text(), S.manifest).data;
  for (const merged of [merge(next, had, S.manifest), merge(had, next, S.manifest)]) {
    assert.deepEqual(payees(merged.result), ['One', 'Two']);
  }
  // Another device edits the saved file later than the change that was reversed.
  const other = parse(file.text, S.manifest).data;
  other.entries = other.entries.map(e => (e.id === one ? editRecord(e, { memo: 'theirs' }, spec.entries, now()) : e));
  assert.equal(merge(next, other, S.manifest).result.entries.find(e => e.id === one).memo, 'theirs');
});

test('a reconciled mark holds again after the change under it is undone', async () => {
  const { t, account } = await saved();
  const { id } = await add(t, account, 'Marked');
  await t.ok(R.setStatus, { id, accountId: account, value: 'reconciled' });
  await resave(t);
  const ask = await R.run(t.store, R.editEntry, { id, memo: 'x' }, now());
  await t.ok(R.editEntry, { id, memo: 'x', confirm: ask.confirm });
  assert.equal((await undo(t, id)).ok, true);
  assert.equal(effectiveMark(await record(t, 'entries', id), spec.entries, 'status'), 'reconciled');
});

// ---------------------------------------------------------------- refusals

test('refused when the record changed since it was listed', async () => {
  const { t, account } = await saved();
  const { id } = await add(t, account, 'Added');
  const found = await listed(t);
  await t.ok(R.editEntry, { id, memo: 'since' });
  await refusedWith(t, id, 'moved', found);
});

test('refused when the baseline changed since it was listed', async () => {
  const { t, account } = await saved();
  const { id } = await add(t, account, 'Added');
  const found = await listed(t);
  await resave(t);
  await refusedWith(t, id, 'moved', found);
});

test('refused where it would count money twice', async () => {
  const { t, account } = await saved();
  const { id } = await add(t, account, 'Out');
  await resave(t);
  await t.ok(R.deleteEntry, { id });
  assert.ok((await t.store.change(data => ({
    ...data,
    entries: [...data.entries, S.makeEntry(
      { accountId: account, date: '2026-02-01', payee: 'Again', amountCents: -1000, reimportedFrom: id }, now(), 'again')],
  }))).ok);
  await refusedWith(t, id, 'double-counted');
  assert.equal((await undo(t, 'again')).ok, true);
  assert.equal((await undo(t, id)).ok, true);
  assert.deepEqual(payees(await t.data()), ['Out']);
});

test('refused where putting a record back would double a bank ID', async () => {
  const { t, account } = await saved();
  const bank = record => S.attachBankId(record, { fitid: 'F1', cents: -500, accountId: account }, now());
  assert.ok((await t.store.change(data => ({
    ...data, entries: [...data.entries, bank(entry(account, 'First', 'e1'))],
  }))).ok);
  await resave(t);
  await t.ok(R.deleteEntry, { id: 'e1' });
  assert.ok((await t.store.change(data => ({
    ...data, entries: [...data.entries, bank(entry(account, 'Second', 'e2'))],
  }))).ok);
  await refusedWith(t, 'e1', 'duplicate-bank-id');
});

test('refused where putting a record back would refer to something deleted', async () => {
  const { t, account } = await saved();
  const category = (await t.ok(R.addCategory, { name: 'Food', kind: 'expense' })).id;
  const { id } = await add(t, account, 'Shop');
  await t.ok(R.editEntry, { id, categoryId: category });
  await resave(t);
  await t.ok(R.editEntry, { id, categoryId: '' });
  assert.ok((await t.store.change(data => ({
    ...data, categories: data.categories.map(c => deleteRecord(c, spec.categories, now())),
  }))).ok);
  await refusedWith(t, id, 'missing-reference');
});

test('refused for an account or category in use; its Undo works once nothing uses it', async () => {
  const { t } = await saved();
  const account = (await t.ok(R.addAccount, { ...opening, name: 'New one' })).id;
  const category = (await t.ok(R.addCategory, { name: 'Food', kind: 'expense' })).id;
  const { id } = await t.ok(R.addEntry,
    { accountId: account, date: '2026-02-01', payee: 'Shop', amountCents: -100, categoryId: category });
  await refusedWith(t, account, 'in-use');
  await refusedWith(t, category, 'in-use');
  assert.equal((await undo(t, id)).ok, true);
  assert.equal((await undo(t, account)).ok, true);
  assert.equal((await undo(t, category)).ok, true);
  assert.deepEqual((await listed(t)).lines, []);
});

test('there is no Undo without a target', async () => {
  const { t, account } = await started();
  const found = await listed(t);
  assert.equal(found.canUndo, false);
  assert.deepEqual(found.lines.map(l => l.kind), ['added']);
  await refusedWith(t, account, 'no-target', found);
});

test('an unsaved close: its transfer has no Undo until the close is undone; the two are listed apart', async () => {
  const { t, account } = await saved();
  const other = (await t.ok(R.addAccount, { ...opening, name: 'Other' })).id;
  await resave(t);
  const closing = await t.ok(R.closeAccount,
    { id: account, closedDate: '2026-03-01', settle: 'transfer', otherAccountId: other, balanceCents: 100000 });
  const found = await listed(t);
  assert.deepEqual(found.lines.map(l => l.id).sort(), [account, closing.movedId].sort());
  await refusedWith(t, closing.movedId, 'closing', found);
  assert.equal((await undo(t, account)).ok, true);
  assert.equal((await record(t, 'accounts', account)).status, 'active');
  assert.equal((await record(t, 'accounts', account)).closedDate, undefined);
  assert.equal((await undo(t, closing.movedId)).ok, true);
  assert.deepEqual((await listed(t)).lines, []);
});

test('refused where a closed account would be left with a balance', async () => {
  const { t, account } = await saved();
  await t.ok(R.closeAccount, { id: account, closedDate: '2026-03-01', settle: 'adjust', balanceCents: 100000 });
  await resave(t);
  await t.ok(R.reopenAccount, { id: account });
  const plus = (await add(t, account, 'Plus', 1000)).id;
  await add(t, account, 'Minus', -1000);
  await t.ok(R.closeAccount, { id: account, closedDate: '2026-03-01' });
  await refusedWith(t, plus, 'closed-balance');
});

test('refused where the kit would refuse: a record of another kind', async () => {
  const { t, account } = await saved();
  const other = (await t.ok(R.addAccount, { ...opening, name: 'Other' })).id;
  const { id } = await add(t, account, 'Typed');
  const was = parse(await t.text(), S.manifest).data;
  const is = structuredClone(was);
  is.entries = [S.makeTransfer({ fromAccountId: account, toAccountId: other, amountCents: 5, date: '2026-02-01' },
    new Date(clock += 1000), id)];
  const result = undoLine(is, was, changeLines(is, was).find(l => l.id === id));
  assert.deepEqual([result.ok, result.code], [false, 'kind-differs']);
});

test('conversion pairs undo together, from either line', async () => {
  for (const pick of ['old', 'new']) {
    const { t, account } = await saved();
    const other = (await t.ok(R.addAccount, { ...opening, name: 'Other' })).id;
    const { id } = await add(t, account, 'Out');
    await resave(t);
    const ask = await R.run(t.store, R.toTransfer, { id, otherAccountId: other }, now());
    const made = (await t.ok(R.toTransfer, { id, otherAccountId: other, confirm: ask.confirm })).id;
    const found = await listed(t);
    assert.deepEqual(found.lines.map(l => l.kind).sort(), ['added', 'deleted']);
    assert.equal((await undo(t, pick === 'old' ? id : made, found)).ok, true);
    assert.deepEqual(payees(await t.data()), ['Out']);
    assert.equal((await record(t, 'entries', id)).convertedTo, undefined);
    assert.ok((await record(t, 'entries', made)).deletedAt);
    assert.deepEqual((await listed(t)).lines, []);
  }
});

// ---------------------------------------------------------------- the one-step undo

test('the one-step undo is named for what it reverses; records only in the file are said so', async () => {
  const { t, account, file } = await saved();
  assert.equal((await t.status()).undo, null);
  file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
  done(await review(await t.open(file)).confirm());
  const { undo: offered } = await t.status();
  assert.equal(offered.label, 'Undo opening register.json');
  const result = await t.saving.undoLast(offered.at);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.kind, 'merge');
  assert.deepEqual(payees(await t.data()), []);
  const found = await listed(t);
  assert.deepEqual(found.lines.map(l => [l.kind, l.id]), [['file', 'e-there']]);
  await refusedWith(t, 'e-there', 'in-file', found);
  assert.equal((await t.status()).undo, null);
});

test('after an undone merge of a newer version the file is said to hold it, with no Undo', async () => {
  const { t, account, file } = await saved();
  const { id } = await add(t, account, 'Original');
  await resave(t);
  file.text = edited(file.text, data => {
    data.entries = data.entries.map(e => editRecord(e, { memo: 'theirs' }, spec.entries, now()));
  });
  done(await review(await t.open(file)).confirm());
  assert.equal((await t.saving.undoLast((await t.status()).undo.at)).ok, true);
  assert.deepEqual((await listed(t)).lines.map(l => [l.kind, l.id]), [['file', id]]);
});

test('Quick Save names its merge, and the undo is gone once the data has changed', async () => {
  const { t, account, file } = await saved();
  file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
  done(await review(await t.saving.quickSave()).confirm());
  const { undo: offered } = await t.status();
  assert.equal(offered.label, 'Undo the Quick Save merge');
  await add(t, account, 'More');
  assert.equal((await t.status()).undo, null);
  const result = await t.saving.undoLast(offered.at);
  assert.equal(result.ok, false);
  assert.deepEqual(payees(await t.data()), ['More', 'There']);
});

// ---------------------------------------------------------------- what the screen says before an Undo

const said = async (t, id) => {
  const found = await listed(t);
  const line = lineOf(found, id);
  return { title: lineTitle(found, line), detail: lineDetail(found, line), question: undoQuestion(found, line).join(' ') };
};

test('an entry edited and then deleted is named by the saved values, and the lost edit is said', async () => {
  const { t, account } = await saved();
  const { id } = await add(t, account, 'Original', -1000);
  await resave(t);
  await t.ok(R.editEntry, { id, payee: 'Edited', amountCents: -5000 });
  await t.ok(R.deleteEntry, { id });
  const { title, question } = await said(t, id);
  assert.match(title, /Deleted.*Original.*10\.00/);
  assert.match(question, /Bring back.*Original.*10\.00/);
  assert.match(question, /not kept.*Edited/);
});

const convertBoth = async (t, id, account, other) => {
  let ask = await R.run(t.store, R.toTransfer, { id, otherAccountId: other }, now());
  const made = (await t.ok(R.toTransfer, { id, otherAccountId: other, confirm: ask.confirm })).id;
  ask = await R.run(t.store, R.toEntry, { id: made, accountId: account, payee: 'Back' }, now());
  return (await t.ok(R.toEntry, { id: made, accountId: account, payee: 'Back', confirm: ask.confirm })).id;
};

test('converted twice: the original comes back, and it does not say neither will be left', async () => {
  const { t, account } = await saved();
  const other = (await t.ok(R.addAccount, { ...opening, name: 'Other' })).id;
  const { id } = await add(t, account, 'Out');
  await resave(t);
  const last = await convertBoth(t, id, account, other);
  const { question } = await said(t, last);
  assert.match(question, /Bring back/);
  assert.doesNotMatch(question, /neither record will be left/);
  assert.equal((await undo(t, last)).ok, true);
  assert.deepEqual(payees(await t.data()), ['Out']);
});

test('an original added since the save and then converted: it says neither record will be left', async () => {
  const { t, account } = await saved();
  const other = (await t.ok(R.addAccount, { ...opening, name: 'Other' })).id;
  await resave(t);
  const { id } = await add(t, account, 'Fresh');
  const ask = await R.run(t.store, R.toTransfer, { id, otherAccountId: other }, now());
  const made = (await t.ok(R.toTransfer, { id, otherAccountId: other, confirm: ask.confirm })).id;
  assert.match((await said(t, made)).question, /neither record will be left/);
});

test('after an undone merge of a deletion, the line says the saved file has it deleted', async () => {
  const { t, account, file } = await saved();
  const { id } = await add(t, account, 'Doomed');
  await resave(t);
  file.text = edited(file.text, data => {
    data.entries = data.entries.map(e => deleteRecord(e, spec.entries, now()));
  });
  done(await review(await t.open(file)).confirm());
  assert.equal((await t.saving.undoLast((await t.status()).undo.at)).ok, true);
  const { title, detail } = await said(t, id);
  assert.match(title, /^Deleted in the saved file: .*Doomed/);
  assert.match(detail, /next Quick Save will offer/);
  assert.doesNotMatch(detail, /newer version/);
});

test('a label that cannot be stored does not stop a save', async () => {
  const { d, t, account, file } = await saved();
  file.text = edited(file.text, data => data.entries.push(entry(account, 'There', 'e-there')));
  const asked = review(await t.saving.quickSave());
  d.control.failKey = name => name === 'device:undoFrom';
  done(await asked.confirm());
  assert.equal(fileData(file).entries.length, 1);
});
