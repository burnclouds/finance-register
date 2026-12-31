// The offline copy of the app: app/sw.js run against made-up caches and a made-up server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

import { BUILD } from '../app/js/build.js';
import { APP_ID } from '../app/js/schema.js';

const app = new URL('../app/', import.meta.url);
const source = readFileSync(new URL('sw.js', app), 'utf8');
const SCOPE = 'https://example.test/finance/';
// Served with the app but never asked for by the page.
const NOT_SHIPPED = ['sw.js', 'drive-config.json', 'kit/KIT_HASH', 'kit/KIT_VERSION', 'kit/help-build.mjs', 'kit/sw-stamp.mjs', 'kit/sw-template.js'];

const walk = dir => readdirSync(new URL(dir, app)).flatMap(name => {
  const path = `${dir}${name}`;
  return statSync(new URL(path, app)).isDirectory() ? walk(`${path}/`) : [path];
});
const shipped = walk('').filter(p => !NOT_SHIPPED.includes(p)).sort();
// Holds the version itself, so it cannot be part of what the version is made from.
const UNHASHED = 'js/build.js';
const content = path => readFileSync(new URL(path === './' ? 'index.html' : path, app));

function run({ missing = [], existing = [], altered = [] } = {}) {
  const stores = new Map(existing.map(name => [name, new Map()]));
  const listeners = {};
  const state = { skipped: false, claimed: false, fetched: [], offline: false, altered };
  const response = url => {
    const path = url.slice(SCOPE.length) || './';
    const ok = !missing.includes(path);
    let body = ok ? content(path) : Buffer.from('not found');
    if (state.altered.includes(path)) body = Buffer.concat([body, Buffer.from('changed')]);
    return {
      url, ok, status: ok ? 200 : 404, body, clone() { return this; },
      async arrayBuffer() { return Uint8Array.from(body).buffer; },
    };
  };
  const key = r => (typeof r === 'string' ? new URL(r, SCOPE).href : r.url);
  const open = async name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      async put(r, res) { map.set(key(r), res); },
      async match(r) { return map.get(key(r)); },
      async delete(r) { return map.delete(key(r)); },
    };
  };
  const fetch = async request => {
    const url = key(request);
    state.fetched.push(url);
    if (state.offline) throw new TypeError('offline');
    return response(url);
  };
  class Request {
    constructor(url, init = {}) { this.url = new URL(url, SCOPE).href; this.cache = init.cache; this.method = 'GET'; }
  }
  const self = {
    registration: { scope: SCOPE }, location: new URL('sw.js', SCOPE),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: () => { state.skipped = true; },
    clients: { claim: () => { state.claimed = true; } },
  };
  const caches = { open, keys: async () => [...stores.keys()], delete: async name => stores.delete(name) };
  vm.runInNewContext(source, {
    self, caches, fetch, Request, URL, Promise, TextEncoder, crypto: globalThis.crypto,
  });

  const dispatch = async (type, event = {}) => {
    const waits = [];
    let answer;
    listeners[type]({ waitUntil: p => waits.push(p), respondWith: p => { answer = p; }, ...event });
    const result = answer === undefined ? undefined : await answer;
    await Promise.all(waits);
    return result;
  };
  const get = (url, extra = {}) => dispatch('fetch', { request: { url: new URL(url, SCOPE).href, method: 'GET', ...extra } });
  const drop = path => { for (const map of stores.values()) map.delete(new URL(path, SCOPE).href); };
  return { stores, state, dispatch, get, drop };
}

const cached = stores => [...stores.values()].flatMap(m => [...m.keys()]).sort();
const under = paths => paths.map(p => new URL(p, SCOPE).href).sort();

test('the list of cached files is what the app ships', () => {
  const list = source.match(/const FILES = \[([\s\S]*?)\];/)[1];
  const files = [...list.matchAll(/'([^']+)'/g)].map(found => found[1]);
  assert.deepEqual(files.filter(f => f !== './').sort(), shipped, 'Run: node tools/sw-version.mjs');
  assert.ok(files.includes('./'));
  assert.equal(new Set(files).size, files.length);
});

test('the version changes whenever a shipped file does', () => {
  const hash = createHash('sha256');
  for (const path of shipped.filter(p => p !== UNHASHED)) {
    hash.update(path).update('\0').update(readFileSync(new URL(path, app)));
  }
  const expected = hash.digest('hex').slice(0, 12);
  assert.equal(source.match(/const VERSION = '([^']*)'/)[1], expected, 'Run: node tools/sw-version.mjs');
});

test('the build ID the page shows is the version of the offline copy', () => {
  assert.equal(BUILD, source.match(/const VERSION = '([^']*)'/)[1], 'Run: node tools/sw-version.mjs');
  assert.ok(shipped.includes(UNHASHED));
});

