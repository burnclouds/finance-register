// The unsaved list and the Undo items on screen. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse, serialize } from '../app/kit/envelopes.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle } from './dom-stub.js';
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
const addEntry = async (t, payee) => {
  const accountId = (await t.data()).accounts[0].id;
  assert.ok((await R.run(t.store, R.addEntry, { accountId, date: '2026-02-01', payee, amountCents: -500 }, new Date())).ok);
  await t.saving.refresh();
};
const chipButton = t => t.root.querySelector('.savebar .unsaved button');
const listBox = () => dialogNamed('Unsaved changes');
const lines = () => listBox().querySelectorAll('li').map(li => li.textContent);
const undoButtons = () => listBox().querySelectorAll('button').filter(b => b.textContent === 'Undo');
const openList = async t => {
  click(chipButton(t));
  await until(() => listBox()?.textContent.match(/Added|Nothing|Changed|Deleted|file/));
};
const menuUndo = t => t.root.querySelector('.menu-panel button[data-undo-last]');

test('the chip opens the list; Undo asks first, then takes the line and the record away', async () => {
  const { t } = await savedRegister();
  await addEntry(t, 'Example <Shop>');
  await until(() => t.chip() === '1 unsaved change');
  assert.equal(t.save().getAttribute('data-count'), '1');
  await openList(t);
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /Added.*Example <Shop>/);
  click(undoButtons()[0]);
  await until(() => dialogNamed('Undo this'));
  assert.match(dialogNamed('Undo this').textContent, /Example <Shop>/);
  click(buttonNamed(dialogNamed('Undo this'), 'Keep it'));
  await until(() => !dialogNamed('Undo this'));
  assert.equal((await t.data()).entries.filter(e => !e.deletedAt).length, 1);
  click(undoButtons()[0]);
  await until(() => dialogNamed('Undo this'));
  click(submitOf(dialogNamed('Undo this')));
  await until(() => !lines().length && /Undone\./.test(listBox().textContent));
  // The deletion mark is not in the file yet, so the button stays yellow.
  assert.equal(t.colour(), 'yellow');
  assert.match(listBox().textContent, /Nothing to list\. Press Quick Save/);
  assert.ok((await t.data()).entries[0].deletedAt);
  assert.equal(t.save().getAttribute('data-count'), null);
  assert.doesNotMatch(t.text(), /Example <Shop>/, 'the register was drawn again');
});

test('a refusal is said on its line, and nothing changes', async () => {
  const { t } = await savedRegister();
  await addEntry(t, 'First');
  await openList(t);
  click(undoButtons()[0]);
  await until(() => dialogNamed('Undo this'));
  const { id } = (await t.data()).entries[0];
  assert.ok((await R.run(t.store, R.editEntry, { id, memo: 'since' }, new Date())).ok);
  click(submitOf(dialogNamed('Undo this')));
  await until(() => /changed since it was listed/.test(listBox().textContent));
  assert.equal((await t.data()).entries[0].deletedAt, undefined);
});

test('yellow with no lines says so; without a file there is a list and no Undo', async () => {
  const { t } = await savedRegister();
  await addEntry(t, 'Briefly');
  const { id } = (await t.data()).entries[0];
  assert.ok((await R.run(t.store, R.deleteEntry, { id }, new Date())).ok);
  await t.saving.refresh();
  await until(() => t.colour() === 'yellow' && !t.save().getAttribute('data-count'));
  await openList(t);
  assert.match(listBox().textContent, /Nothing to list\. Press Quick Save to bring the file up to date\./);

  const fresh = await newRegister();
  await addAccount(fresh, 'Example Two');
  await openList(fresh);
  assert.equal(lines().length, 1);
  assert.equal(undoButtons().length, 0);
  assert.match(listBox().textContent, /no Undo/);
});

test('File menu Undo is off when there is nothing, named when there is, and returns to first run', async () => {
  const t = await newRegister();
  assert.equal(menuUndo(t).disabled, true);
  assert.equal(menuUndo(t).textContent, 'Undo');
  const { t: two } = await savedRegister();
  await until(() => !menuUndo(two).disabled);
  assert.equal(menuUndo(two).textContent, 'Undo opening example.json');
  click(menuUndo(two));
  await until(() => dialogNamed('Undo opening'));
  click(submitOf(dialogNamed('Undo opening')));
  await until(() => two.text().includes('Welcome'));
  assert.equal((await two.store.load()).state, 'empty');
  assert.match(two.said(), /Undone/);
});

test('after undoing an opened merge the screen says Quick Save will offer it again', async () => {
  const { t, disk } = await savedRegister();
  const { data } = parse(disk.text, S.manifest);
  data.entries.push(S.makeEntry(
    { accountId: data.accounts[0].id, date: '2026-02-01', payee: 'From file', amountCents: -700 }, new Date(), 'e-file'));
  disk.text = serialize(data);
  click(t.button('Open a file'));
  await until(() => dialogNamed('Open'));
  click(submitOf(dialogNamed('Open')));
  await until(() => !menuUndo(t).disabled && /example\.json/.test(menuUndo(t).textContent));
  click(menuUndo(t));
  await until(() => dialogNamed('Undo opening'));
  click(submitOf(dialogNamed('Undo opening')));
  await until(() => /offer the same changes/.test(t.said()));
  await until(() => menuUndo(t).disabled && t.chip());
  await openList(t);
  assert.ok(lines().every(line => /file/.test(line)), lines().join('|'));
  assert.equal(undoButtons().length, 0);
  assert.doesNotMatch(lines().join(), /Deleted/);
});
