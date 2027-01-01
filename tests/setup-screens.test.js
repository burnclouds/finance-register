// The guided budget setup screens, with the small DOM stub. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { dominantMonth, lineAmount, offered } from '../app/js/setupguide.js';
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

async function page({ kept = new Map(), backend = memoryBackend(), seed = 'year', hash = '#setup', prepare } = {}) {
  const store = openStore({ manifest: S.manifest, backend, now });
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const ids = {};
  if (seed) {
    assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
    for (const [key, name, type] of [['checking', 'Example Checking', 'checking'], ['savings', 'Example Savings', 'savings']]) {
      ids[key] = (await ok(R.addAccount, { name, type, openingBalanceCents: 1000000, openingDate: '2025-01-01' })).id;
    }
  }
  if (seed === 'year') {
    ids.food = (await ok(R.addCategory, { name: 'Groceries', kind: 'expense' })).id;
    const add = (date, amountCents, payee, more = {}) => ok(R.addEntry,
      { accountId: ids.checking, date, amountCents, payee, ...more });
    for (let m = 1; m <= 10; m += 1) {
      const mm = String(m).padStart(2, '0');
      await add(`2026-${mm}-03`, -1599, 'Invented Stream');
      await add(`2026-${mm}-10`, -4000, 'Invented Grocer', { splits: [{ categoryId: ids.food, amountCents: -4000 }] });
    }
    await add('2026-02-15', -50000, 'Transfer out');
    await ok(R.addEntry, { accountId: ids.savings, date: '2026-02-16', amountCents: 50000, payee: 'Transfer in' });
  }
  await prepare?.({ ok, ids });
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage(new Map());
  globalThis.sessionStorage = storage(kept);
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  const disk = fakeFile('invented.json');
  env.showOpenFilePicker = async () => [disk.handle];
  env.showSaveFilePicker = async () => disk.handle;
  const app = startApp({ root, store, env, folder: '/t/', save: () => {} });
  await app.started;
  await settle();
  const data = async () => (await store.load()).data;
  const go = async next => {
    env.location.hash = next;
    env.onhashchange();
    await settle();
  };
  return { root, store, data, env, go, ids, kept, ok, backend, disk, app };
}

const named = name => document.querySelector(`[name=${name}]`);
const press = async node => {
  click(node);
  await settle(() => !document.querySelector('.busy'));
  await settle();
};
const action = (s, name) => s.root.querySelector(`[data-action=${name}]`);
const step = (s, key) => press(named(`step-${key}`));
const tick = async (box, on) => {
  box.checked = on;
  box.fire('change');
  await settle();
};
const answer = async label => press(buttonNamed(document.querySelector('dialog[open]'), label));
const confirm = async () => {
  const box = document.querySelector('dialog[open]');
  box.querySelector('form').fire('submit');
  await settle(() => !document.querySelector('dialog[open]') && !document.querySelector('.busy'));
  await settle();
};
const text = s => s.root.querySelector('.setup').textContent;
const cardFor = (s, words) => s.root.querySelector('.setup-body').querySelectorAll('.budget-row')
  .find(li => li.textContent.includes(words));
const live = (data, name) => (data[name] ?? []).filter(r => !r.deletedAt);

test('the year with data is offered, and each account says what it covers', async () => {
  const s = await page();
  assert.equal(named('sourceYear').value, '2026');
  assert.match(text(s), /builds the 2027 budget from 2026/);
  assert.match(text(s), /21 entries in 2026, 2026-01-03 to 2026-10-10/);
});

test('entry points: the budget screen with and without a budget, and an empty register', async () => {
  const s = await page({ hash: '#budget' });
  const lead = s.root.querySelector('.setup-lead');
  assert.equal(lead.hidden, false);
  await press(lead.querySelector('button'));
  assert.equal(s.env.location.hash, '#setup');
  await s.go('#budget');
  assert.ok(buttonNamed(lead, 'Continue budget setup'));
  const empty = await page({ seed: 'accounts', hash: '' });
  const button = empty.root.querySelector('.setup-empty');
  assert.equal(button.hidden, false);
  await press(button);
  assert.match(text(empty), /no entries yet/);
  assert.equal(cardFor(empty, 'Example Savings').textContent, 'Example SavingsSavingsImport a file');
  assert.equal(named('step-budget').disabled, true);
  assert.match(text(empty), /Choose the year.*Import its files/s);
});

