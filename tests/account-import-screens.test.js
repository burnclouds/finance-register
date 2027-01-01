import { openLastImport } from '../app/js/drafts.js';
// Adding the account on the import screen, with the small DOM stub. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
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

async function page({ seed = true } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  if (seed) assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  install();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage(new Map());
  globalThis.sessionStorage = storage(new Map());
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const go = async hash => {
    env.location.hash = hash;
    env.onhashchange();
    await settle();
  };
  return { root, data, env, go };
}

const named = name => document.querySelector(`[name=${name}]`);
const change = async (box, value) => {
  box.value = value;
  box.fire('change');
  await settle();
};
const giveFile = async (text, name = 'invented.ofx') => {
  const bytes = new TextEncoder().encode(text);
  named('bankFile').files = [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer }];
  named('bankFile').fire('change');
  await settle();
};
const go = s => s.root.querySelector('[data-action=import]');
const why = s => s.root.querySelector('.why')?.textContent ?? '';
const fields = s => s.root.querySelector('.new-account');
const submit = async s => {
  click(go(s));
  await settle(() => !document.querySelector('.busy'));
  await settle();
};

test('the first screen offers the import, which starts a register and offers a new account', async () => {
  const s = await page({ seed: false });
  click(buttonNamed(s.root, 'Import a bank file'));
  await settle(() => named('bankFile'));
  s.env.onhashchange();
  await settle();
  assert.equal(s.env.location.hash, '#import');
  assert.equal(named('accountId').value, 'new');
  assert.equal(fields(s).hidden, false);
  assert.deepEqual((await s.data()).accounts, []);
});

test('the empty Accounts pane offers the import before the first account', async () => {
  const s = await page();
  const button = buttonNamed(s.root.querySelector('.accounts'), 'Import a bank file');
  assert.equal(button.hidden, false);
  click(button);
  s.env.onhashchange();
  await settle();
  assert.equal(named('accountId').value, 'new');
});

test('an OFX file fills in the institution, type, name, balance and date; Import writes account and rows', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX());
  assert.equal(named('institution').value, 'Example Bank');
  assert.equal(named('newType').value, 'savings');
  assert.equal(named('newName').value, 'Example Bank - Savings');
  assert.equal(named('newAmount').value, '900.00');
  assert.equal(named('newDate').value, '2026-01-10');
  assert.match(fields(s).textContent, /file’s balance: \$1,000\.00 on 2026-02-28/);
  // Cancel would leave nothing: nothing is written yet.
  assert.deepEqual((await s.data()).accounts, []);
  // The name follows until edited.
  type(named('institution'), 'Other Bank');
  assert.equal(named('newName').value, 'Other Bank - Savings');
  type(named('newName'), 'Rainy day');
  type(named('institution'), 'Example Bank');
  assert.equal(named('newName').value, 'Rainy day');
  await submit(s);
  const data = await s.data();
  assert.deepEqual(data.accounts.map(a => [a.name, a.type, a.openingBalanceCents, a.openingDate]),
    [['Rainy day', 'savings', 90000, '2026-01-10']]);
  const pane = s.root.querySelector('.accounts');
  assert.equal(buttonNamed(pane, 'Import a bank file').hidden, false);
  assert.match(pane.textContent, /Payees/);
  assert.match(pane.textContent, /Categories/);
  assert.equal(data.entries.length, 2);
  assert.match(s.root.textContent, /New account: Rainy day\. Imported into Rainy day\. Added: 2/);
  // The next file keeps the institution, and takes a new one the file names.
  click(buttonNamed(s.root, 'Import another file'));
  await settle();
  assert.equal(named('institution').value, 'Example Bank');
  await giveFile(OFX({ org: 'Second Bank', type: 'CHECKING', rows: `
<STMTTRN><DTPOSTED>20260111</DTPOSTED><TRNAMT>-1.00</TRNAMT><FITID>z9</FITID><NAME>Invented</NAME></STMTTRN>` }));
  assert.equal(named('institution').value, 'Second Bank');
  assert.equal(named('newName').value, 'Second Bank - Checking');
});

test('the same file again is matched to its account', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX());
  await submit(s);
  click(buttonNamed(s.root, 'Import another file'));
  await settle();
  await giveFile(OFX());
  assert.equal(named('accountId').value, (await s.data()).accounts[0].id);
  assert.match(s.root.textContent, /2 of the file’s rows are already in it/);
});

test('without a balance it is asked for, and blank is not zero; a card is typed as owed', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX({ card: true, ledger: null }));
  assert.equal(named('newType').value, 'credit');
  assert.equal(named('newAmount').value, '');
  assert.match(fields(s).textContent, /Amount owed before 2026-01-10/);
  assert.equal(go(s).disabled, true);
  assert.match(why(s), /Enter the amount owed; 0 if there is none/);
  type(named('newAmount'), '300');
  assert.equal(go(s).disabled, false);
  await submit(s);
  assert.equal((await s.data()).accounts[0].openingBalanceCents, -30000);
});

