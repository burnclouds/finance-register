// Slice 14 on screen: default names that are never blank, Import above the rows, and the balance-record registers.
// Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as R from '../app/js/register.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';
import { APP_CSV, OFX } from './account-fixtures.js';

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
  for (const [record, id] of records) data = { ...data, entries: [...data.entries, S.makeEntry(record, now(), id)] };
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
const names = () => document.querySelectorAll('.dialog-body [name]').map(n => n.getAttribute('name'));
const submitDialog = async () => {
  document.querySelector('dialog form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const openAdd = async s => {
  click(buttonNamed(s.root, 'Add account'));
  await settle(() => named('type'));
};

test('Add account: Institution, Type, Name in that order, and the name follows them', async () => {
  const s = await page({ accounts: [{ name: 'PayPal - Payment app', type: 'wallet' }] });
  await openAdd(s);
  assert.deepEqual(names().slice(0, 3), ['institution', 'type', 'name']);
  assert.equal(document.activeElement, named('institution'));
  assert.equal(named('name').value, 'Checking');
  type(named('institution'), 'PayPal');
  await change(named('type'), 'wallet');
  assert.equal(named('name').value, 'PayPal - Payment app 2');
  await change(named('type'), '401k');
  assert.equal(named('name').value, 'PayPal - 401(k)');
  await change(named('type'), 'investment');
  assert.equal(named('name').value, 'PayPal - Investment');
});

test('Add account: a name of the user’s own stays, a cleared one comes back, and a blank one saves as the default', async () => {
  const s = await page();
  await openAdd(s);
  type(named('institution'), 'Invented');
  type(named('name'), 'Mine');
  await change(named('type'), 'savings');
  assert.equal(named('name').value, 'Mine');
  type(named('name'), '');
  assert.deepEqual([named('name').value, named('name').getAttribute('placeholder')], ['', 'Invented - Savings']);
  await leave(named('name'));
  assert.equal(named('name').value, 'Invented - Savings');
  await change(named('type'), 'cash');
  assert.equal(named('name').value, 'Invented - Cash');
  type(named('name'), '   ');
  type(named('amount'), '0');
  await submitDialog();
  assert.deepEqual((await s.data()).accounts.map(a => a.name), ['Invented - Cash']);
});

test('Edit account: the name is under the type, and emptied it saves as the default', async () => {
  const s = await page({ accounts: [{ name: 'Invented - Old', type: 'savings', id: 'a1' }] });
  await s.go('#a/a1');
  click(buttonNamed(s.root, 'Edit account'));
  await settle(() => named('type'));
  assert.deepEqual(names().slice(0, 2), ['type', 'name']);
  assert.equal(document.activeElement, named('name'));
  type(named('name'), '');
  await submitDialog();
  assert.deepEqual((await s.data()).accounts.map(a => a.name), ['Invented - Savings']);
});

const csv = 'Date,Description,Amount\n01/13/2026,Invented Shop,-25.00\n';
const newName = () => named('newName');
const startCsv = async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(csv, 'i.csv');
  return s;
};

test('import: the default shows whichever of institution and type comes first', async () => {
  await startCsv();
  await institution('Invented');
  await change(named('newType'), 'checking');
  assert.equal(newName().value, 'Invented - Checking');
  await startCsv();
  await change(named('newType'), 'checking');
  await institution('Invented');
  assert.equal(newName().value, 'Invented - Checking');
  const order = document.querySelector('.new-account').querySelectorAll('[name]').map(n => n.getAttribute('name'));
  assert.deepEqual(order.slice(0, 2), ['newType', 'newName']);
});

