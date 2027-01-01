// "Transfer to…": entries made into transfers with another account, without counting money twice. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

import { setMark } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { addTransfer } from '../app/js/register.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { moveToAccount, planMove } from '../app/js/transferto.js';
import { accountList } from '../app/js/view.js';

const t = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString();
const NOW = new Date(Date.UTC(2026, 5, 1));
const account = (id, name, type) => S.makeAccount({ name, type, openingBalanceCents: 100000, openingDate: '2025-01-01' },
  t(1), id);
let n = 0;
const entry = (id, accountId, date, amountCents, more = {}) => S.makeEntry({ accountId, date, amountCents,
  payee: accountId === 'chk' ? 'ATM Withdrawal' : 'From the bank', ...more }, t(n += 1), id);
const reconciled = record => setMark(record, S.manifest.collections.entries, 'status', 'reconciled', new Date(t(500)));
const register = (...entries) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('chk', 'Checking', 'checking'), account('cash', 'Cash', 'cash'), account('sav', 'Savings', 'savings')],
  categories: [S.makeCategory({ name: 'Spending money' }, t(1), 'spend')],
  entries,
});
const ok = result => {
  assert.equal(result.ok, true, result.message);
  return result;
};
const live = data => data.entries.filter(r => !r.deletedAt);
const balance = data => Object.fromEntries(accountList(data).map(a => [a.id, a.balanceCents]));
const how = plan => plan.items.map(one => [one.id, one.how]);
const plan = (data, ids, more = {}) => ok(planMove(data, { ids, otherAccountId: 'cash', ...more }));
const move = (data, ids, more = {}) => ok(moveToAccount(data, { ids, otherAccountId: 'cash', ...more }, NOW));

test('with nothing on the other side, the other side is added, and it is no spending', () => {
  const data = register(entry('a', 'chk', '2026-02-01', -4000), entry('b', 'chk', '2026-03-01', -6000));
  assert.deepEqual(how(plan(data, ['a', 'b'])), [['a', 'add'], ['b', 'add']]);
  const done = move(data, ['a', 'b']);
  assert.deepEqual(live(done.data).map(r => [r.type, r.fromAccountId, r.toAccountId]),
    [['transfer', 'chk', 'cash'], ['transfer', 'chk', 'cash']]);
  assert.deepEqual(balance(done.data), { chk: 90000, cash: 110000, sav: 100000 });
  assert.equal(live(done.data).some(r => r.splits?.length), false);
});

test('an entry already in the other account is linked, never doubled', () => {
  const data = register(entry('a', 'chk', '2026-02-01', -4000), entry('c', 'cash', '2026-02-03', 4000));
  assert.deepEqual(plan(data, ['a']).items.map(one => [one.id, one.how, one.targetId]), [['a', 'link', 'c']]);
  const done = move(data, ['a']);
  assert.equal(live(done.data).length, 1);
  assert.deepEqual(balance(done.data), balance(data));
});

test('money in is a transfer from the other account', () => {
  const data = register(entry('a', 'chk', '2026-02-01', 4000));
  const done = move(data, ['a']);
  assert.deepEqual([live(done.data)[0].fromAccountId, live(done.data)[0].toAccountId], ['cash', 'chk']);
});

test('one entry there takes one of two; the other gets its own side', () => {
  const data = register(entry('a', 'chk', '2026-02-01', -4000), entry('b', 'chk', '2026-02-02', -4000),
    entry('c', 'cash', '2026-02-02', 4000));
  assert.deepEqual(how(plan(data, ['a', 'b'])), [['a', 'add'], ['b', 'link']]);
  assert.equal(balance(move(data, ['a', 'b']).data).cash, 108000);
});

test('a reconciled entry is left alone, on either side', () => {
  const data = register(reconciled(entry('a', 'chk', '2026-02-01', -4000)),
    entry('b', 'chk', '2026-04-01', -5000), reconciled(entry('c', 'cash', '2026-04-01', 5000)));
  assert.deepEqual(how(plan(data, ['a', 'b'])), [['a', 'skip'], ['b', 'skip']]);
  assert.match(plan(data, ['a', 'b']).items[1].why, /reconciled/);
  assert.equal(moveToAccount(data, { ids: ['a', 'b'], otherAccountId: 'cash' }, NOW).ok, false);
});

test('an amount too far off to link is not doubled', () => {
  const data = register(entry('a', 'chk', '2026-02-01', -4000), entry('c', 'cash', '2026-02-09', 4000));
  assert.deepEqual(how(plan(data, ['a'])), [['a', 'skip']]);
});

