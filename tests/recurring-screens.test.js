// The Recurring screen. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { stepDate, today } from '../app/js/draft.js';
import { ruleToken, saveRule } from '../app/js/recurringcommands.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function page({ rule = true, hash = '#recurring', prepare } = {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = (await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 10000, openingDate: '2025-01-01' })).id;
  const entry = (await ok(R.addEntry,
    { accountId: account, date: stepDate(today(), -3), amountCents: -700, payee: 'Invented Club' })).id;
  const first = stepDate(today(), -1);
  if (rule) {
    await ok(saveRule, {
      template: { type: 'entry', accountId: account, payee: 'Invented Landlord', amountCents: -2500, splits: [] },
      pattern: { frequency: 'days', interval: 20, anchorDate: first, weekend: 'keep', endRule: { type: 'never' } },
      today: today(),
    });
  }
  await prepare?.({ ok, account });
  install();
  const storage = memory => ({
    getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k),
    key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; },
  });
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = storage(new Map());
  globalThis.sessionStorage = storage(new Map());
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const data = async () => (await store.load()).data;
  const go = async next => {
    env.location.hash = next;
    env.onhashchange();
    await settle();
  };
  return { root, data, account, entry, first, go };
}

const action = (s, name) => s.root.querySelector(`[data-action=${name}]`);
const box = () => document.querySelector('dialog');
const named = name => box().querySelector(`[name=${name}]`);
const send = async () => {
  box().querySelector('form').fire('submit');
  await settle();
};
const headings = s => s.root.querySelector('.recurring').querySelectorAll('h3').map(h => h.textContent);

test('a due item is accepted with its date and amount changed; the next waits', async () => {
  const s = await page();
  assert.equal(headings(s)[0], 'Due (1)');
  assert.match(headings(s)[1], /\(1\)$/);
  assert.equal((await s.data()).entries.length, 1);
  click(action(s, 'accept'));
  await settle();
  type(named('outflow'), '26.50');
  type(named('date'), today());
  await send();
  const added = (await s.data()).entries.find(r => r.id.startsWith('rec:'));
  assert.deepEqual([added.date, added.amountCents, added.id.endsWith(s.first)], [today(), -2650, true]);
  assert.equal(headings(s)[0], 'Due (0)');
});

test('skip, then bring back', async () => {
  const s = await page();
  click(action(s, 'skip'));
  await settle();
  await send();
  assert.equal(headings(s)[0], 'Due (0)');
  assert.match(s.root.querySelector('summary').textContent, /Skipped or deleted \(1\)/);
  click(action(s, 'bring-back'));
  await settle();
  assert.equal(named('outflow').value, '25.00');
  await send();
  assert.equal((await s.data()).entries.filter(r => r.id.startsWith('rec:')).length, 1);
  assert.equal(action(s, 'bring-back'), null);
});

test('a rule is added in the window, and removed', async () => {
  const s = await page({ rule: false });
  click(buttonNamed(s.root, 'Add rule'));
  await settle();
  named('accountId').value = s.account;
  type(named('payee'), 'Invented Power Co');
  type(named('outflow'), '40');
  await send();
  const [rule] = (await s.data()).recurringRules;
  assert.deepEqual([rule.template.payee, rule.template.amountCents, rule.pattern.frequency, rule.pattern.anchorDate],
    ['Invented Power Co', -4000, 'monthlyDate', today()]);
  assert.equal(headings(s)[0], 'Due (1)');
  assert.equal(action(s, 'remove-rule').textContent, 'Delete rule');
  click(action(s, 'remove-rule'));
  await settle();
  assert.match(box().textContent, /1 due and not yet accepted/);
  await send();
  assert.equal(headings(s)[2], 'Rules (0)');
});

test('a rule started from an entry does not make that entry due again', async () => {
  const s = await page({ rule: false, hash: '' });
  await s.go(`#a/${s.account}`);
  click(action(s, 'repeat'));
  await settle();
  assert.equal(named('payee').value, 'Invented Club');
  assert.equal(named('outflow').value, '7.00');
  assert.ok(named('anchorDate').value > today());
  await send();
  await s.go('#recurring');
  assert.equal(headings(s)[0], 'Due (0)');
  assert.equal((await s.data()).recurringRules.length, 1);
});

