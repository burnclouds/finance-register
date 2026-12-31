// The open and save screens, on the small DOM stub with a memory backend and fake files, locks, pickers and tabs.
// Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { serializeCopy, parse } from '../app/kit/envelopes.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as W from '../app/js/savewording.js';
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

test('first run offers a file as well as a new register, and says the two cannot be merged', async () => {
  const t = await tab();
  assert.ok(t.button('Open a file'));
  assert.ok(t.button('Start a new register'));
  assert.match(t.text(), /cannot be merged/);
  assert.doesNotMatch(t.text(), /cannot be loaded back/);
});

test('opening on first run shows the review, takes the file and brings in the screens', async () => {
  const t = await tab();
  const disk = fakeFile('example.json', await fileOf('file-a', ['Example One'], [['Example Shop', -500]]));
  t.choose(disk);
  click(t.button('Open a file'));
  assert.deepEqual(t.calls, ['open'], 'the picker is asked in the click itself');
  await until(() => dialogNamed('Open example.json'));
  const box = dialogNamed('Open example.json');
  assert.match(box.textContent, /no register yet/);
  assert.match(box.textContent, /1 entry/);
  assert.doesNotMatch(box.textContent, /Example Shop|not on this device/i);
  assert.match(box.textContent, /Account Example One/);
  click(submitOf(box));
  await until(() => t.save() && t.colour() === 'blue');
  assert.equal(t.line(), 'Quick Save writes to example.json.');
  assert.equal(t.chip(), '');
  assert.equal((await t.data()).accounts.length, 1);
});

test('cancelling a review records nothing', async () => {
  const t = await tab();
  t.choose(fakeFile('example.json', await fileOf('file-a', ['Example One'])));
  click(t.button('Open a file'));
  await until(() => dialogNamed('Open'));
  click(buttonNamed(dialogNamed('Open'), 'Cancel'));
  await until(() => !dialogs().length);
  assert.equal((await t.store.load()).state, 'empty');
});

test('the button is yellow with a count until saved; Save as warns before the picker, then it is blue', async () => {
  const t = await newRegister();
  assert.equal(t.line(), 'Quick Save has no file yet.');
  await addAccount(t, 'Example One');
  assert.equal(t.colour(), 'yellow');
  assert.equal(t.chip(), '1 unsaved change');
  const disk = fakeFile('new.json');
  t.choose(disk);
  click(t.button('Save as'));
  await until(() => dialogNamed('Save as'));
  assert.deepEqual(t.calls, [], 'no picker before the warning');
  assert.match(dialogNamed('Save as').textContent, /choose Open/);
  click(submitOf(dialogNamed('Save as')));
  assert.deepEqual(t.calls, ['save'], 'the picker is asked in the click itself');
  await until(() => t.colour() === 'blue');
  assert.equal(t.line(), 'Quick Save writes to new.json.');
  assert.equal(t.chip(), '');
  assert.equal(t.said(), '', 'no card for a first file');
  assert.equal(parse(disk.text, S.manifest).data.accounts.length, 1);

  // Quick Save: written with no question, and nothing to say.
  await addAccount(t, 'Example Two');
  assert.equal(t.colour(), 'yellow');
  click(t.save());
  assert.equal(disk.asked, 1, 'permission is asked in the click itself');
  await until(() => t.colour() === 'blue');
  assert.equal(dialogs().length, 0);
  assert.equal(t.said(), '');
});

test('Quick Save with no file shows the Save as warning', async () => {
  const t = await newRegister();
  click(t.save());
  await until(() => dialogNamed('Save as'));
  assert.match(dialogNamed('Save as').textContent, /no file to save to yet/);
  click(buttonNamed(dialogNamed('Save as'), 'Cancel'));
  await until(() => !dialogs().length);
});

