// "Show me" for suggestions, and the red flag for typed text that matches no category. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, press as key, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const t = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString();

// `past` diners already in "Dining out", and `open` more payees with no category, all of the bank's "Restaurants".
function seeded(past, open) {
  let n = 0;
  const entry = (payee, categoryId) => {
    n += 1;
    return S.makeEntry({ accountId: 'a1', date: '2026-02-01', amountCents: -1000 - n, payee, bankCategory: 'Restaurants',
      ...(categoryId && { splits: [{ categoryId, amountCents: -1000 - n, memo: '' }] }) }, t(n), `e${n}`);
  };
  return {
    ...S.createRegister({ fileId: 'file-1' }),
    accounts: [S.makeAccount({ name: 'Example Checking', type: 'checking', openingBalanceCents: 100000,
      openingDate: '2025-01-01' }, t(1), 'a1')],
    categories: [S.makeCategory({ name: 'Dining out' }, t(1), 'dine'),
      S.makeCategory({ name: 'Restaurants' }, t(1), 'rest')],
    entries: [...past.map(p => entry(p, 'dine')), ...open.map(p => entry(p))],
  };
}

const storage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k) };
};

async function page(register, hash, kept) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(register)).ok);
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.sessionStorage = kept?.[0] ?? storage();
  globalThis.localStorage = kept?.[1] ?? storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const category = async payee => (await data()).entries.find(r => r.payee === payee).splits?.[0]?.categoryId ?? '';
  const go = async next => {
    env.location.hash = next;
    env.onhashchange();
    await settle();
  };
  return { root, data, category, go };
}