test('import: a cleared name is never left blank, by leaving the box, a type change, a reload or another file', async () => {
  const s = await startCsv();
  await institution('Invented');
  await change(named('newType'), 'checking');
  type(newName(), '');
  assert.deepEqual([newName().value, newName().getAttribute('placeholder')], ['', 'Invented - Checking']);
  await leave(newName());
  assert.equal(newName().value, 'Invented - Checking');
  type(newName(), '');
  await change(named('newType'), 'savings');
  assert.equal(newName().value, 'Invented - Savings');
  type(newName(), '');
  await s.reload('#import');
  assert.equal(newName().value, 'Invented - Savings');
  type(newName(), '');
  await giveFile(csv, 'other.csv');
  await change(named('newType'), 'checking');
  assert.equal(newName().value, 'Invented - Checking');
  await institution('');
  await institution('Invented');
  assert.equal(newName().value, 'Invented - Checking');
});

test('import: a box still empty when Import is pressed makes the account under the default name', async () => {
  const s = await startCsv();
  await institution('Invented');
  await change(named('newType'), 'checking');
  type(named('newAmount'), '0');
  type(newName(), '');
  click(s.root.querySelector('[data-action=import]'));
  await settle(() => !document.querySelector('.busy'));
  await settle();
  assert.deepEqual((await s.data()).accounts.map(a => a.name), ['Invented - Checking']);
});

test('import: an OFX file’s institution fills the name too', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX(), 'a.ofx');
  assert.equal(newName().value, 'Example Bank - Savings');
  type(newName(), '');
  await giveFile(OFX({ org: 'Other Bank', type: 'CHECKING' }), 'b.ofx');
  assert.equal(newName().value, 'Other Bank - Checking');
});