test('a file that differs is reviewed before Quick Save writes it; Cancel leaves both', async () => {
  const t = await newRegister();
  await addAccount(t, 'Example One');
  const disk = fakeFile('mine.json');
  await saveAs(t, disk);
  const other = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  await other.create(parse(disk.text, S.manifest).data);
  await R.run(other, R.addAccount, { name: 'Example Elsewhere', type: 'cash', openingBalanceCents: 5, openingDate: '2026-01-01' }, now());
  disk.text = (await other.exportText()).text;
  const before = disk.text;

  click(t.save());
  await until(() => dialogNamed('Save to mine.json'));
  let box = dialogNamed('Save to mine.json');
  assert.match(box.textContent, /In the file and not on this device \(1\)/);
  assert.match(box.textContent, /Account Example Elsewhere/);
  assert.doesNotMatch(box.textContent, /[Dd]eleted here/);
  click(buttonNamed(box, 'Cancel'));
  await until(() => !dialogs().length);
  assert.equal(disk.text, before);
  assert.equal((await t.data()).accounts.length, 1);

  click(t.save());
  await until(() => dialogNamed('Save to mine.json'));
  box = dialogNamed('Save to mine.json');
  assert.equal(submitOf(box).textContent, 'Save');
  click(submitOf(box));
  await until(() => !dialogs().length && t.colour() === 'blue');
  assert.equal((await t.data()).accounts.length, 2);
  assert.match(t.text(), /Example Elsewhere/);
});

test('conflicts are chosen until none are left, then the save goes ahead', async () => {
  const t = await newRegister();
  await addAccount(t, 'Example One');
  const disk = fakeFile('mine.json');
  await saveAs(t, disk);
  // Renamed on both at one moment, in two ways.
  const data = await t.data();
  const at = new Date(Date.now() + 60000).toISOString();
  const rename = name => ({ ...data, accounts: data.accounts.map(a => ({ ...a, name, updatedAt: at })) });
  const mine = await t.store.change(() => rename('Example Mine'));
  assert.ok(mine.ok, mine.message);
  disk.text = JSON.stringify(rename('Example Theirs'));

  click(t.save());
  await until(() => dialogNamed('Save to'));
  const box = dialogNamed('Save to');
  assert.equal(submitOf(box).textContent, 'Use these choices');
  assert.match(box.textContent, /Keep this device’s: name Example Mine/);
  assert.match(box.textContent, /Keep the file’s: name Example Theirs/);
  click(submitOf(box));
  await settle();
  assert.match(box.textContent, /Choose which to keep/);
  assert.equal(parse(disk.text, S.manifest).data.accounts[0].name, 'Example Theirs', 'not written');
  const radio = box.querySelectorAll('input').find(i => i.getAttribute('value') === 'base');
  radio.checked = true;
  radio.fire('change');
  click(submitOf(box));
  await until(() => submitOf(box).textContent === 'Save');
  assert.ok(buttonNamed(box, 'Choose again'));
  click(submitOf(box));
  await until(() => !dialogs().length && t.colour() === 'blue');
  assert.equal(parse(disk.text, S.manifest).data.accounts[0].name, 'Example Mine');
});

test('opening another file offers to switch Quick Save to it, and keeps the target otherwise', async () => {
  const t = await newRegister();
  await addAccount(t, 'Example One');
  const first = fakeFile('first.json');
  await saveAs(t, first);
  // A second Save as says that the old file is still in use elsewhere.
  const newer = fakeFile('newer.json');
  await addAccount(t, 'Example Two');
  await saveAs(t, newer);
  assert.match(t.said(), /Quick Save now writes to newer\.json/);
  assert.match(t.said(), /Other devices still use it/);
  await saveAs(t, fakeFile('first-again.json'));
  await saveAs(t, fakeFile('first.json'));
  const second = fakeFile('second.json', (await t.store.exportText()).text);
  const open = async answer => {
    t.choose(second);
    click(t.button('Open a file'));
    await until(() => dialogNamed('Open second.json'));
    click(submitOf(dialogNamed('Open second.json')));
    await until(() => dialogNamed('Change where Quick Save writes?'));
    const box = dialogNamed('Change where Quick Save writes?');
    click(answer === 'keep' ? buttonNamed(box, 'Keep it as it is') : submitOf(box));
    await until(() => !dialogs().length);
    await settle();
  };
  await open('keep');
  assert.equal(t.line(), 'Quick Save writes to first.json.');
  await open('switch');
  assert.equal(t.line(), 'Quick Save writes to second.json.');
});

