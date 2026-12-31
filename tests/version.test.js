// The version line: at the bottom of the File menu, and on the screens that have no menu.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { BUILD } from '../app/js/build.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { APP_VERSION } from '../app/js/version.js';
import { document, install, settle } from './dom-stub.js';

const storage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
};

async function start(store) {
  install();
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = {
    location: { hash: '', pathname: '/', search: '', reload() {} }, history: { replaceState() {} }, navigator: {},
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
  assert.equal(root.querySelectorAll('.version').length, 1);
});
