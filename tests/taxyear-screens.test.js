// The register's tax year on the screens, with the clock given. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { openFilters } from '../app/js/filters.js';
import { registerScreen } from '../app/js/ui/register.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function page({ at = new Date(2027, 0, 5), reconcile = true, hash = '', extra } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  await store.create(S.createRegister({ fileId: 'file-1' }));
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result.id;
  };
  const account = await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 100000, openingDate: '2025-01-01' });
  const entry = (date, amountCents, payee) => ok(R.addEntry, { accountId: account, date, amountCents, payee });
  const old = await entry('2025-06-01', -1000, 'Old Grocer');
  const last = await entry('2026-12-31', -2000, 'Year End Shop');
  if (reconcile) {
    for (const id of [old, last]) await ok(R.setStatus, { id, accountId: account, value: 'reconciled' });
  }
  await extra?.({ ok, account, entry, store });
  install();
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  };
  globalThis.location = { hash: hash || `#a/${account}`, pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const clockAt = { at };
  const ticks = [];
  const env = {
    location: globalThis.location, history: { replaceState() {} }, scrollTo() {}, now: () => clockAt.at,
    setInterval: run => ticks.push(run),
  };
  const printed = [];
  env.print = () => {
    env.onbeforeprint?.();
    printed.push(document.body.querySelector('.print-sheet'));
  };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const register = () => root.querySelector('.register');
  const rows = () => register().querySelectorAll('.rows li').map(li => li.textContent);
  const payees = () => register().querySelectorAll('.rows li strong').map(n => n.textContent);
  const choose = async value => {
    const box = register().querySelector('.years select');
    box.value = value;
    box.fire('change');
    await settle();
  };
  const go = async to => {
    globalThis.location.hash = to;
    env.onhashchange();
    await settle();
  };
  return { root, env, register, rows, payees, choose, go, account, old, last, ok, entry, clockAt, printed, store,
    tick: () => ticks.forEach(run => run()) };
}

const press = async (root, label) => {
  const found = buttonNamed(root, label);
  assert.ok(found, `no button ${label}`);
  click(found);
  await settle();
};

test('a new year starts with the starting balance, and earlier years are chosen', async () => {
  const s = await page();
  assert.equal(s.rows().length, 1);
  assert.match(s.rows()[0], /Starting balance, 1 January 2027.*\$970\.00/);
  assert.match(s.register().textContent, /No entries in 2027 yet\./);
  assert.match(s.register().querySelector('.balance').textContent, /\$970\.00/);

  await s.choose('2026');
  assert.deepEqual(s.payees(), ['Year End Shop']);
  assert.match(s.register().textContent, /2026: starting balance, 1 January 2026, \$990\.00.*ending balance, 31 December 2026, \$970\.00/);
  await s.choose('2025');
  assert.deepEqual(s.payees(), ['Old Grocer']);
  await s.choose('');
  assert.equal(s.payees().length, 0);
});

test('an open year stays in the register under its heading', async () => {
  const s = await page({ reconcile: false });
  const rows = s.rows();
  assert.match(rows[0], /2026: 1 left to reconcile/);
  assert.match(rows[1], /Year End Shop/);
  assert.match(rows[2], /2025: 1 left to reconcile/);
  assert.match(rows[3], /Old Grocer/);
  assert.match(rows[4], /Opening balance, 2025-01-01/);
  assert.equal(s.register().querySelector('.years select'), null);
});

test('the same screen, over midnight on 31 December', async () => {
  const s = await page({ at: new Date(2026, 11, 31, 23, 59) });
  assert.match(s.rows()[0], /Year End Shop/);
  assert.match(s.rows()[1], /Starting balance, 1 January 2026.*\$990\.00/);
  s.clockAt.at = new Date(2027, 0, 1, 0, 1);
  s.env.onhashchange();
  await settle();
  assert.match(s.rows()[0], /Starting balance, 1 January 2027.*\$970\.00/);
  assert.equal(s.rows().length, 1);
});

test('unreconciling in an earlier year brings it back, and says so', async () => {
  const s = await page();
  await s.choose('2026');
  click(s.register().querySelectorAll('button').find(b => b.getAttribute('aria-label')?.startsWith('Unreconcile')));
  await settle();
  click(buttonNamed(document.querySelector('dialog'), 'Unreconcile'));
  await settle();
  assert.match(s.register().textContent, /2026 is back in the register: 1 left to reconcile\./);
  assert.match(s.rows()[0], /2026: 1 left to reconcile/);
});

test('a late entry reopens its year', async () => {
  const s = await page({ extra: ({ entry }) => entry('2026-02-02', -500, 'Late Import') });
  assert.deepEqual(s.payees().filter(p => p !== 'Starting balance, 1 January 2026'), ['Year End Shop', 'Late Import']);
  assert.match(s.rows()[0], /2026: 1 left to reconcile/);
});