test('the tool gives the same stamp twice, and a new one when a file changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'stamp-'));
  try {
    cpSync(fileURLToPath(app), join(root, 'app'), { recursive: true });
    mkdirSync(join(root, 'tools'));
    cpSync(fileURLToPath(new URL('../tools/sw-version.mjs', import.meta.url)), join(root, 'tools/sw-version.mjs'));
    const stamp = () => {
      execFileSync(process.execPath, [join(root, 'tools/sw-version.mjs')]);
      const version = readFileSync(join(root, 'app/sw.js'), 'utf8').match(/const VERSION = '([^']*)'/)[1];
      assert.equal(readFileSync(join(root, 'app', UNHASHED), 'utf8'), `export const BUILD = '${version}';\n`);
      return version;
    };
    const first = stamp();
    assert.equal(stamp(), first);
    rmSync(join(root, 'app', UNHASHED));
    assert.equal(stamp(), first);
    writeFileSync(join(root, 'app/js/money.js'), '\n// changed\n', { flag: 'a' });
    assert.notEqual(stamp(), first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the cache is named for the app, the folder and the version', async () => {
  const sw = run();
  await sw.dispatch('install');
  const version = source.match(/const VERSION = '([^']*)'/)[1];
  assert.deepEqual([...sw.stores.keys()], [`${APP_ID}:${SCOPE}:shell:${version}`]);
});

test('install caches every file, without taking over', async () => {
  const sw = run();
  await sw.dispatch('install');
  assert.deepEqual(cached(sw.stores), under(['./', ...shipped]));
  await sw.dispatch('activate');
  assert.equal(sw.state.skipped, false);
  assert.equal(sw.state.claimed, false);
});

test('install fails without a file, or with one that is not this version, and keeps none', async () => {
  for (const bad of [{ missing: ['js/main.js'] }, { altered: ['js/main.js'] }, { altered: ['./'] },
    { altered: ['js/build.js'] }]) {
    const sw = run(bad);
    await assert.rejects(sw.dispatch('install'));
    assert.deepEqual(cached(sw.stores), [], JSON.stringify(bad));
  }
});

test('activate deletes only old caches of this app and folder', async () => {
  const others = [
    'other-app', `${APP_ID}:https://example.test/other/:shell:old`, `other:${SCOPE}:shell:old`,
    `${APP_ID}:${SCOPE}sub/:shell:old`,
  ];
  const old = `${APP_ID}:${SCOPE}:shell:old`;
  const sw = run({ existing: [...others, old] });
  await sw.dispatch('install');
  await sw.dispatch('activate');
  const names = [...sw.stores.keys()];
  assert.ok(others.every(n => names.includes(n)), names.join());
  assert.ok(!names.includes(old));
});

test('cached files answer offline', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.state.offline = true;
  for (const path of ['./', ...shipped]) assert.ok((await sw.get(path)).ok, path);
  for (const path of ['./?x=1', './#a/1', 'index.html?x']) assert.ok((await sw.get(path, { mode: 'navigate' })).ok, path);
});

test('nothing else is answered or stored', async () => {
  const sw = run();
  await sw.dispatch('install');
  const before = cached(sw.stores);
  for (const url of [
    'register.json', 'sw.js', 'kit/KIT_HASH', 'drive-config.json', '../spike/', 'js/main.js?x', 'https://elsewhere.test/finance/js/main.js',
    'https://www.googleapis.com/drive/v3/files',
  ]) assert.equal(await sw.get(url), undefined, url);
  for (const method of ['POST', 'HEAD', 'PUT']) assert.equal(await sw.get('js/main.js', { method }), undefined, method);
  assert.deepEqual(cached(sw.stores), before);
});

test('it takes over only when told', async () => {
  const sw = run();
  await sw.dispatch('message', { data: 'something' });
  assert.equal(sw.state.skipped, false);
  await sw.dispatch('message', { data: 'skip-waiting' });
  assert.equal(sw.state.skipped, true);
});

test('a file gone from the cache brings the whole set back', async () => {
  const sw = run();
  await sw.dispatch('install');
  for (const path of ['js/main.js', 'js/money.js']) sw.drop(path);
  assert.ok((await sw.get('js/main.js')).ok);
  assert.deepEqual(cached(sw.stores), under(['./', ...shipped]));
});

test('if the server has moved on, the old set is dropped rather than mixed', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.drop('js/money.js');
  sw.state.altered = ['js/main.js'];
  assert.ok((await sw.get('./', { mode: 'navigate' })).ok);
  assert.deepEqual(cached(sw.stores), []);
  assert.ok((await sw.get('js/main.js')).body.toString().endsWith('changed'));
});

test('offline, an incomplete set is kept for what it can still do', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.drop('js/money.js');
  sw.state.offline = true;
  assert.ok((await sw.get('./', { mode: 'navigate' })).ok);
  assert.ok(cached(sw.stores).includes(new URL('js/main.js', SCOPE).href));
});