test('the import is linked, the way back is offered, and the step survives a reload', async () => {
  const s = await page();
  await press(s.root.querySelectorAll('button').find(b => b.getAttribute('aria-label') === 'Import a file into Example Savings'));
  assert.equal(s.env.location.hash, '#import');
  assert.equal(named('accountId').value, s.ids.savings);
  const bar = s.root.querySelector('.setup-bar');
  assert.equal(bar.hidden, false);
  await s.go('#setup');
  assert.equal(bar.hidden, true);
  await step(s, 'repeating');
  const again = await page({ kept: s.kept, backend: s.backend, seed: false });
  assert.match(text(again), /4\. Repeating payments/);
  await again.go('#a/' + s.ids.checking);
  await press(buttonNamed(again.root.querySelector('.setup-bar'), 'Close the guide'));
  assert.equal(again.root.querySelector('.setup-bar').hidden, true);
});

test('pairs are made only when pressed, after saying what is left behind', async () => {
  const s = await page();
  await step(s, 'transfers');
  assert.match(text(s), /1 likely transfer\. No transfers to check\. 0 unmatched transfers/);
  assert.match(text(s), /You can take this back with Unmark, under Marked transfers/);
  await press(action(s, 'pair'));
  assert.match(document.querySelector('dialog[open]').textContent, /Payee "Transfer in"/);
  await confirm();
  assert.match(text(s), /1 transfer marked/);
  assert.equal(live(await s.data(), 'entries').filter(r => r.type === 'transfer').length, 1);
});

test('with a Quick Save file, Undo is said to be there', async () => {
  const s = await page();
  await s.app.saving.saveAs();
  await step(s, 'transfers');
  assert.match(text(s), /To take it back, open Unsaved changes/);
});

test('categories are staged over hundreds of payees and written once', async () => {
  const s = await page({
    prepare: async ({ ok, ids }) => {
      for (let i = 0; i < 320; i += 1) {
        const name = `Invented Shop ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}qx`;
        await ok(R.addEntry, { accountId: ids.checking, date: '2026-03-01', amountCents: -100 - i, payee: name });
      }
    },
  });
  await step(s, 'payees');
  assert.match(text(s), /payee groups? without a category/);
  const shown = () => s.root.querySelector('.setup-body').querySelectorAll('.budget-row').length;
  assert.equal(shown(), 30);
  await press(named('more-payees'));
  assert.equal(shown(), 60);
  type(named('search'), 'stream');
  await settle();
  assert.equal(shown(), 1);
  await press(named('category-0'));
  const box = named('category-0');
  type(box, 'Groceries');
  await settle();
  const before = live(await s.data(), 'entries').filter(r => r.splits?.length).length;
  assert.equal(before, 10);
  // Kept over a reload, unwritten.
  const again = await page({ kept: s.kept, backend: s.backend, seed: false });
  assert.match(text(again), /Categorise 10 entries \(1 payee\)/);
  await press(action(again, 'categorise'));
  assert.match(text(again), /10 entries categorised/);
  assert.equal(live(await again.data(), 'entries').filter(r => r.splits?.length).length, 20);
});

test('starter categories are offered to a register with none', async () => {
  const s = await page({
    seed: 'accounts',
    prepare: ({ ok, ids }) => ok(R.addEntry,
      { accountId: ids.checking, date: '2026-01-02', amountCents: -100, payee: 'Invented Shop' }),
  });
  await step(s, 'payees');
  await tick(named('starter-0'), false);
  await press(buttonNamed(s.root, 'Add these categories'));
  assert.match(text(s), /categories added/);
  const names = live(await s.data(), 'categories').map(c => c.name);
  assert.ok(names.includes('Fuel') && !names.includes('Groceries'));
});

