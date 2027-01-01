// Slice 9 task 3: Undo that puts the saved state back, one-write saves, and what the screens say. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serialize } from '../app/kit/envelopes.js';
import { deleteRecord, editRecord, effectiveMark, liveIds, merge } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as RC from '../app/js/recurringcommands.js';
import * as W from '../app/js/savewording.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { openCalculatorState } from '../app/js/calculators.js';
import { openSaving } from '../app/js/saving.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { document, install, settle } from './dom-stub.js';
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
    const calls = { forgot: 0, left: 0 };
    const saving = openSaving({
      store, env, locks, folder: '/t/', now, download: (text, name) => downloads.push({ text, name }),
      forget: () => { calls.forgot += 1; return true; }, left: () => { calls.left += 1; },
    });
    const t = {
      store, saving, env, downloads, calls,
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
  const out = await t.saving.undoChange(found, line);
  if (!out.ok && process.env.DBG) console.log(out);
  return out;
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

const { manifest } = S;
const dataOf = text => {
  const found = parse(text, manifest);
  assert.equal(found.ok, true, found.message);
  return found.data;
};
// Another device that opened `text`.
async function other(text) {
  const store = openStore({ manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(dataOf(text))).ok);
  return {
    store,
    async ok(command, input) {
      const result = await R.run(store, command, input, now());
      assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
      return result;
    },
    data: async () => (await store.load()).data,
  };
}
const change = async (t, edit) => {
  const result = await t.store.change(data => edit(data) ?? data);
  assert.ok(result.ok, result.message);
};
// Both ways round.
const merged = (a, b) => [merge(a, b, manifest, { now: now() }), merge(b, a, manifest, { now: now() })];
const liveOf = (data, collection, id) => (liveIds(data, manifest).get(collection).has(id)
  ? data[collection].find(r => r.id === id) : undefined);
const theirsStands = async (t, b, collection, id) => {
  const theirs = liveOf(await b.data(), collection, id);
  assert.ok(theirs, 'B holds it');
  for (const { result } of merged(await t.data(), await b.data())) {
    assert.deepEqual(liveOf(result, collection, id), theirs);
  }
};

const monthly = accountId => ({
  template: { type: 'entry', accountId, payee: 'Rent', amountCents: -5000, splits: [] },
  pattern: {
    frequency: 'monthlyDate', interval: 1, anchorDate: '2026-03-01', days: [1], weekend: 'keep', endRule: { type: 'never' },
  },
  today: '2026-02-01',
});
const accept = async (t, ruleId, key, date = key) => {
  const rule = (await t.data()).recurringRules.find(r => r.id === ruleId);
  return t.ok(RC.acceptItem, { ruleId, key, date, shown: RC.ruleToken(rule), today: '2026-04-01' });
};
const row = (over = {}) => ({ line: 2, date: '2026-02-02', payee: 'Example Grocer', memo: '', cents: -2500, ...over });
const importRows = (t, accountId, rows, choices = {}, importId = `i-${clock}`) => change(t, data => {
  const result = applyImport(data, planImport(data, accountId, rows), choices, now(), { importId });
  assert.equal(result.ok, true, result.message);
  return result.data;
});

// A register saved to a file, with a second account and two categories.
async function ready() {
  const s = await saved();
  const { t } = s;
  const second = (await t.ok(R.addAccount, { ...opening, name: 'Example Savings' })).id;
  const food = (await t.ok(R.addCategory, { name: 'Food', kind: 'expense' })).id;
  const fun = (await t.ok(R.addCategory, { name: 'Fun', kind: 'expense' })).id;
  await resave(t);
  return { ...s, second, food, fun };
}

// ---------------------------------------------------------------- what another device did stands

for (const what of ['changed', 'deleted']) {
  test(`a shared entry ${what} here and undone leaves the other device's earlier change standing`, async () => {
    const { t, account, file } = await ready();
    const { id } = await add(t, account, 'Shared', -100);
    await resave(t);
    const b = await other(file.text);
    await b.ok(R.editEntry, { id, amountCents: -555 });
    if (what === 'changed') await t.ok(R.editEntry, { id, amountCents: -700 });
    else await t.ok(R.deleteEntry, { id });
    assert.equal((await undo(t, id)).ok, true);
    assert.deepEqual(await record(t, 'entries', id), dataOf(file.text).entries.find(e => e.id === id));
    await theirsStands(t, b, 'entries', id);
  });
}

test('an accepted repeating item and a month budget made on both devices: Undo here keeps the other one', async () => {
  const { t, account, file, food } = await ready();
  const rule = (await t.ok(RC.saveRule, monthly(account))).id;
  await resave(t);
  const b = await other(file.text);
  const entryId = `rec:${rule}:2026-03-01`;
  const bm = `bm:2026-02:${food}`;
  const ab = `ab:2026:${food}`;
  for (const one of [b, t]) {
    await accept(one, rule, '2026-03-01');
    await one.ok(R.setMonthBudget, { month: '2026-02', categoryId: food, cents: 4000 });
    await one.ok(R.setYearBudget, { year: 2026, categoryId: food, cents: 12000, clear: false, overrides: [] });
  }
  for (const id of [entryId, bm, ab]) assert.equal((await undo(t, id)).ok, true, id);
  assert.deepEqual((await listed(t)).lines, []);
  await theirsStands(t, b, 'entries', entryId);
  await theirsStands(t, b, 'budgetMonths', bm);
  await theirsStands(t, b, 'annualBudgets', ab);
});

test('an imported row, a payee name and a conversion made on both devices: Undo here keeps the other one', async () => {
  const { t, account, second, file } = await ready();
  const { id } = await add(t, account, 'Out');
  await resave(t);
  const b = await other(file.text);
  const rows = [row({ fitid: 'F1' })];
  const alias = data => ({ ...data, aliases: [...data.aliases, S.makeAlias({ name: 'EXMPL', sameAs: 'Example' }, now())] });
  let made;
  for (const one of [b, t]) {
    await importRows(one, account, rows);
    await change(one, alias);
    const ask = await R.run(one.store, R.toTransfer, { id, otherAccountId: second }, now());
    made = (await one.ok(R.toTransfer, { id, otherAccountId: second, confirm: ask.confirm })).id;
  }
  const imported = (await t.data()).entries.find(e => e.imports?.length).id;
  const aliased = (await t.data()).aliases[0].id;
  for (const one of [imported, aliased, made]) assert.equal((await undo(t, one)).ok, true, one);
  assert.deepEqual((await listed(t)).lines, []);
  assert.equal((await t.data()).entries.some(e => e.id === imported || e.id === made), false, 'removed, not marked');
  await theirsStands(t, b, 'entries', imported);
  await theirsStands(t, b, 'entries', made);
  await theirsStands(t, b, 'aliases', aliased);
});

// ---------------------------------------------------------------- the saved state, exactly

test('an undone record equals the saved one, one brought back from deleted included', async () => {
  const { t, account, file } = await ready();
  const { id } = await add(t, account, 'Gone');
  await t.ok(R.deleteEntry, { id });
  // Never saved, so no line; put into the saved file by saving.
  await resave(t);
  const was = dataOf(file.text).entries.find(e => e.id === id);
  assert.ok(was.deletedAt);
  await change(t, data => ({
    ...data,
    entries: data.entries.map(e => (e.id === id ? { ...e, memo: 'back', updatedAt: now().toISOString() } : e)),
  }));
  assert.equal((await undo(t, id)).ok, true);
  assert.deepEqual(await record(t, 'entries', id), was);
  assert.deepEqual((await listed(t)).lines, []);
});

test('accept then Undo: it is due again, not under Skipped, and the question says so', async () => {
  const { t, account } = await ready();
  const rule = (await t.ok(RC.saveRule, monthly(account))).id;
  await resave(t);
  await accept(t, rule, '2026-03-01');
  const id = `rec:${rule}:2026-03-01`;
  assert.match((await said(t, id)).question, /will be due again/);
  assert.equal((await undo(t, id)).ok, true);
  const { queue } = await import('../app/js/recurring.js');
  const found = queue(await t.data(), '2026-03-01');
  assert.deepEqual([found.due.map(one => one.key), found.skipped], [['2026-03-01'], []]);
});

test('an added cover is removed by Undo, not marked deleted', async () => {
  const { t, account, food, fun } = await ready();
  await t.ok(R.setMonthBudget, { month: '2026-02', categoryId: fun, cents: 4000 });
  await t.ok(R.addEntry, { accountId: account, date: '2026-02-01', payee: 'Shop', amountCents: -100, categoryId: food });
  await t.ok(R.setMonthBudget, { month: '2026-02', categoryId: food, cents: 0 });
  await resave(t);
  const cover = (await t.ok(R.coverOverspend,
    { month: '2026-02', targetId: food, sourceId: fun, cents: 100, shortfallCents: 100 })).id;
  assert.equal((await undo(t, cover)).ok, true);
  assert.deepEqual((await t.data()).budgetCovers, []);
});

for (const paired of [false, true]) {
  test(`an imported row ${paired ? 'paired' : 'converted'} and undone leaves no mark that deletes the other import`, async () => {
    const { t, account, second, file } = await ready();
    const b = await other(file.text);
    const out = [row({ fitid: 'OUT' })];
    const into = [row({ fitid: 'IN', cents: 2500 })];
    await importRows(b, account, out);
    await importRows(b, second, into);
    await importRows(t, account, out);
    const find = async cents => (await t.data()).entries.find(e => e.amountCents === cents);
    const outId = (await find(-2500)).id;
    let made;
    if (paired) {
      await importRows(t, second, into);
      const inId = (await find(2500)).id;
      await change(t, data => S.convertPairToTransfer(data, { outId, inId, noteId: 'n1' }, now()).data);
      made = `conv:${outId}`;
    } else {
      const ask = await R.run(t.store, R.toTransfer, { id: outId, otherAccountId: second }, now());
      made = (await t.ok(R.toTransfer, { id: outId, otherAccountId: second, confirm: ask.confirm })).id;
    }
    assert.equal((await undo(t, made)).ok, true);
    const data = await t.data();
    assert.equal(data.entries.some(e => e.id === made), false);
    for (const theirs of (await b.data()).entries) {
      for (const { result } of merged(data, await b.data())) {
        assert.ok(liveOf(result, 'entries', theirs.id), `${theirs.id} stays live`);
      }
    }
  });
}

test('an entry added again by an import is marked deleted by Undo, and is not added a third time', async () => {
  const { t, account } = await ready();
  const bank = record => S.attachBankId(record, { fitid: 'F1', cents: -500, accountId: account }, now());
  // A deleted entry that the bank has sent since, saved so, and its re-import not yet written.
  await change(t, data => ({
    ...data, entries: [...data.entries, bank(deleteRecord(entry(account, 'Late', 'e1'), spec.entries, now()))],
  }));
  const target = (await t.store.getDevice('files')).current;
  assert.ok((await t.store.setLastSaved(`target:${target}`, await t.text())).ok);
  assert.equal((await t.saving.start()).reimported.length, 1);
  const again = (await t.data()).entries.find(e => e.reimportedFrom === 'e1');
  assert.ok(again, 'it was added again');
  assert.equal((await undo(t, again.id)).ok, true);
  assert.ok((await record(t, 'entries', again.id)).deletedAt);
  assert.deepEqual(S.reimports(await t.data()), []);
});

test('an added category or account: marked deleted while a deleted entry names it, refused while a live one does', async () => {
  const { t, account } = await ready();
  const category = (await t.ok(R.addCategory, { name: 'New', kind: 'expense' })).id;
  const { id } = await t.ok(R.addEntry,
    { accountId: account, date: '2026-02-01', payee: 'Shop', amountCents: -100, categoryId: category });
  await refusedWith(t, category, 'in-use');
  await t.ok(R.deleteEntry, { id });
  assert.equal((await undo(t, category)).ok, true);
  assert.ok((await record(t, 'categories', category)).deletedAt);
  const unused = (await t.ok(R.addCategory, { name: 'Unused', kind: 'expense' })).id;
  assert.equal((await undo(t, unused)).ok, true);
  assert.equal(await record(t, 'categories', unused), undefined);
});

// ---------------------------------------------------------------- Undo of an import and of a Done

test('two imports on one entry are taken back latest first by their times, whatever order the list is in', async () => {
  const { t, account, file } = await ready();
  const { id } = await add(t, account, 'Example Grocer', -2500);
  await resave(t);
  const was = dataOf(file.text).entries.find(e => e.id === id);
  // The second takes over the ID the first one's app-made one held. Its note sorts before the first's.
  await importRows(t, account, [row()], { 0: 'match' }, 'first');
  await importRows(t, account, [row({ txId: 'T1' })], { 0: 'match' }, 'second');
  const held = await record(t, 'entries', id);
  assert.deepEqual(held.imports.map(one => one.id), ['second', 'first']);
  assert.equal(held.txId, 'T1');
  assert.equal((await undo(t, id)).ok, true);
  assert.deepEqual(await record(t, 'entries', id), was);
});

test('Undo of an import after a merge takes only this device’s import, and keeps a hand edit', async () => {
  const { t, account, file } = await ready();
  const { id } = await add(t, account, 'Example Grocer', -2500);
  await resave(t);
  const b = await other(file.text);
  await importRows(b, account, [row()], { 0: 'match' }, 'theirs');
  file.text = serialize(await b.data());
  done(await review(await t.saving.quickSave()).confirm());
  await importRows(t, account, [row({ txId: 'T1' })], { 0: 'match' }, 'mine');
  await t.ok(R.editEntry, { id, memo: 'by hand' });
  assert.equal((await undo(t, id)).ok, true);
  const after = await record(t, 'entries', id);
  assert.deepEqual([after.memo, after.imports.map(one => one.id)], ['by hand', ['theirs']]);
});

test('Undo of a Done puts its marks back as saved, and keeps a tick made before it', async () => {
  const { t, account, file } = await ready();
  const { id } = await add(t, account, 'Ticked');
  await resave(t);
  await t.ok(R.setStatus, { id, accountId: account, value: 'cleared' });
  await t.ok(R.finishReconcile,
    { accountId: account, statementDate: '2026-02-28', endingBalanceCents: 99000, ticked: [[id, -1000]] });
  const line = (await listed(t)).lines.find(l => l.collection === 'statementCheckpoints');
  assert.equal((await t.saving.undoChange(await listed(t), line)).ok, true);
  assert.deepEqual((await t.data()).statementCheckpoints, []);
  assert.equal(effectiveMark(await record(t, 'entries', id), spec.entries, 'status'), 'cleared');
  assert.equal((await undo(t, id)).ok, true);
  assert.deepEqual(await record(t, 'entries', id), dataOf(file.text).entries.find(e => e.id === id));
});

// ---------------------------------------------------------------- a changed schedule

for (const how of ['accepted', 'answered']) {
  test(`Undo of a schedule change is refused while an ${how} entry stands for a date of the new one only`, async () => {
    const { t, account } = await ready();
    const rule = (await t.ok(RC.saveRule, monthly(account))).id;
    await resave(t);
    const held = async () => (await t.data()).recurringRules.find(r => r.id === rule);
    const moved = { ...monthly(account), pattern: { ...monthly(account).pattern, days: [15] } };
    const edit = { ...moved, id: rule, shown: RC.ruleToken(await held()) };
    const ask = await R.run(t.store, RC.saveRule, edit, now());
    if (!ask.ok) await t.ok(RC.saveRule, { ...edit, confirm: ask.confirm });
    let entryId = `rec:${rule}:2026-03-15`;
    if (how === 'accepted') await accept(t, rule, '2026-03-15');
    else {
      entryId = (await add(t, account, 'Rent', -5000)).id;
      await change(t, data => ({
        ...data,
        entries: data.entries.map(e => (e.id === entryId
          ? editRecord(e, { answers: `rec:${rule}:2026-03-15` }, spec.entries, now()) : e)),
      }));
    }
    await refusedWith(t, rule, 'accepted-since');
    assert.match((await undo(t, rule)).message, /Undo the entry dated .* first\. It was accepted under the new schedule\./);
    assert.equal((await undo(t, entryId)).ok, true);
    assert.equal((await undo(t, rule)).ok, true);
  });
}

test('Undo of a schedule change is allowed for a date both schedules have', async () => {
  const { t, account } = await ready();
  const rule = (await t.ok(RC.saveRule, monthly(account))).id;
  await resave(t);
  const held = (await t.data()).recurringRules.find(r => r.id === rule);
  const both = { ...monthly(account), pattern: { ...monthly(account).pattern, days: [1, 15] } };
  const edit = { ...both, id: rule, shown: RC.ruleToken(held) };
  const ask = await R.run(t.store, RC.saveRule, edit, now());
  if (!ask.ok) await t.ok(RC.saveRule, { ...edit, confirm: ask.confirm });
  await accept(t, rule, '2026-03-01');
  assert.equal((await undo(t, rule)).ok, true);
});

// ---------------------------------------------------------------- version 1 data

test('covers made under version 1 and not saved still undo together after the update', () => {
  const at = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
  const v1 = data => JSON.stringify({ ...data, schemaVersion: 1 });
  const base = {
    ...S.createRegister({ fileId: 'file-1' }),
    categories: ['c1', 'c2'].map(id => S.makeCategory({ name: id }, at(1), id)),
    budgetMonths: ['c1', 'c2'].map(id => S.makeBudgetMonth({ month: '2026-02', categoryId: id, budgetedCents: 1000 }, at(2))),
  };
  const later = {
    ...base,
    budgetMonths: base.budgetMonths.map((one, i) => ({
      ...one, budgetedCents: i ? 900 : 1100, covers: ['cover-1'], updatedAt: at(3),
    })),
  };
  const [was, is] = [dataOf(v1(base)), dataOf(v1(later))];
  const lines = changeLines(is, was);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].together.length, 2);
  const result = undoLine(is, was, lines[0]);
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(result.data.budgetMonths, was.budgetMonths);
});

