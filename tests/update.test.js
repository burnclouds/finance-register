// Taking a new version of the app: only when asked, and never over something typed. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import { NEW_ENTRY } from '../app/js/drafts.js';
import { startApp } from '../app/js/ui/start.js';
import { openUpdates } from '../app/js/update.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

function target() {
  const listeners = {};
  return {
    addEventListener: (name, run) => { (listeners[name] ??= []).push(run); },
    fire: name => { for (const run of listeners[name] ?? []) run(); },
  };
}

function worker(state) {
  const one = Object.assign(target(), { state, posted: [], postMessage: m => one.posted.push(m) });
  one.to = next => {
    one.state = next;
    one.fire('statechange');
  };
  return one;
}

// `navigator.serviceWorker`, with what the registration holds when the page asks.
function container({ active = worker('activated'), waiting = null, installing = null, fails = false } = {}) {
  const registration = Object.assign(target(), { active, waiting, installing });
  const sw = Object.assign(target(), {
    controller: active,
    registration,
    asked: [],
    register: async (url, options) => {
      sw.asked.push({ url, options });
      if (fails) throw new Error('not here');
      return registration;
    },
  });
  // A new version arrives and installs.
  sw.arrive = () => {
    const next = worker('installing');
    registration.installing = next;
    registration.fire('updatefound');
    registration.installing = null;
    registration.waiting = next;
    next.to('installed');
    return next;
  };
  return sw;
}

function open(options, blocked = () => '') {
  const sw = container(options);
  const done = { reloads: 0 };
  const updates = openUpdates({ serviceWorker: sw, reload: () => { done.reloads += 1; }, blocked });
  return { sw, done, updates };
}

test('the worker is registered by a relative path, never from the HTTP cache', async () => {
  const { sw, updates } = open();
  await tick();
  assert.deepEqual(sw.asked, [{ url: 'sw.js', options: { updateViaCache: 'none' } }]);
  assert.equal(updates.state().kind, '');
});

test('no service worker, or one that will not register, is not an error', async () => {
  const none = openUpdates({ serviceWorker: undefined, reload: () => {}, blocked: () => '' });
  none.apply();
  const { updates } = open({ fails: true });
  await tick();
  assert.equal(none.state().kind, '');
  assert.equal(updates.state().kind, '');
});

test('a first install says nothing', async () => {
  const { sw, updates } = open({ active: null });
  await tick();
  const first = sw.arrive();
  assert.equal(updates.state().kind, '');
  first.to('activated');
  assert.equal(updates.state().kind, '');
});

test('a waiting version is ready, whether found now or already there, controlled page or not', async () => {
  const already = open({ waiting: worker('installed') });
  await tick();
  assert.equal(already.updates.state().kind, 'ready');
  const hard = container({ waiting: worker('installed') });
  hard.controller = null;
  const updates = openUpdates({ serviceWorker: hard, reload: () => {}, blocked: () => '' });
  await tick();
  assert.equal(updates.state().kind, 'ready');
  const { sw, updates: found, done } = open();
  await tick();
  let changes = 0;
  found.onChange(() => { changes += 1; });
  const next = sw.arrive();
  assert.equal(found.state().kind, 'ready');
  assert.ok(changes);
  assert.deepEqual(next.posted, []);
  assert.equal(done.reloads, 0);
});

test('one still installing when the page asks is watched', async () => {
  const installing = worker('installing');
  const { sw, updates } = open({ installing });
  await tick();
  sw.registration.waiting = installing;
  installing.to('installed');
  assert.equal(updates.state().kind, 'ready');
});

test('pressing it tells that worker to take over, and reloads once when it has', async () => {
  const waiting = worker('installed');
  const { sw, done, updates } = open({ waiting });
  await tick();
  updates.apply();
  assert.deepEqual(waiting.posted, ['skip-waiting']);
  assert.equal(done.reloads, 0);
  waiting.to('activating');
  assert.equal(done.reloads, 0);
  waiting.to('activated');
  sw.fire('controllerchange');
  assert.equal(done.reloads, 1);
});

