import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const app = new URL('../app/', import.meta.url);
const source = readFileSync(new URL('sw.js', app), 'utf8');
const SCOPE = 'https://example.test/log/';
const LIST = 'data/airports.json';
const SETTINGS = 'drive-config.json';

const walk = dir => readdirSync(new URL(dir, app)).flatMap(name => {
  const path = `${dir}${name}`;
  return statSync(new URL(path, app)).isDirectory() ? walk(`${path}/`) : [path];
});
const shipped = walk('').filter(p => !['sw.js', LIST, SETTINGS].includes(p)).sort();

const content = path => {
  const name = path === './' ? 'index.html' : path;
  return name === LIST ? Buffer.from('[]') : readFileSync(new URL(name, app));
};

function run({ missing = [], existing = [], altered = [] } = {}) {
  const stores = new Map(existing.map(name => [name, new Map()]));
  const listeners = {};
  const state = { skipped: false, fetched: [], offline: false, altered };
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
  class Response {
    constructor(body, init = {}) { this.status = init.status; this.ok = false; }
  }
  const self = {
    registration: { scope: SCOPE }, location: new URL('sw.js', SCOPE),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: () => { state.skipped = true; },
  };
  const caches = { open, keys: async () => [...stores.keys()], delete: async name => stores.delete(name) };
  vm.runInNewContext(source, {
    self, caches, fetch, Request, Response, URL, Promise, TextEncoder, crypto: globalThis.crypto,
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
  const files = JSON.parse(source.match(/const FILES = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  assert.deepEqual(files.filter(f => f !== './').sort(), shipped);
  assert.ok(files.includes('./'));
});

test('the version changes whenever a shipped file does', () => {
  const hash = createHash('sha256');
  for (const path of shipped) hash.update(path).update('\0').update(readFileSync(new URL(path, app)));
  const expected = hash.digest('hex').slice(0, 12);
  assert.equal(source.match(/const VERSION = '([^']*)'/)[1], expected, `Set VERSION in app/sw.js to '${expected}'`);
});

test('install caches every file and the airport list, without taking over', async () => {
  const sw = run();
  await sw.dispatch('install');
  assert.deepEqual(cached(sw.stores), under(['./', ...shipped, LIST, SETTINGS]));
  assert.equal(sw.state.skipped, false);
});

test('install succeeds without an airport list, but not without an app file', async () => {
  const sw = run({ missing: [LIST] });
  await sw.dispatch('install');
  assert.deepEqual(cached(sw.stores), under(['./', ...shipped, SETTINGS]));
  await assert.rejects(run({ missing: ['js/main.js'] }).dispatch('install'));
});

test('activate deletes only its own old caches', async () => {
  const others = ['other-app', 'flightlog:https://example.test/other/:shell:old'];
  const sw = run({ existing: [...others, `flightlog:${SCOPE}:shell:old`] });
  await sw.dispatch('install');
  await sw.dispatch('activate');
  const names = [...sw.stores.keys()];
  assert.ok(others.every(n => names.includes(n)));
  assert.ok(!names.includes(`flightlog:${SCOPE}:shell:old`));
});

test('cached files answer offline', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.state.offline = true;
  for (const path of ['./', 'js/main.js', LIST]) assert.ok((await sw.get(path)).ok, path);
  assert.ok((await sw.get('./?x=1', { mode: 'navigate' })).ok);
});

test('offline, the Garmin page opens as itself and not as the app', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.state.offline = true;
  const page = readFileSync(new URL('exchange/index.html', app), 'utf8');
  assert.notEqual(page, readFileSync(new URL('index.html', app), 'utf8'));
  for (const path of ['exchange/', 'exchange/?x=1', 'exchange/#top', 'exchange/index.html']) {
    assert.equal((await sw.get(path, { mode: 'navigate' })).body.toString(), page, path);
  }
  assert.equal((await sw.get('./', { mode: 'navigate' })).body.toString(), content('./').toString());
  assert.ok((await sw.get('exchange/main.js')).ok);
});

test('offline, the three-file converter opens by its folder address', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.state.offline = true;
  const page = readFileSync(new URL('convert/index.html', app), 'utf8');
  for (const path of ['convert/', 'convert/?x=1', 'convert/#top', 'convert/index.html']) {
    assert.equal((await sw.get(path, { mode: 'navigate' })).body.toString(), page, path);
  }
  for (const path of ['convert/main.js', 'convert/convert.js']) assert.ok((await sw.get(path)).ok, path);
});

test('offline, the flight calculator opens by its folder address, with all its files', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.state.offline = true;
  const page = readFileSync(new URL('calculator/index.html', app), 'utf8');
  for (const path of ['calculator/', 'calculator/?x=1', 'calculator/#top', 'calculator/index.html']) {
    assert.equal((await sw.get(path, { mode: 'navigate' })).body.toString(), page, path);
  }
  for (const path of shipped.filter(p => p.startsWith('calculator/'))) assert.ok((await sw.get(path)).ok, path);
});