// Puts version 1 text where the store keeps the data.
const putRaw = (d, text) => d.backend.transact(['data'], () => ({ writes: { data: text }, result: null }));
const asV1 = text => `${JSON.stringify({ ...JSON.parse(text), schemaVersion: 1 }, null, 2)}\n`;
const version = text => JSON.parse(text).schemaVersion;

test('stored version 1 data is never written out as version 1', async () => {
  const { d, t, account, file } = await saved();
  await add(t, account, 'One');
  await resave(t);
  await putRaw(d, asV1(file.text));
  done(await t.saving.quickSave());
  assert.equal(version(file.text), 4);
  await putRaw(d, asV1(file.text));
  await t.saving.saveCopy();
  assert.equal(version(t.downloads.at(-1).text), 4);
  const fresh = fakeFile('new.json');
  done(await t.saveAs(fresh));
  assert.equal(version(fresh.text), 4);
});

test('a version 1 file, with everything else version 1, is written as version 4 with nothing asked', async () => {
  const { d, t, account, file } = await saved();
  await add(t, account, 'One');
  await resave(t);
  const old = asV1(file.text);
  file.text = old;
  await putRaw(d, old);
  const id = (await t.store.getDevice('files')).current;
  assert.ok((await t.store.setLastSaved(`target:${id}`, old)).ok);
  done(await t.saving.quickSave());
  assert.equal(version(file.text), 4);
});