// What comes before what on the page.
const order = root => {
  const found = [];
  const walk = node => {
    found.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return selector => found.indexOf(root.querySelector(selector));
};

test('import: the reason, the note and the buttons are above the rows; Show more stays at the end', async () => {
  const s = await startCsv();
  const rows = Array.from({ length: 130 }, (_, i) => `01/13/2026,Invented ${i},-1.00`);
  await giveFile(`Date,Description,Amount\n${rows.join('\n')}\n`, 'many.csv');
  await institution('Invented');
  const at = order(s.root);
  assert.ok(at('.import-end') < at('.import-rows'));
  assert.ok(at('.new-account') < at('.import-end'));
  const last = s.root.querySelector('.importing').querySelectorAll('button').at(-1);
  assert.match(last.textContent, /^Show more/);
});

test('import: the reason comes with the way to what it is about, and follows the choices', async () => {
  const s = await startCsv();
  await institution('Invented');
  const why = () => s.root.querySelector('.why')?.textContent;
  assert.match(why(), /type/);
  click(s.root.querySelector('[data-action=go-to]'));
  assert.equal(document.activeElement, named('newType'));
  await change(named('newType'), 'checking');
  assert.match(why(), /opening balance/i);
  click(s.root.querySelector('[data-action=go-to]'));
  assert.equal(document.activeElement, named('newAmount'));
  type(named('newAmount'), '0');
  assert.equal(why(), undefined);
  assert.equal(s.root.querySelector('[data-action=import]').disabled, false);
});

test('the accounts list groups cash, debts and investments, and says what it leaves out', async () => {
  const s = await page({ accounts: [
    { name: 'C', type: 'checking', openingBalanceCents: 5000 },
    { name: 'D', type: 'credit', openingBalanceCents: -700 },
    { name: 'K', type: '401k', openingBalanceCents: 100000 },
    { name: 'B', type: 'bitcoin', openingSats: 100000000 },
  ] });
  const text = s.root.querySelector('.accounts').textContent;
  assert.match(text, /Bank accounts\$50\.00/);
  assert.match(text, /DebtsOwed \$7\.00/);
  assert.match(text, /Retirement and investments\$1,000\.00/);
  assert.match(text, /Not counted, value unknown: B\./);
  assert.match(text, /1 BTCvalue unknown/);
});

test('a 401(k) register: what it came to, Update value and Add contribution', async () => {
  const s = await page({ accounts: [{ name: 'K', type: '401k', id: 'k1', openingBalanceCents: 100000 }] });
  await s.go('#a/k1');
  assert.equal(buttonNamed(s.root.querySelector('.register-head'), 'Import bank file'), null);
  click(buttonNamed(s.root, 'Update value'));
  await settle(() => named('value'));
  type(named('value'), '1,100.00');
  assert.match(document.querySelector('dialog').textContent, /value change of \+\$100\.00/i);
  await submitDialog();
  click(buttonNamed(s.root, 'Add contribution'));
  await settle(() => named('amount'));
  type(named('amount'), '50');
  await change(named('source'), 'match');
  await submitDialog();
  const data = await s.data();
  assert.deepEqual(data.entries.map(e => e.flow).sort(), ['match', 'value']);
  const text = s.root.querySelector('.register').textContent;
  assert.match(text, /Value\$1,150\.00/);
  assert.match(text, /from the employer \$50\.00/);
  assert.match(text, /not tax or cost-basis tracking/);
  click(s.root.querySelector('[data-action=edit]'));
  await settle(() => named('amount'));
  type(named('memo'), 'checked');
  await submitDialog();
  assert.ok((await s.data()).entries.some(e => e.memo === 'checked'));
});

test('a Bitcoin register: record a buy, set a price, and see the estimate', async () => {
  const s = await page({ accounts: [
    { name: 'C', type: 'checking', id: 'c1', openingBalanceCents: 100000 },
    { name: 'B', type: 'bitcoin', id: 'b1', openingSats: 0 },
  ] });
  await s.go('#a/b1');
  assert.match(s.root.textContent, /Estimated value\$0\.00/);
  click(buttonNamed(s.root, 'Record Bitcoin'));
  await settle(() => named('quantity'));
  await change(named('quantityUnit'), 'btc');
  type(named('quantity'), '0.00200000');
  type(named('dollars'), '200');
  await change(named('otherAccountId'), 'c1');
  await submitDialog();
  assert.match(s.root.textContent, /Bitcoin held₿200,000 · 0\.002 BTC/);
  assert.match(s.root.textContent, /Price per Bitcoinnone yet/);
  assert.match(s.root.textContent, /Estimated valueunknown/);
  click(buttonNamed(s.root, 'Set price'));
  await settle(() => named('price'));
  type(named('price'), '150000');
  await submitDialog();
  assert.match(s.root.textContent, /Estimated value\$300\.00 an estimate/);
  assert.match(s.root.textContent, /Difference from dollars put in\+\$100\.00/);
  const data = await s.data();
  assert.equal(data.entries[0].toSats, 200000);
  click(s.root.querySelector('[data-action=edit]'));
  await settle(() => named('quantity'));
  assert.equal(named('quantity').value, '200000');
  type(named('quantity'), '300000');
  await submitDialog();
  assert.equal((await s.data()).entries[0].toSats, 300000);
});

test('the payment-app import with Bitcoin sent: a quantity-only record on the new Bitcoin account', async () => {
  const s = await page();
  await s.go('#import');
  const header = APP_CSV.split('\n')[0];
  const line = (date, id, kind, currency, net, qty) => [`${date} 10:00:00 EST`, id, kind, currency, `"${net}"`,
    '"$0.50"', `"${net}"`, 'BTC', '"$100,000.00"', qty, 'COMPLETE', '', '', 'Your Cash'].join(',');
  await giveFile([header, line('2026-01-09', 'b1', 'Bitcoin Buy', 'USD', '-$100.00', '0.00100000'),
    line('2026-01-10', 'b2', 'Bitcoin Withdrawal', 'BTC', '-0.00040000', '0.00040000')].join('\n'), 'app.csv');
  await institution('Payment App');
  await change(named('newType'), 'wallet');
  type(named('newAmount'), '500');
  type(named('bitcoinQuantity'), '0');
  assert.match(s.root.textContent, /Bitcoin out ₿40,000 · 0\.0004 BTC/);
  assert.match(s.root.textContent, /fee \$0\.50/);
  click(s.root.querySelector('[data-action=import]'));
  await settle(() => !document.querySelector('.busy'));
  await settle();
  const data = await s.data();
  const coin = data.accounts.find(a => a.type === 'bitcoin');
  assert.equal(S.accountSats(data, coin.id), 60000);
  assert.equal(data.entries.filter(e => e.type === 'transfer').length, 1);
  // The same file again changes nothing.
  click(buttonNamed(s.root, 'Import another file'));
  await settle();
  await giveFile([header, line('2026-01-09', 'b1', 'Bitcoin Buy', 'USD', '-$100.00', '0.00100000'),
    line('2026-01-10', 'b2', 'Bitcoin Withdrawal', 'BTC', '-0.00040000', '0.00040000')].join('\n'), 'app.csv');
  assert.match(s.root.textContent, /To add: 0\./);
  assert.match(s.root.textContent, /Already imported: 2/);
});

test('printing a Bitcoin register shows the quantity and its running balance', async () => {
  const s = await page({ accounts: [{ name: 'B', type: 'bitcoin', id: 'b1', openingSats: 150000000 }] });
  await s.go('#a/b1');
  click(buttonNamed(s.root, 'Record Bitcoin'));
  await settle(() => named('quantity'));
  await change(named('move'), 'in');
  await change(named('quantityUnit'), 'btc');
  type(named('quantity'), '0.25');
  await submitDialog();
  s.env.onbeforeprint();
  const text = document.querySelector('.print-sheet').textContent;
  assert.match(text, /Bitcoin balance/);
  assert.match(text, /₿25,000,000 · 0\.25 BTC₿175,000,000 · 1\.75 BTC/);
  assert.match(text, /1\.75 BTC now/);
  s.env.onafterprint();
});

const afters = root => root.querySelector('.import-rows').querySelectorAll('.row-balance').map(n => n.textContent);
const preview = 'Date,Description,Amount\n03/25/2026,Invented C,-3.00\n03/22/2026,Invented B,-2.00\n03/22/2026,Invented A,-1.00\n';

test('import preview: the balance after each row of a new account, nothing until the opening balance is known', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(preview, 'p.csv');
  await institution('Invented');
  await change(named('newType'), 'checking');
  assert.deepEqual(afters(s.root), ['', '', '']);
  type(named('newAmount'), '100');
  // Newest first, so the last row of the day in the file happened first.
  assert.deepEqual(afters(s.root), ['Balance after: $94.00', 'Balance after: $97.00', 'Balance after: $99.00']);
  await change(named('newBalanceKind'), 'current');
  type(named('newAmount'), '50');
  assert.deepEqual(afters(s.root), ['Balance after: $50.00', 'Balance after: $53.00', 'Balance after: $55.00']);
  const box = s.root.querySelector('[name=row-1]');
  box.checked = false;
  box.fire('change');
  await settle();
  assert.deepEqual(afters(s.root)[1], 'Not in the balance');
  await change(named('newType'), 'credit');
  await change(named('newBalanceKind'), 'opening');
  type(named('newAmount'), '10');
  assert.equal(afters(s.root)[0], 'Balance after: Owed $14.00');
});