test('repeating payments are chosen, with their amounts, and set up', async () => {
  const s = await page();
  await step(s, 'repeating');
  const li = cardFor(s, 'Invented Stream');
  assert.match(li.textContent, /Monthly\. \$15\.99 each time\. \$191\.88 a year/);
  const box = li.querySelector('input[type=checkbox]');
  if (!box.checked) {
    assert.match(li.textContent, /No payment since .*more than the usual gap ago/);
    await tick(box, true);
  }
  await tick(cardFor(s, 'Invented Grocer').querySelector('input[type=checkbox]'), false);
  await tick(box, false);
  assert.equal(action(s, 'rules').disabled, true);
  await tick(box, true);
  type(li.querySelector('input[type=text]'), '17.00');
  assert.match(text(s), /Chosen: 1 item\. A year: \$204\.00 out/);
  await press(action(s, 'rules'));
  const rules = live(await s.data(), 'recurringRules');
  assert.equal(rules.length, 1);
  assert.equal(rules[0].template.amountCents, -1700);
  assert.match(text(s), /1 repeating item set up/);
});

test('proposals: coverage said, scaled or as is, typed amounts, leave out, and existing kept unless replaced', async () => {
  const s = await page({
    prepare: ({ ok, ids }) => ok(R.setYearBudget, { categoryId: ids.food, year: 2027, cents: 999900 }),
  });
  await step(s, 'budget');
  assert.match(text(s), /Scale to twelve months\?/);
  assert.match(text(s), /10 months of 2026/);
  assert.match(text(s), /2027 already has \$9,999\.00 a year/);
  assert.equal(named('line-0').value, '40.00');
  const write = () => press(action(s, 'write'));
  await write();
  assert.equal(document.querySelector('dialog[open]'), null);
  assert.match(text(s), /nothing to write/);
  await tick(named('replace-0'), true);
  type(named('line-0'), '');
  await write();
  assert.match(text(s), /Groceries: Enter an amount/);
  type(named('line-0'), '45.50');
  const table = s.root.querySelector('.proposal-table');
  const heading = table.querySelector('.proposal-heading');
  assert.deepEqual(Array.from(heading.children, cell => cell.textContent), ['Spending', '2026', '2027']);
  const category = table.querySelector('summary').querySelector('.proposal-row');
  assert.match(category.children[0].textContent, /Groceries.*45\.50 a month/s);
  for (const row of table.querySelectorAll('.proposal-row')) {
    if (row === heading || row.classList.contains('proposal-heading')) continue;
    assert.equal(row.children.length, 3);
    assert.equal(row.children[1].getAttribute('aria-label'), 'Last year 2026');
    assert.equal(row.children[2].getAttribute('aria-label'), 'Budget 2027');
  }
  await press(buttonNamed(s.root, 'Done'));
  assert.match(text(s), /Spending total.*546\.00/s);
  await write();
  assert.match(document.querySelector('dialog[open]').textContent, /Replaced:/);
  await confirm();
  assert.equal(live(await s.data(), 'annualBudgets')[0].annualCents, 54600);
  assert.match(text(s), /The 2027 budget is written/);
  assert.match(text(s), /Groceries: \$45\.50 a month \(\$546\.00 a year\)/);
  assert.match(text(s), /no saved file to undo from/);
  await press(buttonNamed(s.root, 'See the 2027 budget'));
  assert.match(s.root.querySelector('.month-nav').textContent, /January 2027/);
});

test('a monthly amount that was rounded says from what', async () => {
  const s = await page({
    prepare: ({ ok, ids }) => ok(R.addEntry, {
      accountId: ids.checking, date: '2026-01-20', amountCents: -1, payee: 'Invented Penny',
      splits: [{ categoryId: ids.food, amountCents: -1 }],
    }),
  });
  await step(s, 'budget');
  await tick(named('mode') && s.root.querySelector('input[value=asis]'), true);
  assert.match(text(s), /a month is \$[\d,.]+ a year\. Rounded to the cent from \$400\.01 a year/);
});