const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const named = name => document.querySelector(`[name=${name}]`);
const box = () => document.querySelector('dialog[open]');
const card = (s, words) => s.root.querySelectorAll('.budget-row').find(li => li.textContent.includes(words));
const tick = async (node, on = true) => {
  node.checked = on;
  node.fire('change');
  await settle();
};
const confirm = async () => {
  box().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const PAST = ['Diner Ant', 'Diner Bee', 'Diner Cat'];
const warning = s => s.root.querySelector('.setup-body').querySelectorAll('.problem').map(p => p.textContent).join(' ');
const flagOf = node => node.querySelector('.category-flag');
const rows = s => s.root.querySelector('.setup-body').querySelectorAll('.budget-row');
// Opens a card's category box and types in it.
const typeOn = async (s, payee, text) => {
  const open = card(s, payee).querySelector('.category-open');
  const name = open?.getAttribute('name') ?? card(s, payee).querySelector('input[role=combobox]').getAttribute('name');
  if (open) await press(open);
  type(named(name), text);
  await settle();
};
const payeeStep = async (open = ['New One', 'New Two']) => {
  const s = await page(seeded(PAST, open), '#setup');
  await press(named('step-payees'));
  return s;
};

test('the batch button says Show me, and each payee shows its total and its entries before Apply', async () => {
  const s = await payeeStep();
  await press(buttonNamed(s.root, 'Dining out: 2 payees · Show me'));
  const items = box().querySelectorAll('.suggested-item');
  assert.equal(items.length, 2);
  const one = items.find(i => i.textContent.includes('New One'));
  assert.match(one.textContent, /New One \(1 entry, -\$10\.0\d\)/);
  const details = one.querySelector('details');
  assert.match(details.querySelector('summary').textContent, /Show 1 entry/);
  assert.match(details.textContent, /2026-02-01 -\$10\.0\d New One · Example Checking/);
  assert.equal(await s.category('New One'), '');
});

test('typed text that matches nothing is flagged on the card, in plain words, and goes when it matches', async () => {
  const s = await payeeStep();
  await typeOn(s, 'New One', 'din');
  assert.match(flagOf(card(s, 'New One')).textContent, /“din” doesn’t match any of your categories, so it won’t be saved\./);
  assert.equal(flagOf(card(s, 'New Two')), null);
  assert.match(warning(s), /1 payee has a typed category that doesn’t match any of your categories, so it won’t be saved\./);
  await typeOn(s, 'New Two', 'zzz');
  assert.match(warning(s), /2 payees have a typed category that doesn’t match any of your categories, so they won’t be saved\./);
  await typeOn(s, 'New One', 'Dining out');
  assert.equal(flagOf(card(s, 'New One')), null);
  await typeOn(s, 'New One', '');
  assert.equal(flagOf(card(s, 'New One')), null);
});

test('the flag chooses a category, clears the box, or creates the category', async () => {
  const s = await payeeStep(['New One', 'New Two', 'New Three']);
  for (const payee of ['New One', 'New Two', 'New Three']) await typeOn(s, payee, 'Snacks');
  const pick = flagOf(card(s, 'New One')).querySelector('select');
  pick.value = 'rest';
  pick.fire('change');
  await settle();
  assert.equal(flagOf(card(s, 'New One')), null);
  assert.match(card(s, 'New One').textContent, /Category: Restaurants/);
  await press(buttonNamed(card(s, 'New Two'), 'Clear the box'));
  assert.equal(flagOf(card(s, 'New Two')), null);
  assert.match(card(s, 'New Two').textContent, /Category: choose/);
  await press(buttonNamed(card(s, 'New Three'), 'Create “Snacks”'));
  await confirm();
  assert.equal(flagOf(card(s, 'New Three')), null);
  assert.match(card(s, 'New Three').textContent, /Category: Snacks/);
  assert.equal(await s.category('New Three'), '');
});

test('the flag and the count are still there after a reload', async () => {
  const s = await payeeStep();
  await typeOn(s, 'New One', 'din');
  const kept = [globalThis.sessionStorage, globalThis.localStorage];
  const again = await page(await s.data(), '#setup', kept);
  assert.match(flagOf(card(again, 'New One')).textContent, /“din”/);
  assert.match(warning(again), /1 payee has a typed category/);
});

test('one new category also settles the other cards that typed its name, and says so', async () => {
  const s = await payeeStep();
  for (const payee of ['New One', 'New Two']) await typeOn(s, payee, 'snacks');
  await press(buttonNamed(card(s, 'New One'), 'Create “snacks”'));
  await confirm();
  assert.equal(flagOf(card(s, 'New Two')), null);
  assert.match(card(s, 'New Two').textContent, /Category: snacks/);
  assert.match(s.root.querySelector('.notice').textContent, /now match/);
});

test('“Transfer” is flagged with no offer to create it', async () => {
  const s = await payeeStep();
  await typeOn(s, 'New One', 'Transfer');
  assert.equal(buttonNamed(card(s, 'New One'), 'Create “Transfer”'), null);
  assert.ok(buttonNamed(card(s, 'New One'), 'Clear the box'));
});

test('Show me lists only the flagged payees, past “Show more” and the search, until Show all', async () => {
  const many = Array.from({ length: 34 }, (_, i) => `Shop ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}qx`);
  const s = await payeeStep(many);
  await press(named('more-payees'));
  const last = rows(s).at(-1).querySelector('h4').textContent;
  await typeOn(s, last, 'zzz');
  type(named('search'), 'nothing like it');
  await settle();
  assert.equal(rows(s).length, 0);
  await press(named('show-flagged'));
  assert.equal(rows(s).length, 1);
  assert.ok(rows(s)[0].textContent.includes(last));
  assert.equal(document.activeElement, flagOf(rows(s)[0]));
  assert.equal(named('search').value, '');
  await press(named('show-all'));
  assert.equal(rows(s).length, 30);
  assert.equal(named('show-all'), null);
});

// ---------------------------------------------------------------- choosing and opening inside the window

const top = () => document.querySelectorAll('dialog[open]').at(-1);
const itemOf = payee => box().querySelectorAll('.suggested-item').find(i => i.textContent.includes(payee));
const tickOf = payee => itemOf(payee).querySelector('[name=suggested]');
const summary = () => box().querySelector('.suggested-count').textContent;
const heading = () => box().querySelector('h2').textContent;
const pickIn = async (payee, text) => {
  const open = itemOf(payee).querySelector('.category-open');
  if (open) await press(open);
  type(itemOf(payee).querySelector('input[role=combobox]'), text);
  await settle();
};
const showMe = async open => {
  const s = await payeeStep(open);
  await press(buttonNamed(s.root, `Dining out: ${(open ?? ['', '']).length} payees · Show me`));
  return s;
};
const openEntryOf = async payee => {
  const details = itemOf(payee).querySelector('details');
  details.setAttribute('open', '');
  details.fire('toggle');
  await press(details.querySelector('.entry-open'));
};

test('another category can be chosen for one payee, and Apply writes both', async () => {
  const s = await showMe();
  await pickIn('New Two', 'Restaurants');
  assert.match(summary(), /1 entry of 1 payee will get “Dining out”/);
  assert.match(summary(), /1 entry of 1 payee will get “Restaurants”/);
  assert.equal(heading(), 'Set these categories?');
  await confirm();
  assert.equal(await s.category('New One'), 'dine');
  assert.equal(await s.category('New Two'), 'rest');
  assert.match(s.root.querySelector('.notice').textContent, /1 entry given “Dining out”/);
  assert.match(s.root.querySelector('.notice').textContent, /1 entry given “Restaurants”/);
});

test('choosing a different category ticks an unticked row; an unticked row is left alone', async () => {
  const s = await showMe();
  await tick(tickOf('New One'), false);
  await tick(tickOf('New Two'), false);
  await pickIn('New Two', 'Restaurants');
  assert.equal(tickOf('New Two').checked, true);
  assert.equal(heading(), 'Put these in Restaurants?');
  await confirm();
  assert.equal(await s.category('New One'), '');
  assert.equal(await s.category('New Two'), 'rest');
});

test('typed text that matches nothing is flagged and stops Apply until it is settled', async () => {
  const s = await showMe();
  await pickIn('New Two', 'zzz');
  assert.match(flagOf(itemOf('New Two')).textContent, /“zzz” doesn’t match/);
  assert.match(summary(), /1 ticked payee still needs a category/);
  await confirm();
  assert.match(box().querySelector('[role=alert]').textContent, /needs a category/);
  assert.equal(await s.category('New One'), '');
  await pickIn('New Two', '');
  await confirm();
  assert.equal(await s.category('New One'), '');
  await press(buttonNamed(itemOf('New Two'), 'Back to Dining out'));
  assert.equal(flagOf(itemOf('New Two')), null);
  await confirm();
  assert.equal(await s.category('New Two'), 'dine');
});

test('the New category path works from the window', async () => {
  const s = await showMe();
  await pickIn('New Two', 'Snacks');
  await press(buttonNamed(itemOf('New Two'), 'Create “Snacks”'));
  top().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
  assert.equal(flagOf(itemOf('New Two')), null);
  await confirm();
  const data = await s.data();
  assert.equal(await s.category('New Two'), data.categories.find(c => c.name === 'Snacks').id);
});

test('Enter in the row’s category box does not apply', async () => {
  const s = await showMe();
  await pickIn('New Two', 'Restaurants');
  key('Enter');
  await settle();
  assert.ok(box());
  assert.equal(await s.category('New One'), '');
});

test('an entry opens over the window, and ticks, expanded rows and choices are still there after an edit', async () => {
  const s = await showMe(['New One', 'New Two', 'New Three']);
  await pickIn('New Two', 'Restaurants');
  await tick(tickOf('New Three'), false);
  await openEntryOf('New One');
  assert.equal(document.querySelectorAll('dialog[open]').length, 2);
  assert.equal(buttonNamed(top(), 'Delete'), null);
  type(top().querySelector('[name=memo]'), 'lunch');
  top().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
  assert.equal(document.querySelectorAll('dialog[open]').length, 1);
  assert.equal((await s.data()).entries.find(r => r.payee === 'New One').memo, 'lunch');
  assert.ok(itemOf('New One').querySelector('details').hasAttribute('open'));
  assert.equal(tickOf('New Three').checked, false);
  assert.match(itemOf('New Two').textContent, /Restaurants/);
  await confirm();
  assert.equal(await s.category('New Two'), 'rest');
  assert.equal(await s.category('New Three'), '');
});

test('categorising an entry there takes its payee off the list, and the others keep their choices', async () => {
  const s = await showMe(['New One', 'New Two', 'New Three']);
  await pickIn('New Two', 'Restaurants');
  await openEntryOf('New One');
  type(top().querySelector('[name=category]'), 'Restaurants');
  top().querySelector('form').fire('submit');
  await settle(() => !document.querySelector('.busy'));
  await settle();
  assert.equal(await s.category('New One'), 'rest');
  assert.equal(itemOf('New One'), undefined);
  assert.equal(box().querySelectorAll('.suggested-item').length, 2);
  assert.equal(tickOf('New Three').checked, true);
  assert.match(itemOf('New Two').textContent, /Restaurants/);
  await confirm();
  assert.equal(await s.category('New Three'), 'dine');
});

test('closing the entry without saving changes nothing', async () => {
  const s = await showMe();
  await openEntryOf('New One');
  await press(buttonNamed(top(), 'Cancel'));
  assert.equal(document.querySelectorAll('dialog[open]').length, 1);
  assert.equal(await s.category('New One'), '');
});