test('two imports noted on an entry, then Quick Save onto the older file: nothing is asked', async () => {
  const { t, account } = await ready();
  await add(t, account, 'Example Grocer', -2500);
  await importRows(t, account, [row()], { 0: 'match' }, 'one');
  await resave(t);
  await importRows(t, account, [row({ txId: 'T1' })], { 0: 'match' }, 'two');
  done(await t.saving.quickSave());
});

test('two devices each import: both notes survive, and a row without a bank ID reads as imported', async () => {
  const { t, account, file } = await ready();
  const { id } = await add(t, account, 'Example Grocer', -2500);
  // The field is taken, so each import can only remember its row.
  await change(t, data => ({
    ...data,
    entries: data.entries.map(e => (e.id === id
      ? S.attachBankId(e, { txId: 'T0', cents: -2500, accountId: account }, now()) : e)),
  }));
  await resave(t);
  const b = await other(file.text);
  await importRows(b, account, [row({ payee: 'GRC' })], { 0: 'match' }, 'b');
  await importRows(t, account, [row()], { 0: 'match' }, 'a');
  for (const { result } of merged(await t.data(), await b.data())) {
    assert.deepEqual(result.entries[0].imports.map(one => one.id).sort(), ['a', 'b']);
    for (const rows of [[row()], [row({ payee: 'GRC' })]]) {
      assert.equal(planImport(result, account, rows).items[0].class, 'imported');
    }
  }
});