test('a transfer typed by hand is not recorded a second time', () => {
  const typed = ok(addTransfer(register(), { fromAccountId: 'chk', toAccountId: 'cash', amountCents: 4000,
    date: '2026-02-01' }, NOW)).data;
  const data = { ...typed, entries: [...typed.entries, entry('a', 'chk', '2026-02-02', -4000)] };
  const found = plan(data, ['a']);
  assert.deepEqual(how(found), [['a', 'skip']]);
  assert.match(found.items[0].why, /already/);
});

test('a second withdrawal of the same amount is its own transfer', () => {
  const first = move(register(entry('a', 'chk', '2026-02-01', -4000)), ['a']).data;
  const data = { ...first, entries: [...first.entries, entry('b', 'chk', '2026-02-03', -4000)] };
  assert.deepEqual(how(plan(data, ['b'])), [['b', 'add']]);
});

test('the entry that is the added side of a transfer is joined to it', () => {
  // Marked from the cash register first: that added the checking side.
  const fromCash = ok(moveToAccount(register(entry('c', 'cash', '2026-02-01', 4000, { payee: 'ATM' })),
    { ids: ['c'], otherAccountId: 'chk' }, NOW)).data;
  const data = { ...fromCash, entries: [...fromCash.entries, entry('a', 'chk', '2026-02-02', -4000)] };
  assert.deepEqual(how(plan(data, ['a'])), [['a', 'join']]);
  const done = move(data, ['a']);
  assert.equal(live(done.data).length, 1);
  assert.equal(balance(done.data).chk, 96000);
  // One Undo, with the transfer as saved.
  const line = changeLines(done.data, data).find(l => l.collection === 'entries');
  const back = ok(undoLine(done.data, data, line)).data;
  assert.deepEqual(changeLines(back, data).filter(l => l.collection === 'entries'), []);
  assert.deepEqual(balance(back), balance(data));
});

test('entries already in that account, or already transfers, are left', () => {
  const data = register(entry('c', 'cash', '2026-02-01', -4000));
  assert.deepEqual(how(plan(data, ['c'])), [['c', 'skip']]);
  assert.equal(planMove(data, { ids: ['c'], otherAccountId: 'nope' }).ok, false);
});

test('one Undo takes back links and added sides together', () => {
  const saved = register(entry('a', 'chk', '2026-02-01', -4000), entry('b', 'chk', '2026-03-01', -6000),
    entry('d', 'chk', '2026-04-01', -7000), entry('c', 'cash', '2026-02-01', 4000));
  const done = move(saved, ['a', 'b', 'd']).data;
  const line = changeLines(done, saved).find(l => l.collection === 'entries');
  const back = ok(undoLine(done, saved, line)).data;
  assert.deepEqual(changeLines(back, saved).filter(l => l.collection === 'entries'), []);
  assert.deepEqual(balance(back), balance(saved));
});

test('a changed plan is refused', () => {
  const data = register(entry('a', 'chk', '2026-02-01', -4000));
  const { stamp } = plan(data, ['a']);
  const later = { ...data, entries: [...data.entries, entry('c', 'cash', '2026-02-01', 4000)] };
  assert.equal(moveToAccount(later, { ids: ['a'], otherAccountId: 'cash', expect: stamp }, NOW).code, 'changed');
});

test('a later bank import offers Match for the added side, within five days; further off it adds a second', () => {
  const data = move(register(entry('a', 'chk', '2026-02-01', -4000)), ['a']).data;
  const row = date => ({ date, cents: 4000, payee: 'CASH DEPOSIT', fitid: 'x1' });
  const near = ok(planImport(data, 'cash', [row('2026-02-04')])).items[0];
  assert.equal(near.class, 'maybe');
  assert.deepEqual([near.choices, near.default], [['match', 'add'], null]);
  const far = ok(planImport(data, 'cash', [row('2026-02-09')])).items[0];
  assert.equal(far.class, 'new');
  const matched = ok(applyImport(data, planImport(data, 'cash', [row('2026-02-04')]), { 0: 'match' }, NOW)).data;
  assert.equal(balance(matched).cash, 104000);
});

test('a link that another entry could also claim says so', () => {
  const data = register(entry('a', 'chk', '2026-02-01', -4000), entry('s', 'sav', '2026-02-01', -4000),
    entry('c', 'cash', '2026-02-01', 4000));
  assert.deepEqual(plan(data, ['a']).items.map(one => [one.how, one.unsure]), [['link', true]]);
  const alone = register(entry('a', 'chk', '2026-02-01', -4000), entry('c', 'cash', '2026-02-01', 4000));
  assert.equal(plan(alone, ['a']).items[0].unsure, undefined);
});

