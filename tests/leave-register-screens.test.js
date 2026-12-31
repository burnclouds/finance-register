// Start a new register, Open another register and Remove data from this device, on screen, with the small DOM stub.
// Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { parse } from '../app/kit/envelopes.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { registerActions } from './register-actions.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle } from './dom-stub.js';

const storage = () => {
  const memory = new Map();
  return {
    getItem: k => memory.get(k) ?? null,
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k),
    key: i => [...memory.keys()][i] ?? null,
    get length() { return memory.size; },
    keys: () => [...memory.keys()],
  };
};

function fakeFile(name, text = '') {
  const disk = { name, text };
  disk.handle = () => ({
    name,
    disk,
    requestPermission: async () => 'granted',
    isSameEntry: async other => other?.disk === disk,
    getFile: async () => { const held = disk.text; return { text: async () => held }; },
    async createWritable() {
      let buffer = '';
      return { write: async part => { buffer += part; }, close: async () => { disk.text = buffer; }, abort: async () => {} };
    },
  });
  return disk;
}

function channels() {
  const all = [];
  return class {
    constructor() { this.listeners = []; all.push(this); }
    addEventListener(type, run) { this.listeners.push(run); }
    postMessage(data) {
      for (const other of all) if (other !== this) setTimeout(() => other.listeners.forEach(run => run({ data })));
    }
  };
}

async function fileOf(fileId, name, payee) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend() });
  assert.ok((await store.create(S.createRegister({ fileId }))).ok);
  const account = await R.run(store, R.addAccount,
    { name, type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' });
  if (payee) assert.ok((await R.run(store, R.addEntry, { accountId: account.id, date: '2026-02-01', payee, amountCents: -700 })).ok);
  return (await store.exportText()).text;
}

async function tab({ backend = memoryBackend(), pickers = true, Channel = channels(), fresh = true } = {}) {
  if (fresh) {
    install();
    globalThis.localStorage = storage();
    globalThis.sessionStorage = storage();
  }
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  const root = document.createElement('div');
  document.body.append(root);
  const store = openStore({ manifest: S.manifest, backend });
  const calls = [];
  const downloads = [];
  let choose = null;
  const location = globalThis.location;
  const env = { location, history: { replaceState() { location.hash = ''; } }, BroadcastChannel: Channel };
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
    root, store, env, calls, downloads, backend, Channel,
    choose: disk => { choose = disk; },
    text: () => root.textContent,
    data: async () => (await store.load()).data,
    save: () => root.querySelector('button.save'),
    saving: running.saving,
    colour: () => ['blue', 'yellow', 'green'].find(c => t.save()?.classList.contains(c)) ?? null,
    line: () => root.querySelector('.savebar .target')?.textContent,
    said: () => { const s = root.querySelectorAll('.said').find(node => !node.hidden); return s && !s.hidden ? s.textContent : ''; },
    saidBox: () => root.querySelector('.said'),
  };
  await settle();
  return t;
}

const dialogs = () => document.querySelectorAll('dialog[open]').filter(d => !d.classList.contains('entry-dialog'));
const dialogNamed = title => dialogs().find(d => d.querySelector('h2').textContent.startsWith(title)) ?? null;
const submitOf = box => box.querySelector('[type=submit]');
const until = check => settle(check);
const ready = t => t.save() && !t.save().disabled && t.colour();

async function addAccount(t, name) {
  click(t.root.querySelectorAll('button').find(b => b.textContent === 'Add account'));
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
  click(t.root.querySelectorAll('button').find(b => b.textContent === 'Save as'));
  await until(() => dialogNamed('Save as'));
  click(submitOf(dialogNamed('Save as')));
  await until(() => disk.text && t.colour() === 'blue');
}