// ---------------------------------------------------------------- the one-step Undo, and saves in one write

for (const pickers of [false, true]) {
  test(`Open on an empty device then Undo holds nothing (${pickers ? 'handle' : 'file box'})`, async () => {
    const source = await started({}, 'file-2');
    const text = await source.t.text();
    const d = device({ pickers });
    const t = d.tab();
    const asked = pickers ? await t.open(fakeFile('register.json', text)) : await t.saving.openText({ name: 'r.json', text });
    done(await review(asked).confirm());
    const { undo: offered } = await t.status();
    assert.equal(offered.label, pickers ? 'Undo opening register.json' : 'Undo opening r.json');
    assert.equal(offered.clears, true);
    assert.match(W.undoFileLines(offered.label, offered.clears).join(' '), /no register.*half typed/);
    const result = await t.saving.undoLast(offered.at);
    assert.equal(result.ok, true, result.message);
    assert.equal(result.left, true);
    assert.deepEqual(d.backend.dump(), {});
    assert.deepEqual(t.calls, { forgot: 1, left: 1 });
    assert.match(W.leftLines(result).join(' '), /no register again/);
  });
}

test('Undo of Open over a blank register is not said to clear anything', async () => {
  const source = await started({}, 'file-2');
  const d = device();
  const t = d.tab();
  assert.ok((await t.store.create(S.createRegister({ fileId: 'blank' }))).ok);
  done(await review(await t.open(fakeFile('register.json', await source.t.text()))).confirm());
  const { undo: offered } = await t.status();
  assert.equal(Boolean(offered.clears), false);
  const result = await t.saving.undoLast(offered.at);
  assert.equal(Boolean(result.left), false);
  assert.equal((await t.data()).fileId, 'blank');
  assert.doesNotMatch(W.undoneLines(result).join(' '), /no register/);
});

