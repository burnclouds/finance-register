// Bitcoin typed in satoshis or in BTC, and shown as both. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { formatSats, quantityText, readQuantity } from '../app/js/btc.js';
import * as R from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';
import { APP_CSV } from './account-fixtures.js';

let clock = Date.UTC(2026, 2, 1);
const now = () => new Date(clock += 1000);
const storage = memory => ({
  getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: k => memory.delete(k),
  key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; },
});

async function page({ accounts = [], records = [] } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  let data = S.createRegister({ fileId: 'file-14s' });
  for (const account of accounts) {
    const made = R.addAccount(data, { openingBalanceCents: 0, openingDate: '2026-01-01', ...account }, now());
    assert.ok(made.ok, made.message);
    data = made.data;
  }
  for (const [record, id] of records) data = { ...data, entries: [...data.entries, (record.type === 'transfer' ? S.makeTransfer : S.makeEntry)(record, now(), id)] };
  assert.ok((await store.create(data)).ok);
  install();
  const session = new Map();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage(new Map());
  globalThis.sessionStorage = storage(session);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  const s = { env, session };
  const start = async () => {
    install();
    env.location.hash = '';
    s.root = document.createElement('div');
    document.body.append(s.root);
    await startApp({ root: s.root, store, env, folder: '/t/', save: () => {} }).started;
    await settle();
  };
  s.go = async hash => {
    env.location.hash = hash;
    env.onhashchange();
    await settle();
  };
  s.data = async () => (await store.load()).data;
  // A reload: the page afresh, with what the tab keeps.
  s.reload = async hash => {
    await start();
    await s.go(hash);
  };
  await start();
  return s;
}