test('a search says earlier years are not included, and searches them', async () => {
  const s = await page();
  type(s.register().querySelector('[name=search]'), 'grocer');
  await settle();
  assert.match(s.register().textContent, /Earlier years \(2025, 2026\) are not included: 1 more passes there\./);
  await press(s.register(), 'Search all years');
  assert.deepEqual(s.payees(), ['Old Grocer']);
  await press(s.register(), 'Clear');
  assert.equal(s.payees().length, 0);
});

test('print keeps seeing every year', async () => {
  const s = await page();
  await press(s.register(), 'Print');
  assert.match(s.printed[0].textContent, /Old Grocer/);
  assert.match(s.printed[0].textContent, /Year End Shop/);
});

test('reconcile: tick all through the statement date, then Done closes the year', async () => {
  const s = await page({ reconcile: false, hash: '#none' });
  await s.go(`#r/${s.account}`);
  const screen = () => s.root.querySelector('.reconcile');
  type(screen().querySelector('[name=statementDate]'), '2026-12-31');
  type(screen().querySelector('[name=statementBalance]'), '970');
  await settle();
  await press(screen(), 'Tick all through 2026-12-31');
  assert.match(screen().textContent, /Ticked 2 entries through 2026-12-31\./);
  await press(screen(), 'Done');
  await s.go(`#a/${s.account}`);
  assert.equal(s.rows().length, 1);
  assert.match(s.rows()[0], /Starting balance, 1 January 2027/);
});

test('opening an entry of a closed year switches to that year', async () => {
  const s = await page({ hash: '#history' });
  const data = (await s.store.load()).data;
  install();
  const memory = new Map();
  const storage = { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
  const app = {
    data: () => data, filters: openFilters({ folder: '/t/', storage }), today: () => '2027-01-05',
  };
  const screen = registerScreen(app, s.account);
  document.body.append(screen.node);
  assert.ok(screen.refresh());
  await screen.edit(s.old);
  assert.equal(screen.node.querySelector('.years select').value, '2025');
  assert.equal(screen.node.querySelector('.row.editing').getAttribute('data-id'), s.old);
});

test('an open year buried below "Show more" is still named at the top', async () => {
  const s = await page({
    reconcile: false,
    extra: async ({ account, store }) => {
      const made = await store.change(data => {
        let next = data;
        for (let i = 0; i < 205; i += 1) {
          next = R.addEntry(next,
            { accountId: account, date: '2027-01-02', payee: `Invented ${i}`, amountCents: -1 }, now()).data;
        }
        return next;
      });
      assert.ok(made.ok);
    },
  });
  assert.match(s.register().querySelector('.year-note').textContent, /2025: 1 left to reconcile\. 2026: 1 left/);
});

test('a page left open turns with the year on the minute timer, and not before', async () => {
  const s = await page({ at: new Date(2026, 11, 31, 23, 58) });
  const line = () => s.register().querySelector('.start-line');
  const before = line();
  s.clockAt.at = new Date(2026, 11, 31, 23, 59);
  s.tick();
  assert.equal(line(), before, 'not redrawn within the year');
  s.clockAt.at = new Date(2027, 0, 1, 0, 0);
  s.tick();
  assert.match(line().textContent, /Starting balance, 1 January 2027.*\$970\.00/);
});

test('a From date inside the open year hides the starting balance', async () => {
  const s = await page({ reconcile: false });
  type(s.register().querySelector('[name=dateFrom]'), '2025-06-01');
  await settle();
  assert.equal(s.register().querySelector('.start-line'), null);
});

test('"All years" is left when no year is closed any more', async () => {
  const s = await page({ extra: ({ entry }) => entry('2025-07-01', -1, 'Keeps 2025 open') });
  await s.choose('all');
  click(s.register().querySelectorAll('button').find(b => b.getAttribute('aria-label')?.includes('2026-12-31')
    && b.textContent === 'Unreconcile'));
  await settle();
  click(buttonNamed(document.querySelector('dialog'), 'Unreconcile'));
  await settle();
  assert.equal(s.register().querySelector('.years select'), null);
  assert.ok(s.register().querySelector('.start-line'));
});

test('find in all accounts opens an earlier year in another register', async () => {
  let other;
  const s = await page({ extra: async ({ ok }) => {
    other = await ok(R.addAccount, { name: 'Sample Wallet', type: 'checking',
      openingBalanceCents: 0, openingDate: '2025-01-01' });
  } });
  await s.go(`#a/${other}`);
  type(s.register().querySelector('[name=search]'), 'grocer');
  await press(s.register(), 'Find in all accounts');
  const match = s.register().querySelectorAll('button').find(b => b.textContent.includes('Old Grocer'));
  assert.match(match.textContent, /2025-06-01.*10\.00/);
  click(match);
  await settle(() => s.env.location.hash === `#a/${s.account}`);
  assert.ok(s.register().querySelector('[name=payee]'));
});