// A file that will make Quick Save add an entry again.
async function reimportWaiting() {
  const s = await saved();
  const { t, account, file } = s;
  const { id } = await add(t, account, 'Imported');
  await resave(t);
  const text = await t.text();
  await t.ok(R.deleteEntry, { id });
  await resave(t);
  file.text = edited(text, data => {
    data.entries = data.entries.map(e => S.attachBankId(e, { fitid: 'F1', cents: -1000, accountId: account }, now()));
  });
  return { ...s, id };
}

test('a Quick Save that adds an entry again can still be undone, the addition with it', async () => {
  const { t } = await reimportWaiting();
  const before = await t.text();
  const asked = review(await t.saving.quickSave());
  assert.equal(Boolean(asked.endsUndo), false);
  assert.equal(done(await asked.confirm()).reimported.length, 1);
  const { undo: offered } = await t.status();
  assert.equal(offered.label, 'Undo the Quick Save merge');
  assert.equal((await t.saving.undoLast(offered.at)).ok, true);
  assert.equal(await t.text(), before);
});

for (const key of ['data', 'undo', 'device:files', 'lastSaved:']) {
  test(`storage failing at ${key} during a Quick Save merge leaves nothing half done`, async () => {
    const { d, t, file } = await reimportWaiting();
    const written = file.text;
    const asked = review(await t.saving.quickSave());
    // The review's own marking is in; only the apply is to fail.
    const before = d.backend.dump();
    d.control.failKey = name => name.startsWith(key);
    assert.equal((await asked.confirm()).ok, false);
    assert.deepEqual(d.backend.dump(), before);
    assert.equal(file.text, written);
  });
  test(`storage failing at ${key} during Open leaves nothing half done`, async () => {
    const source = await started({}, 'file-2');
    const d = device();
    const t = d.tab();
    assert.ok((await t.store.create(S.createRegister({ fileId: 'blank' }))).ok);
    const asked = review(await t.open(fakeFile('register.json', await source.t.text())));
    const before = d.backend.dump();
    d.control.failKey = name => name.startsWith(key);
    assert.equal((await asked.confirm()).ok, false);
    assert.deepEqual(d.backend.dump(), before);
  });
}