test('a different register is refused, naming both', async () => {
  const t = await newRegister();
  await addAccount(t, 'Example One');
  t.choose(fakeFile('other.json', await fileOf('file-other', ['Example Other'])));
  click(t.button('Open a file'));
  await until(() => t.said());
  assert.match(t.said(), /different register/);
  assert.match(t.said(), /accounts Example One/);
  assert.match(t.said(), /accounts Example Other/);
  assert.equal(dialogs().length, 0);
});

test('Save a copy downloads a marked copy and changes nothing about saving', async () => {
  const t = await newRegister();
  await addAccount(t, 'Example One');
  click(t.button('Save a copy'));
  await until(() => t.said());
  assert.equal(t.downloads.length, 1);
  assert.ok(parse(t.downloads[0].text, S.manifest).copy);
  assert.equal(t.colour(), 'yellow');
  assert.equal(t.line(), 'Quick Save has no file yet.');
  assert.match(t.said(), /changes nothing about saving/);
});

test('without pickers: a download stays yellow until Got it, Save as is not offered, and a file box opens', async () => {
  const t = await newRegister({ pickers: false });
  await addAccount(t, 'Example One');
  assert.equal(t.line(), 'Quick Save downloads a copy of your data.');
  assert.equal(t.button('Save as'), null);
  assert.match(t.text(), /open the newest file first/);
  click(t.save());
  await until(() => t.downloads.length && t.button('Got it') && !t.button('Got it').hidden);
  assert.equal(t.colour(), 'yellow');
  assert.match(t.text(), /Once you have the file, press Got it/);
  click(t.button('Got it'));
  await until(() => t.colour() === 'blue');
  assert.equal(t.button('Got it').hidden, true);

  const box = document.body.querySelector('.file-input');
  let asked = 0;
  box.click = () => { asked += 1; };
  click(t.button('Open a file'));
  assert.equal(asked, 1, 'the file box is asked in the click itself');
  const text = await fileOf((await t.data()).fileId, ['Example From File']);
  box.files = [{ name: 'brought.json', text: async () => text }];
  box.fire('change');
  await until(() => dialogNamed('Open brought.json'));
  click(submitOf(dialogNamed('Open brought.json')));
  await until(() => !dialogs().length);
  await settle();
  // The account added here is not in that file.
  assert.equal(t.chip(), '1 unsaved change');
});

test('without pickers, a copy just opened on first run is not unsaved', async () => {
  const t = await tab({ pickers: false });
  const box = document.body.querySelector('.file-input');
  const data = parse(await fileOf('file-a', ['Example One']), S.manifest).data;
  box.files = [{ name: 'copy.json', text: async () => serializeCopy(data) }];
  box.fire('change');
  await until(() => dialogNamed('Open copy.json'));
  assert.match(dialogNamed('Open copy.json').textContent, /saved copy/);
  click(submitOf(dialogNamed('Open copy.json')));
  await until(() => t.save() && t.colour() === 'blue');
  assert.equal(t.chip(), '');
});

test('another tab follows: entries, a new register, data removed and data that cannot be read', async () => {
  const backend = memoryBackend();
  const Channel = channels();
  const one = await tab({ backend, Channel });
  const two = await tab({ backend, Channel, fresh: false });
  click(one.button('Start a new register'));
  await until(() => two.save());

  await addAccount(one, 'Example One');
  await until(() => two.text().includes('Example One') && two.chip() === '1 unsaved change');

  const disk = fakeFile('shared.json');
  await saveAs(one, disk);
  await until(() => two.line() === 'Quick Save writes to shared.json.' && two.colour() === 'blue');

  const raw = await backend.get('data');
  assert.ok(raw, 'the data key');
  const other = new Channel();
  // Unreadable, then removed, as another tab could leave it.
  await backend.transact(['data'], () => ({ writes: { data: 'not data' }, result: null }));
  other.postMessage('changed');
  await until(() => two.text().includes('cannot be read') && one.text().includes('cannot be read'));
  await backend.transact(['data'], () => ({ writes: { data: undefined }, result: null }));
  other.postMessage('changed');
  await until(() => two.button('Start a new register') && one.button('Start a new register'));
});