test('import preview into an account that is there: matched and imported rows are not added twice', async () => {
  const s = await page({ accounts: [{ name: 'C', type: 'checking', id: 'c1', openingBalanceCents: 10000 }] });
  await s.go('#import');
  await giveFile(preview, 'p.csv');
  await institution('Invented');
  await change(named('accountId'), 'c1');
  assert.deepEqual(afters(s.root), ['Balance after: $94.00', 'Balance after: $97.00', 'Balance after: $99.00']);
  click(s.root.querySelector('[data-action=import]'));
  await settle(() => !document.querySelector('.busy'));
  await settle();
  click(buttonNamed(s.root, 'Import another file'));
  await settle();
  await giveFile(preview, 'p.csv');
  await change(named('accountId'), 'c1');
  assert.deepEqual(afters(s.root), ['Balance after: $94.00', 'Balance after: $97.00', 'Balance after: $99.00']);
});

test('import preview: rows not shown yet are in the arithmetic, and Show more carries it on', async () => {
  const s = await page();
  await s.go('#import');
  const rows = Array.from({ length: 130 }, (_, i) => `03/${String(13 + Math.floor(i / 10)).padStart(2, '0')}/2026,Invented ${i},-1.00`);
  await giveFile(`Date,Description,Amount\n${rows.join('\n')}\n`, 'many.csv');
  await institution('Invented');
  await change(named('newType'), 'checking');
  type(named('newAmount'), '200');
  await change(named('newBalanceKind'), 'current');
  type(named('newAmount'), '70');
  assert.equal(afters(s.root)[0], 'Balance after: $199.00');
  click(buttonNamed(s.root, 'Show more (30 not shown)'));
  assert.equal(afters(s.root).at(-1), 'Balance after: $70.00');
});