test('a category added from a payee’s box is staged for that payee', async () => {
  const s = await page();
  await step(s, 'payees');
  const li = () => cardFor(s, 'Invented Stream');
  await press(li().querySelector('.category-open'));
  // The stub does not open the list on a click; typing does.
  type(li().querySelector('input[role=combobox]'), '');
  await settle();
  click(li().querySelectorAll('li').find(one => one.textContent === 'New…'));
  await settle(() => document.querySelector('dialog[open]'));
  document.querySelector('dialog[open]').querySelector('[name=name]').value = 'Invented Fun';
  await confirm();
  assert.match(li().textContent, /Category: Invented Fun|Clear/);
  assert.match(text(s), /Categorise 10 entries \(1 payee\)/);
  await press(action(s, 'categorise'));
  const made = live(await s.data(), 'categories').find(c => c.name === 'Invented Fun');
  assert.equal(live(await s.data(), 'entries').filter(r => r.splits?.[0]?.categoryId === made.id).length, 10);
});

test('leaving the register clears the guide', async () => {
  const s = await page();
  await step(s, 'repeating');
  const setupKeys = () => [...s.kept.keys()].filter(k => k.endsWith(':setup'));
  assert.equal(setupKeys().length, 1);
  const plan = await s.app.saving.leaving();
  const result = await plan.remove();
  assert.ok(result.ok, result.message);
  assert.equal(setupKeys().length, 0);
});

test('amounts: monthly scaled, yearly as it was, and switching does not round twice', () => {
  const line = {
    how: 'month', actualCents: 10000, scaledCents: 12000, months: [{ month: '2026-01', cents: 9000 }, { month: '2026-02', cents: 1000 }],
  };
  assert.equal(offered(line, 'proposed', 'month'), 1000);
  assert.equal(offered(line, 'asis', 'month'), 833);
  assert.equal(offered({ ...line, how: 'year' }, 'proposed', 'year'), 10000);
  assert.equal(offered({ ...line, how: 'year' }, 'scaled', 'year'), 12000);
  const typed = { how: 'year', text: '100.00' };
  assert.equal(lineAmount(line, 'proposed', { how: 'month', typed }).text, '8.33');
  assert.equal(lineAmount(line, 'proposed', { how: 'year', typed }).text, '100.00');
  assert.ok(lineAmount(line, 'proposed', { typed: { how: 'month', text: '-1' } }).reason);
  assert.equal(dominantMonth(line, 10), '2026-01');
});

test('uncategorised money links back to Categories', async () => {
  const s = await page();
  await step(s, 'budget');
  const problem = s.root.querySelector('.setup-body').querySelectorAll('.problem')
    .find(line => line.textContent.includes('Not in this budget'));
  assert.ok(problem);
  await press(buttonNamed(problem, 'Categorise them'));
  assert.equal(s.root.querySelector('.setup-body').querySelector('h3').textContent, '3. Categorise by payee');
});

test('bank label applies once across payees and one button undoes the set', async () => {
  const s = await page({ prepare: async ({ ok, ids }) => {
    for (const payee of ['Invented Cinema', 'Invented Radio']) {
      await ok((data, input, at) => R.made(data, 'entries', () => S.makeEntry({
        accountId: ids.checking, date: '2026-01-02', payee, amountCents: -340, bankCategory: 'Media',
      }, at)), {});
    }
  } });
  await step(s, 'payees');
  const body = s.root.querySelector('.setup-body');
  assert.equal(body.querySelector('h3').textContent, '3. Categorise by payee');
  assert.equal(body.querySelector('h4').textContent, 'Bank labels');
  assert.equal(named('bank-choice'), null);
  await press(buttonNamed(s.root, 'Media · 2Choose…'));
  assert.ok(document.querySelector('dialog[open]'));
  named('bank-choice').value = s.ids.food;
  named('bank-choice').fire('change');
  await press(buttonNamed(s.root, 'Preview changes'));
  await press(buttonNamed(s.root, 'Confirm categories'));
  const target = async () => (await s.data()).entries.filter(r => r.bankCategory === 'Media' && r.splits?.length);
  assert.equal((await target()).length, 2);
  await press(buttonNamed(s.root, 'Undo bank categories'));
  assert.equal((await target()).length, 0);
});