test('first open lists account names without settings', async () => {
  const t = await tab();
  const names = Array.from({ length: 25 }, (_, i) => `Example ${i + 1}`);
  t.choose(fakeFile('big.json', await fileOf('file-a', names)));
  click(t.button('Open a file'));
  await until(() => dialogNamed('Open'));
  const box = dialogNamed('Open');
  assert.match(box.textContent, /Accounts/);
  assert.doesNotMatch(box.textContent, /settings|not on this device/i);
  assert.equal(box.querySelectorAll('li').length, 25);
});

test('the words of a review: each list, warning and problem is said', () => {
  const account = { id: 'a1', name: 'Example One' };
  const entry = { id: 'e1', type: 'entry', accountId: 'a1', date: '2026-02-01', payee: 'Example Shop', amountCents: -500 };
  const data = { accounts: [account], categories: [], entries: [entry] };
  const item = more => ({ collection: 'entries', id: 'e1', before: entry, after: { ...entry, amountCents: -700 }, ...more });
  const review = {
    source: 'open', kind: 'merge', data, base: data, incoming: data, isCopy: false, conflicts: [], errors: [],
    added: [item({ live: true }), item({ live: false })], changed: [item()], removed: [item()], restored: [item()],
    skipped: [{ collection: 'entries', id: 'e1', group: 'default', kept: { amountCents: -500 }, incoming: { amountCents: -900 } }],
    warnings: [
      { type: 'deadConflict', collection: 'entries', id: 'e1' }, { type: 'referencedDeleted', collection: 'accounts', id: 'a1' },
      { type: 'app', collection: 'entries', id: 'e1', message: 'This merge changes a reconciled entry.' },
      { type: 'markInvalidated', collection: 'entries', id: 'e1', stored: 'reconciled', reads: 'cleared' },
      { type: 'future', collection: 'entries', id: 'e1' }, { type: 'missingCollection', collection: 'aliases', copy: 'incoming' },
      { type: 'something-new', collection: 'entries', id: 'e1' },
    ],
    checks: {
      doubleCounted: [{ oldId: 'e1', newId: 'e1' }], duplicateBankIds: [{ ids: ['e1'] }],
      closedWithBalance: [{ accountId: 'a1', balanceCents: 100 }], lostConversions: [{ ids: ['e1'] }],
      droppedAmounts: [{ collection: 'entries', id: 'e1', field: 'amountCents', kept: -500, dropped: -900 }],
      reimports: [{ oldId: 'e1', record: entry, dropped: [{ field: 'splits', value: [], why: 'they do not add up' }] }],
      deletedBankIds: [{ ids: ['e1'] }], notReAdded: [],
      missingReferences: [{ collection: 'entries', id: 'e1', target: 'accounts', targetId: 'gone' }],
    },
  };
  const sections = W.reviewSections(review);
  assert.equal(sections.length, 12);
  const transfer = { id: 't', type: 'transfer', fromAccountId: 'a1', toAccountId: 'a2',
    date: '2026-02-01', amountCents: 500 };
  const mixed = W.reviewSections({ ...review,
    data: { ...data, accounts: [account, { id: 'a2', name: 'Example Two' }], entries: [entry, transfer] },
    removed: [], added: [item({ live: false }), item({ live: false, after: { ...entry, convertedTo: 't' } })],
  });
  const pairs = mixed.find(section => section.title === 'Paired into transfers');
  assert.match(pairs.lines[0], /2026-02-01.*Example One.*Example Two.*5\.00/);
  assert.equal(mixed.find(section => section.title.includes('already deleted')).lines.length, 1);
  const all = sections.flatMap(s => s.lines).join('\n');
  assert.match(all, /amount -\$5\.00 → -\$7\.00/);
  assert.match(all, /counted twice/);
  assert.match(all, /reconciled mark no longer holds/);
  assert.match(all, /warning "something-new"/);
  assert.match(all, /had no list of aliases/);
  assert.doesNotMatch(all, /undefined|\[object|Cents/);
  const summary = W.reviewSections({ ...review, checks: { ...review.checks,
    droppedAmounts: [{ summary: true, count: 2, records: [{ collection: 'entries', id: 'e1' }] }] } });
  assert.match(summary.find(s => s.title.startsWith('Amounts')).lines[0], /2 records have different amounts/);
});

// ---------------------------------------------------------------- reviews made by real merges

// The other device: the file's data, changed with the app's own commands.
async function elsewhere(disk, work) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(parse(disk.text, S.manifest).data)).ok);
  const run = async (command, input) => {
    const result = await R.run(store, command, input, new Date(Date.now() + 60000));
    assert.ok(result.ok, `${command.name}: ${result.message}`);
  };
  await work(run);
  disk.text = (await store.exportText()).text;
}

