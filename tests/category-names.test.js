// "Parent: Child" typed as a category name means Child under the parent, and a parent is never repeated. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as C from '../app/js/categorymanage.js';
import { categoryLabels } from '../app/js/view.js';
import { payeeGroups } from '../app/js/setup.js';
import { resolveName } from '../app/js/forms.js';
import { searchCategories } from '../app/js/suggest.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

function register() {
  let data = S.createRegister({ fileId: 'f1' });
  const run = (command, input) => {
    const result = command(data, input, now());
    if (result.ok) data = result.data;
    return result;
  };
  const made = (command, input) => {
    const result = run(command, input);
    assert.ok(result.ok, `${result.code} ${result.message}`);
    return result.id;
  };
  const add = input => made(R.addCategory, input);
  // A record as an earlier version could leave it.
  const old = (id, fields) => { data = { ...data, categories: [...data.categories, S.makeCategory(fields, now(), id)] }; };
  const label = id => categoryLabels(data).get(id);
  const held = id => data.categories.find(c => c.id === id);
  return { run, made, add, old, label, held, get data() { return data; } };
}
const house = () => {
  const r = register();
  const home = r.add({ name: 'House Things' });
  return { r, home };
};

test('"Parent: Child" with no parent chosen, or with that parent chosen, makes Child under it', () => {
  for (const name of ['House Things: Water', 'house things:water', '  HOUSE  THINGS : Water ',
    'House Things: House Things: Water']) {
    for (const chosen of [false, true]) {
      const { r, home } = house();
      const id = r.add({ name, kind: 'expense', ...(chosen && { parentId: home }) });
      assert.equal(r.held(id).parentId, home, `${name} ${chosen}`);
      assert.equal(r.held(id).name.toLowerCase(), 'water', name);
      assert.equal(r.data.categories.length, 2);
    }
  }
});

test('a parent’s name before the child is stripped when that parent is chosen, and nesting is followed', () => {
  const { r, home } = house();
  const pipes = r.add({ name: 'Pipes', parentId: home });
  const one = r.add({ name: 'Pipes: Valves', parentId: pipes });
  assert.equal(r.label(one), 'House Things: Pipes: Valves');
  const two = r.add({ name: 'House Things: Pipes: Taps' });
  assert.equal(r.label(two), 'House Things: Pipes: Taps');
  // The only category of that name, without its parents.
  const three = r.add({ name: 'Pipes: Drains' });
  assert.equal(r.label(three), 'House Things: Pipes: Drains');
  const four = r.add({ name: 'House Things: Pipes: Seals', parentId: home });
  assert.equal(r.label(four), 'House Things: Pipes: Seals');
});

test('a parent with a colon in its name is found; a colon that names no parent stays as typed', () => {
  const r = register();
  r.old('odd', { name: 'Area: North' });
  const id = r.add({ name: 'Area: North: Rent' });
  assert.equal(r.held(id).parentId, 'odd');
  assert.equal(r.held(id).name, 'Rent');
  const loose = r.add({ name: 'Note: loose ends' });
  assert.equal(r.held(loose).name, 'Note: loose ends');
  assert.equal(r.held(loose).parentId, undefined);
});

test('the parent found gives the kind, and a chosen parent is never changed', () => {
  const r = register();
  const pay = r.add({ name: 'Wages', kind: 'income' });
  const other = r.add({ name: 'Other' });
  const id = r.add({ name: 'Wages: Bonus', kind: 'expense' });
  assert.equal(r.held(id).kind, 'income');
  assert.equal(r.held(id).parentId, pay);
  const kept = r.add({ name: 'Wages: Bonus', parentId: other });
  assert.equal(r.held(kept).name, 'Wages: Bonus');
  assert.equal(r.held(kept).parentId, other);
});

