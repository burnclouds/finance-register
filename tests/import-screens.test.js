// The bank import screen, with the small DOM stub. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { clearKept, openLastImport } from '../app/js/drafts.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

const storage = memory => ({
  getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: k => memory.delete(k),
  key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; },
});

function fakeFile(name) {
  const disk = { name, text: '' };
  disk.handle = {
    name,
    requestPermission: async () => 'granted',
    isSameEntry: async other => other === disk.handle,
    getFile: async () => { const held = disk.text; return { text: async () => held }; },
    async createWritable() {
      let buffer = '';
      return { write: async part => { buffer += part; }, close: async () => { disk.text = buffer; }, abort: async () => {} };
    },
  };
  return disk;
}

async function page({ kept = new Map(), backend = memoryBackend(), seed = true, pickers = false } = {}) {
  const store = openStore({ manifest: S.manifest, backend, now });
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  if (seed) {
    assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
    await ok(R.addAccount, { name: 'Example Checking', type: 'checking', openingBalanceCents: 100000, openingDate: '2025-01-01' });
    const account = (await store.load()).data.accounts[0].id;
    await ok(R.addEntry, { accountId: account, date: '2026-01-05', amountCents: -2500, payee: 'Invented Landlord' });
    await ok(R.addEntry, { accountId: account, date: '2026-01-07', amountCents: -900, payee: 'Typed By Hand' });
  }
  const account = (await store.load()).data.accounts[0].id;
  install();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage(new Map());
  globalThis.sessionStorage = storage(kept);
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  const disk = fakeFile('invented.json');
  if (pickers) {
    env.showOpenFilePicker = async () => [disk.handle];
    env.showSaveFilePicker = async () => disk.handle;
  }
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const go = async hash => {
    env.location.hash = hash;
    env.onhashchange();
    await settle();
  };
  return { root, store, data, env, go, account, kept, ok, backend, disk };
}

const CSV = 'Date,Description,Amount\n01/15/2026,Invented Cafe,-4.50\n01/05/2026,Invented Landlord,-25.00\n'
  + '01/08/2026,CARD PURCHASE 88,-9.00\n01/20/2026,Invented Pay,100.00\n';

const named = name => document.querySelector(`[name=${name}]`);
const rows = s => s.root.querySelectorAll('.import-row');
const rowFor = (s, text) => rows(s).find(li => li.textContent.includes(text));
const go = s => s.root.querySelector('[data-action=import]');
const why = s => s.root.querySelector('.why')?.textContent ?? '';
const change = async (box, value) => {
  box.value = value;
  box.fire('change');
  await settle();
};
const choose = async (li, value) => {
  const radio = li.querySelector(`input[value=${value}]`);
  radio.checked = true;
  radio.fire('change');
  await settle();
};
const giveFile = async (text, name = 'invented.csv') => {
  const box = named('bankFile');
  const bytes = new TextEncoder().encode(text);
  box.files = [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer }];
  box.fire('change');
  await settle();
};
async function start(s, text = CSV, name) {
  await s.go('#import');
  type(named('institution'), 'Invented Bank');
  await change(named('accountId'), s.account);
  await giveFile(text, name);
}
const importKeys = kept => [...kept.keys()].filter(k => k.includes(':import'));
const submit = async s => {
  click(go(s));
  await settle(() => !document.querySelector('.busy'));
  await settle();
};

test('the file comes first, and Import waits for the institution and account', async () => {
  const s = await page();
  await s.go('#import');
  assert.notEqual(named('bankFile').disabled, true);
  await giveFile(CSV);
  assert.equal(go(s).disabled, true);
  type(named('institution'), 'Invented Bank');
  await change(named('accountId'), s.account);
  assert.equal(rows(s).length, 4);
});