// A register with one account, saved to mine.json, and things the browser keeps about it.
async function mine(options) {
  const t = await tab(options);
  click(buttonNamed(t.root, 'Start a new register'));
  await until(() => ready(t));
  await addAccount(t, 'Old Checking');
  const disk = fakeFile('mine.json');
  await saveAs(t, disk);
  return { t, disk };
}
const keepThings = () => {
  for (const s of [globalThis.localStorage, globalThis.sessionStorage]) {
    s.setItem('gonkulator:finance-register:/t/:draft:new', '{"payee":"Old Shop","splits":[]}');
    s.setItem('gonkulator:finance-register:/t/:lastAccount', 'old-id');
    s.setItem('gonkulator:finance-register:/elsewhere/:filters', '{}');
  }
};
const oldThings = () => [globalThis.localStorage, globalThis.sessionStorage]
  .flatMap(s => s.keys().filter(k => k.includes(':/t/:') && !k.endsWith(':register')));
const neighbours = () => [globalThis.localStorage, globalThis.sessionStorage]
  .every(s => s.getItem('gonkulator:finance-register:/elsewhere/:filters') === '{}');

// The menu item, then the shared step.
async function ask(t, item, title) {
  if (item === 'Remove data from this device') {
    click(buttonNamed(t.root.querySelector('.menu-leave'), item));
  } else {
    t.actions ??= registerActions(t);
    t.actions.leaveRegister(item === 'Start a new register' ? 'new' : 'another');
  }
  await until(() => dialogNamed(title));
  return dialogNamed(title);
}

test('the File menu keeps only device removal in the leaving group', async () => {
  const { t } = await mine();
  const apart = t.root.querySelector('.menu-leave');
  assert.deepEqual(apart.querySelectorAll('button').map(b => b.textContent),
    ['Remove data from this device']);
  for (const name of ['Start a new register', 'Open another register', 'Replace all data']) {
    assert.equal(buttonNamed(t.root.querySelector('.menu-panel'), name), null);
  }
  assert.equal(buttonNamed(apart, 'Save as'), null);
});

for (const [item, title, action] of [
  ['Start a new register', 'Start a new register?', 'Start new'],
  ['Open another register', 'Open another register?', 'Choose the file'],
  ['Remove data from this device', 'Remove data from this device?', 'Remove data'],
]) {
  test(`${item}: the question says what would be lost, and Cancel changes nothing`, async () => {
    const { t, disk } = await mine();
    keepThings();
    await addAccount(t, 'Old Savings');
    await until(() => t.colour() === 'yellow');
    const before = (await t.store.exportText()).text;
    const written = disk.text;
    const box = await ask(t, item, title);
    assert.match(box.textContent, /1 unsaved change is not in mine\.json/);
    assert.ok(buttonNamed(box, 'Save first'));
    assert.ok(buttonNamed(box, 'Download a copy'));
    assert.equal(submitOf(box).textContent, action);
    click(buttonNamed(box, 'Cancel'));
    await until(() => !dialogs().length);
    assert.equal((await t.store.exportText()).text, before);
    assert.equal(disk.text, written);
    assert.equal(oldThings().length, 4);
    assert.deepEqual(t.calls, ['save']);
  });
}

test('with everything saved, the question names the file and has nothing to save', async () => {
  const { t } = await mine();
  const box = await ask(t, 'Start a new register', 'Start a new register?');
  assert.match(box.textContent, /mine\.json held all of this register/);
  assert.equal(buttonNamed(box, 'Save first'), null);
});

test('Save first saves and does not go on', async () => {
  const { t, disk } = await mine();
  await addAccount(t, 'Old Savings');
  await until(() => t.colour() === 'yellow');
  const box = await ask(t, 'Remove data from this device', 'Remove data from this device?');
  click(buttonNamed(box, 'Save first'));
  await until(() => t.colour() === 'blue');
  assert.equal(parse(disk.text, S.manifest).data.accounts.length, 2);
  assert.equal(dialogs().length, 0);
  assert.equal((await t.data()).accounts.length, 2);
});

test('Download a copy downloads and leaves the question open', async () => {
  const { t } = await mine();
  const box = await ask(t, 'Remove data from this device', 'Remove data from this device?');
  click(buttonNamed(box, 'Download a copy'));
  await until(() => /Downloaded/.test(box.textContent));
  assert.equal(t.downloads.length, 1);
  assert.ok(box.hasAttribute('open'));
  assert.equal((await t.data()).accounts.length, 1);
});