test('an existing one is named, not made twice, even one stored with the parent in its name', () => {
  const { r, home } = house();
  const water = r.add({ name: 'Water', parentId: home });
  r.old('bad', { name: 'House Things: Power', parentId: home });
  r.old('flat', { name: 'House Things: Sewer' });
  for (const [input, id] of [
    [{ name: 'house things: water' }, water], [{ name: 'House Things: Water', parentId: home }, water],
    [{ name: 'Power', parentId: home }, 'bad'], [{ name: 'House Things: Power' }, 'bad'],
    [{ name: 'House Things: Sewer' }, 'flat'],
  ]) {
    const result = r.run(R.addCategory, input);
    assert.equal(result.code, 'duplicate-name', JSON.stringify(input));
    assert.equal(result.targetId, id, JSON.stringify(input));
  }
});

test('a name that only repeats its parent, and "Parent: Transfer", are refused', () => {
  const { r, home } = house();
  for (const input of [{ name: 'House Things', parentId: home }, { name: 'House Things: House Things' },
    { name: 'House Things: ', parentId: home }]) {
    assert.equal(r.run(R.addCategory, input).ok, false, JSON.stringify(input));
  }
  assert.equal(r.run(R.addCategory, { name: 'House Things: Transfer' }).code, 'reserved-name');
  assert.equal(r.data.categories.length, 1);
});

test('renaming strips the parent, or moves a top-level one under it', () => {
  const { r, home } = house();
  const child = r.add({ name: 'Gas', parentId: home });
  r.made(R.editCategory, { id: child, name: 'House Things: Heating' });
  assert.equal(r.held(child).name, 'Heating');
  assert.equal(r.held(child).parentId, home);
  const loose = r.add({ name: 'Loose' });
  r.made(C.changeCategory, { id: loose, name: 'house things: Lights' });
  assert.equal(r.label(loose), 'House Things: Lights');
  const clash = r.add({ name: 'Spare' });
  assert.equal(r.run(C.changeCategory, { id: clash, name: 'House Things: Heating' }).code, 'duplicate-name');
  const wages = r.add({ name: 'Wages', kind: 'income' });
  assert.equal(r.run(R.editCategory, { id: wages, name: 'House Things: Wages' }).ok, false);
  assert.equal(r.run(R.editCategory, { id: child, name: 'House Things' }).ok, false);
});

test('a parent cannot be renamed so that a subcategory repeats it', () => {
  const { r, home } = house();
  r.add({ name: 'Auto: Parts', parentId: home });
  const result = r.run(R.editCategory, { id: home, name: 'Auto' });
  assert.equal(result.ok, false);
  assert.match(result.message, /Auto: Parts/);
});

test('one already repeating its parent is repaired by renaming, and can still be archived', () => {
  const { r, home } = house();
  r.old('bad', { name: 'House Things: Power', parentId: home });
  r.made(C.changeCategory, { id: 'bad', archived: true });
  assert.equal(r.held('bad').name, 'House Things: Power');
  r.made(C.changeCategory, { id: 'bad', archived: false, name: 'Power' });
  assert.equal(r.label('bad'), 'House Things: Power');
});

test('moving under the parent a name starts with strips it, also when a parent is deleted', () => {
  const { r, home } = house();
  r.old('flat', { name: 'House Things: Sewer' });
  r.made(C.moveCategory, { id: 'flat', parentId: home });
  assert.equal(r.held('flat').name, 'Sewer');
  r.old('flat2', { name: 'House Things: Sewer' });
  assert.equal(r.run(C.moveCategory, { id: 'flat2', parentId: home }).code, 'duplicate-name');
  const doomed = r.add({ name: 'Doomed' });
  r.old('flat3', { name: 'House Things: Roof', parentId: doomed });
  r.made(C.deleteCategory, { id: doomed, childrenTo: home });
  assert.equal(r.held('flat3').name, 'Roof');
  const sub = r.add({ name: 'Attic' });
  r.made(C.changeCategory, { id: sub, name: 'House Things: Loft', parentId: home });
  assert.equal(r.label(sub), 'House Things: Loft');
});