test('a split rule can be given another category in its window', async () => {
  let other;
  const s = await page({ rule: false, prepare: async ({ ok, account }) => {
    const made = async name => (await ok(R.addCategory, { name })).id;
    const gone = await made('Invented Dues');
    other = await made('Invented Fees');
    await ok(saveRule, {
      template: { type: 'entry', accountId: account, payee: 'Invented Club', amountCents: -300, splits: [
        { categoryId: gone, amountCents: -100, memo: '' }, { categoryId: other, amountCents: -200, memo: '' },
      ] },
      pattern: { frequency: 'days', interval: 9, anchorDate: today(), weekend: 'keep', endRule: { type: 'never' } },
      today: today(),
    });
    await ok(R.editCategory, { id: gone, archived: true });
  } });
  assert.equal(action(s, 'accept'), null);
  click(action(s, 'edit-rule'));
  await settle();
  type(named('split-category-0'), 'Invented Fees');
  await send();
  const [rule] = (await s.data()).recurringRules;
  assert.deepEqual(rule.template.splits.map(one => one.categoryId), [other, other]);
  assert.ok(action(s, 'accept'));
});

test('an entry already there is shown; “It is this one” adds nothing and can be taken back', async () => {
  const s = await page({ prepare: ({ ok, account }) => ok(R.addEntry,
    { accountId: account, date: stepDate(today(), -2), amountCents: -2600, payee: 'Invented Landlord' }) });
  assert.match(s.root.querySelector('.recurring').textContent, /Already in the register\? .*Invented Landlord/);
  assert.equal(action(s, 'accept').textContent, 'Accept anyway');
  click(action(s, 'answer'));
  await settle();
  assert.equal((await s.data()).entries.length, 2);
  assert.equal(headings(s)[0], 'Due (0)');
  click(action(s, 'release'));
  await settle();
  assert.equal(headings(s)[0], 'Due (1)');
  click(action(s, 'accept'));
  await settle();
  assert.match(box().textContent, /may already be in the register/);
  await send();
  assert.equal((await s.data()).entries.length, 3);
});

// A monthly or repeating transfer of $500.00 from checking, into a loan or another kind of account.
async function transferPage(type = 'loan', chargeCents = 0) {
  const ids = {};
  const s = await page({
    rule: false,
    prepare: async ({ ok, account }) => {
      ids.to = (await ok(R.addAccount, { name: 'Sample Other', type, openingBalanceCents: -100000,
        openingDate: '2025-01-01' })).id;
      ids.category = (await ok(R.addCategory, { name: 'Sample Interest', kind: 'expense' })).id;
      await ok(saveRule, {
        template: { type: 'transfer', fromAccountId: account, toAccountId: ids.to, amountCents: 50000, chargeCents,
          chargeCategoryId: chargeCents ? ids.category : '', memo: '' },
        pattern: { frequency: 'days', interval: 20, anchorDate: stepDate(today(), -1), weekend: 'keep',
          endRule: { type: 'never' } },
        today: today(),
      });
    },
  });
  const accept = async (name = 'accept') => {
    click(action(s, name));
    await settle();
  };
  const made = async () => (await s.data()).entries.filter(r => r.id.startsWith('rec:'));
  return { ...s, ...ids, accept, made };
}

test('a loan payment accepts interest the rule does not have; blank means none', async () => {
  const blank = await transferPage();
  await blank.accept();
  assert.equal(named('charge').value, '');
  // A category with no figure is not used.
  type(named('chargeCategory'), 'no such thing');
  await send();
  const [plainOne] = await blank.made();
  assert.deepEqual([plainOne.chargeCents, plainOne.chargeCategoryId || ''], [0, '']);

  const s = await transferPage();
  const before = (await s.data()).recurringRules[0].template;
  await s.accept();
  type(named('charge'), '12.34');
  await send();
  assert.match(box().textContent, /A charge needs a category/);
  type(named('chargeCategory'), 'Sample Interest');
  type(named('charge'), '600');
  await send();
  assert.match(box().textContent, /more than the amount/);
  type(named('charge'), '12.34');
  await send();
  const data = await s.data();
  const [entry] = await s.made();
  assert.deepEqual([entry.amountCents, entry.chargeCents, entry.chargeCategoryId], [50000, 1234, s.category]);
  assert.deepEqual(data.recurringRules[0].template, before);
  assert.equal(S.accountBalanceCents(data, s.to), -100000 + 50000 - 1234);
  assert.equal(S.accountBalanceCents(data, s.account), 10000 - 700 - 50000);
});