const named = name => document.querySelector(`[name=${name}]`);
const change = async (box, value) => {
  // As in a browser, choosing takes the focus from where it was.
  box.focus();
  box.value = value;
  box.fire('change');
  await settle();
};
const giveFile = async (text, name) => {
  const bytes = new TextEncoder().encode(text);
  named('bankFile').focus();
  named('bankFile').files = [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer }];
  named('bankFile').fire('change');
  await settle();
};
const leave = async box => {
  box.focus();
  named('institution').focus();
  box.fire('blur');
  await settle();
};
const institution = async text => {
  type(named('institution'), text);
  named('institution').fire('blur');
  await settle();
};
const submitDialog = async () => {
  document.querySelector('dialog form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const openEdit = async (s, id = 'b1') => {
  await s.go(`#a/${id}`);
  click(buttonNamed(s.root, 'Edit account'));
  await settle(() => named('amount'));
};
const echo = () => document.querySelector('.quantity-echo').textContent;
const account = async (s, id = 'b1') => (await s.data()).accounts.find(a => a.id === id);
const held = async (s, id = 'b1') => S.accountSats(await s.data(), id);

const BAD = 23_317_900_000_000; // 233,179 BTC, typed where 233,179 satoshis were meant.
const coinAccount = more => ({ name: 'Invented - Bitcoin', type: 'bitcoin', id: 'b1', openingSats: 0, ...more });
const buy = (sats, id) => [{ type: 'transfer', date: '2026-02-01', fromAccountId: 'c1', toAccountId: 'b1',
  amountCents: 5000, toSats: sats }, id];
const bank = { name: 'Invented Checking', type: 'checking', id: 'c1', openingBalanceCents: 100000 };
// A current balance of 233,179 BTC on 2026-03-01, with the buys of `quantities` in it.
const badCurrent = async quantities => {
  const bought = quantities.reduce((sum, n) => sum + n, 0);
  return page({
    accounts: [bank, coinAccount({ openingSats: BAD - bought, openingDate: '2026-01-01', balanceDate: '2026-03-01' })],
    records: quantities.map((n, i) => buy(n, `t${i}`)),
  });
};

test('a typed quantity is read in the unit chosen, satoshis unless said', () => {
  assert.deepEqual(readQuantity('233179'), { ok: true, sats: 233179 });
  assert.deepEqual(readQuantity('₿233,179', 'sats'), { ok: true, sats: 233179 });
  assert.deepEqual(readQuantity('0.00233179', 'btc'), { ok: true, sats: 233179 });
  assert.equal(readQuantity('1.5', 'sats').ok, false);
  assert.equal(readQuantity('1 BTC', 'sats').ok, false);
  assert.equal(readQuantity('₿233,179', 'btc').ok, false);
  assert.equal(readQuantity('2100000000000000', 'sats').ok, true);
  assert.match(readQuantity('2100000000000001', 'sats').reason, /21,000,000 BTC/);
  assert.match(readQuantity('-21000000.00000001', 'btc').reason, /21,000,000 BTC/);
  assert.equal(readQuantity('2100000000000001', 'sats', 2_100_000_000_000_001).ok, true);
  assert.equal(quantityText(233179, 'sats'), '233179');
  assert.equal(quantityText(233179, 'btc'), '0.00233179');
});

test('a quantity is shown in both units', () => {
  assert.equal(formatSats(233179), '₿233,179 · 0.00233179 BTC');
  assert.equal(formatSats(-100_000_000), '-₿100,000,000 · -1 BTC');
  assert.equal(formatSats(null), 'unknown');
});

for (const [what, buys] of [['with no trades', []], ['with imported trades', [1000, 2000]],
  ['with trades larger than the corrected figure', [300000]]]) {
  test(`Edit account: a current balance of 233,179 BTC corrected to 233,179 satoshis, ${what}`, async () => {
    const s = await badCurrent(buys);
    assert.equal(await held(s), BAD);
    await openEdit(s);
    assert.equal(named('amountUnit').value, 'sats');
    assert.equal(named('amount').value, String(BAD));
    assert.match(echo(), /= 233,179 BTC/);
    type(named('amount'), '233179');
    assert.match(echo(), /= 0\.00233179 BTC/);
    await submitDialog();
    assert.equal(document.querySelector('dialog'), null);
    const bought = buys.reduce((sum, n) => sum + n, 0);
    assert.equal(await held(s), 233179);
    assert.equal((await account(s)).openingSats, (233179 - bought) || 0);
    assert.deepEqual((await s.data()).entries.map(e => e.toSats), buys);
    assert.match(s.root.textContent, /₿233,179 · 0\.00233179 BTC/);
  });
}

for (const [what, buys] of [['with no trades', []], ['with imported trades', [1000]]]) {
  test(`Edit account: an opening balance of 233,179 BTC corrected to satoshis, ${what}`, async () => {
    const s = await page({ accounts: [bank, coinAccount({ openingSats: BAD })], records: buys.map(n => buy(n, 't1')) });
    await openEdit(s);
    type(named('amount'), '233179');
    await submitDialog();
    assert.equal((await account(s)).openingSats, 233179);
    assert.equal(await held(s), 233179 + (buys[0] ?? 0));
  });
}

test('Edit account: an untouched figure follows the unit, a typed one is not converted', async () => {
  const s = await badCurrent([1000]);
  await openEdit(s);
  await change(named('amountUnit'), 'btc');
  assert.equal(named('amount').value, '233179');
  assert.match(echo(), /= ₿23,317,900,000,000/);
  // The date changes afterwards: the figure the app fills is in the unit chosen.
  type(named('openingDate'), '2026-01-15');
  assert.equal(named('amount').value, '233178.99999');
  type(named('openingDate'), '2026-03-01');
  assert.equal(named('amount').value, '233179');
  type(named('amount'), '0.00233179');
  await change(named('amountUnit'), 'sats');
  assert.equal(named('amount').value, '0.00233179');
  assert.match(echo(), /whole/i);
  await change(named('amountUnit'), 'btc');
  await submitDialog();
  assert.equal(await held(s), 233179);
});

test('Edit account: changing only the unit changes nothing saved', async () => {
  const s = await badCurrent([1000]);
  const before = await s.data();
  await openEdit(s);
  await change(named('amountUnit'), 'btc');
  await submitDialog();
  assert.deepEqual(await s.data(), before);
});

test('a stored quantity above 21,000,000 BTC opens, can be renamed and can be corrected', async () => {
  const over = 2_300_000_000_000_000;
  const s = await page({ accounts: [coinAccount({ openingSats: over })] });
  await openEdit(s);
  type(named('name'), 'Renamed');
  await submitDialog();
  assert.deepEqual([(await account(s)).name, await held(s)], ['Renamed', over]);
  await openEdit(s);
  type(named('amount'), String(over + 1));
  await submitDialog();
  assert.match([...document.querySelectorAll('dialog .problem')].at(-1).textContent, /21,000,000 BTC/);
  type(named('amount'), '233179');
  await submitDialog();
  assert.equal(await held(s), 233179);
});

test('Add account: satoshis by default, with the other unit live, and the cap in both', async () => {
  const s = await page();
  click(buttonNamed(s.root, 'Add account'));
  await settle(() => named('type'));
  type(named('institution'), 'Invented');
  await change(named('type'), 'bitcoin');
  assert.equal(named('amountUnit').value, 'sats');
  assert.match(document.querySelector('dialog').textContent, /in satoshis/);
  type(named('amount'), '233,179');
  assert.equal(echo(), '= 0.00233179 BTC');
  await change(named('amountUnit'), 'btc');
  assert.equal(named('amount').value, '233,179');
  assert.equal(echo(), '= ₿23,317,900,000,000 satoshis');
  type(named('amount'), '21000001');
  await submitDialog();
  assert.match([...document.querySelectorAll('dialog .problem')].at(-1).textContent, /21,000,000 BTC/);
  await change(named('amountUnit'), 'sats');
  type(named('amount'), '233179');
  await submitDialog();
  assert.equal((await s.data()).accounts[0].openingSats, 233179);
});

test('import: the Bitcoin already held is typed in satoshis, and Asset Amount is BTC decimals', async () => {
  const s = await page();
  await s.go('#import');
  const header = APP_CSV.split('\n')[0];
  await giveFile([header, '2026-01-09 10:00:00 EST,b1,Bitcoin Buy,USD,"-$100.00",$0,"-$100.00",BTC,"$100,000.00",0.00233179,COMPLETE,,,Your Cash'].join('\n'), 'a.csv');
  await institution('Payment App');
  await change(named('newType'), 'wallet');
  type(named('newAmount'), '500');
  assert.equal(named('bitcoinUnit').value, 'sats');
  type(named('bitcoinQuantity'), '1000');
  assert.equal(echo(), '= 0.00001 BTC');
  assert.match(s.root.textContent, /Bitcoin after: ₿234,179 · 0\.00234179 BTC/);
  click(s.root.querySelector('[data-action=import]'));
  await settle(() => !document.querySelector('.busy'));
  await settle();
  const data = await s.data();
  const coin = data.accounts.find(a => a.type === 'bitcoin');
  assert.equal(coin.openingSats, 1000);
  assert.equal(data.entries[0].toSats, 233179);
  assert.match(data.entries[0].memo, /^0\.00233179 BTC, at/);
});

test('Record Bitcoin and its edit are in satoshis', async () => {
  const s = await page({ accounts: [coinAccount()] });
  await s.go('#a/b1');
  click(buttonNamed(s.root, 'Record Bitcoin'));
  await settle(() => named('quantity'));
  await change(named('move'), 'in');
  type(named('quantity'), '233179');
  assert.equal(echo(), '= 0.00233179 BTC');
  await submitDialog();
  assert.equal(await held(s), 233179);
  click(s.root.querySelector('[data-action=edit]'));
  await settle(() => named('quantity'));
  assert.deepEqual([named('quantityUnit').value, named('quantity').value], ['sats', '233179']);
  await change(named('quantityUnit'), 'btc');
  assert.equal(named('quantity').value, '0.00233179');
  await submitDialog();
  assert.equal(await held(s), 233179);
});

test('reconcile: the statement in satoshis; a figure kept from before the choice was BTC', async () => {
  const s = await page({ accounts: [coinAccount({ openingSats: 233179 })] });
  await s.go('#r/b1');
  assert.equal(named('statementUnit').value, 'sats');
  type(named('statementBalance'), '233179');
  assert.equal(echo(), '= 0.00233179 BTC');
  assert.match(s.root.textContent, /Difference₿0 · 0 BTC/);
  s.session.set('gonkulator:finance-register:/t/:statement:b1', JSON.stringify({ date: '2026-03-01', amount: '0.00233179' }));
  await s.reload('#r/b1');
  assert.equal(named('statementUnit').value, 'btc');
  assert.match(s.root.textContent, /Difference₿0 · 0 BTC/);
});

test('Edit account: a figure typed after the app’s own, reading the same, is not overwritten by a date change', async () => {
  const s = await badCurrent([]);
  await openEdit(s);
  await change(named('amountUnit'), 'btc');
  assert.equal(named('amount').value, '233179');
  type(named('amount'), '233179');
  await change(named('amountUnit'), 'sats');
  type(named('openingDate'), '2026-03-02');
  assert.equal(named('amount').value, '233179');
  await submitDialog();
  assert.equal(await held(s), 233179);
});

test('an account made by an import with 233179 BTC is corrected, and the file again adds nothing', async () => {
  const s = await page();
  await s.go('#import');
  const header = APP_CSV.split('\n')[0];
  const file = [header, '2026-01-09 10:00:00 EST,b1,Bitcoin Buy,USD,"-$100.00",$0,"-$100.00",BTC,"$100,000.00",0.00100000,COMPLETE,,,Your Cash'].join('\n');
  const run = async () => {
    click(s.root.querySelector('[data-action=import]'));
    await settle(() => !document.querySelector('.busy'));
    await settle();
  };
  await giveFile(file, 'a.csv');
  await institution('Payment App');
  await change(named('newType'), 'wallet');
  type(named('newAmount'), '500');
  await change(named('bitcoinBalanceKind'), 'current');
  await change(named('bitcoinUnit'), 'btc');
  type(named('bitcoinQuantity'), '233179');
  await run();
  const made = await s.data();
  const coin = made.accounts.find(a => a.type === 'bitcoin');
  assert.equal(await held(s, coin.id), BAD);
  await openEdit(s, coin.id);
  type(named('amount'), '233179');
  await submitDialog();
  assert.equal(await held(s, coin.id), 233179);
  assert.equal((await account(s, coin.id)).openingSats, 233179 - 100000);
  assert.deepEqual((await s.data()).entries, made.entries);
  await s.go('#import');
  if (buttonNamed(s.root, 'Import another file')) click(buttonNamed(s.root, 'Import another file'));
  await settle();
  await giveFile(file, 'a.csv');
  assert.match(s.root.textContent, /To add: 0\./);
});