test('import preview: a Bitcoin row says the quantity after it', async () => {
  const s = await page();
  await s.go('#import');
  const header = APP_CSV.split('\n')[0];
  await giveFile([header, '2026-01-09 10:00:00 EST,b1,Bitcoin Buy,USD,"-$100.00",$0,"-$100.00",BTC,"$100,000.00",0.00100000,COMPLETE,,,Your Cash',
    '2026-01-10 10:00:00 EST,b2,Bitcoin Withdrawal,BTC,"-0.0004",$0,"-0.0004",BTC,,0.00040000,COMPLETE,,,Your Cash'].join('\n'), 'a.csv');
  await institution('Payment App');
  await change(named('newType'), 'wallet');
  type(named('newAmount'), '500');
  assert.deepEqual(afters(s.root), ['Balance after: $400.00', '']);
  await change(named('bitcoinUnit'), 'btc');
  type(named('bitcoinQuantity'), '1');
  assert.deepEqual(afters(s.root), ['Balance after: $400.00 · Bitcoin after: ₿100,100,000 · 1.001 BTC', 'Bitcoin after: ₿100,060,000 · 1.0006 BTC']);
});

test('the register keeps its running balance in the year view', async () => {
  const s = await page({ accounts: [{ name: 'C', type: 'checking', id: 'c1', openingBalanceCents: 10000, openingDate: '2025-01-01' }] });
  await s.go('#a/c1');
  s.root.querySelector('.register-head');
  await s.go('#import');
  await giveFile('Date,Description,Amount\n03/15/2025,Invented C,-3.00\n01/22/2026,Invented B,-2.00\n', 'y.csv');
  await institution('Invented');
  await change(named('accountId'), 'c1');
  click(s.root.querySelector('[data-action=import]'));
  await settle(() => !document.querySelector('.busy'));
  await settle();
  await s.go('#a/c1');
  const balances = s.root.querySelector('.register .rows').querySelectorAll('.r-balance').map(n => n.textContent);
  assert.deepEqual(balances.slice(0, 2), ['Balance $95.00', 'Balance $97.00']);
});

// What the preview said, against what the register says once imported (a file that runs newest first).
const registerBalances = root => root.querySelector('.register .rows').querySelectorAll('.r-balance')
  .map(n => n.textContent.replace('Balance ', 'Balance after: '));
async function importAndRead(s, id) {
  click(s.root.querySelector('[data-action=import]'));
  await settle(() => !document.querySelector('.busy'));
  await settle();
  await s.go(`#a/${id}`);
  // The last is the starting balance line.
  return registerBalances(s.root).slice(0, 3);
}
async function answer(s, value) {
  const radio = s.root.querySelectorAll('.include-question input[type=radio]').find(one => one.value === value);
  radio.checked = true;
  radio.fire('change');
  await settle();
}
const opened = more => ({ accounts: [{ name: 'C', type: 'checking', id: 'c1', openingBalanceCents: 50000, openingDate: '2026-06-01', ...more }] });
async function preview14(s, id) {
  await s.go('#import');
  await giveFile(preview, 'p.csv');
  await institution('Invented');
  await change(named('accountId'), id);
}