test('budget requires review of positive card spending and offers category maintenance', async () => {
  const s = await page({ prepare: async ({ ok, ids }) => {
    const accountId = (await ok(R.addAccount, { name: 'Example Card', type: 'credit',
      openingBalanceCents: 0, openingDate: '2026-01-01' })).id;
    const categoryId = (await ok(R.addCategory, { name: 'Example refunds', kind: 'expense' })).id;
    await ok(R.addEntry, { accountId, date: '2026-04-01', payee: 'Example Shop', amountCents: 100,
      splits: [{ categoryId, amountCents: 100 }] });
  } });
  await step(s, 'budget');
  assert.equal(action(s, 'write').disabled, true);
  assert.ok(buttonNamed(s.root, 'Money in and out are reversed'));
  await tick(named('review-card-0'), true);
  assert.equal(action(s, 'write').disabled, false);
  assert.ok(buttonNamed(s.root, 'Rename'));
  assert.equal(buttonNamed(s.root, 'Delete'), null);
  assert.ok(s.root.querySelector('.setup-body').querySelectorAll('summary').some(one => /Not proposed.*1/.test(one.textContent)));
});

test('removing the displayed year clears its overrides only after confirmation', async () => {
  const s = await page({ prepare: async ({ ok, ids }) => {
    await ok(R.setYearBudget, { categoryId: ids.food, year: 2027, cents: 12300 });
    await ok(R.setMonthBudget, { categoryId: ids.food, month: '2027-04', cents: 456 });
  } });
  await step(s, 'budget');
  assert.match(s.root.querySelector('.proposal-table').textContent,
    /Existing 2027.*123\.00.*4\.56/);
  await press(buttonNamed(s.root, "Remove next year's existing amount"));
  assert.equal(live(await s.data(), 'annualBudgets').length, 1);
  await answer('Remove');
  const table = s.root.querySelector('.proposal-table');
  assert.ok(table.children.some(child => !child.open && child.textContent.includes('Existing amounts removed.') && child.tagName !== 'DETAILS'));
  assert.equal(live(await s.data(), 'annualBudgets').length, 0);
  assert.equal(live(await s.data(), 'budgetMonths').length, 0);
});

test('matching feedback follows the matching buttons', async () => {
  const s = await page();
  await step(s, 'transfers');
  assert.match(text(s), /1 likely transfer\. No transfers to check\. 0 unmatched transfers/);
  assert.match(text(s), /You can take this back with Unmark, under Marked transfers/);
  await press(action(s, 'pair'));
  assert.match(document.querySelector('dialog[open]').textContent, /Payee "Transfer in"/);
  await confirm();
  assert.match(s.root.querySelector('.notice').textContent, /1 transfer marked/);
  assert.match(text(s), /1 transfer marked.*Marked transfers/s);
});

test('bank feedback follows the panel', async () => {
  const s = await page({ prepare: async ({ ok, ids }) => {
    for (const payee of ['Invented Cinema', 'Invented Radio']) {
      await ok((data, input, at) => R.made(data, 'entries', () => S.makeEntry({
        accountId: ids.checking, date: '2026-01-02', payee, amountCents: -340, bankCategory: 'Media',
      }, at)), {});
    }
  } });
  await step(s, 'payees');
  assert.equal(named('bank-choice'), null);
  await press(buttonNamed(s.root, 'Media · 2Choose…'));
  assert.ok(document.querySelector('dialog[open]'));
  named('bank-choice').value = s.ids.food;
  named('bank-choice').fire('change');
  await press(buttonNamed(s.root, 'Preview changes'));
  await press(buttonNamed(s.root, 'Confirm categories'));
  assert.match(text(s), /3. Categorise by payee.*Bank labels.*Undo bank categories.*Categories applied/s);
});