test('calculator entries are kept for the register on show only, and still after a blank one takes a file’s identity', async () => {
  const store = openStore({ manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'blank' }))).ok);
  const first = openCalculatorState({ store, fileId: 'blank' });
  await first.ready;
  const file = openStore({ manifest, backend: memoryBackend(), now });
  assert.ok((await file.create(S.createRegister({ fileId: 'theirs' }))).ok);
  await R.run(file, R.addAccount, { ...opening, name: 'Example' }, now());
  const review = await store.previewMerge((await file.exportText()).text);
  assert.ok((await store.applyMerge(review)).ok);
  await first.set('loan', { amount: '1' });
  assert.equal(await store.getDevice('calculatorState:loan'), null, 'the old screen writes nothing');
  const second = openCalculatorState({ store, fileId: 'theirs' });
  await second.ready;
  await second.set('loan', { amount: '2' });
  assert.deepEqual(await store.getDevice('calculatorState:loan'), { fileId: 'theirs', values: { amount: '2' } });
});

// ---------------------------------------------------------------- what a review says

test('a reconciled mark that a later mark took the place of is said in plain words, in either direction', async () => {
  const { t, account, file } = await ready();
  const { id } = await add(t, account, 'Marked');
  await resave(t);
  const b = await other(file.text);
  await t.ok(R.setStatus, { id, accountId: account, value: 'reconciled' });
  await b.ok(R.setStatus, { id, accountId: account, value: 'cleared' });
  file.text = serialize(await b.data());
  const asked = review(await t.saving.quickSave());
  assert.equal(asked.warnings.some(w => w.type === 'markWeakened'), false);
  const text = W.reviewSections(asked).map(x => x.lines.join(' ')).join(' ');
  assert.match(text, /was reconciled on this device, but a later mark in the file is kept, so it reads cleared\. Reconcile it again if that is wrong\./);
  assert.doesNotMatch(text, /markWeakened/);
});

test('a category covered beyond what it had is named', () => {
  const names = W.lookup({ categories: [{ id: 'c1', name: 'Fun' }] });
  const lines = W.problemLines({
    doubleCounted: [], duplicateBankIds: [], closedWithBalance: [],
    overCovered: [{ month: '2026-02', categoryId: 'c1', cents: -250 }],
  }, names);
  assert.match(lines.join(), /Fun.*2026-02.*2\.50/);
});

const said = async (t, id) => {
  const found = await listed(t);
  const line = lineOf(found, id);
  return { title: W.lineTitle(found, line), question: W.undoQuestion(found, line).join(' ') };
};