test('the register button preselects the account, and closed accounts are not offered', async () => {
  const s = await page();
  const other = (await s.ok(R.addAccount,
    { name: 'Old Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  await s.ok(R.closeAccount, { id: other, closedDate: '2026-01-01' });
  await s.go(`#a/${s.account}`);
  click(buttonNamed(s.root.querySelector('.register-head'), 'Import bank file'));
  s.env.onhashchange();
  await settle();
  assert.equal(named('accountId').value, s.account);
  assert.doesNotMatch(named('accountId').textContent, /Old Savings/);
});

test('undecided rows block Import; a match and an add are written once, and one Undo takes them back', async () => {
  const s = await page({ pickers: true });
  // Undo goes back to a saved file.
  click(buttonNamed(s.root, 'Save as'));
  await settle(() => document.querySelector('dialog'));
  click(document.querySelector('dialog').querySelector('[type=submit]'));
  await settle(() => !document.querySelector('dialog') && s.disk.text);
  await start(s);
  assert.equal(rows(s).length, 4);
  assert.match(rowFor(s, 'Invented Landlord').textContent, /Possible duplicate.*In the register: 2026-01-05/);
  assert.match(rowFor(s, 'CARD PURCHASE').textContent, /May be this entry.*Typed By Hand/);
  assert.match(rowFor(s, 'Landlord').textContent, /Suggested: match/);
  assert.doesNotMatch(rowFor(s, 'Landlord').textContent, /Imported 2026/);
  assert.doesNotMatch(rowFor(s, 'CARD PURCHASE').textContent, /Suggested: match/);
  assert.match(s.root.textContent, /Money out \$4\.50/);
  assert.equal(rowFor(s, 'Landlord').querySelectorAll('input[type=radio]').filter(r => r.checked).length, 0);
  assert.equal(go(s).disabled, true);
  assert.equal(why(s), '2 rows still need a choice.');
  await choose(rowFor(s, 'Landlord'), 'match');
  assert.equal(why(s), '1 row still needs a choice.');
  await choose(rowFor(s, 'CARD PURCHASE'), 'add');
  assert.equal(go(s).disabled, false);
  await submit(s);
  assert.match(s.root.textContent, /Added: 3\. Matched: 1\. Skipped: 0\./);
  assert.equal((await s.data()).entries.length, 5);
  assert.equal((await s.data()).importProfiles.length, 1);
  assert.deepEqual(importKeys(s.kept), []);
  click(s.root.querySelector('.unsaved-count'));
  await settle(() => document.querySelector('dialog'));
  const listed = () => document.querySelector('dialog');
  await settle(() => buttonNamed(listed(), 'Undo'));
  click(buttonNamed(listed(), 'Undo'));
  await settle(() => document.querySelectorAll('dialog').length === 2);
  click(document.querySelectorAll('dialog')[1].querySelector('[type=submit]'));
  await settle(() => /Undone/.test(listed().textContent));
  const live = (await s.data()).entries.filter(e => !e.deletedAt);
  assert.equal(live.length, 2);
});

test('a reload keeps the choices, and drops only the one whose row now means something else', async () => {
  const kept = new Map();
  const s = await page({ kept });
  await start(s);
  await choose(rowFor(s, 'Landlord'), 'match');
  await choose(rowFor(s, 'CARD PURCHASE'), 'add');
  const entry = (await s.data()).entries.find(e => e.payee === 'Invented Landlord');
  await s.ok(R.deleteEntry, { id: entry.id, confirm: true });
  const again = await page({ kept, backend: s.backend, seed: false });
  await again.go('#import');
  assert.match(again.root.textContent, /changed since the preview.*Invented Landlord/);
  assert.equal(rowFor(again, 'CARD PURCHASE').querySelector('input[value=add]').checked, true);
  assert.equal(rowFor(again, 'Landlord').querySelector('input[type=checkbox]').checked, true);
  assert.equal(go(again).disabled, false);
});

test('a change the screen has not heard of writes nothing, shows the new plan and keeps the other choices', async () => {
  const s = await page();
  await start(s);
  await choose(rowFor(s, 'Landlord'), 'match');
  await choose(rowFor(s, 'CARD PURCHASE'), 'add');
  const entry = (await s.data()).entries.find(e => e.payee === 'Invented Landlord');
  await s.ok(R.deleteEntry, { id: entry.id, confirm: true });
  await submit(s);
  assert.match(s.root.textContent, /Nothing was written\./);
  assert.equal((await s.data()).entries.filter(e => !e.deletedAt).length, 1);
  assert.equal(rowFor(s, 'CARD PURCHASE').querySelector('input[value=add]').checked, true);
  assert.equal(rowFor(s, 'Landlord').querySelector('input[value=match]'), null);
});

test('bulk buttons touch only undecided rows', async () => {
  const s = await page();
  await start(s);
  await choose(rowFor(s, 'CARD PURCHASE'), 'add');
  click(buttonNamed(s.root, 'Match all suggested'));
  assert.equal(rowFor(s, 'CARD PURCHASE').querySelector('input[value=add]').checked, true);
  assert.equal(rowFor(s, 'Landlord').querySelector('input[value=match]').checked, true);
  assert.equal(go(s).disabled, false);
});

test('a new category made in the preview is given to the row; text naming none blocks Import', async () => {
  const s = await page();
  await start(s);
  click(buttonNamed(s.root, 'Match all suggested'));
  const li = rowFor(s, 'Invented Cafe');
  click(li.querySelector('.category-open'));
  const box = li.querySelector('input[role=combobox]');
  type(box, 'Snacks');
  assert.equal(go(s).disabled, true);
  assert.match(why(s), /1 row has a typed category that doesn’t match any of your categories/);
  assert.match(li.querySelector('.category-flag').textContent, /“Snacks” doesn’t match any of your categories/);
  click(li.querySelectorAll('li').find(one => one.textContent === 'New…'));
  await settle(() => document.querySelector('dialog'));
  click(buttonNamed(document.querySelector('dialog'), 'Add category'));
  await settle(() => !document.querySelector('dialog'));
  assert.equal(rowFor(s, 'Invented Cafe'), li);
  assert.equal(box.value, 'Snacks');
  assert.equal(go(s).disabled, false);
  await submit(s);
  const data = await s.data();
  assert.equal(data.entries.find(e => e.payee === 'Invented Cafe').splits[0].categoryId, data.categories[0].id);
});

test('Show me lists only the rows whose typed category matches nothing, and the flag clears it', async () => {
  const s = await page();
  await start(s);
  click(buttonNamed(s.root, 'Match all suggested'));
  const li = rowFor(s, 'Invented Cafe');
  click(li.querySelector('.category-open'));
  type(li.querySelector('input[role=combobox]'), 'Snacks');
  const all = rows(s).length;
  click(s.root.querySelector('[data-action=show-categories]'));
  assert.equal(rows(s).length, 1);
  assert.match(rows(s)[0].textContent, /Invented Cafe/);
  click(named('show-all-rows'));
  assert.equal(rows(s).length, all);
  click(buttonNamed(rowFor(s, 'Invented Cafe'), 'Clear the box'));
  assert.equal(rowFor(s, 'Invented Cafe').querySelector('.category-flag'), null);
  assert.equal(go(s).disabled, false);
});

test('held rows are shown with their line and reason; unsettled dates are asked for', async () => {
  const s = await page();
  await start(s, 'Date,Description,Amount\n01/02/2026,Invented One,-1.00\n02/03/2026,Invented Two,oops\n');
  assert.equal(rows(s).length, 0);
  assert.equal(go(s).disabled, true);
  assert.match(s.root.textContent, /Day and month order cannot be told/);
  await change(named('dateFormat'), 'DD/MM/YYYY');
  assert.match(rows(s)[0].textContent, /2026-02-01/);
  assert.match(s.root.textContent, /1 row held back.*Line 3: The amount is missing or cannot be read/);
});

test('invert turns the signs round; a remembered layout is used next time', async () => {
  const s = await page();
  await start(s);
  const box = named('invertSign');
  box.checked = true;
  box.fire('change');
  await settle();
  assert.match(rowFor(s, 'Invented Cafe').textContent, /Money in \$4\.50/);
  await submit(s);
  assert.equal((await s.data()).importProfiles[0].invertSign, true);
  click(buttonNamed(s.root, 'Import another file'));
  type(named('institution'), 'invented bank');
  await giveFile(CSV.replaceAll('2026', '2027'));
  assert.equal(named('accountId').value, s.account);
  assert.equal(named('invertSign').checked, true);
  assert.match(s.root.textContent, /Date: column 1 .*Amount: column 3 · Invert: on/);
  assert.match(s.root.textContent, /as remembered/);
});

const statement = (type, id, fitid, cents) => `<STMTTRNRS><STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>1<ACCTID>${id}<ACCTTYPE>${type}</BANKACCTFROM>`
  + `<BANKTRANLIST><STMTTRN><DTPOSTED>20260110<TRNAMT>${cents}<FITID>${fitid}<NAME>Invented ${type}</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS>`;

test('several OFX statements: one is picked, and only the last four digits are kept', async () => {
  const s = await page();
  await start(s, `OFXHEADER:100\n\n<OFX><BANKMSGSRSV1>${statement('CHECKING', '000111222333', 'a1', '-3.00')}`
    + `${statement('SAVINGS', '000999888777', 'b1', '-4.00')}</BANKMSGSRSV1></OFX>`, 'invented.qfx');
  const accept = named('bankFile').getAttribute('accept').split(',');
  for (const type of ['.csv', '.ofx', '.qfx', '.qbo']) assert.ok(accept.includes(type) && accept.includes(type.toUpperCase()), type);
  assert.equal(rows(s).length, 0);
  assert.equal(named('dateCol'), null);
  await change(named('statement'), '1');
  assert.match(s.root.textContent, /The file is for: Savings ending 8777, USD\. Importing into: Example Checking/);
  assert.equal(rows(s).length, 1);
  assert.ok(![...s.kept.values()].some(v => v.includes('000999888777') || v.includes('000111222333')));
  await submit(s);
  assert.ok((await s.data()).entries.some(e => e.fitid === 'b1'));
  // An imported ID holds quotes; editing such an entry and closing it must work.
  await s.go(`#a/${s.account}`);
  const li = s.root.querySelectorAll('li[data-id]').find(one => one.textContent.includes('Invented SAVINGS'));
  click(li.querySelector('[data-action=edit]'));
  await settle();
  click(buttonNamed(s.root, 'Cancel'));
  await settle();
  assert.equal(document.activeElement.getAttribute('data-action'), 'edit');
});

test('Cancel clears the stored file', async () => {
  const s = await page();
  await start(s);
  assert.ok(importKeys(s.kept).length);
  click(buttonNamed(s.root, 'Cancel import'));
  await settle();
  assert.deepEqual(importKeys(s.kept), []);
  assert.equal(rows(s).length, 0);
});

test('Remove data from this device clears the stored file', async () => {
  const s = await page();
  await start(s);
  click(buttonNamed(s.root, 'Remove data from this device'));
  await settle(() => document.querySelector('dialog'));
  click(document.querySelector('dialog').querySelector('[type=submit]'));
  await settle(() => !document.querySelector('dialog'));
  await settle();
  assert.deepEqual(importKeys(s.kept), []);
});

test('the File menu opens the import, and 1000 rows are paged', async () => {
  const s = await page();
  await s.go(`#a/${s.account}`);
  click(s.root.querySelector('.menu-tools').querySelector('button'));
  s.env.onhashchange();
  await settle();
  let text = 'Date,Description,Amount\n';
  for (let i = 0; i < 1000; i += 1) text += `2026-02-${String(1 + (i % 28)).padStart(2, '0')},Invented ${i},-${i + 1}.00\n`;
  type(named('institution'), 'Invented Bank');
  await change(named('accountId'), s.account);
  await giveFile(text);
  assert.equal(rows(s).length, 100);
  assert.match(s.root.textContent, /To add: 1000\./);
  await submit(s);
  assert.equal((await s.data()).entries.length, 1002);
});

test('after an import, the account button starts clean, with nothing of the last file', async () => {
  const s = await page();
  await start(s);
  click(buttonNamed(s.root, 'Match all suggested'));
  await submit(s);
  await s.go(`#a/${s.account}`);
  click(buttonNamed(s.root.querySelector('.register-head'), 'Import bank file'));
  s.env.onhashchange();
  await settle();
  assert.equal(named('dateCol'), null);
  assert.equal(s.root.querySelector('.samples'), null);
  assert.equal(rows(s).length, 0);
  assert.equal(named('accountId').value, s.account);
});

test('a chosen category that is removed is dropped from the row on screen', async () => {
  const before = await page();
  const gone = (await before.ok(R.addCategory, { name: 'Invented Snacks' })).id;
  const s = await page({ backend: before.backend, seed: false });
  await start(s);
  const li = rowFor(s, 'Invented Cafe');
  click(li.querySelector('.category-open'));
  type(li.querySelector('input[role=combobox]'), 'Invented Snacks');
  const time = now().toISOString();
  assert.ok((await s.store.change(data => ({
    ...data, categories: data.categories.map(c => (c.id === gone ? { ...c, deletedAt: time } : c)),
  }))).written);
  click(buttonNamed(s.root, 'Match all suggested'));
  await submit(s);
  assert.equal((await s.data()).entries.filter(e => !e.deletedAt).length, 2);
  assert.match(rowFor(s, 'Invented Cafe').textContent, /Category: Uncategorised/);
});

test('a row beside a repeating entry names both amounts, is left by the bulk buttons, and takes the bank’s', async () => {
  const before = await page();
  const id = 'rec:r1:2026-01-14';
  assert.ok((await before.store.change(data => ({ ...data, entries: [...data.entries, S.makeEntry(
    { accountId: before.account, date: '2026-01-14', amountCents: -400, payee: 'Invented Cafe' }, now(), id)] }))).written);
  const s = await page({ backend: before.backend, seed: false });
  await start(s);
  const li = () => rowFor(s, 'Invented Cafe');
  assert.match(li().textContent, /May be this repeating entry/);
  assert.match(li().textContent, /Match and change the amount from .4\.00 to .4\.50/);
  assert.match(li().textContent, /Match and keep .4\.00/);
  click(buttonNamed(s.root, 'Match all suggested'));
  assert.equal(li().querySelector('input[value=match]').checked ?? false, false);
  assert.equal(go(s).disabled, true);
  await choose(li(), 'match-bank');
  await submit(s);
  assert.equal((await s.data()).entries.find(r => r.id === id).amountCents, -450);
  assert.match(s.root.textContent, /Amounts changed to the bank’s: 1/);
});

test('the Category column can be chosen', async () => {
  const s = await page();
  await start(s, 'Date,Description,Amount,Kind\n01/15/2026,Invented Cafe,-4.50,Dining\n');
  assert.equal(named('categoryCol').value ?? '', '');
  await change(named('categoryCol'), 'Kind');
  await submit(s);
  assert.equal((await s.data()).entries.find(r => r.payee === 'Invented Cafe').bankCategory, 'Dining');
});

test('held rows are shown a hundred at a time, with the full count', async () => {
  const s = await page();
  const lines = Array.from({ length: 130 }, (_, i) => `2026-01-02,Invented ${i},oops`);
  await start(s, `Date,Description,Amount\n${lines.join('\n')}\n`);
  const shown = () => s.root.querySelector('.held').querySelectorAll('li').length;
  assert.equal(shown(), 100);
  assert.match(s.root.textContent, /130 rows held back/);
  click(buttonNamed(s.root, 'Show more held rows (30 not shown)'));
  await settle();
  assert.equal(shown(), 130);
  assert.equal(buttonNamed(s.root, 'Show more held rows (0 not shown)'), null);
});

test('unsigned amounts beside a debit or credit column cannot be imported', async () => {
  const s = await page();
  await start(s, 'Date,Description,Amount,Credit Debit Indicator\n2026-01-02,Invented One,12.00,Debit\n'
    + '2026-01-03,Invented Two,5.00,Credit\n');
  await change(named('amountCol'), 'Amount');
  assert.match(s.root.textContent, /Credit Debit Indicator/);
  assert.equal(rows(s).length, 0);
  assert.equal(go(s).disabled, true);
});

test('a reused bank ID is left alone by the buttons for all rows', async () => {
  const s = await page();
  const head = 'Date,Description,Amount,Transaction ID\n';
  await start(s, `${head}2026-03-01,Invented Gym,-30.00,77\n`);
  await submit(s);
  click(buttonNamed(s.root, 'Import another file'));
  type(named('institution'), 'Invented Bank');
  await change(named('accountId'), s.account);
  await giveFile(`${head}2026-04-01,Invented Gym,-30.00,77\n`);
  assert.match(rows(s)[0].textContent, /Same bank ID, different date/);
  assert.equal(buttonNamed(s.root, 'Add all as new'), null);
  await giveFile(`${head}2026-04-01,Invented Gym,-30.00,77\n2026-01-05,Invented Landlord,-25.00,88\n`);
  click(buttonNamed(s.root, 'Add all as new'));
  await settle();
  assert.equal(why(s), '1 row still needs a choice.');
  assert.equal(rowFor(s, 'Invented Gym').querySelectorAll('input[type=radio]').filter(r => r.checked).length, 0);
});

test('bank choice covers additions and a manual clear wins', async () => {
  const s = await page();
  await s.ok(R.addCategory, { name: 'Meals', kind: 'expense' });
  const opened = await page({ backend: s.backend, seed: false });
  const id = (await s.data()).categories.find(c => c.name === 'Meals').id;
  await start(opened, 'Date,Description,Amount,Kind\n01/15/2026,Invented Cafe,-4.50,Dining\n01/16/2026,Invented Deli,-2.00,Dining\n');
  await change(named('categoryCol'), 'Kind');
  click(buttonNamed(opened.root, 'Dining · 2Choose…'));
  await change(named('bank-choice'), id);
  assert.match(opened.root.textContent, /2 to categorise/);
  const first = rowFor(opened, 'Invented Cafe');
  click(first.querySelector('.category-open'));
  type(first.querySelector('input[role=combobox]'), '');
  await settle();
  await submit(opened);
  const data = await s.data();
  assert.equal(data.entries.find(e => e.payee === 'Invented Cafe').splits.length, 0);
  assert.equal(data.entries.find(e => e.payee === 'Invented Deli').splits[0].categoryId, id);
  assert.equal((await s.store.getDevice('bank-categories:' + data.fileId))['["dining"]'], id);
});

test('matching rows take precedence over open and closed import preferences', async () => {
  const s = await page();
  const file = 'OFXHEADER:100\n\n<OFX><BANKMSGSRSV1>' + statement('CHECKING', '000111222333', 'a1', '-3.00')
    + '</BANKMSGSRSV1></OFX>';
  await start(s, file, 'example.ofx');
  await submit(s);
  const other = (await s.ok(R.addAccount,
    { name: 'Example Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  for (const closed of [false, true]) {
    if (closed) await s.ok(R.closeAccount, { id: other, closedDate: '2026-01-01' });
    const next = await page({ backend: s.backend, seed: false });
    const last = openLastImport({ folder: '/t/' });
    last.set(' Invented Bank ', other);
    await next.go('#import');
    type(named('institution'), 'invented bank');
    await giveFile(file, 'example.ofx');
    assert.equal(named('accountId').value, s.account);
    assert.ok(clearKept('/t/'));
    assert.equal(last.get('invented bank'), '');
  }
});

test('preview shows the first import date without changing stored entries or choosing a match', async () => {
  const s = await page();
  await start(s, 'Date,Description,Amount\n01/15/2026,Invented Cafe,-4.50\n');
  await submit(s);
  const before = (await s.data()).entries;
  const cafe = before.find(e => e.payee === 'Invented Cafe');
  await start(s, 'Date,Description,Amount\n01/16/2026,Invented Cafe,-4.50\n');
  const row = rowFor(s, 'Invented Cafe');
  assert.ok(row.textContent.includes('Example Checking · Imported ' + cafe.imports[0].at.slice(0, 10)));
  assert.doesNotMatch(row.textContent, /Suggested: match/);
  assert.equal(row.querySelectorAll('input[type=radio]').some(r => r.checked), false);
  assert.deepEqual((await s.data()).entries, before);
});