test('a CSV asks for the type; unticked rows are said to disagree with the bank', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile('Date,Description,Amount,Balance\n01/13/2026,Invented Grocer,-25.00,475.00\n01/20/2026,Invented Pay,100.00,575.00\n', 'i.csv');
  assert.equal(named('newType').value, '');
  type(named('institution'), 'Invented Bank');
  assert.match(why(s), /type/);
  await change(named('newType'), 'checking');
  assert.equal(named('newName').value, 'Invented Bank - Checking');
  assert.equal(named('newAmount').value, '500.00');
  assert.doesNotMatch(fields(s).textContent, /difference of/);
  const box = s.root.querySelectorAll('.import-row')[1].querySelector('input[type=checkbox]');
  box.checked = false;
  box.fire('change');
  await settle();
  assert.match(fields(s).textContent, /account will show \$475\.00.*file says \$575\.00: a difference of \$100\.00/);
  // A typed figure is not overwritten.
  type(named('newAmount'), '10');
  box.checked = true;
  box.fire('change');
  await settle();
  assert.equal(named('newAmount').value, '10');
});

test('a taken name is added to, and a typed one that is taken blocks Import', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX());
  await submit(s);
  click(buttonNamed(s.root, 'Import another file'));
  await settle();
  await giveFile(OFX({ rows: '<STMTTRN><DTPOSTED>20260111</DTPOSTED><TRNAMT>-1.00</TRNAMT><FITID>q1</FITID><NAME>Q</NAME></STMTTRN>' }));
  await change(named('accountId'), 'new');
  assert.equal(named('newName').value, 'Example Bank - Savings 2');
  type(named('newName'), 'Example Bank - Savings');
  assert.equal(go(s).disabled, true);
  assert.match(why(s), /already an account/);
});

test('the payment-app export: Bitcoin offered, ticked, its cost asked for, and both accounts written', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(APP_CSV, 'app.csv');
  type(named('institution'), 'Payment App');
  await change(named('newType'), 'checking');
  type(named('newAmount'), '0');
  const coin = () => s.root.querySelector('.new-bitcoin');
  assert.ok(s.root.querySelector('.new-account').contains(coin()));
  assert.equal(coin().hidden, false);
  assert.equal(named('bitcoinTransfers').checked, true);
  assert.match(coin().textContent, /Bitcoin account, “Payment App - Bitcoin”/);
  assert.match(why(s), /Bitcoin/);
  type(named('bitcoinQuantity'), '0');
  assert.match(s.root.textContent, /3 rows held back/);
  assert.match(s.root.textContent, /Paid from “Visa Debit 0000”/);
  await submit(s);
  const data = await s.data();
  assert.deepEqual(data.accounts.map(a => a.name).sort(), ['Payment App - Bitcoin', 'Payment App - Checking']);
  assert.equal(data.entries.filter(e => e.type === 'transfer').length, 2);
  assert.equal(data.entries.length, 7);
  const coinAccount = data.accounts.find(a => a.name === 'Payment App - Bitcoin');
  assert.deepEqual([coinAccount.type, coinAccount.openingSats], ['bitcoin', 0]);
});

const csv = payee => `Date,Description,Amount\n01/13/2026,${payee},-25.00\n`;
const addAccountFrom = async (s, text) => {
  await s.go('#import');
  await giveFile(text, 'i.csv');
  type(named('institution'), 'Invented Bank');
  named('institution').fire('blur');
  await settle();
  await change(named('newType'), 'savings');
  type(named('newAmount'), '0');
  await submit(s);
  click(buttonNamed(s.root, 'Import another file'));
  await settle();
};

test('another CSV from the same institution offers the last imported account', async () => {
  const s = await page();
  await addAccountFrom(s, csv('Invented One'));
  await giveFile(csv('Invented Two'), 'j.csv');
  assert.equal(named('institution').value, 'Invented Bank');
  assert.equal(named('accountId').value, (await s.data()).accounts[0].id);
  assert.match(s.root.textContent, /Last imported from this institution/);
});

test('Cancel writes nothing, and leaves New account on show where there is no account', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX());
  click(buttonNamed(s.root, 'Cancel import'));
  await settle();
  const data = await s.data();
  assert.deepEqual([data.accounts, data.entries, data.importProfiles ?? []], [[], [], []]);
  assert.equal(named('accountId').value, 'new');
  assert.equal(fields(s).hidden, false);
  assert.equal(named('institution').value, '');
});

test('a card or bank row is a box to tick', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(APP_CSV, 'app.csv');
  const row = s.root.querySelectorAll('.import-row').find(li => li.textContent.includes('Invented Shop'));
  assert.equal(row.querySelector('input[type=checkbox]').checked, false);
});

const INSTEAD = 'Import from a bank file instead';
const addDialog = () => document.querySelector('dialog');
const openAdd = async s => {
  click(buttonNamed(s.root.querySelector('.accounts'), 'Add account'));
  await settle(() => addDialog());
};
const instead = async s => {
  click(buttonNamed(addDialog(), INSTEAD));
  await settle(() => !addDialog() && named('bankFile'));
  s.env.onhashchange();
  await settle();
};

