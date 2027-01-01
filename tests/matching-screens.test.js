// Slice 15: the matching screen and the setup step, with the small DOM stub. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { liveIds } from '../app/kit/merge.js';
import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const storage = memory => ({
  getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: k => memory.delete(k),
  key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; },
});

async function page({ hash = '#match', entries, local = new Map(), backend = memoryBackend() } = {}) {
  const store = openStore({ manifest: S.manifest, backend, now });
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const ids = {};
  if (entries) {
    assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
    for (const [key, name] of [['chk', 'Maple Checking'], ['s1', 'Birch Savings'], ['s2', 'Cedar Savings']]) {
      ids[key] = (await ok(R.addAccount, { name, type: 'checking', openingBalanceCents: 100_000, openingDate: '2026-01-01' })).id;
    }
    for (const [account, amountCents, payee, date = '2026-02-01'] of entries) {
      await ok(R.addEntry, { accountId: ids[account], amountCents, payee, date });
    }
  }
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage(local);
  globalThis.sessionStorage = storage(new Map());
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  const app = startApp({ root, store, env, folder: '/t/', save: () => {} });
  await app.started;
  await settle();
  const data = async () => (await store.load()).data;
  const body = () => root.querySelector('.setup-body');
  return { root, data, env, ids, body, backend, local, text: () => body().textContent };
}