test('offline, the Help pages open as themselves and not as the app', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.state.offline = true;
  for (const [path, file] of [
    ['help/', 'help/index.html'], ['help/?x=1', 'help/index.html'], ['help/#contents', 'help/index.html'],
    ['help/index.html', 'help/index.html'], ['help/flights.html', 'help/flights.html'],
    ['help/flights.html?x=1#drafts', 'help/flights.html'],
  ]) {
    assert.equal((await sw.get(path, { mode: 'navigate' })).body.toString(), content(file).toString(), path);
  }
  assert.ok((await sw.get('css/help.css')).ok);
});

test('nothing else is answered or stored', async () => {
  const sw = run();
  await sw.dispatch('install');
  const before = cached(sw.stores);
  for (const url of ['logbook.json', 'data/other.json', '../spike/', 'js/main.js?x', 'https://www.airnav.com/airport/AAA']) {
    assert.equal(await sw.get(url), undefined, url);
  }
  assert.equal(await sw.get('js/main.js', { method: 'POST' }), undefined);
  assert.deepEqual(cached(sw.stores), before);
});

test('an airport list added later is picked up', async () => {
  const sw = run({ missing: [LIST] });
  await sw.dispatch('install');
  assert.equal((await sw.get(LIST)).ok, false);
  assert.ok(!cached(sw.stores).includes(new URL(LIST, SCOPE).href));
});

test('it takes over only when told', async () => {
  const sw = run();
  await sw.dispatch('message', { data: 'something' });
  assert.equal(sw.state.skipped, false);
  await sw.dispatch('message', { data: 'skip-waiting' });
  assert.equal(sw.state.skipped, true);
});

test('offline with no airport list, it is simply not found', async () => {
  const sw = run({ missing: [LIST] });
  await sw.dispatch('install');
  sw.state.offline = true;
  assert.equal((await sw.get(LIST)).status, 404);
});

test('install refuses files that are not this version, and keeps none', async () => {
  for (const altered of [['js/main.js'], ['./']]) {
    const sw = run({ altered });
    await assert.rejects(sw.dispatch('install'), /version/);
    assert.deepEqual(cached(sw.stores), []);
  }
});

test('a file gone from the cache brings the whole set back', async () => {
  const sw = run();
  await sw.dispatch('install');
  for (const path of ['js/main.js', 'js/calc.js']) sw.drop(path);
  sw.state.fetched.length = 0;
  assert.ok((await sw.get('js/main.js')).ok);
  assert.deepEqual(cached(sw.stores), under(['./', ...shipped, LIST, SETTINGS]));
  assert.ok(sw.state.fetched.length >= shipped.length);
});

test('opening the app repairs the set first', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.drop('js/calc.js');
  assert.ok((await sw.get('./', { mode: 'navigate' })).ok);
  assert.ok(cached(sw.stores).includes(new URL('js/calc.js', SCOPE).href));
});

test('if the server has moved on, the old set is dropped rather than mixed', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.drop('js/calc.js');
  sw.state.altered = ['js/main.js'];
  const page = await sw.get('./', { mode: 'navigate' });
  assert.ok(page.ok);
  assert.deepEqual(cached(sw.stores), under([LIST, SETTINGS]));
  // With nothing kept, files come from the server, all of one kind.
  assert.ok((await sw.get('js/main.js')).body.toString().endsWith('changed'));
});

test('offline, an incomplete set is kept for what it can still do', async () => {
  const sw = run();
  await sw.dispatch('install');
  sw.drop('js/calc.js');
  sw.state.offline = true;
  assert.ok((await sw.get('./', { mode: 'navigate' })).ok);
  assert.ok(cached(sw.stores).includes(new URL('js/main.js', SCOPE).href));
});

test('Drive settings edited on the server count at once, and the last ones offline', async () => {
  const sw = run();
  await sw.dispatch('install');
  const isEdited = async () => (await sw.get(SETTINGS)).body.toString().endsWith('changed');
  assert.equal(await isEdited(), false);
  sw.state.altered = [SETTINGS];
  assert.equal(await isEdited(), true);
  sw.state.altered = [];
  sw.state.offline = true;
  assert.equal(await isEdited(), true);
  assert.ok((await sw.get('js/main.js')).ok);
});

test('filled-in Drive settings do not stop a version from installing', async () => {
  const sw = run({ altered: [SETTINGS] });
  await sw.dispatch('install');
  assert.ok(cached(sw.stores).includes(new URL('js/main.js', SCOPE).href));
});

test('without Drive settings on the server there are none, kept or not', async () => {
  const missing = [];
  const sw = run({ missing });
  await sw.dispatch('install');
  missing.push(SETTINGS);
  assert.equal((await sw.get(SETTINGS)).ok, false);
  assert.ok(!cached(sw.stores).includes(new URL(SETTINGS, SCOPE).href));
  sw.state.offline = true;
  assert.equal((await sw.get(SETTINGS)).status, 404);
});