test('writing keeps the editor open until confirmation and redraws once', async () => {
  const s = await page({ prepare: async ({ ok, ids }) => {
    await ok(R.setYearBudget, { categoryId: ids.food, year: 2027, cents: 12300 });
    await ok(R.setMonthBudget, { categoryId: ids.food, month: '2027-04', cents: 456 });
  } });
  await step(s, 'budget');
  assert.match(s.root.querySelector('.proposal-table').textContent,
    /Existing 2027.*123\.00.*4\.56/);
  await press(buttonNamed(s.root, "Remove next year's existing amount"));
  assert.equal(live(await s.data(), 'annualBudgets').length, 1);
  await answer('Remove');
  const editor = s.root.querySelector('.proposal-table').querySelector('details');
  editor.open = true;
  const body = s.root.querySelector('.setup-body');
  const replace = body.replaceChildren.bind(body);
  let draws = 0;
  body.replaceChildren = (...parts) => {
    draws += 1;
    replace(...parts);
  };
  await press(action(s, 'write'));
  assert.ok(body.contains(editor) && editor.open);
  await confirm();
  assert.equal(draws, 1);
});

const reviewNext = () => answer('Review amount');
const saveNext = () => press(buttonNamed(document.querySelectorAll('dialog[open]').at(-1), 'Write these'));

test('step 5 copies the annual budget and month exceptions', async () => {
  const s = await page({ prepare: async ({ ok, ids }) => {
    await ok(R.setYearBudget, { categoryId: ids.food, year: 2026, cents: 12001 });
    await ok(R.setMonthBudget, { categoryId: ids.food, month: '2026-03', cents: 321 });
  } });
  await step(s, 'budget');
  await press(buttonNamed(s.root, 'Set 2027 amount for Groceries'));
  await reviewNext();
  await saveNext();
  const data = await s.data();
  assert.equal(live(data, 'annualBudgets').find(one => one.id.startsWith('ab:2027:')).annualCents, 12001);
  assert.equal(live(data, 'budgetMonths').find(one => one.id.startsWith('bm:2027-03:')).budgetedCents, 321);
});

test('step 5 reports missing copy and accepts a yearly amount with a remainder', async () => {
  const s = await page();
  await step(s, 'budget');
  await press(buttonNamed(s.root, 'Set 2027 amount for Groceries'));
  await reviewNext();
  assert.match(document.body.textContent, /there is no budget to copy/);
  await press(buttonNamed(document.querySelectorAll('dialog[open]').at(-1), 'Done'));
  named('next-method').value = 'year';
  named('next-method').fire('change');
  named('next-annual').value = '120.01';
  named('next-remainder').value = '5';
  await reviewNext();
  await saveNext();
  const [record] = live(await s.data(), 'annualBudgets');
  assert.equal(record.annualCents, 12001);
  assert.equal(record.remainderMonth, 5);
});

test('step 5 replaces typed months under Keep after a budget change', async () => {
  const s = await page({ prepare: async ({ ok, ids }) => {
    await ok(R.setMonthBudget, { categoryId: ids.food, month: '2027-04', cents: 5000 });
  } });
  await step(s, 'budget');
  await press(buttonNamed(s.root, 'Set 2027 amount for Groceries'));
  named('next-method').value = 'months';
  named('next-method').fire('change');
  named('next-month-4').value = '4.56';
  await s.ok(R.setYearBudget, { categoryId: s.ids.food, year: 2027, cents: 12000, clear: false });
  await reviewNext();
  await saveNext();
  const preview = document.querySelectorAll('dialog[open]').at(-1);
  assert.match(preview.textContent, /changed while you were choosing/);
  await press(buttonNamed(preview, 'Cancel'));
  await reviewNext();
  await saveNext();
  const [record] = live(await s.data(), 'budgetMonths');
  assert.match(record.id, /^bm:2027-04:/);
  assert.equal(record.budgetedCents, 456);
});

test('year review route opens step 5 for a budget-only source year', async () => {
  const s = await page({ hash: '#setup/2024/budget', prepare: async ({ ok, ids }) => {
    await ok(R.setYearBudget, { categoryId: ids.food, year: 2024, cents: 12000 });
  } });
  assert.match(text(s), /proposed 2025 budget/);
  await step(s, 'year');
  assert.equal(named('sourceYear').value, '2024');
});