// ---------------------------------------------------------------- the screens

async function page(data) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now: () => new Date(Date.UTC(2026, 5, 1)) });
  assert.ok((await store.create(data)).ok);
  install();
  globalThis.location = { hash: '#setup', pathname: '/t/', search: '' };
  const storage = () => {
    const memory = new Map();
    return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)),
      removeItem: k => memory.delete(k) };
  };
  globalThis.sessionStorage = storage();
  globalThis.localStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const s = { root, data: async () => (await store.load()).data };
  await press(document.querySelector('[name=step-payees]'));
  return s;
}
const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const top = () => document.querySelectorAll('dialog[open]').at(-1);
const submit = async () => {
  top().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const choose = async id => {
  const pick = top().querySelector('[name=otherAccountId]');
  pick.value = id;
  pick.fire('change');
  await settle();
};

test('ordinary purchases have no transfer action on the card', async () => {
  const s = await page(register(entry('a', 'chk', '2026-02-01', -4000, { payee: 'Example Pharmacy' })));
  assert.equal(s.root.querySelector('[name=group-transfer]'), null);
});

test('a card says Transfer to…, shows what would happen, and writes only when confirmed', async () => {
  const s = await page(register(entry('a', 'chk', '2026-02-01', -4000, { payee: 'ATM Withdrawal transfer' }), entry('b', 'chk', '2026-03-01', -6000, { payee: 'ATM Withdrawal transfer' }),
    entry('c', 'cash', '2026-02-01', 4000, { payee: 'Pocket money' })));
  const card = () => s.root.querySelectorAll('.budget-row').find(li => li.textContent.includes('ATM Withdrawal'));
  assert.match(s.root.textContent, /Set category… saves/);
  await press(buttonNamed(card(), 'Transfer to…'));
  await choose('cash');
  assert.match(top().textContent, /Mark 2 transfers\?/);
  assert.match(top().textContent, /To: 2026-02-01 \$40\.00 Pocket money · Cash/);
  assert.match(top().textContent, /A new matching entry is made in Cash/);
  assert.equal(live(await s.data()).length, 3);
  await submit();
  assert.deepEqual(live(await s.data()).map(r => r.type), ['transfer', 'transfer']);
  assert.match(s.root.textContent, /2 transfers with Cash marked\. 1 matching entry made in Cash\./);
});

test('money in says Transfer from…, and a new cash account can be made on the spot', async () => {
  const s = await page(register(entry('a', 'chk', '2026-02-01', 4000, { payee: 'Till transfer' })));
  const card = () => s.root.querySelectorAll('.budget-row').find(li => li.textContent.includes('Till'));
  await press(buttonNamed(card(), 'Transfer from…'));
  await press(document.querySelector('[name=new-account]'));
  assert.equal(top().querySelector('[name=type]').value, 'cash');
  type(top().querySelector('[name=name]'), 'Jar');
  await submit();
  assert.equal(globalThis.location.hash, '#setup');
  const jar = (await s.data()).accounts.find(a => a.name === 'Jar');
  assert.equal(jar.openingDate, '2026-01-31');
  assert.equal(top().querySelector('[name=otherAccountId]').value, jar.id);
  await submit();
  assert.deepEqual(live(await s.data()).map(r => [r.fromAccountId, r.toAccountId]), [[jar.id, 'chk']]);
});

test('ticked entries have Transfer… too', async () => {
  const s = await page(register(entry('a', 'chk', '2026-02-01', -4000)));
  const tick = s.root.querySelector('[data-pick=group]');
  tick.checked = true;
  tick.fire('change');
  await press(s.root.querySelector('[name=bulk-transfer]'));
  await choose('cash');
  await submit();
  assert.equal(live(await s.data())[0].type, 'transfer');
});

test('adding to a card that has no imports still warns about a later one; cash does not', async () => {
  const base = register(entry('a', 'chk', '2026-02-01', -4000, { payee: 'Cash transfer' }));
  const s = await page({ ...base, accounts: [...base.accounts, account('card', 'Card', 'credit')] });
  await press(s.root.querySelector('[name=group-transfer]'));
  await choose('card');
  assert.match(top().textContent, /If you import Card later/);
  await choose('cash');
  assert.doesNotMatch(top().textContent, /count the money twice/);
});