test('Add account offers the import first, carrying over what was typed, and writes nothing', async () => {
  const s = await page();
  await openAdd(s);
  const body = addDialog().querySelector('.dialog-body');
  assert.equal(body.querySelector('button').textContent, INSTEAD);
  assert.equal(document.activeElement, named('institution'));
  type(named('institution'), 'Typed Bank');
  type(named('name'), 'Rainy day');
  await instead(s);
  assert.equal(s.env.location.hash, '#import');
  assert.equal(named('accountId').value, 'new');
  assert.equal(named('institution').value, 'Typed Bank');
  assert.equal(named('newName').value, 'Rainy day');
  assert.equal(document.activeElement, named('bankFile'));
  assert.deepEqual((await s.data()).accounts, []);
  // The file keeps what was typed, and settles what was left alone.
  await giveFile(OFX());
  assert.equal(named('institution').value, 'Typed Bank');
  assert.equal(named('newName').value, 'Rainy day');
  assert.equal(named('newType').value, 'savings');
  assert.equal(named('newDate').value, '2026-01-10');
  assert.equal(named('newAmount').value, '900.00');
});

test('a balance typed goes over with its type, kind and date; what has no box there is named', async () => {
  const s = await page();
  await s.go('#import');
  await s.go('');
  await openAdd(s);
  await change(named('type'), 'credit');
  await change(named('balanceKind'), 'current');
  type(named('amount'), '250.00');
  type(named('openingDate'), '2026-02-20');
  type(named('creditLimit'), '5000');
  await instead(s);
  assert.equal(named('newType').value, 'credit');
  assert.equal(named('newBalanceKind').value, 'current');
  assert.equal(named('newAmount').value, '250.00');
  assert.equal(named('newDate').value, '2026-02-20');
  assert.match(fields(s).textContent, /Not carried over: Credit limit\./);
  await giveFile(OFX());
  assert.equal(named('newType').value, 'credit');
  assert.equal(named('newAmount').value, '250.00');
  assert.match(fields(s).textContent, /Not carried over: Credit limit\./);
});

test('a type a bank file cannot fill is named as not carried over', async () => {
  const s = await page();
  await openAdd(s);
  await change(named('type'), 'bitcoin');
  type(named('amount'), '0.5');
  type(named('openingDate'), '2026-02-20');
  await instead(s);
  assert.match(fields(s).textContent, /Not carried over: Type \(Bitcoin\), Bitcoin held at the start, Opening date\./);
  assert.match(fields(s).textContent, /enter it by hand/);
  assert.doesNotMatch(fields(s).textContent, /Edit account/);
  assert.equal(named('newAmount').value, '');
});

test('with an import under way, typed values stay in the window', async () => {
  const s = await page();
  await s.go('#import');
  await giveFile(OFX());
  await openAdd(s);
  type(named('name'), 'Rainy day');
  click(buttonNamed(addDialog(), INSTEAD));
  await settle();
  assert.match(addDialog().textContent, /import is already under way/);
  assert.equal(named('name').value, 'Rainy day');
});

test('from the setup guide the import stays, with the way back; Edit account has no offer', async () => {
  const s = await page();
  await s.go('#setup');
  click(buttonNamed(s.root.querySelector('.place'), 'Add account'));
  await settle(() => addDialog());
  await instead(s);
  assert.equal(s.env.location.hash, '#import');
  assert.equal(s.root.querySelector('.setup-bar').hidden, false);
  await giveFile(OFX());
  await submit(s);
  await s.go(`#a/${(await s.data()).accounts[0].id}`);
  click(buttonNamed(s.root, 'Edit account'));
  await settle(() => addDialog());
  assert.equal(buttonNamed(addDialog(), INSTEAD), null);
});

test('a remembered account cannot override matching rows', async () => {
  const s = await page();
  await addAccountFrom(s, csv('Invented One'));
  const first = (await s.data()).accounts[0].id;
  await change(named('accountId'), 'new');
  await addAccountFrom(s, csv('Invented Two'));
  await giveFile(csv('Invented One'), 'again.csv');
  assert.equal(named('accountId').value, first);
});

test('a checking statement excludes remembered savings', async () => {
  const s = await page();
  await addAccountFrom(s, csv('Invented One'));
  await giveFile(OFX({ org: 'Invented Bank', type: 'CHECKING' }));
  assert.equal(named('accountId').value, 'new');
});

test('changing institution rechecks the remembered account until manually picked', async () => {
  const s = await page();
  await addAccountFrom(s, csv('Invented One'));
  const id = (await s.data()).accounts[0].id;
  openLastImport({ folder: '/t/' }).set('Other Bank', id);
  await giveFile(csv('Invented Two'), 'next.csv');
  const bank = async name => {
    type(named('institution'), name);
    named('institution').fire('blur');
    await settle();
  };
  await bank('Third Bank');
  assert.equal(named('accountId').value, 'new');
  await bank('Invented Bank');
  assert.equal(named('accountId').value, id);
  await change(named('accountId'), 'new');
  await bank('Other Bank');
  assert.equal(named('accountId').value, 'new');
});