test('Start new leaves an empty register with no file, and nothing of the old one', async () => {
  const { t, disk } = await mine();
  keepThings();
  const written = disk.text;
  click(submitOf(await ask(t, 'Start a new register', 'Start a new register?')));
  await until(() => ready(t) && !t.text().includes('Old Checking'));
  assert.equal(t.line(), 'Quick Save has no file yet.');
  assert.equal(t.colour(), 'yellow');
  assert.deepEqual((await t.data()).accounts, []);
  assert.equal(disk.text, written);
  assert.deepEqual(oldThings(), []);
  assert.ok(neighbours());
  assert.doesNotMatch(document.body.textContent, /Old Checking|Old Shop|mine\.json/);
});

test('Open another asks for the file in the click, asks again, and then takes its place', async () => {
  const { t, disk } = await mine();
  keepThings();
  const other = fakeFile('other.json', await fileOf('file-new', 'New Savings', 'New Shop'));
  const before = (await t.store.exportText()).text;
  t.choose(other);
  let box = await ask(t, 'Open another register', 'Open another register?');
  assert.equal(t.calls.length, 1);
  click(submitOf(box));
  assert.deepEqual(t.calls, ['save', 'open'], 'the picker is asked in the click itself');
  await until(() => dialogNamed('Replace the register with other.json?'));
  box = dialogNamed('Replace the register');
  assert.match(box.textContent, /New Savings/);
  assert.match(box.textContent, /1 entry/);
  assert.match(box.textContent, /Quick Save will write to other\.json/);
  click(buttonNamed(box, 'Cancel'));
  await until(() => !dialogs().length);
  assert.equal((await t.store.exportText()).text, before);
  assert.equal(oldThings().length, 4);

  click(submitOf(await ask(t, 'Open another register', 'Open another register?')));
  await until(() => dialogNamed('Replace the register'));
  click(submitOf(dialogNamed('Replace the register')));
  await until(() => t.colour() === 'blue' && t.line() === 'Quick Save writes to other.json.');
  assert.match(t.text(), /New Savings/);
  assert.doesNotMatch(document.body.textContent, /Old Checking|mine\.json/);
  assert.deepEqual(oldThings(), []);
  assert.equal(parse(disk.text, S.manifest).data.accounts[0].name, 'Old Checking');
});

test('cancelling the picker, or choosing a bad file, changes nothing', async () => {
  const { t } = await mine();
  const before = (await t.store.exportText()).text;
  t.choose(null);
  click(submitOf(await ask(t, 'Open another register', 'Open another register?')));
  await settle();
  assert.equal(dialogs().length, 0);
  assert.equal(t.said(), '');
  t.choose(fakeFile('bad.json', 'not a register'));
  click(submitOf(await ask(t, 'Open another register', 'Open another register?')));
  await until(() => /bad\.json/.test(t.said()));
  assert.match(t.said(), /nothing was changed/);
  assert.equal((await t.store.exportText()).text, before);
});

test('Remove clears this app and folder only, and shows the first screen', async () => {
  const { t, disk } = await mine();
  keepThings();
  const written = disk.text;
  click(submitOf(await ask(t, 'Remove data from this device', 'Remove data from this device?')));
  await until(() => /Welcome/.test(t.text()) && t.said());
  assert.match(t.said(), /was removed/);
  assert.ok(buttonNamed(t.root, 'Open a file'));
  assert.ok(buttonNamed(t.root, 'Start a new register'));
  assert.deepEqual(t.backend.dump(), {});
  assert.deepEqual([...globalThis.localStorage.keys(), ...globalThis.sessionStorage.keys()].filter(k => k.includes(':/t/:')), []);
  assert.ok(neighbours());
  assert.equal(disk.text, written);
});