test('taken over in another tab, this one is told and not reloaded until asked', async () => {
  const waiting = worker('installed');
  const { sw, done, updates } = open({ waiting });
  await tick();
  waiting.to('activating');
  sw.fire('controllerchange');
  waiting.to('activated');
  assert.equal(updates.state().kind, 'elsewhere');
  assert.equal(done.reloads, 0);
  updates.apply();
  assert.equal(done.reloads, 1);
  assert.deepEqual(waiting.posted, []);
});

test('a tab that never saw it waiting is told as well', async () => {
  const { sw, done, updates } = open();
  await tick();
  sw.fire('controllerchange');
  assert.equal(updates.state().kind, 'elsewhere');
  assert.equal(done.reloads, 0);
});

test('a newer version replacing the waiting one is the one then asked for', async () => {
  const waiting = worker('installed');
  const { sw, updates } = open({ waiting });
  await tick();
  const next = sw.arrive();
  waiting.to('redundant');
  assert.equal(updates.state().kind, 'ready');
  updates.apply();
  assert.deepEqual(next.posted, ['skip-waiting']);
});

test('blocked, nothing is asked of the worker, and the reason is given', async () => {
  const waiting = worker('installed');
  let reason = 'Finish first.';
  const { done, updates } = open({ waiting }, () => reason);
  await tick();
  updates.apply();
  assert.deepEqual(waiting.posted, []);
  assert.deepEqual(updates.state(), { kind: 'ready', message: 'Finish first.' });
  reason = '';
  updates.apply();
  assert.deepEqual(waiting.posted, ['skip-waiting']);
  assert.equal(done.reloads, 0);
});

test('something begun while it was taking over stops the reload', async () => {
  const waiting = worker('installed');
  let reason = '';
  const { done, updates } = open({ waiting }, () => reason);
  await tick();
  updates.apply();
  reason = 'Finish first.';
  waiting.to('activated');
  assert.equal(done.reloads, 0);
  assert.deepEqual(updates.state(), { kind: 'elsewhere', message: 'Finish first.' });
  reason = '';
  updates.apply();
  assert.equal(done.reloads, 1);
});

// ---------------------------------------------------------------- on screen

const storage = () => {
  const memory = new Map();
  return {
    memory, full: false,
    getItem(k) { return memory.get(k) ?? null; },
    setItem(k, v) {
      if (this.full) throw new Error('full');
      memory.set(k, v);
    },
    removeItem(k) { memory.delete(k); },
  };
};

async function tab({ backend = memoryBackend(), start = true } = {}) {
  install();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const store = openStore({ manifest: S.manifest, backend });
  const waiting = worker('installed');
  const sw = container({ waiting });
  const done = { reloads: 0 };
  globalThis.location.reload = () => { done.reloads += 1; };
  const env = { location: globalThis.location, history: { replaceState() {} }, navigator: { serviceWorker: sw } };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const t = {
    root, env, waiting, done,
    notice: () => { const n = root.querySelector('.update'); return n && !n.hidden ? n.textContent : ''; },
    press: () => click(root.querySelector('.update button')),
    button: name => buttonNamed(root, name),
    data: async () => (await store.load()).data,
  };
  if (start) {
    click(t.button('Start a new register'));
    await settle(() => t.button('Add account'));
  }
  return t;
}

const dialogNamed = title => document.querySelectorAll('dialog[open]')
  .find(d => d.querySelector('h2').textContent.startsWith(title)) ?? null;
const fill = (root, name, text) => type(root.querySelector(`[name=${name}]`), text);

async function addAccount(t, name) {
  click(t.button('Add account'));
  const box = dialogNamed('New account');
  fill(box, 'name', name);
  fill(box, 'amount', '10');
  click(box.querySelector('[type=submit]'));
  await settle(() => !document.querySelectorAll('dialog[open]').length);
  await settle();
}