test('with a written-over save waiting and nothing to list, the window points to the button that merges it', async () => {
  install();
  const { unsavedDialog } = await import('../app/js/ui/unsaved.js');
  for (const [destination, expected] of [['device', /press Merge written-over save/], ['drive', /Press Quick Save/]]) {
    const saving = {
      changes: async () => ({ ok: true, lines: [], canUndo: true }),
      status: async () => ({ colour: 'yellow', waiting: [{ name: 'a.json' }], destination }),
    };
    install();
    unsavedDialog({ saving, reload: async () => {} });
    await settle(() => /Nothing to list/.test(document.body.textContent));
    assert.match(document.body.textContent, expected);
    if (destination === 'device') assert.doesNotMatch(document.body.textContent, /Quick Save/);
  }
});

// "It will be due again" must be what the Undo really does.
async function dueCheck(t, ruleId, id, expected) {
  const { queue } = await import('../app/js/recurring.js');
  const { question } = await said(t, id);
  assert.equal(/due again/.test(question), expected, question);
  assert.equal((await undo(t, id)).ok, true);
  assert.equal(queue(await t.data(), '2026-03-01').due.some(one => one.rule.id === ruleId), expected);
}

test('a saved accept turned into a transfer and undone is not said to be due again', async () => {
  const { t, account, second } = await ready();
  const rule = (await t.ok(RC.saveRule, monthly(account))).id;
  await accept(t, rule, '2026-03-01');
  await resave(t);
  const id = `rec:${rule}:2026-03-01`;
  const ask = await R.run(t.store, R.toTransfer, { id, otherAccountId: second }, now());
  const made = (await t.ok(R.toTransfer, { id, otherAccountId: second, confirm: ask.confirm })).id;
  await dueCheck(t, rule, made, false);
});

test('a skipped item brought back and undone is skipped again, and not said to be due', async () => {
  const { t, account } = await ready();
  const rule = (await t.ok(RC.saveRule, monthly(account))).id;
  const held = (await t.data()).recurringRules.find(r => r.id === rule);
  await t.ok(RC.skipItem, { ruleId: rule, key: '2026-03-01', shown: RC.ruleToken(held), today: '2026-02-01' });
  await resave(t);
  await t.ok(RC.acceptItem, { ruleId: rule, key: '2026-03-01', date: '2026-03-01', bringBack: true, today: '2026-03-01' });
  await dueCheck(t, rule, `rec:${rule}:2026-03-01`, false);
});

test('an answer taken back by Undo, and an accept, are said to be due again', async () => {
  const { t, account } = await ready();
  const rule = (await t.ok(RC.saveRule, monthly(account))).id;
  const { id } = await add(t, account, 'Rent', -5000);
  await resave(t);
  await change(t, data => ({
    ...data,
    entries: data.entries.map(e => (e.id === id
      ? editRecord(e, { answers: `rec:${rule}:2026-03-01` }, spec.entries, now()) : e)),
  }));
  await dueCheck(t, rule, id, true);
});

test('a mark lost the other way, and one side of a transfer, are said with where they were', () => {
  const data = {
    accounts: [{ id: 'a1', name: 'Checking' }, { id: 'a2', name: 'Savings' }],
    categories: [],
    entries: [S.makeTransfer({ fromAccountId: 'a1', toAccountId: 'a2', amountCents: 5, date: '2026-02-01' }, now(), 'x')],
  };
  const review = {
    source: 'quick-save', added: [], changed: [], removed: [], restored: [], skipped: [], warnings: [],
    base: data, incoming: data, data,
    checks: {
      doubleCounted: [], duplicateBankIds: [], closedWithBalance: [], droppedAmounts: [], lostConversions: [],
      reimports: [], deletedBankIds: [], notReAdded: [], missingReferences: [],
      weakenedMarks: [{ id: 'x', group: 'to', from: 'incoming', reads: 'cleared' }],
    },
  };
  assert.match(W.reviewSections(review).map(one => one.lines.join(' ')).join(' '),
    /was reconciled in Savings in the file, but a later mark on this device is kept, so it reads cleared\./);
});

test('stored version 2 data is never written out as version 2', async () => {
  const { d, t, account, file } = await saved();
  await add(t, account, 'One');
  await resave(t);
  await putRaw(d, `${JSON.stringify({ ...JSON.parse(file.text), schemaVersion: 2 }, null, 2)}\n`);
  done(await t.saving.quickSave());
  assert.equal(version(file.text), 4);
});

