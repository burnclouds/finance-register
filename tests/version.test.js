// The version line: at the bottom of the File menu, and on the screens that have no menu.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { BUILD } from '../app/js/build.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { APP_VERSION } from '../app/js/version.js';
import { click, document, install, settle } from './dom-stub.js';

const storage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
};

async function start(store, navigator = {}) {
  install();
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = {
    location: { hash: '', pathname: '/', search: '', reload() {} }, history: { replaceState() {} }, navigator,
    addEventListener() {},
  };
  await startApp({ root, store, env, folder: '/' }).started;
  return root;
}

const line = `Version ${APP_VERSION}.${BUILD}`;

test('the version is 0.0.1 until the app is public', () => assert.equal(APP_VERSION, '0.0.1'));

test('the first screen shows the version and build', async () => {
  const root = await start(openStore({ manifest: S.manifest, backend: memoryBackend() }));
  await settle();
  assert.equal(root.querySelector('.version')?.textContent, line);
});

test('the File menu ends with the version and build, once', async () => {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend() });
  assert.ok((await store.create(S.createRegister({ fileId: 'f' }))).ok);
  const root = await start(store);
  await settle(() => root.querySelector('.menu-panel'));
  assert.equal(root.querySelector('.menu-panel').children.at(-1).textContent, line);
  assert.equal(root.querySelector('.version').tagName, 'BUTTON');
  assert.equal(root.querySelectorAll('.version').length, 1);
});

const registered = () => {
  const registration = { active: { state: 'activated' }, waiting: null, installing: null, addEventListener() {} };
  const at = { checks: 0 };
  registration.update = async () => { at.checks += 1; return registration; };
  return { at, serviceWorker: {
    controller: registration.active, addEventListener() {}, register: async () => registration,
  } };
};
const status = root => root.querySelector('.version-status').textContent;
const made = async () => {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend() });
  assert.ok((await store.create(S.createRegister({ fileId: 'f' }))).ok);
  return store;
};

test('tapping the version in the File menu checks, says the result, and leaves the menu open', async () => {
  const { at, serviceWorker } = registered();
  const root = await start(await made(), { serviceWorker });
  await settle(() => root.querySelector('.menu-panel'));
  // As a browser has it from the attribute.
  root.querySelector('.menu-panel').hidden = true;
  click(root.querySelector('.menu button'));
  click(root.querySelector('.version'));
  await settle(() => status(root).includes('latest'));
  assert.equal(at.checks, 1);
  assert.equal(status(root), 'This is the latest version.');
  assert.equal(root.querySelector('.menu-panel').hidden, false);
  assert.equal(root.querySelector('.version-box [role=status]') !== null, true);
  // Opened again, an old answer is not shown as if it were new.
  click(root.querySelector('.menu button'));
  click(root.querySelector('.menu button'));
  assert.equal(status(root), '');
});

test('tapping it on the first screen without a service worker says so', async () => {
  const root = await start(openStore({ manifest: S.manifest, backend: memoryBackend() }));
  await settle();
  click(root.querySelector('.version'));
  await settle();
  assert.match(status(root), /no service worker.*plain http/);
});

test('a version found by the tap can be applied from the menu, under the same rules', async () => {
  const { serviceWorker } = registered();
  const posted = [];
  const registration = await serviceWorker.register();
  registration.waiting = { state: 'installed', addEventListener() {}, postMessage: m => posted.push(m) };
  const root = await start(await made(), { serviceWorker });
  await settle(() => root.querySelector('.menu-panel'));
  click(root.querySelector('.version'));
  await settle(() => status(root).includes('ready'));
  const apply = root.querySelector('.version-apply');
  assert.equal(apply.textContent, 'Update ready');
  const box = document.createElement('dialog');
  box.setAttribute('open', '');
  document.body.append(box);
  click(apply);
  assert.deepEqual(posted, []);
  assert.match(root.querySelector('.version-box').textContent, /Close the open window/);
  box.remove();
  click(apply);
  assert.deepEqual(posted, ['skip-waiting']);
});
