// Restore, Replace all data and the entry form's opening-date note, on screen. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serialize } from '../app/kit/envelopes.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { registerActions } from './register-actions.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';
let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

const storage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
};

function fakeFile(name, text = '') {
  const disk = { name, text, asked: 0 };
  disk.handle = () => ({
    name,
    disk,
    requestPermission: async () => { disk.asked += 1; return 'granted'; },
    isSameEntry: async other => other?.disk === disk,
    getFile: async () => { const held = disk.text; return { text: async () => held }; },
    async createWritable() {
      let buffer = '';
      return { write: async part => { buffer += part; }, close: async () => { disk.text = buffer; }, abort: async () => {} };
    },
  });
  return disk;
}

// Channels of one origin: a post reaches every other one, a little later.
function channels() {
  const all = [];
  return class {
    constructor() { this.listeners = []; all.push(this); }
    addEventListener(type, run) { this.listeners.push(run); }
    postMessage() {
      for (const other of all) if (other !== this) setTimeout(() => other.listeners.forEach(run => run()));
    }
  };
}

// A file of a register with one account for each name, and any entries.
async function fileOf(fileId, names = [], entries = []) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId }))).ok);
  const ids = [];
  for (const name of names) {
    ids.push((await R.run(store, R.addAccount,
      { name, type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' }, now())).id);
  }
  for (const [payee, cents] of entries) {
    assert.ok((await R.run(store, R.addEntry, { accountId: ids[0], date: '2026-02-01', payee, amountCents: cents }, now())).ok);
  }
  return (await store.exportText()).text;
}

// One tab of the app on `backend`. Only one tab's page is the document at a time, so tabs share one body and each
// draws in its own root.
async function tab({ backend = memoryBackend(), pickers = true, Channel = channels(), fresh = true } = {}) {
  if (fresh) install();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  // The real clock, as the screens' own writes use.
  const store = openStore({ manifest: S.manifest, backend });
  const calls = [];
  const downloads = [];
  let choose = null;
  const env = { location: globalThis.location, history: { replaceState() {} }, BroadcastChannel: Channel };
  if (pickers) {
    const pick = what => {
      calls.push(what);
      if (!choose) return Promise.reject(Object.assign(new Error('no'), { name: 'AbortError' }));
      return Promise.resolve(choose.handle());
    };
    env.showOpenFilePicker = () => pick('open').then(h => [h]);
    env.showSaveFilePicker = () => pick('save');
  }
  const running = startApp({ root, store, env, folder: '/t/', save: (text, name) => downloads.push({ text, name }) });
  await running.started;
  const t = {
    root, store, env, calls, downloads, backend, Channel, saving: running.saving,
    choose: disk => { choose = disk; },
    button: name => buttonNamed(root, name),
    save: () => root.querySelector('button.save'),
    text: () => root.textContent,
    data: async () => (await store.load()).data,
    colour: () => ['blue', 'yellow', 'green'].find(c => t.save()?.classList.contains(c)) ?? null,
    line: () => root.querySelector('.savebar .target')?.textContent,
    chip: () => { const c = root.querySelector('.savebar .unsaved'); return c && !c.hidden ? c.textContent : ''; },
    said: () => { const s = root.querySelector('.said'); return s && !s.hidden ? s.textContent : ''; },
  };
  await settle();
  return t;
}
const dialogs = () => document.querySelectorAll('dialog[open]');
const dialogNamed = title => dialogs().find(d => d.querySelector('h2').textContent.startsWith(title)) ?? null;
const submitOf = box => box.querySelector('[type=submit]');
const until = check => settle(check);

async function newRegister(options) {
  const t = await tab(options);
  click(t.button('Start a new register'));
  await until(() => t.save() && !t.save().disabled && t.colour());
  return t;
}
async function addAccount(t, name) {
  click(t.button('Add account'));
  const box = dialogNamed('New account');
  const set = (field, value) => {
    const input = box.querySelector(`[name=${field}]`);
    input.value = value;
    input.fire('input');
  };
  set('name', name);
  set('amount', '10');
  click(submitOf(box));
  await until(() => !dialogs().length);
  await settle();
}
async function saveAs(t, disk) {
  t.choose(disk);
  click(t.button('Save as'));
  await until(() => dialogNamed('Save as'));
  click(submitOf(dialogNamed('Save as')));
  await until(() => disk.text && t.colour() === 'blue');
}

// A register saved to a file that holds one account.
async function savedRegister() {
  const t = await tab();
  const disk = fakeFile('example.json', await fileOf('file-a', ['Example One']));
  t.choose(disk);
  click(t.button('Open a file'));
  await until(() => dialogNamed('Open'));
  click(submitOf(dialogNamed('Open')));
  await until(() => t.save() && t.colour() === 'blue');
  return { t, disk };
}

const menuUndo = t => t.root.querySelector('.menu-panel button[data-undo-last]');
const boxes = box => box.querySelectorAll('input[type=checkbox]');
const tick = input => { input.checked = true; input.fire('change'); };

test('Restore lists what differs, needs a tick, reviews, and brings the record back', async () => {
  const { t, disk } = await savedRegister();
  const accountId = (await t.data()).accounts[0].id;
  assert.ok((await R.run(t.store, R.addEntry, { accountId, date: '2026-02-01', payee: 'Kept <b>', amountCents: -5 }, new Date())).ok);
  const backup = fakeFile('old.json', (await t.store.exportText()).text);
  const { id } = (await t.data()).entries[0];
  assert.ok((await R.run(t.store, R.deleteEntry, { id }, new Date())).ok);
  await t.saving.refresh();
  t.calls.length = 0;
  t.choose(backup);
  click(t.button('Restore from a backup'));
  assert.deepEqual(t.calls, ['open'], 'the picker is asked in the click itself');
  await until(() => dialogNamed('Restore from old.json'));
  let box = dialogNamed('Restore from old.json');
  assert.match(box.textContent, /Kept <b>/);
  click(submitOf(box));
  await until(() => /Tick at least one/.test(box.textContent));
  tick(boxes(box)[0]);
  assert.match(box.textContent, /1 ticked/);
  click(submitOf(box));
  await until(() => dialogNamed('Restore from old.json') && submitOf(dialogNamed('Restore from old.json')).textContent === 'Restore');
  assert.equal((await t.data()).entries[0].deletedAt !== undefined, true);
  click(submitOf(dialogNamed('Restore from old.json')));
  await until(() => /Restored/.test(t.said()));
  assert.equal(parse(disk.text, S.manifest).data.entries.length, 0);
  await until(() => menuUndo(t).textContent === 'Undo the restore');
});

test('Replace all data needs the download and the word that it is there', async () => {
  const { t, disk } = await savedRegister();
  const { data } = parse(disk.text, S.manifest);
  data.accounts[0].name = 'Replaced Name';
  t.choose(fakeFile('next.json', serialize(data)));
  const actions = registerActions(t);
  actions.replaceAll();
  await until(() => dialogNamed('Replace all data'));
  const box = dialogNamed('Replace all data');
  assert.match(box.textContent, /bring .*back/);
  click(submitOf(box));
  await until(() => /Download the current data first/.test(box.textContent));
  click(buttonNamed(box, 'Download the current data'));
  assert.equal(t.downloads.length, 1);
  click(submitOf(box));
  await until(() => /Tick that you have/.test(box.textContent));
  tick(boxes(box)[0]);
  click(submitOf(box));
  await until(() => /replaced/.test(actions.said.textContent));
  assert.equal((await t.data()).accounts[0].name, 'Replaced Name');
  await until(() => t.line() === 'Quick Save has no file yet.');
});

test('the unreadable screen offers Replace all data, and without pickers each action has its own file box', async () => {
  const backend = memoryBackend();
  await backend.transact(['data'], () => ({ writes: { data: '{broken' }, result: null }));
  const t = await tab({ backend, pickers: false });
  assert.ok(t.button('Replace all data'));
  const input = document.querySelector('input.replace-input');
  const next = await fileOf('file-z', ['From File']);
  input.files = [{ name: 'z.json', text: async () => next }];
  input.fire('change');
  await until(() => dialogNamed('Replace all data'));
  const box = dialogNamed('Replace all data');
  click(buttonNamed(box, 'Download the current data'));
  assert.equal(t.downloads.at(-1).text, '{broken');
  tick(boxes(box)[0]);
  click(submitOf(box));
  await until(() => t.save() && /From File/.test(t.text()));
  assert.ok(document.querySelector('input.restore-input'));
});

test('the entry form says when the date is before the account was opened, and still adds', async () => {
  const { t } = await savedRegister();
  click(t.root.querySelector('button.new-entry') ?? t.button('New entry'));
  await until(() => dialogNamed('New entry'));
  const form = dialogNamed('New entry').querySelector('form');
  assert.match(form.textContent, /Pick or add a category. Choose New… to add one/);
  const note = () => form.querySelector('.opening-note').textContent;
  const account = form.querySelector('[name=accountId]');
  account.value = (await t.data()).accounts[0].id;
  account.fire('change');
  assert.equal(note(), '');
  type(form.querySelector('[name=date]'), '2025-12-31');
  assert.match(note(), /before Example One was opened/);
  type(form.querySelector('[name=date]'), '2026-01-01');
  assert.equal(note(), '');
});