test('each register command restores exactly one step and refreshes the unsaved count', async () => {
  const { t, account, d } = await saved();
  async function check(action) {
    const before = await t.text();
    const result = await action();
    const offered = (await t.status()).undo;
    assert.equal(offered.label, 'Undo the last change');
    assert.equal(d.backend.dump().undo.after, await t.text());
    assert.equal((await t.saving.undoLast(offered.at)).ok, true);
    assert.equal(await t.text(), before);
    assert.equal((await t.store.undo()).code, 'nothing-to-undo');
    return result;
  }
  await check(() => add(t, account, 'Paper'));
  assert.equal((await t.status()).unsaved, 0);
  const { id } = await add(t, account, 'Pencil');
  await check(() => t.ok(R.editEntry, { id, memo: 'Blue' }));
  await check(() => t.ok(R.deleteEntry, { id }));
  const tick = () => t.ok(R.setStatus, { id, accountId: account, value: 'cleared' });
  await check(tick);
  await tick();
  await check(() => t.ok(R.finishReconcile,
    { accountId: account, statementDate: '2026-02-28', endingBalanceCents: 99000, ticked: [[id, -1000]] }));
  const category = () => t.ok(R.addCategory, { name: 'Pens', kind: 'expense' });
  await check(category);
  const { id: categoryId } = await category();
  await check(() => t.ok(R.setMonthBudget, { month: '2026-02', categoryId, cents: 4000 }));
  const rule = (await t.ok(RC.saveRule, monthly(account))).id;
  await check(() => accept(t, rule, '2026-03-01'));
});

test('save ends a step and the next undo stops at the saved register', async () => {
  const { t, account, d, file } = await saved();
  await add(t, account, 'Paper');
  const offered = (await t.status()).undo;
  await resave(t);
  const baseline = await t.text();
  assert.equal(d.backend.dump().undo, undefined);
  assert.equal((await t.saving.undoLast(offered.at)).code, 'saved');
  assert.equal(await t.text(), baseline);
  await add(t, account, 'Ink');
  assert.ok((await t.store.undo((await t.store.undoInfo()).id)).ok);
  assert.equal(await t.text(), baseline);
  assert.equal((await t.store.applyMerge(await t.store.previewMerge(file.text))).written, false);
});

test('stale offers, failed writes, refusals and background changes cannot reverse another edit', async () => {
  const { t, account, d } = await started();
  const other = d.tab();
  const first = await t.store.undoInfo();
  const { id } = await add(other, account, 'Paper');
  assert.equal((await t.store.undo(first.at)).ok, false);
  const before = d.backend.dump();
  assert.equal((await t.ok(R.editEntry, { id, payee: 'Paper' })).written, false);
  assert.equal((await R.run(t.store, R.deleteEntry, { id: 'absent' })).ok, false);
  d.backend.failWrites = true;
  await assert.rejects(add(t, account, 'Ink'), /write failed/);
  d.backend.failWrites = false;
  assert.deepEqual(d.backend.dump(), before);
  await t.store.change(data => R.editEntry(data, { id, memo: 'Later' }, now()).data);
  assert.deepEqual(d.backend.dump().undo, before.undo);
  assert.equal((await t.store.undo()).code, 'changed');
  assert.equal((await t.data()).entries[0].memo, 'Later');
});

test('incomplete step records cannot clear the device and old file records restore device values', async () => {
  const { d } = await started();
  const { data, undo } = d.backend.dump();
  for (const broken of [{ ...undo, before: undefined }, { ...undo, after: undefined }]) {
    const backend = memoryBackend({ data, undo: broken });
    const store = openStore({ manifest: S.manifest, backend });
    assert.equal((await store.undo()).ok, false);
    assert.equal(backend.dump().data, data);
  }
  const backend = memoryBackend({ data, undo: { kind: 'replace', at: now().toISOString(), before: undo.before,
    after: data, was: { 'device:example': 'old' } }, preUpgrade: 'original', beforeRepair: 'short' });
  const store = openStore({ manifest: S.manifest, backend });
  assert.ok((await store.undo((await store.undoInfo()).at)).ok);
  assert.deepEqual(backend.dump(), { data: undo.before, 'device:example': 'old', preUpgrade: 'original', beforeRepair: 'short' });
});

test('undo keeps upgrade and repair originals and reloads the original text', async () => {
  const { t } = await started();
  const data = await t.data();
  for (const key of ['preUpgrade', 'beforeRepair']) {
    const original = structuredClone(data);
    if (key === 'preUpgrade') original.schemaVersion = 3;
    delete original.paychecks;
    const raw = JSON.stringify(original);
    const backend = memoryBackend({ data: raw });
    const store = openStore({ manifest: S.manifest, backend });
    const category = () => R.run(store, R.addCategory, { kind: 'expense', name: 'Paper' }, now());
    assert.ok((await category()).ok);
    assert.ok((await store.undo()).ok);
    assert.equal(backend.dump()[key], raw);
    assert.equal(backend.dump().data, raw);
    assert.equal((await store.load()).data.categories.length, data.categories.length);
    assert.ok((await category()).ok);
    assert.equal(backend.dump().undo.before, raw);
  }
});