test('data that changed after the question was asked stops the action', async () => {
  const { t } = await mine();
  const box = await ask(t, 'Remove data from this device', 'Remove data from this device?');
  await R.run(t.store, R.addAccount, { name: 'Meanwhile', type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' });
  click(submitOf(box));
  await until(() => /changed since you were asked/.test(t.said()));
  assert.equal((await t.data()).accounts.length, 2);
});

test('a refusal of another register from Open offers Open another, with that file', async () => {
  const { t } = await mine();
  const other = fakeFile('other.json', await fileOf('file-new', 'New Savings'));
  t.choose(other);
  click(buttonNamed(t.root, 'Open a file'));
  await until(() => /different register/.test(t.said()));
  click(buttonNamed(t.saidBox(), 'Open another register'));
  await until(() => dialogNamed('Open another register?'));
  assert.equal(submitOf(dialogNamed('Open another register?')).textContent, 'Continue');
  click(submitOf(dialogNamed('Open another register?')));
  await until(() => dialogNamed('Replace the register with other.json?'));
  assert.deepEqual(t.calls, ['save', 'open'], 'the file is not asked for twice');
  click(submitOf(dialogNamed('Replace the register')));
  await until(() => t.line() === 'Quick Save writes to other.json.');
});

test('a second tab leaves its open form and follows to the other register', async () => {
  const { t } = await mine();
  const second = await tab({ backend: t.backend, Channel: t.Channel, fresh: false });
  await until(() => ready(second));
  click(second.root.querySelectorAll('button').find(b => b.textContent === 'Add account'));
  assert.ok(dialogNamed('New account'));
  const other = fakeFile('other.json', await fileOf('file-new', 'New Savings'));
  t.choose(other);
  click(submitOf(await ask(t, 'Open another register', 'Open another register?')));
  await until(() => dialogNamed('Replace the register'));
  click(submitOf(dialogNamed('Replace the register')));
  await until(() => /New Savings/.test(second.text()) && !dialogs().length);
  assert.doesNotMatch(second.text(), /Old Checking/);
});

test('a second tab goes to the first screen after a removal, and writes nothing back', async () => {
  const { t } = await mine();
  const second = await tab({ backend: t.backend, Channel: t.Channel, fresh: false });
  await until(() => ready(second));
  click(submitOf(await ask(t, 'Remove data from this device', 'Remove data from this device?')));
  await until(() => /Welcome/.test(second.text()) && /Welcome/.test(t.text()));
  await settle();
  assert.deepEqual(t.backend.dump(), {});
});

test('a tab that did not hear of the change cannot write into the new register', async () => {
  const { t } = await mine({ Channel: undefined });
  const old = await tab({ backend: t.backend, Channel: undefined, fresh: false });
  await until(() => ready(old));
  click(old.root.querySelectorAll('button').find(b => b.textContent === 'Add account'));
  const form = dialogNamed('New account');
  // Another register takes the place of this one.
  const review = await t.store.previewReplace(await fileOf('file-new', 'New Savings'));
  assert.ok((await t.store.replace(review, { backup: (await t.store.exportText()).text })).ok);
  form.querySelector('[name=name]').value = 'Stale Account';
  form.querySelector('[name=name]').fire('input');
  form.querySelector('[name=amount]').value = '1';
  form.querySelector('[name=amount]').fire('input');
  click(submitOf(form));
  await until(() => /New Savings/.test(old.text()));
  assert.deepEqual((await t.data()).accounts.map(a => a.name), ['New Savings']);
  assert.match(old.text(), /another tab/);
});

test('a tab reopened after the register changed drops what it had half typed', async () => {
  const { t } = await mine();
  globalThis.sessionStorage.setItem('gonkulator:finance-register:/t/:register', 'another-register');
  globalThis.sessionStorage.setItem('gonkulator:finance-register:/t/:failed',
    JSON.stringify([{ id: 1, accountId: 'gone', form: { payee: 'Old Shop', splits: [] }, message: 'x' }]));
  const again = await tab({ backend: t.backend, Channel: t.Channel, fresh: false });
  await until(() => ready(again));
  assert.doesNotMatch(again.text(), /Old Shop/);
});

const broken = '{"app":"finance-register", broken';

test('the unreadable screen offers all three, with the raw text as the copy', async () => {
  const t = await tab({ backend: memoryBackend({ data: broken }) });
  for (const name of ['Start a new register', 'Open another register', 'Remove data from this device']) {
    assert.ok(buttonNamed(t.root, name), name);
  }
  click(buttonNamed(t.root, 'Remove data from this device'));
  await until(() => dialogNamed('Remove data'));
  const box = dialogNamed('Remove data');
  assert.match(box.textContent, /cannot be read/);
  assert.equal(buttonNamed(box, 'Save first'), null);
  click(buttonNamed(box, 'Download a copy'));
  await until(() => t.downloads.length);
  assert.equal(t.downloads[0].text, broken);
  click(submitOf(box));
  await until(() => /Welcome/.test(t.text()));
  assert.deepEqual(t.backend.dump(), {});
});

test('from the unreadable screen, a new register or another file takes its place', async () => {
  let t = await tab({ backend: memoryBackend({ data: broken }) });
  click(buttonNamed(t.root, 'Start a new register'));
  await until(() => dialogNamed('Start a new register?'));
  click(submitOf(dialogNamed('Start a new register?')));
  await until(() => ready(t));

  t = await tab({ backend: memoryBackend({ data: broken }) });
  t.choose(fakeFile('other.json', await fileOf('file-new', 'New Savings')));
  click(buttonNamed(t.root, 'Open another register'));
  await until(() => dialogNamed('Open another register?'));
  click(submitOf(dialogNamed('Open another register?')));
  await until(() => dialogNamed('Replace the register'));
  click(submitOf(dialogNamed('Replace the register')));
  await until(() => ready(t) && /New Savings/.test(t.text()));
});

test('without pickers Open another has its own file box, and plain Open still merges', async () => {
  const t = await tab({ pickers: false });
  click(buttonNamed(t.root, 'Start a new register'));
  await until(() => ready(t));
  await addAccount(t, 'Old Checking');
  t.actions = registerActions(t);
  const input = document.body.querySelectorAll('.another-input').at(-1);
  let clicked = 0;
  input.click = () => { clicked += 1; };
  click(submitOf(await ask(t, 'Open another register', 'Open another register?')));
  assert.equal(clicked, 1, 'the file box is opened in the click itself');
  const text = await fileOf('file-new', 'New Savings');
  input.files = [{ name: 'other.json', text: async () => text }];
  input.fire('change');
  await until(() => dialogNamed('Replace the register with other.json?'));
  assert.match(dialogNamed('Replace').textContent, /Quick Save downloads/);
  click(submitOf(dialogNamed('Replace the register')));
  await until(() => ready(t) && /New Savings/.test(t.text()));
  assert.doesNotMatch(t.text(), /Old Checking/);
  assert.equal(t.colour(), 'blue');

  // The other box is still Open: a file of yet another register is refused, not swapped in.
  const plain = document.body.querySelectorAll('.file-input').find(one => !one.classList.contains('another-input'));
  const third = await fileOf('file-third', 'Third Cash');
  plain.files = [{ name: 'third.json', text: async () => third }];
  plain.fire('change');
  await until(() => /different register/.test(t.said()));
  assert.doesNotMatch(t.text(), /accounts Third Cash\s*$/);
  assert.equal((await t.data()).fileId, 'file-new');
});

test('what is typed while the swap has not yet been answered does not reach the new register', async () => {
  const inner = memoryBackend();
  let gate = null;
  let release;
  // Holds the answer of the swap, after the data has been replaced and before the old screens hear of it.
  const backend = {
    ...inner,
    async transact(keys, work) {
      let swap = false;
      const result = await inner.transact(keys, read => {
        const done = work(read);
        swap = Boolean(done.clear);
        return done;
      });
      if (gate && swap) await gate;
      return result;
    },
  };
  const { t } = await mine({ backend });
  t.choose(fakeFile('other.json', await fileOf('file-new', 'New Savings')));
  click(submitOf(await ask(t, 'Open another register', 'Open another register?')));
  await until(() => dialogNamed('Replace the register'));
  gate = new Promise(resolve => { release = resolve; });
  click(submitOf(dialogNamed('Replace the register')));
  await until(() => !dialogs().length);
  await settle();
  click(t.root.querySelector('.new-entry'));
  const payee = document.body.querySelector('.entry-dialog [name=payee]');
  payee.value = 'Typed For Old';
  payee.fire('input');
  release();
  await until(() => /New Savings/.test(t.text()) && ready(t));
  assert.deepEqual(globalThis.sessionStorage.keys().filter(k => k.includes(':/t/:draft')), []);
  click(t.root.querySelector('.new-entry'));
  assert.equal(document.body.querySelector('.entry-dialog [name=payee]').value, '');
});

test('after Start new, an ordinary Open brings the file into the blank register, and a second tab follows', async () => {
  const { t } = await mine();
  const second = await tab({ backend: t.backend, Channel: t.Channel, fresh: false });
  await until(() => ready(second));
  click(submitOf(await ask(t, 'Start a new register', 'Start a new register?')));
  await until(() => ready(t) && !t.text().includes('Old Checking'));
  t.choose(fakeFile('other.json', await fileOf('file-new', 'New Savings')));
  click(buttonNamed(t.root, 'Open a file'));
  await until(() => dialogNamed('Open other.json'));
  click(submitOf(dialogNamed('Open other.json')));
  await until(() => !dialogs().length && t.colour() === 'blue' && /New Savings/.test(t.text()));
  assert.equal(t.line(), 'Quick Save writes to other.json.');
  await until(() => /New Savings/.test(second.text()));
});

// A tab that did not hear of the change must not add its half-typed entry either.
test('the failed list of an old register is not written back once it has gone', async () => {
  const { t } = await mine();
  const second = await tab({ backend: t.backend, Channel: undefined, fresh: false });
  await until(() => ready(second));
  click(second.root.querySelector('.new-entry'));
  const box = document.body.querySelectorAll('.entry-dialog').at(-1);
  const account = box.querySelector('[name=accountId]');
  account.value = (await t.data()).accounts[0].id;
  account.fire('change');
  for (const [name, value] of [['date', '2026-02-01'], ['payee', 'Old Stale'], ['outflow', '1']]) {
    box.querySelector(`[name=${name}]`).value = value;
    box.querySelector(`[name=${name}]`).fire('input');
  }
  const review = await t.store.previewReplace(await fileOf('file-new', 'New Savings'));
  assert.ok((await t.store.replace(review, { backup: (await t.store.exportText()).text })).ok);
  box.querySelector('form').fire('submit');
  await until(() => /New Savings/.test(second.text()));
  await settle();
  assert.deepEqual(globalThis.sessionStorage.keys().filter(k => /:(failed|draft)/.test(k)), []);
  assert.doesNotMatch(document.body.textContent, /Old Stale.*Put it back/);
  assert.equal((await t.data()).entries.length, 0);
});

test('the other tabs are told that the register has gone', async () => {
  const { t } = await mine();
  const heard = [];
  new t.Channel().addEventListener('message', event => heard.push(event.data));
  click(submitOf(await ask(t, 'Start a new register', 'Start a new register?')));
  await until(() => heard.includes('left'));
});

// Each tab has its own session storage, which only that tab can clear. The stub has one, so the message is sent alone.
test('a tab told that the register has gone clears what it had kept, even for the same register', async () => {
  const { t } = await mine();
  keepThings();
  new t.Channel().postMessage('left');
  await until(() => !globalThis.sessionStorage.keys().some(k => k.includes(':/t/:draft')));
  assert.ok(neighbours());
});

test('a tab that hears only of a change still drops the old screens', async () => {
  const { t } = await mine();
  click(t.root.querySelector('.account-list a'));
  const review = await t.store.previewReplace(await fileOf('file-new', 'New Savings'));
  assert.ok((await t.store.replace(review, { backup: (await t.store.exportText()).text })).ok);
  new t.Channel().postMessage('changed');
  await until(() => /New Savings/.test(t.text()) && ready(t));
  assert.doesNotMatch(t.text(), /Old Checking/);
});

test('the second question does not say that the chosen target holds all of this register', async () => {
  const { t, disk } = await mine();
  disk.text = await fileOf('file-new', 'New Savings', 'New Shop');
  t.choose(disk);
  const box = await ask(t, 'Open another register', 'Open another register?');
  assert.match(box.textContent, /held all of this register/);
  click(submitOf(box));
  await until(() => dialogNamed('Replace the register'));
  const second = dialogNamed('Replace the register');
  assert.match(second.textContent, /mine\.json may not hold all of this register/);
  assert.doesNotMatch(second.textContent, /held all of this register/);
  click(buttonNamed(second, 'Cancel'));
  await until(() => !dialogs().length);
  assert.equal(t.colour(), 'yellow');
});
