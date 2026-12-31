// Turning a card round, and the direction of a card's CSV on the import screen, with the small DOM stub. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { parse } from '../app/kit/envelopes.js';
import { balanceThrough } from '../app/js/balance.js';
import { importWithAccounts } from '../app/js/importaccount.js';
import { planImport } from '../app/js/importing.js';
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

async function page({ kept = new Map(), backend = memoryBackend(), seed = true, pickers = false, save = () => {}, more = async () => {} } = {}) {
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
  await more({ ok, data: async () => (await store.load()).data });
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
  await startApp({ root, store, env, folder: '/t/', save }).started;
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


const HEAD = 'Date,Description,Original Description,Category,Amount,Status\n';
const CARD = `${HEAD}01/15/2026,Invented Burger,INVENTED BURGER,Fast Food,12.40,Posted
01/16/2026,Invented Grocer,INVENTED GROCER,Groceries,80.00,Posted
01/18/2026,Invented Shoes,INVENTED SHOES,Shopping,45.00,Posted
01/22/2026,Payment Thank You,PAYMENT THANK YOU,Credit Card Payment,-100.00,Posted
`;
const MORE = `${CARD}01/25/2026,Invented Fuel,INVENTED FUEL,Gas,30.00,Posted\n`;
const USUAL = CARD.replace(/,(-?)(\d+\.\d\d),Posted/g, (all, sign, sum) => `,${sign ? '' : '-'}${sum},Posted`);
const slot = s => s.root.querySelector('.import-direction');
const box = () => document.querySelector('dialog');
const dialogs = () => document.querySelectorAll('dialog');

// A page with a card, `held` true if the file is in it the wrong way.
// `bare`: from before the app gave rows IDs.
async function cardPage({ held = false, bare = false, ...options } = {}) {
  let card;
  const s = await page({ ...options, more: async s => {
    card = (await s.ok(R.addAccount, { name: 'Invented Card', type: 'credit', owedCents: 3740, openingDate: '2026-01-01' })).id;
    if (held) {
      const row = (date, payee, memo, bankCategory, cents) => ({ date, payee, memo, bankCategory, cents });
      const plan = planImport(await s.data(), card, [
        row('2026-01-15', 'Invented Burger', 'INVENTED BURGER', 'Fast Food', 1240),
        row('2026-01-16', 'Invented Grocer', 'INVENTED GROCER', 'Groceries', 8000),
        row('2026-01-18', 'Invented Shoes', 'INVENTED SHOES', 'Shopping', 4500),
        row('2026-01-22', 'Payment Thank You', 'PAYMENT THANK YOU', 'Credit Card Payment', -10000)]);
      await s.ok(importWithAccounts, { plan, choices: {}, importId: 'old-import' });
      await s.ok(R.addEntry, { accountId: card, date: '2026-01-26', amountCents: -500, payee: 'Typed By Hand Right' });
      if (bare) {
        await s.ok((data, input, when) => ({ ok: true, data: { ...data, entries: data.entries.map(
          ({ txId, txIdCents, txIdAccountId, ...e }) => (txId ? { ...e, txIdUpdatedAt: when.toISOString() } : e)) } }), {});
      }
    }
  } });
  s.card = card;
  s.account = s.card;
  return s;
}
const saveAs = async s => {
  click(buttonNamed(s.root, 'Save as'));
  await settle(() => box());
  click(box().querySelector('[type=submit]'));
  await settle(() => !box() && s.disk.text);
};
const openWindow = async s => {
  await s.go(`#a/${s.card}`);
  click(buttonNamed(s.root, 'Money in and out are reversed'));
  await settle(() => box());
};
const confirm = async () => {
  click(box().querySelector('[type=submit]'));
  await settle();
  await settle();
};
const cents = async s => (await s.data()).entries.filter(e => e.accountId === s.card).map(e => e.amountCents);

test('the window shows what will happen, turns all in one write, and one Undo takes it back', async () => {
  const s = await cardPage({ held: true, pickers: true });
  await saveAs(s);
  const before = await cents(s);
  await openWindow(s);
  const text = box().textContent;
  assert.match(text, /4 entries will be turned round/);
  assert.match(text, /Looks reversed/);
  assert.match(text, /Money in \$45\.00 → Money out \$45\.00/);
  assert.match(text, /Entries typed by hand \(1\)/);
  assert.match(text, /Balance today: .*Owed .* → .*Owed/);
  assert.equal(document.querySelector('[name=reverseEntry]').checked, false);
  assert.equal(document.querySelector('[name=copySaved]'), null);
  await confirm();
  assert.equal(box(), null);
  assert.deepEqual(await cents(s), before.map(one => (one === -500 ? one : -one)));
  assert.match(s.root.textContent, /were turned round/);
  // Opened again, nothing is ticked and it says why.
  await openWindow(s);
  assert.match(box().textContent, /Looks right already.*Turned round on .*doing it again turns them back/);
  assert.equal(document.querySelector('[name=reverseBatch]').checked, false);
  click(buttonNamed(box(), 'Cancel'));
  await settle(() => !box());
  click(s.root.querySelector('.unsaved-count'));
  await settle(() => box() && buttonNamed(box(), 'Undo'));
  click(buttonNamed(box(), 'Undo'));
  await settle(() => dialogs().length === 2);
  assert.match(dialogs()[1].textContent, /4 entries go back/);
  click(dialogs()[1].querySelector('[type=submit]'));
  await settle(() => /Undone/.test(box().textContent));
  assert.deepEqual(await cents(s), before);
});

test('with no Undo a saved copy is asked for first, and the amount owed typed is what the card comes to', async () => {
  const s = await cardPage({ held: true });
  const before = await cents(s);
  await openWindow(s);
  assert.match(box().textContent, /There is no Undo for this here/);
  type(document.querySelector('[name=owedNow]'), '55.00');
  await confirm();
  assert.match(box().textContent, /Save a copy first, then tick/);
  assert.deepEqual(await cents(s), before);
  document.querySelector('[name=copySaved]').checked = true;
  await confirm();
  assert.equal(box(), null);
  const data = await s.data();
  assert.equal(balanceThrough(data, s.card, '2099-01-01'), -5500);
});

test('the action is on cards only', async () => {
  const s = await page();
  await s.go(`#a/${s.account}`);
  assert.equal(buttonNamed(s.root, 'Money in and out are reversed'), null);
});

test('a reversed card file turns Invert on by itself, says so, and can be turned off with a warning', async () => {
  const s = await cardPage();
  await start(s, CARD);
  assert.equal(named('invertSign').checked, true);
  assert.match(slot(s).textContent, /Invert is on.*purchases are positive/);
  assert.match(rowFor(s, 'Burger').textContent, /Money out \$12\.40/);
  click(buttonNamed(slot(s), 'Turn Invert off'));
  await settle();
  assert.equal(named('invertSign').checked, false);
  assert.match(slot(s).textContent, /Invert is off, so purchases would come in as money in/);
  assert.match(rowFor(s, 'Burger').textContent, /Money in \$12\.40/);
  click(buttonNamed(slot(s), 'Turn Invert on'));
  await settle();
  await submit(s);
  const data = await s.data();
  assert.deepEqual((await cents(s)).sort((a, b) => a - b), [-8000, -4500, -1240, 10000]);
  assert.equal(data.accounts.find(a => a.id === s.card).csvReversed, true);
  // The columns are remembered, but not the direction, as a checking file may have the same ones.
  assert.equal(data.importProfiles.length, 1);
  assert.notEqual(data.importProfiles[0].invertSign, true);
});

test('a card file the usual way round is left as it is', async () => {
  const s = await cardPage();
  await start(s, USUAL);
  assert.equal(named('invertSign').checked, false);
  assert.equal(slot(s).textContent, '');
});

test('the same file into checking is not judged', async () => {
  const s = await cardPage();
  s.account = (await s.data()).accounts.find(a => a.type === 'checking').id;
  await start(s, CARD);
  assert.equal(named('invertSign').checked, false);
  assert.equal(slot(s).textContent, '');
});

test('a new account is judged once its type says it is a card', async () => {
  const s = await cardPage();
  s.account = 'new';
  await start(s, CARD);
  await change(named('newType'), 'checking');
  assert.equal(named('invertSign').checked, false);
  await change(named('newType'), 'credit');
  assert.equal(named('invertSign').checked, true);
  assert.match(rowFor(s, 'Burger').textContent, /Money out \$12\.40/);
  await change(named('newType'), 'checking');
  assert.equal(named('invertSign').checked, false);
});

test('a card not turned round yet: a newer file cannot double it, and goes in after turning', async () => {
  const s = await cardPage({ held: true });
  await start(s, MORE);
  assert.equal(go(s).disabled, true);
  assert.match(slot(s).textContent, /4 rows of it are already in Invented Card the wrong way round/);
  assert.match(why(s), /Turn them round first/);
  // Inverting by hand would put every row there twice.
  await change(Object.assign(named('invertSign'), { checked: true }), 'on');
  assert.match(slot(s).textContent, /they would be there twice/);
  assert.equal(go(s).disabled, true);
  click(buttonNamed(slot(s), 'Turn Invert off'));
  await settle();
  click(buttonNamed(slot(s), 'Turn round what is in Invented Card'));
  await settle(() => box());
  document.querySelector('[name=copySaved]').checked = true;
  await confirm();
  assert.equal(box(), null);
  assert.equal(named('invertSign').checked, true);
  assert.equal(go(s).disabled, false);
  await submit(s);
  assert.match(s.root.textContent, /Added: 1\./);
  assert.deepEqual((await cents(s)).sort((a, b) => a - b), [-8000, -4500, -3000, -1240, -500, 10000]);
});

test('a file judged wrongly does not shut the account', async () => {
  const s = await cardPage({ held: true });
  await start(s, MORE);
  const keep = named('invertKeep');
  keep.checked = true;
  keep.fire('change');
  await settle();
  assert.equal(go(s).disabled, false);
});

test('Save a copy now gives the data as it was before, and the window goes on', async () => {
  const files = [];
  const s = await cardPage({ held: true, save: (...given) => files.push(given) });
  const before = await cents(s);
  await openWindow(s);
  click(buttonNamed(box(), 'Save a copy now'));
  await settle(() => files.length);
  await settle();
  assert.equal(files.length, 1);
  const text = files[0].find(one => typeof one === 'string' && one.includes('{'));
  const copy = parse(text, S.manifest);
  assert.ok(copy.ok, copy.reason);
  assert.deepEqual(copy.data.entries.filter(e => e.accountId === s.card).map(e => e.amountCents).sort(), [...before].sort());
  assert.match(box().textContent, /Check that you have it, then tick the box/);
  document.querySelector('[name=copySaved]').checked = true;
  await confirm();
  assert.equal(box(), null);
  assert.notDeepEqual(await cents(s), before);
});

test('entries from before rows had IDs are not doubled either', async () => {
  const s = await cardPage({ held: true, bare: true });
  await start(s, MORE);
  assert.equal(go(s).disabled, true);
  assert.match(slot(s).textContent, /would be there twice\. Turn them round first/);
  assert.ok(buttonNamed(slot(s), 'Turn round what is in Invented Card'));
});

test('an import not saved yet is said to go with the Undo', async () => {
  const s = await cardPage({ pickers: true });
  await saveAs(s);
  await start(s, CARD);
  click(buttonNamed(slot(s), 'Turn Invert off'));
  await settle();
  await submit(s);
  await openWindow(s);
  assert.match(box().textContent, /one Undo would take out the imported entries as well/);
});