test('import preview, balance worked backwards: yes and no both agree with the register afterwards', async () => {
  for (const [picked, expected] of [['all', ['$500.00', '$503.00', '$505.00']], ['no', ['$494.00', '$497.00', '$499.00']]]) {
    const s = await page(opened({ balanceDate: '2026-06-01' }));
    await preview14(s, 'c1');
    await answer(s, picked);
    const said = afters(s.root);
    assert.deepEqual(said, expected.map(one => `Balance after: ${one}`));
    assert.deepEqual(await importAndRead(s, 'c1'), said);
  }
});

test('import preview, an opening balance: blank until the question is answered, then as the register has it', async () => {
  const s = await page(opened());
  await preview14(s, 'c1');
  assert.deepEqual(afters(s.root), ['', '', '']);
  await answer(s, 'before');
  const said = afters(s.root);
  assert.deepEqual(said, ['Balance after: $500.00', 'Balance after: $503.00', 'Balance after: $505.00']);
  assert.deepEqual(await importAndRead(s, 'c1'), said);
});

test('import preview: an unticked row of a new account leaves the typed current balance at the end', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(preview, 'p.csv');
  await institution('Invented');
  await change(named('newType'), 'checking');
  await change(named('newBalanceKind'), 'current');
  type(named('newAmount'), '50');
  const box = s.root.querySelector('[name=row-1]');
  box.checked = false;
  box.fire('change');
  await settle();
  assert.deepEqual(afters(s.root), ['Balance after: $50.00', 'Not in the balance', 'Balance after: $53.00']);
});

test('import preview: an amount the import changes on a matched entry is in the balances', async () => {
  const s = await page({
    accounts: [{ name: 'C', type: 'checking', id: 'c1', openingBalanceCents: 10000, openingDate: '2026-01-01' }],
    records: [[{ accountId: 'c1', date: '2026-03-22', payee: 'Invented B', amountCents: -250 }, 'rec:r1:2026-03-22']],
  });
  await preview14(s, 'c1');
  const row = s.root.querySelectorAll('.import-row')[1];
  const picks = row.querySelectorAll('input[type=radio]').map(one => one.value);
  assert.ok(picks.includes('match-bank'), picks.join());
  const radio = row.querySelectorAll('input[type=radio]').find(one => one.value === 'match-bank');
  radio.checked = true;
  radio.fire('change');
  await settle();
  // The entry that is there comes first on its day, with the bank's amount.
  assert.deepEqual(afters(s.root), ['Balance after: $94.00', 'Balance after: $98.00', 'Balance after: $97.00']);
  assert.deepEqual(await importAndRead(s, 'c1'), ['Balance after: $94.00', 'Balance after: $97.00', 'Balance after: $98.00']);
});

test('import preview: an existing Bitcoin account on the other side, asked about, in satoshis', async () => {
  const s = await page({ accounts: [{
    name: 'Payment App - Bitcoin', type: 'bitcoin', id: 'b1', openingSats: 500000, openingDate: '2026-06-01', balanceDate: '2026-06-01',
  }] });
  await s.go('#import');
  const header = APP_CSV.split('\n')[0];
  await giveFile([header, '2026-01-09 10:00:00 EST,b1,Bitcoin Buy,USD,"-$100.00",$0,"-$100.00",BTC,"$100,000.00",0.00100000,COMPLETE,,,Your Cash'].join('\n'), 'a.csv');
  await institution('Payment App');
  await change(named('newType'), 'wallet');
  type(named('newAmount'), '500');
  // Its balance was typed, so "already in it" is chosen; saying no adds on top.
  assert.deepEqual(afters(s.root), ['Balance after: $400.00 · Bitcoin after: ₿500,000 · 0.005 BTC']);
  await answer(s, 'no');
  assert.deepEqual(afters(s.root), ['Balance after: $400.00 · Bitcoin after: ₿600,000 · 0.006 BTC']);
  await answer(s, 'all');
  assert.deepEqual(afters(s.root), ['Balance after: $400.00 · Bitcoin after: ₿500,000 · 0.005 BTC']);
  click(s.root.querySelector('[data-action=import]'));
  await settle(() => !document.querySelector('.busy'));
  await settle();
  assert.equal(S.accountSats(await s.data(), 'b1'), 500000);
});