test('a skipped loan payment is brought back with interest', async () => {
  const s = await transferPage();
  click(action(s, 'skip'));
  await settle();
  await send();
  await s.accept('bring-back');
  type(named('charge'), '5');
  type(named('chargeCategory'), 'Sample Interest');
  await send();
  const [entry] = await s.made();
  assert.deepEqual([entry.chargeCents, entry.chargeCategoryId], [500, s.category]);
  assert.equal(S.accountBalanceCents(await s.data(), s.to), -100000 + 50000 - 500);
});

test('a loan rule’s own charge is filled in, and can be kept or cleared', async () => {
  for (const [typed, charge] of [[null, 700], ['', 0]]) {
    const s = await transferPage('loan', 700);
    const before = (await s.data()).recurringRules[0].template;
    await s.accept();
    assert.deepEqual([named('charge').value, named('chargeCategory').value], ['7.00', 'Sample Interest']);
    if (typed !== null) type(named('charge'), typed);
    await send();
    const [entry] = await s.made();
    assert.deepEqual([entry.chargeCents, entry.chargeCategoryId || ''], [charge, charge ? s.category : '']);
    assert.deepEqual((await s.data()).recurringRules[0].template, before);
  }
});

test('a transfer into another kind of account has no charge box unless the rule has a charge', async () => {
  const s = await transferPage('savings');
  await s.accept();
  assert.equal(named('charge'), null);
  assert.equal(named('chargeCategory'), null);
});

test('a paused rule shows the date it resumes, keeps it over edits, and clearing it resumes', async () => {
  const later = stepDate(today(), 100);
  const s = await page({ rule: false, prepare: async ({ ok, account }) => {
    const template = { type: 'entry', accountId: account, payee: 'Invented Gym', amountCents: -900, splits: [] };
    const pattern = { frequency: 'days', interval: 20, anchorDate: stepDate(today(), 5), weekend: 'keep',
      endRule: { type: 'never' } };
    const { id } = await ok(saveRule, { template, pattern, today: today() });
    const data = (await ok(R.addCategory, { name: 'Sample Fees' })).data;
    const shown = ruleToken(data.recurringRules.find(r => r.id === id));
    const asked = { id, template, pattern: { ...pattern, from: later }, today: today(), shown };
    const found = saveRule(data, asked, now());
    await ok(saveRule, { ...asked, confirm: found.confirm });
  } });
  const stored = async () => (await s.data()).recurringRules[0];
  const edit = async () => {
    click(action(s, 'edit-rule'));
    await settle();
  };
  // The question about dates left out, if one is asked.
  const confirm = async () => {
    const yes = [...document.querySelectorAll('dialog')].map(one => buttonNamed(one, 'Change it')).find(Boolean);
    if (yes) click(yes);
    await settle(() => !box());
  };

  await edit();
  assert.equal(named('from').value, later);
  assert.match(box().textContent, new RegExp(`Next dates: ${stepDate(today(), 105)}`));
  type(named('payee'), 'Invented Studio');
  await send();
  assert.deepEqual([(await stored()).template.payee, (await stored()).pattern.from], ['Invented Studio', later]);

  await edit();
  type(named('interval'), '10');
  await send();
  await confirm();
  assert.deepEqual([(await stored()).pattern.interval, (await stored()).pattern.from], [10, later]);

  await edit();
  type(named('from'), '');
  await send();
  await confirm();
  assert.equal((await stored()).pattern.from, today());
});

test('overdue count is confirmed and the batch can be undone without posting', async () => {
  const s = await page();
  click(buttonNamed(s.root, 'Skip overdue for all rules (1)'));
  await settle();
  assert.match(box().textContent, /before today/);
  await send();
  assert.equal(headings(s)[0], 'Due (0)');
  click(buttonNamed(s.root, 'Undo overdue skips'));
  await settle();
  assert.equal(headings(s)[0], 'Due (1)');
  assert.equal((await s.data()).entries.filter(r => r.id.startsWith('rec:')).length, 0);
});