const named = name => document.querySelector(`[name=${name}]`);
const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const pickRadio = async radio => {
  radio.checked = true;
  radio.fire('change');
  await settle();
};
const confirm = async () => {
  document.querySelector('dialog[open]').querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const cards = s => s.body().querySelectorAll('.match-card');
const live = data => data.entries.filter(r => liveIds(data, S.manifest).get('entries').has(r.id));
const TWO = [['s1', -10_000, 'Transfer to checking'], ['s2', -10_000, 'Transfer to checking'],
  ['chk', 10_000, 'Transfer from savings']];

test('reached from the accounts, and the New entry button does not cover it', async () => {
  const s = await page({ hash: '', entries: TWO });
  const opener = () => s.root.querySelector('.new-entry');
  assert.equal(opener().hidden, false);
  await press(buttonNamed(s.root.querySelector('.accounts'), 'Match transfers'));
  s.env.onhashchange();
  await settle();
  assert.match(s.text(), /0 likely transfers\. 1 transfer to check\. 1 unmatched transfer/);
  assert.equal(opener().hidden, true);
  s.env.location.hash = '#setup';
  s.env.onhashchange();
  await settle();
  assert.equal(opener().hidden, true);
});

test('two that fit: nothing chosen until the owner chooses, then the transfer is made from that one', async () => {
  const s = await page({ entries: TWO });
  const [card] = cards(s);
  assert.equal(named('make-0').disabled, true);
  assert.match(card.textContent, /Check this/);
  assert.match(card.textContent, /Cedar Savings balance after it: \$900\.00/);
  const radios = card.querySelectorAll('input[type=radio]');
  assert.deepEqual(radios.map(r => r.checked), [false, false]);
  await pickRadio(radios[1]);
  assert.equal(named('make-0').disabled, false);
  assert.match(cards(s)[0].textContent, /Your choice/);
  await press(named('make-0'));
  await confirm();
  const made = live(await s.data()).find(r => r.type === 'transfer');
  assert.equal(made.fromAccountId, s.ids.s2);
  assert.match(s.root.querySelector('.notice').textContent, /1 transfer marked/);
});

test('not a transfer is kept on the device, listed, and can be brought back', async () => {
  const s = await page({ entries: [['chk', -500, 'Transfer out'], ['s1', 500, 'Transfer in']] });
  await press(named('refuse-0'));
  assert.equal(cards(s).filter(c => c.textContent.includes('Likely')).length, 0);
  assert.match(s.text(), /Said not to be a transfer \(1\)/);
  const again = await page({ local: s.local, backend: s.backend });
  assert.match(again.text(), /Said not to be a transfer \(1\)/);
  await press(named('back-0'));
  assert.match(again.text(), /1 likely/);
});

test('other half is not here: said plainly with the balance, and the side is added', async () => {
  const s = await page({ entries: [['chk', -500, 'Transfer out']] });
  await press(named('away-l-0'));
  const box = document.querySelector('dialog[open]');
  await confirm();
  assert.match(box.textContent, /Choose an account/);
  const pick = named('otherAccountId');
  pick.value = s.ids.s1;
  pick.fire('change');
  await settle();
  assert.match(box.textContent, /adds \$5\.00 into Birch Savings.*balance from \$1,000\.00 to \$1,005\.00/);
  assert.match(box.textContent, /choose Match/);
  await confirm();
  const made = live(await s.data());
  assert.deepEqual(made.map(r => [r.type, r.toAccountId]), [['transfer', s.ids.s1]]);
});

test('an account that holds the amount asks for a tick before adding a side', async () => {
  const s = await page({ entries: [['chk', -500, 'Transfer out'], ['s1', 500, 'Transfer in', '2026-02-09']] });
  await press(named('away-l-0'));
  const pick = named('otherAccountId');
  pick.value = s.ids.s1;
  pick.fire('change');
  await settle();
  await confirm();
  assert.ok(document.querySelector('dialog[open]'));
  assert.equal(live(await s.data()).length, 2);
});

test('any two can be picked by hand, far apart, and unequal ones are refused with why', async () => {
  const s = await page({
    entries: [['chk', -500, 'Alpha'], ['s1', 500, 'Beta', '2026-03-20'], ['s2', 499, 'Gamma']],
  });
  const box = s.body().querySelector('details');
  box.open = true;
  box.fire('toggle');
  await settle();
  const radio = words => box.querySelectorAll('.match-option').find(l => l.textContent.includes(words)).querySelector('input');
  await pickRadio(radio('Alpha'));
  await pickRadio(radio('Gamma'));
  assert.match(box.textContent, /amounts differ/);
  assert.equal(named('handMake').disabled, true);
  type(named('handSearch'), 'beta');
  await settle();
  await pickRadio(radio('Beta'));
  assert.match(box.textContent, /47 days apart/);
  await press(named('handMake'));
  await confirm();
  assert.equal(live(await s.data()).filter(r => r.type === 'transfer').length, 1);
});

test('accept all likely takes the likely ones only, and a long list is shown in parts', async () => {
  const entries = [['chk', -10_000, 'Invented Shop'], ['s1', 10_000, 'Refund']];
  for (let i = 1; i <= 35; i += 1) {
    entries.push(['chk', -100 - i, 'Transfer out'], ['s1', 100 + i, 'Transfer in']);
  }
  const s = await page({ entries });
  assert.match(s.text(), /35 likely transfers\. 1 transfer to check/);
  assert.equal(cards(s).length, 30);
  assert.match(cards(s)[0].textContent, /Check this/);
  await press(named('acceptLikely'));
  await confirm();
  assert.equal(live(await s.data()).filter(r => r.type === 'transfer').length, 35);
  assert.equal(live(await s.data()).length, 37);
});

test('a marked transfer is unmarked from the screen, with no saved file', async () => {
  const s = await page({ entries: [['chk', -500, 'Transfer out'], ['s1', 500, 'Transfer in']] });
  assert.match(named('make-0').textContent, /Mark this transfer/);
  await press(named('make-0'));
  assert.match(document.querySelector('dialog[open]').textContent, /Mark 1 transfer\?.*You can take this back with Unmark, under Marked transfers\./);
  await confirm();
  await press(named('unmark-0'));
  await confirm();
  assert.deepEqual(live(await s.data()).map(r => r.type), ['entry', 'entry']);
  assert.match(s.text(), /Said not to be a transfer \(1\)/);
});

test('the accept button says how many it marks', async () => {
  const s = await page({ entries: [['chk', -500, 'Transfer out'], ['s1', 500, 'Transfer in']] });
  assert.equal(named('acceptLikely').textContent, 'Mark 1 likely transfer');
  assert.doesNotMatch(s.text(), /to a file first/);
});

test('Add all as new leaves the row that is the side added by hand', async () => {
  const s = await page({ entries: [['chk', -500, 'Transfer out'], ['s1', 700, 'Gift']] });
  await press(named('away-l-0'));
  const pick = named('otherAccountId');
  pick.value = s.ids.s1;
  pick.fire('change');
  await settle();
  await confirm();
  s.env.location.hash = '#import';
  s.env.onhashchange();
  await settle();
  type(named('institution'), 'Invented Bank');
  const give = async text => {
    const bytes = new TextEncoder().encode(text);
    const box = named('bankFile');
    box.files = [{ name: 'invented.csv', size: bytes.length, arrayBuffer: async () => bytes.buffer }];
    box.fire('change');
    await settle();
  };
  const account = named('accountId');
  account.value = s.ids.s1;
  account.fire('change');
  await settle();
  await give('Date,Description,Amount\n02/01/2026,Deposit,5.00\n02/02/2026,Present,7.00\n02/13/2026,Invented Cafe,-4.50\n');
  const view = () => s.root.textContent;
  assert.match(view(), /side of a transfer that was added by hand/);
  await press(buttonNamed(s.root, 'Add all as new'));
  const rows = s.root.querySelectorAll('.import-row');
  const chosen = name => rows.find(li => li.textContent.includes(name)).querySelectorAll('input[type=radio]')
    .find(r => r.checked)?.value;
  assert.equal(chosen('Present'), 'add');
  assert.equal(chosen('Deposit'), undefined);
  assert.ok(!buttonNamed(s.root, 'Add all as new'));
});

test('selecting several unmatched withdrawals releases just those entries', async () => {
  const s = await page({ entries: [
    ['chk', -510, 'Bank Funds Transfer DB'], ['chk', -560, 'Transfer out'],
    ['chk', -300, 'Cash App Transfer to Example Bookshop'],
  ] });
  assert.match(s.text(), /2 unmatched/);
  const boxes = s.root.querySelectorAll('.match-card input[type=checkbox]');
  assert.equal(boxes.length, 2);
  for (const box of boxes) {
    box.checked = true;
    box.fire('change');
  }
  await press(buttonNamed(s.root, 'Not transfers this time (2)'));
  assert.match(s.text(), /Said not to be a transfer \(2\)/);
  assert.equal(live(await s.data()).length, 3);
});