test('text with other spacing round the colon names the category, and a bank category finds it', () => {
  const { r, home } = house();
  const water = r.add({ name: 'Water', parentId: home });
  assert.equal(resolveName(searchCategories(r.data, ''), 'house things:water'), water);
  const account = r.made(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' });
  r.made(R.addEntry, { accountId: account, date: '2026-01-02', amountCents: -100, payee: 'Invented Utility' });
  const data = { ...r.data, entries: r.data.entries.map(e => ({ ...e, bankCategory: 'HOUSE THINGS:Water' })) };
  assert.equal(payeeGroups(data).groups[0].bankCategory.categoryId, water);
});

// ---------------------------------------------------------------- the windows

async function page(hash = '') {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  await ok(R.addAccount, { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' });
  const home = (await ok(R.addCategory, { name: 'House Things' })).id;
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
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const categories = async () => (await store.load()).data.categories;
  return { root, ok, home, categories };
}
const named = title => document.querySelectorAll('dialog').find(d => d.querySelector('h2').textContent === title);
const pickNew = async (box, text) => {
  type(box, text);
  click(box.parentElement.querySelectorAll('li').find(li => li.textContent === 'New…'));
  await settle(() => named('New category'));
  return named('New category');
};
const confirm = async () => {
  click(buttonNamed(named('New category'), 'Add category'));
  await settle(() => !named('New category'));
  await settle();
};
const entryBox = async s => {
  click(s.root.querySelector('.new-entry'));
  await settle(() => named('New entry'));
  return named('New entry');
};

test('"New…" shows where "Parent: Child" will go, from the entry box and a split', async () => {
  const s = await page();
  const entry = await entryBox(s);
  const box = entry.querySelector('[name=category]');
  const window = await pickNew(box, 'House Things: Water');
  assert.equal(window.querySelector('[name=name]').value, 'Water');
  assert.equal(window.querySelector('[name=parentId]').value, s.home);
  await confirm();
  assert.equal(box.value, 'House Things: Water');
  click(buttonNamed(entry, 'Split'));
  const split = entry.querySelectorAll('input[role=combobox]').filter(one => one.getAttribute('name') !== 'payee').at(-1);
  await pickNew(split, 'house things:Power');
  await confirm();
  assert.equal(split.value, 'House Things: Power');
  assert.equal((await s.categories()).length, 3);
});

test('"New…" for one that is there selects it and makes nothing', async () => {
  const s = await page();
  await s.ok(R.addCategory, { name: 'Water', parentId: s.home });
  const box = (await entryBox(s)).querySelector('[name=category]');
  await pickNew(box, 'House Things: Water');
  await confirm();
  assert.equal(box.value, 'House Things: Water');
  assert.equal((await s.categories()).length, 2);
});

test('"New…" for an archived one says so and makes nothing', async () => {
  const s = await page();
  const water = (await s.ok(R.addCategory, { name: 'Water', parentId: s.home })).id;
  await s.ok(R.editCategory, { id: water, archived: true });
  const window = await pickNew((await entryBox(s)).querySelector('[name=category]'), 'House Things: Water');
  click(buttonNamed(window, 'Add category'));
  await settle(() => window.querySelector('.problem').textContent);
  assert.match(window.querySelector('.problem').textContent, /archived/);
  assert.equal((await s.categories()).length, 2);
});

test('a move cannot make a category called "Transfer"', () => {
  const { r, home } = house();
  r.old('flat', { name: 'House Things: Transfer' });
  assert.equal(r.run(C.moveCategory, { id: 'flat', parentId: home }).code, 'reserved-name');
  const doomed = r.add({ name: 'Doomed' });
  r.old('under', { name: 'House Things: Transfer', parentId: doomed });
  assert.equal(r.run(C.deleteCategory, { id: doomed, childrenTo: home }).code, 'reserved-name');
  r.old('legacy', { name: 'Transfer' });
  r.made(C.moveCategory, { id: 'legacy', parentId: r.add({ name: 'Elsewhere' }) });
});