async function go(t, id) {
  t.env.location.hash = `#a/${id}`;
  t.env.onhashchange();
  await settle();
}

const newEntryBox = () => document.querySelector('dialog.entry-dialog');

test('the notice is there on the first-run screen and on the register screens', async () => {
  const t = await tab({ start: false });
  assert.match(t.notice(), /new version/);
  click(t.button('Start a new register'));
  await settle(() => t.button('Add account'));
  assert.match(t.notice(), /new version/);
  t.press();
  assert.deepEqual(t.waiting.posted, ['skip-waiting']);
  t.waiting.to('activated');
  assert.equal(t.done.reloads, 1);
});

test('the notice is there when the stored data cannot be read', async () => {
  const backend = memoryBackend({ data: 'not a register' });
  assert.equal((await openStore({ manifest: S.manifest, backend }).load()).state, 'readonly');
  const t = await tab({ backend, start: false });
  assert.match(t.root.textContent, /cannot be read/);
  assert.match(t.notice(), /new version/);
});

test('an edit left open in an account that is not on show stops it, naming the account', async () => {
  const t = await tab();
  await addAccount(t, 'Example One');
  const first = (await t.data()).accounts[0].id;
  await addAccount(t, 'Example Two');
  const second = (await t.data()).accounts[1].id;
  await go(t, first);
  click(t.button('+ New entry'));
  let box = newEntryBox();
  fill(box, 'payee', 'Invented Shop');
  fill(box, 'outflow', '1');
  click(box.querySelector('[type=submit]'));
  await settle(() => box.textContent.includes('Added:'));
  click(buttonNamed(box, 'Close'));
  await settle();
  click(t.root.querySelector('[data-action=edit]'));
  await settle();
  fill(t.root.querySelector('form.editing'), 'memo', 'half typed');
  await go(t, second);
  t.press();
  assert.match(t.notice(), /editing in Example One/);
  assert.deepEqual(t.waiting.posted, []);
  await go(t, first);
  click(buttonNamed(t.root.querySelector('form.editing'), 'Cancel'));
  t.press();
  assert.deepEqual(t.waiting.posted, ['skip-waiting']);
});

test('a new entry half typed is kept, and does not stop it', async () => {
  const t = await tab();
  await addAccount(t, 'Example One');
  click(t.button('+ New entry'));
  fill(newEntryBox(), 'memo', 'half typed');
  click(buttonNamed(newEntryBox(), 'Close'));
  await settle();
  t.press();
  assert.deepEqual(t.waiting.posted, ['skip-waiting']);
  const kept = [...globalThis.sessionStorage.memory].find(([key]) => key.endsWith(`draft:${NEW_ENTRY}`));
  assert.match(kept[1], /half typed/);
});

test('a new entry the browser cannot keep stops it', async () => {
  const t = await tab();
  await addAccount(t, 'Example One');
  globalThis.sessionStorage.full = true;
  click(t.button('+ New entry'));
  fill(newEntryBox(), 'memo', 'half typed');
  click(buttonNamed(newEntryBox(), 'Close'));
  await settle();
  t.press();
  assert.match(t.notice(), /cannot keep/);
  assert.deepEqual(t.waiting.posted, []);
});

test('an open window stops the reload that would close it', async () => {
  const t = await tab();
  await addAccount(t, 'Example One');
  t.press();
  click(t.button('+ New entry'));
  t.waiting.to('activated');
  assert.equal(t.done.reloads, 0);
  assert.match(t.notice(), /Close the open window/);
});

// ---------------------------------------------------------------- checking when asked

