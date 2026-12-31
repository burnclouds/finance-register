// Help: the data made from the manual, the page, the ways in to it, and what the manual promises. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { buildHelpFolder, helpModule } from '../app/kit/help-build.mjs';
import { search, sectionsOf } from '../app/kit/helptext.js';
import { budgetView } from '../app/js/budget.js';
import { addCommand, blankForm, blankSplit } from '../app/js/forms.js';
import { HELP } from '../app/js/helpdata.js';
import { helpHref, SCREEN_HELP } from '../app/js/helplinks.js';
import * as R from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { document, install, settle } from './dom-stub.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the help data is what the manual says now', () => {
  const made = buildHelpFolder(fileURLToPath(new URL('../docs/manual', import.meta.url)));
  assert.equal(read('app/js/helpdata.js'), helpModule(made.data),
    'Run: node app/kit/help-build.mjs docs/manual app/js/helpdata.js && node tools/sw-version.mjs');
  assert.deepEqual(made.notices, [], 'name each new section of a divided file in docs/manual/help.json');
});

test('every group has a topic, and every link in the help leads somewhere', () => {
  for (const group of HELP.groups) assert.ok(HELP.topics.some(t => t.group === group.id), group.id);
  const places = new Set(HELP.topics.flatMap(t => [`#t/${t.id}`,
    ...sectionsOf(t).filter(s => s.slug).map(s => `#t/${t.id}/${s.slug}`)]));
  for (const topic of HELP.topics) {
    for (const [, href] of topic.body.matchAll(/\]\((#[^()\s]*)\)/g)) assert.ok(places.has(href), `${topic.id} ${href}`);
  }
});

test('the words someone would try find the right topic', () => {
  for (const [query, topic] of [
    ['Transfer to…', 'budget-setup'], ['Categories screen', 'budget'], ['Money in and out are reversed', 'accounts'],
    ['atm cash', 'transfers'], ['budgetary transfer', 'budget-moves'], ['reconcile difference', 'reconcile'],
    ['import bank file', 'import'], ['quick save', 'saving'], ['paycheck', 'paychecks'], ['repeat', 'recurring'],
    ['petty cash', 'transfers'], ['merge categories', 'budget'], ['rename category', 'budget'],
  ]) assert.ok(search(HELP, query).slice(0, 6).some(hit => hit.topic.id === topic), query);
});

test('every screen with a help link names a topic that is there', () => {
  for (const place of Object.values(SCREEN_HELP)) {
    const [id, slug] = place.split('/');
    const topic = HELP.topics.find(t => t.id === id);
    assert.ok(topic && (!slug || sectionsOf(topic).some(s => s.slug === slug)), place);
  }
  assert.equal(helpHref(''), 'help.html');
  assert.equal(helpHref('#budget'), 'help.html#t/budget');
  assert.equal(helpHref('#r/abc'), 'help.html#t/reconcile');
  assert.equal(helpHref('abc'), 'help.html#t/register');
});

test('the help page is a page of its own with a strict policy, and is kept offline', () => {
  const page = read('app/help.html');
  assert.match(page, /default-src 'none'; script-src 'self'; style-src 'self'/);
  assert.match(page, /src="js\/help\.js"/);
  assert.doesNotMatch(page, /<script>|style=/);
  const worker = read('app/sw.js');
  for (const name of ['help.html', 'js/help.js', 'js/helpdata.js', 'css/help.css', 'kit/helpview.js']) {
    assert.ok(worker.includes(`'${name}'`), name);
  }
  assert.ok(!worker.includes('help-build'));
});

async function app({ register, hash = '' }) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend() });
  if (register) await store.create(S.createRegister({ fileId: 'file-1' }));
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/' }).started;
  await settle();
  const links = () => root.querySelectorAll('a').filter(a => a.getAttribute('href')?.startsWith('help.html'));
  return { root, env, links };
}

test('the first screen offers Help with no register, in a tab of its own', async () => {
  const s = await app({ register: false });
  const [link] = s.links();
  assert.deepEqual([link.textContent, link.getAttribute('href'), link.getAttribute('target')], ['Help', 'help.html', '_blank']);
});

test('the File menu has Help, and the ? follows the screen on show', async () => {
  const s = await app({ register: true, hash: '#budget' });
  const named = name => s.links().find(a => a.textContent === name);
  assert.equal(named('Help').getAttribute('href'), 'help.html');
  assert.equal(named('?').getAttribute('href'), 'help.html#t/budget');
  assert.equal(named('?').getAttribute('aria-label'), 'Help on this screen');
  s.env.location.hash = '#recurring';
  s.env.onhashchange();
  assert.equal(named('?').getAttribute('href'), 'help.html#t/recurring');
});

// docs/manual/budget-moves.md: a $0.00 entry with two splits moves spending from one line to another.
test('a budget-only move, as the manual gives it, changes both lines and no balance', () => {
  const now = new Date(Date.UTC(2026, 0, 1)).toISOString();
  let data = S.createRegister({ fileId: 'file-1' });
  const step = (command, input) => {
    const result = R[command](data, input, now);
    assert.ok(result.ok, result.message);
    data = result.data ?? data;
  };
  step('addAccount', { name: 'Example Checking', type: 'checking', openingBalanceCents: 1000, openingDate: '2026-01-01' });
  step('addCategory', { name: 'Car' });
  step('addCategory', { name: 'Fun' });
  const [car, fun] = data.categories.map(c => c.id);
  const form = { ...blankForm({ accountId: data.accounts[0].id, date: '2026-03-15' }), outflow: '0', splits: [
    { ...blankSplit(), categoryId: car, amountText: '-50' }, { ...blankSplit(), categoryId: fun, amountText: '50' },
  ] };
  const made = addCommand(form);
  assert.ok(made.ok, made.reason);
  step(made.command, made.input);
  const spent = Object.fromEntries(budgetView(data, '2026-03').expense.rows.map(row => [row.name, row.line.spentCents]));
  assert.deepEqual(spent, { Car: 5000, Fun: -5000 });
  assert.equal(S.accountBalanceCents(data, data.accounts[0].id), 1000);
});
