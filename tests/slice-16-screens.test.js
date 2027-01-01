// The paycheck window and the Paychecks screen, the two readings and "Never a transfer". Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as PC from '../app/js/paycheckcommands.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

async function page(hash, setUp = async () => {}) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = async (name, type) => (await ok(R.addAccount,
    { name, type, openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  const ids = { ok, chk: await account('Example Checking', 'checking') };
  ids.account = account;
  await setUp(ids);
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
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {},
    now: () => new Date(Date.UTC(2026, 2, 20, 12)) };
  await startApp({ root, store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const go = async to => {
    globalThis.location.hash = to;
    env.onhashchange();
    await settle();
  };
  return { ...ids, root, go, data: async () => (await store.load()).data };
}

const windows = () => document.body.querySelectorAll('dialog');
const top = () => windows().at(-1);
const paycheckWindow = () => document.body.querySelector('dialog.paycheck-dialog');
const all = (root, selector) => root.querySelectorAll(selector);
const rows = kind => all(paycheckWindow(), `.pay-section-${kind}`);
const amount = node => node.querySelector('[name=amount]');
const bar = () => paycheckWindow().querySelector('.pay-diff').textContent;
const choose = (node, value) => {
  node.value = value;
  node.fire('change');
};

// A paycheck of 1,000.00 with 200.00 of tax and 800.00 into checking.
const paid = async ids => {
  ids.paycheck = (await ids.ok(PC.savePaycheck, {
    date: '2026-03-06', employer: 'Example Co',
    lines: [{ kind: 'earning', label: 'Base pay', amountCents: 100000 }, { kind: 'tax', label: 'Federal tax', amountCents: 20000 }],
    deposits: [{ accountId: ids.chk, part: 'deposit', amountCents: 80000, payee: 'EXAMPLE PAY' }],
  })).id;
};

async function openFromAccounts(s) {
  click(buttonNamed(s.root, 'Paychecks'));
  await s.go('#paychecks');
  click(buttonNamed(s.root, '+ Add paycheck'));
  await settle(() => paycheckWindow());
}

test('a paycheck is typed from the Accounts screen, the difference following each keystroke', async () => {
  const s = await page('');
  await openFromAccounts(s);
  assert.match(bar(), /Type the gross pay/);
  type(paycheckWindow().querySelector('[name=employer]'), 'Example Co');
  type(amount(rows('earning')[0]), '1000');
  assert.match(bar(), /\$1,000\.00 not accounted for/);
  type(amount(rows('tax')[0]), '200');
  type(amount(rows('deposit')[0]), '900');
  assert.match(bar(), /\$100\.00 more listed than gross/);
  type(amount(rows('deposit')[0]), '800');
  assert.match(bar(), /Nothing left over/);
  click(buttonNamed(paycheckWindow(), 'Save'));
  await settle(() => !paycheckWindow());
  const data = await s.data();
  assert.equal(data.paychecks.length, 1);
  assert.deepEqual(data.entries.map(r => [r.amountCents, r.paycheckId === data.paychecks[0].id]), [[80000, true]]);
});

test('saving what does not come to zero warns and asks, and cancelling writes nothing', async () => {
  const s = await page('#paychecks');
  click(buttonNamed(s.root, '+ Add paycheck'));
  await settle(() => paycheckWindow());
  type(paycheckWindow().querySelector('[name=employer]'), 'Example Co');
  type(amount(rows('earning')[0]), '1000');
  click(buttonNamed(paycheckWindow(), 'Save'));
  await settle(() => windows().length === 2);
  assert.match(top().textContent, /\$1,000\.00 of the gross pay is not accounted for/);
  click(buttonNamed(top(), 'Cancel'));
  await settle(() => windows().length === 1);
  assert.equal((await s.data()).paychecks.length, 0);
  click(buttonNamed(paycheckWindow(), 'Save'));
  await settle(() => windows().length === 2);
  click(buttonNamed(top(), 'Save anyway'));
  await settle(() => !paycheckWindow());
  assert.match(s.root.textContent, /Unallocated: \$1,000\.00 not accounted for/);
});

test('closing with something typed asks first, by Cancel and by Escape', async () => {
  const s = await page('#paychecks');
  click(buttonNamed(s.root, '+ Add paycheck'));
  await settle(() => paycheckWindow());
  type(amount(rows('earning')[0]), '5');
  click(buttonNamed(paycheckWindow(), 'Cancel'));
  await settle(() => windows().length === 2);
  click(buttonNamed(top(), 'Cancel'));
  await settle(() => windows().length === 1);
  assert.ok(paycheckWindow().fire('cancel').defaultPrevented);
  await settle(() => windows().length === 2);
  click(buttonNamed(top(), 'Discard it'));
  await settle(() => !paycheckWindow());
});

test('New entry leads to the paycheck window, which starts from the last one', async () => {
  const s = await page('', paid);
  click(buttonNamed(document.body, '+ New entry'));
  await settle(() => document.body.querySelector('.entry-dialog'));
  click(buttonNamed(document.body, 'Enter a paycheck'));
  await settle(() => paycheckWindow());
  assert.equal(paycheckWindow().querySelector('[name=employer]').value, 'Example Co');
  assert.equal(amount(rows('earning')[0]).value, '1,000.00');
  assert.match(paycheckWindow().textContent, /Filled in from the paycheck of 2026-03-06/);
  assert.match(bar(), /Nothing left over/);
});

test('a register row opens the paycheck', async () => {
  const s = await page('', paid);
  await s.go(`#a/${s.chk}`);
  click(buttonNamed(s.root, 'Paycheck, 2026-03-06'));
  await settle(() => paycheckWindow());
  assert.equal(paycheckWindow().querySelector('[name=date]').value, '2026-03-06');
  assert.match(paycheckWindow().textContent, /Delete paycheck/);
});

test('the reading is switched on the Budget screen, changing only the setting; the offers are separate', async () => {
  const s = await page('#budget', async ids => {
    ids.income = (await ids.ok(R.addCategory, { name: 'Paycheck', kind: 'income' })).id;
    await ids.ok(PC.savePaycheck, {
      date: '2026-03-06', employer: 'Example Co', lines: [{ kind: 'earning', label: 'Base pay', amountCents: 80000 }],
      deposits: [{ accountId: ids.chk, part: 'deposit', amountCents: 80000, categoryId: ids.income }],
    });
    await ids.account('Example TSP', 'tsp');
  });
  const before = await s.data();
  click(buttonNamed(s.root, 'Gross'));
  await settle(() => top());
  assert.match(top().textContent, /Take-home only/);
  click(buttonNamed(top(), 'Not now'));
  await settle(() => !top());
  const after = await s.data();
  assert.equal(after.settings.budgetReading, 'gross');
  assert.deepEqual(after.entries, before.entries);
  assert.deepEqual(after.categories, before.categories);
  assert.match(s.root.textContent, /Saved/);
  click(buttonNamed(s.root, 'Set planned'));
  await settle(() => top());
  type(top().querySelector('[name=planned]'), '250');
  click(buttonNamed(top(), 'Set'));
  await settle(() => !top());
  assert.equal((await s.data()).accounts.find(a => a.name === 'Example TSP').plannedSavingCents, 25000);
});

test('never a transfer shows what it covers, from the matching screen, and can be removed there', async () => {
  const s = await page('#match', async ids => {
    const sav = await ids.account('Example Savings', 'savings');
    await ids.ok(R.addEntry, { accountId: sav, date: '2026-03-02', amountCents: -5000, payee: 'Transfer to checking' });
    await ids.ok(R.addEntry, { accountId: ids.chk, date: '2026-03-02', amountCents: 5000, payee: 'ZELLE FROM PAT SMITH 12345' });
  });
  const buttons = all(s.root, 'button').filter(b => b.textContent === 'Never for this payee');
  assert.equal(buttons.length, 2);
  click(buttons[1]);
  await settle(() => top());
  assert.match(top().textContent, /1 entry from this payer/);
  assert.match(top().textContent, /ZELLE FROM PAT SMITH 12345/);
  click(buttonNamed(top(), 'Never a transfer'));
  await settle(() => !top());
  assert.equal((await s.data()).notTransfers.length, 1);
  assert.match(s.root.textContent, /Never a transfer \(1\)/);
  click(buttonNamed(s.root, 'Remove'));
  await settle(() => !/Never a transfer \(1\)/.test(s.root.textContent));
});

test('a limit is typed on the Paychecks screen, and an IRA transfer can count toward last year', async () => {
  const s = await page('#paychecks', async ids => {
    ids.ira = await ids.account('Example IRA', 'ira');
    await ids.ok(R.addTransfer, { fromAccountId: ids.chk, toAccountId: ids.ira, date: '2026-02-01', amountCents: 10000 });
  });
  type(s.root.querySelector('[name=limit-ira]'), '7000');
  click(all(s.root, 'button').find(b => b.getAttribute('aria-label') === 'Set the IRA limit'));
  await settle(() => /of \$7,000\.00/.test(s.root.textContent));
  await s.go(`#a/${s.ira}`);
  click(buttonNamed(s.root, 'Counts toward 2026'));
  await settle(() => top());
  choose(top().querySelector('[name=limitYear]'), '2025');
  click(buttonNamed(top(), 'Update'));
  await settle(() => !top());
  assert.equal((await s.data()).entries[0].limitYear, 2025);
});

test('a deposit already there is offered and used, not added twice', async () => {
  const s = await page('#paychecks', async ids => {
    await ids.ok(R.addEntry, { accountId: ids.chk, date: '2026-03-19', amountCents: 80000, payee: 'EXAMPLE PAY' });
  });
  click(buttonNamed(s.root, '+ Add paycheck'));
  await settle(() => paycheckWindow());
  type(paycheckWindow().querySelector('[name=employer]'), 'Example Co');
  type(amount(rows('earning')[0]), '800');
  type(amount(rows('deposit')[0]), '800');
  click(buttonNamed(paycheckWindow(), 'Use this one'));
  assert.match(bar(), /Nothing left over/);
  click(buttonNamed(paycheckWindow(), 'Save'));
  await settle(() => !paycheckWindow());
  const data = await s.data();
  assert.deepEqual(data.entries.map(r => r.paycheckId), [data.paychecks[0].id]);
});

test('an own-money row is not offered the employer’s money of the same amount', async () => {
  const s = await page('#paychecks', async ids => {
    ids.tsp = await ids.account('Example TSP', 'tsp');
    await ids.ok(PC.savePaycheck, {
      date: '2026-03-06', employer: 'Other Co', lines: [{ kind: 'earning', label: 'Base pay', amountCents: 100 }],
      deposits: [{ accountId: ids.chk, part: 'deposit', amountCents: 100 }],
    });
    const { addContribution } = await import('../app/js/investments.js');
    await ids.ok(addContribution, { accountId: ids.tsp, cents: 5000, date: '2026-03-19', source: 'match' });
  });
  click(buttonNamed(s.root, '+ Add paycheck'));
  await settle(() => paycheckWindow());
  click(buttonNamed(paycheckWindow(), '+ TSP or 401(k)'));
  type(amount(rows('retirement')[0]), '50');
  choose(rows('retirement')[0].querySelector('[name=account]'), s.tsp);
  assert.equal(buttonNamed(rows('retirement')[0], 'Use this one'), null);
});

test('saving with no employer says so and puts the cursor there', async () => {
  const s = await page('#paychecks');
  click(buttonNamed(s.root, '+ Add paycheck'));
  await settle(() => paycheckWindow());
  type(amount(rows('earning')[0]), '5');
  click(buttonNamed(paycheckWindow(), 'Save'));
  await settle(() => /Give the employer/.test(paycheckWindow().textContent));
  assert.equal(document.activeElement.getAttribute('name'), 'employer');
});

test('Gross still offers Take-home only for the deposit’s category once the tax categories are there', async () => {
  const s = await page('#budget', async ids => {
    ids.income = (await ids.ok(R.addCategory, { name: 'Paycheck', kind: 'income' })).id;
    await ids.ok(PC.addStarterCategories, {});
    await ids.ok(PC.savePaycheck, {
      date: '2026-03-06', employer: 'Example Co', lines: [{ kind: 'earning', label: 'Base pay', amountCents: 80000 }],
      deposits: [{ accountId: ids.chk, part: 'deposit', amountCents: 80000, categoryId: ids.income }],
    });
  });
  click(buttonNamed(s.root, 'Gross'));
  await settle(() => top());
  click(buttonNamed(top(), 'Do these'));
  await settle(() => !top());
  assert.equal((await s.data()).categories.find(c => c.id === s.income).onlyIn, 'takeHome');
});

test('the Paychecks screen offers this year’s limits before any paycheck of it, and keeps the other boxes', async () => {
  const s = await page('#paychecks', async ids => {
    await ids.ok(PC.savePaycheck, {
      date: '2025-03-06', employer: 'Example Co', lines: [{ kind: 'earning', label: 'Base pay', amountCents: 100 }],
      deposits: [{ accountId: ids.chk, part: 'deposit', amountCents: 100 }],
    });
  });
  assert.equal(s.root.querySelector('[name=payYear]').value, '2026');
  type(s.root.querySelector('[name=limit-hsa]'), '4000');
  type(s.root.querySelector('[name=limit-ira]'), '7000');
  click(all(s.root, 'button').find(b => b.getAttribute('aria-label') === 'Set the IRA limit'));
  await settle(() => /of \$7,000\.00/.test(s.root.textContent));
  assert.equal(s.root.querySelector('[name=limit-hsa]').value, '4000');
});

const grossPaid = async ids => {
  const pay = (await ids.ok(R.addCategory, { name: 'Gross pay', kind: 'income' })).id;
  await ids.ok(PC.savePaycheck, {
    date: '2026-03-06', employer: 'Example Co', lines: [{ kind: 'earning', label: 'Base pay', amountCents: 80000, categoryId: pay }],
    deposits: [{ accountId: ids.chk, part: 'deposit', amountCents: 80000 }],
  });
  await ids.ok(R.setBudgetReading, { reading: 'gross' });
};

test('Edit on the budget chart’s entries opens the paycheck', async () => {
  const s = await page('#budget', grossPaid);
  const line = all(s.root, '.budget-row').find(r => /Gross pay/.test(r.textContent));
  click(buttonNamed(line, 'By month'));
  const year = Number(all(s.root, 'h2').find(h => /^\d{4}$/.test(h.textContent)).textContent);
  const direction = year > 2026 ? 'Previous year' : 'Next year';
  for (let i = 0; i < Math.abs(year - 2026); i += 1) {
    click(all(s.root, 'button').find(b => b.getAttribute('aria-label') === direction));
  }
  click(all(s.root, 'button').find(b => b.getAttribute('aria-label') === 'Entries of March 2026'));
  click(all(s.root, 'button').find(b => b.getAttribute('aria-label') === 'Edit 2026-03-06 Example Co'));
  await settle(() => paycheckWindow());
  assert.match(paycheckWindow().textContent, /Delete paycheck/);
});

test('Edit in history opens the paycheck', async () => {
  const s = await page('#history', grossPaid);
  const press = label => click(all(s.root, 'button').find(b => label.test(`${b.textContent} ${b.getAttribute('aria-label')}`)));
  press(/\$800\.00/);
  for (let i = 0; i < 4 && !all(s.root, 'button').some(b => b.getAttribute('aria-label') === 'Edit 2026-03-06 Example Co'); i += 1) {
    press(/\$800\.00/);
  }
  click(all(s.root, 'button').find(b => b.getAttribute('aria-label') === 'Edit 2026-03-06 Example Co'));
  await settle(() => paycheckWindow());
  assert.match(paycheckWindow().textContent, /Delete paycheck/);
});