// `server` is what the next check finds: null (nothing new), 'new', 'broken' or 'down'.
function checking({ server = null, waiting = null, online = true, controlled = true } = {}) {
  const made = { sw: container({ waiting }), done: { reloads: 0 } };
  if (!controlled) made.sw.controller = null;
  const { registration } = made.sw;
  const at = { server, online, checks: 0, found: null };
  registration.update = async () => {
    at.checks += 1;
    if (at.server === 'down') throw new TypeError('Failed to fetch');
    if (!at.server) return registration;
    const next = worker('installing');
    at.found = next;
    registration.installing = next;
    registration.fire('updatefound');
    const good = at.server === 'new';
    setTimeout(() => {
      registration.installing = null;
      if (good) registration.waiting = next;
      next.to(good ? 'installed' : 'redundant');
    }, 10);
    return registration;
  };
  const updates = openUpdates({
    serviceWorker: made.sw, reload: () => { made.done.reloads += 1; }, blocked: () => '',
    online: () => at.online,
  });
  const seen = [];
  updates.onChange(() => { if (seen.at(-1) !== updates.checked()) seen.push(updates.checked()); });
  return { ...made, at, updates, seen };
}

test('a check asks the server, says it is checking, and then that this is the latest', async () => {
  const { at, updates, seen } = checking();
  await tick();
  assert.equal(updates.checked(), '');
  await updates.check();
  assert.equal(at.checks, 1);
  assert.deepEqual(seen, ['checking', 'latest']);
});

test('a check that finds a new version waits for it to install, then it is ready', async () => {
  const { at, done, updates, seen } = checking({ server: 'new' });
  await tick();
  await updates.check();
  assert.deepEqual(seen, ['checking', 'installing', 'found']);
  assert.equal(updates.state().kind, 'ready');
  assert.deepEqual(at.found.posted, []);
  assert.equal(done.reloads, 0);
});

test('a new version that fails to install is not called the latest', async () => {
  const { updates, seen } = checking({ server: 'broken' });
  await tick();
  await updates.check();
  assert.deepEqual(seen, ['checking', 'installing', 'install-failed']);
  assert.equal(updates.state().kind, '');
});

test('one already waiting is reported, and a newer broken one leaves it usable', async () => {
  const waiting = worker('installed');
  const { at, updates } = checking({ waiting });
  await tick();
  await updates.check();
  assert.equal(updates.checked(), 'found');
  at.server = 'broken';
  await updates.check();
  assert.equal(updates.checked(), 'install-failed');
  assert.equal(updates.state().kind, 'ready');
});

test('offline and a failed check are said, and a later check can succeed', async () => {
  const { at, updates } = checking({ server: 'down', online: false });
  await tick();
  await updates.check();
  assert.equal(updates.checked(), 'offline');
  at.online = true;
  await updates.check();
  assert.equal(updates.checked(), 'failed');
  at.server = null;
  await updates.check();
  assert.equal(updates.checked(), 'latest');
});

test('without a service worker, a check says it cannot be made', async () => {
  const updates = openUpdates({ serviceWorker: undefined, reload: () => {}, blocked: () => '' });
  await updates.check();
  assert.equal(updates.checked(), 'unavailable');
});

test('a worker that would not register is tried again by a check', async () => {
  const sw = container({ fails: true });
  const updates = openUpdates({ serviceWorker: sw, reload: () => {}, blocked: () => '', online: () => true });
  await tick();
  await updates.check();
  assert.equal(sw.asked.length, 2);
  assert.equal(updates.checked(), 'failed');
});

test('a new version already in use is not checked past', async () => {
  const { sw, at, updates } = checking();
  await tick();
  sw.fire('controllerchange');
  await updates.check();
  assert.equal(updates.checked(), 'found');
  assert.equal(at.checks, 0);
});

test('a page no worker controls learns that the one it checked for is in use', async () => {
  const { at, updates } = checking({ server: 'new', controlled: false });
  await tick();
  const done = updates.check();
  await tick();
  at.found.to('installed');
  at.found.to('activated');
  await done;
  assert.equal(updates.state().kind, 'elsewhere');
});