test('a real merge is worded with names and amounts, never times, pairs or unknowns', async () => {
  const t = await newRegister();
  const run = async (command, input) => {
    const result = await R.run(t.store, command, input);
    assert.ok(result.ok, `${command.name}: ${result.message}`);
    return result.id;
  };
  const account = await run(R.addAccount,
    { name: 'Example One', type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' });
  const food = await run(R.addCategory, { name: 'Food' });
  const home = await run(R.addCategory, { name: 'Home' });
  const car = await run(R.addCategory, { name: 'Car' });
  const entry = over => run(R.addEntry, { accountId: account, date: '2026-02-01', amountCents: -1000, categoryId: food, ...over });
  const changed = await entry({ payee: 'Example Changed' });
  const doomed = await entry({ payee: 'Example Doomed' });
  const split = await entry({ payee: 'Example Split' });
  const disk = fakeFile('real.json');
  await saveAs(t, disk);

  await elsewhere(disk, async other => {
    await other(R.editEntry, { id: changed, amountCents: -2500, categoryId: food });
    await other(R.deleteEntry, { id: doomed });
    await other(R.editEntry, { id: split, splits: [{ categoryId: home, amountCents: -1000, memo: '' }] });
  });
  // Changed here as well, earlier than the other device did.
  await run(R.editEntry, { id: split, splits: [{ categoryId: car, amountCents: -1000, memo: '' }] });

  click(t.save());
  await until(() => dialogNamed('Save to real.json'));
  const shown = dialogNamed('Save to real.json').textContent;
  assert.match(shown, /Example Changed in Example One -\$25\.00: [^.]*\.00[^;]*; amount -\$10\.00 → -\$25\.00/);
  assert.match(shown, /Example Doomed/);
  assert.match(shown, /categories Car -\$10\.00 is not kept; Home -\$10\.00 is/);
  assert.doesNotMatch(shown, /updatedAt|T\d\d:\d\d|unknown|missing category|\[|Warnings/);
  click(buttonNamed(dialogNamed('Save to real.json'), 'Cancel'));
  await until(() => !dialogs().length);
});

// Holds the file's write until let go.
function held(disk) {
  let letGo;
  const wait = new Promise(resolve => { letGo = resolve; });
  const plain = disk.handle;
  let started = false;
  disk.handle = () => {
    const handle = plain();
    const make = handle.createWritable.bind(handle);
    handle.createWritable = async () => {
      started = true;
      await wait;
      return make();
    };
    return handle;
  };
  return { letGo, started: () => started };
}

test('the button is green while writing, and Cancel cannot close a save under way', async () => {
  const t = await newRegister();
  await addAccount(t, 'Example One');
  const disk = fakeFile('slow.json');
  const gate = held(disk);
  t.choose(disk);
  click(t.button('Save as'));
  await until(() => dialogNamed('Save as'));
  click(submitOf(dialogNamed('Save as')));
  await until(() => gate.started() && t.colour() === 'green');
  assert.equal(t.chip(), 'Saving…');
  gate.letGo();
  await until(() => t.colour() === 'blue');

  await elsewhere(disk, run => run(R.addAccount,
    { name: 'Example Two', type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' }));
  // Hold the next write on the handle that is the target.
  const data = await t.store.getDevice('files');
  const target = { handle: () => data.known[0].handle };
  const again = held(target);
  data.known[0].handle = target.handle();
  await t.store.setDevice('files', data);
  await t.saving.refresh();
  click(t.save());
  await until(() => dialogNamed('Save to slow.json'));
  const box = dialogNamed('Save to slow.json');
  click(submitOf(box));
  await until(() => again.started());
  assert.equal(buttonNamed(box, 'Cancel').disabled, true);
  again.letGo();
  await until(() => !dialogs().length && t.colour() === 'blue');
});

test('a file that changes just as it is written: the review says what was and was not saved', async () => {
  const t = await newRegister();
  await addAccount(t, 'Example One');
  const disk = fakeFile('busy.json');
  await saveAs(t, disk);
  const add = name => elsewhere(disk, run => run(R.addAccount,
    { name, type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' }));
  await add('Example Two');
  // A sync program writes between the merge and the write.
  const data = await t.store.getDevice('files');
  const handle = data.known[0].handle;
  const make = handle.createWritable.bind(handle);
  let once = true;
  handle.createWritable = async () => {
    const writable = await make();
    if (once) {
      once = false;
      await add('Example Three');
    }
    return writable;
  };
  await t.store.setDevice('files', data);
  await t.saving.refresh();
  click(t.save());
  await until(() => dialogNamed('Save to busy.json'));
  const box = dialogNamed('Save to busy.json');
  click(submitOf(box));
  await until(() => /changed while/.test(box.textContent));
  assert.match(box.textContent, /file was not written/);
  assert.match(box.textContent, /already on this device/);
  assert.doesNotMatch(box.textContent, /nothing was saved/);
  assert.equal((await t.data()).accounts.length, 2);
});

test('a review that will add entries again does not say nothing changes', () => {
  const review = {
    source: 'quick-save', name: 'x.json', kind: 'merge', isCopy: false,
    added: [], changed: [], removed: [], restored: [], conflicts: [], checks: { reimports: [{}] },
  };
  assert.doesNotMatch(W.reviewIntro(review).join(' '), /nothing on this device changes/);
});

test('a review of a file that lost records names them and says saving puts them back', () => {
  const lost = { id: 'e1', type: 'entry', accountId: 'a', date: '2026-02-01', payee: 'Example Shop', amountCents: -500 };
  const data = { accounts: [{ id: 'a', name: 'Example Checking' }], categories: [], entries: [lost] };
  const review = {
    source: 'quick-save', name: 'x.json', kind: 'merge', isCopy: false,
    added: [], changed: [], removed: [], restored: [], skipped: [], conflicts: [], warnings: [],
    data, base: data, incoming: { ...data, entries: [] },
    checks: {
      fileLacks: [{ collection: 'entries', id: 'e1', missing: true }],
      doubleCounted: [], duplicateBankIds: [], closedWithBalance: [], lostConversions: [], droppedAmounts: [],
      reimports: [], deletedBankIds: [], notReAdded: [], missingReferences: [],
    },
  };
  const intro = W.reviewIntro(review).join(' ');
  assert.match(intro, /missing 1 record/);
  assert.match(intro, /Saving puts it back/);
  assert.doesNotMatch(intro, /changed since it was last read or written/);
  const [first] = W.reviewSections(review);
  assert.equal(first.title, 'Missing from the file, put back by saving');
  assert.match(first.lines[0], /Example Shop in Example Checking/);
  assert.match(W.reviewSections({ ...review, source: 'open' })[0].title, /saving to it/);
});

test('paired history names the transfer in unsaved changes', async () => {
  const { lineTitle } = await import('../app/js/savewording.js');
  const data = { accounts: [{ id: 'a', name: 'Pine' }, { id: 'b', name: 'Oak' }],
    entries: [{ id: 't', type: 'transfer', fromAccountId: 'a', toAccountId: 'b', date: '2026-01-02', amountCents: 500 }] };
  const title = lineTitle({ data }, { collection: 'entries', kind: 'deleted', now: { convertedTo: 't' } });
  assert.match(title, /Paired.*Pine.*Oak.*5\.00/);
});
