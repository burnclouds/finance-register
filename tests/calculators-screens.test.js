// The calculator windows: what they show, what they keep on this device, and Create Account. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as C from '../app/js/calculators.js';
import { today } from '../app/js/draft.js';
import { acceptItem, addAccountWithRule, ruleToken, saveRule } from '../app/js/recurringcommands.js';
import { undoQuestion } from '../app/js/savewording.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

const storage = () => {
  const memory = new Map();
  return {
    getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k), key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; },
  };
};

async function register({ entries = [] } = {}) {
  const backend = memoryBackend();
  const store = openStore({ manifest: S.manifest, backend, now });
  await store.create(S.createRegister({ fileId: 'file-1' }));
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result.id;
  };
  const account = await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2020-01-01' });
  for (const [date, amountCents] of entries) {
    await ok(R.addEntry, { accountId: account, date, amountCents, payee: 'Sample Payee' });
  }
  return { backend, store, account, ok };
}

async function page(held) {
  const made = held ?? await register();
  install();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  const running = startApp({ root, store: made.store, env, folder: '/t/', save: () => {} });
  await running.started;
  await settle();
  const box = () => document.querySelector('.calc-dialog');
  const set = (name, text) => type(box().querySelector(`[name=${name}]`), text);
  const pick = (name, value) => {
    const node = box().querySelector(`[name=${name}]`);
    node.value = value;
    node.fire('change');
  };
  async function open(title) {
    click(buttonNamed(root, 'Calculators'));
    click(buttonNamed(box(), title));
    await settle(() => box()?.querySelector('form'));
  }
  async function close() {
    click(buttonNamed(box(), 'Close'));
    await settle(() => !box());
  }
  const said = () => box().querySelector('.calc-results').textContent;
  return { ...made, root, saving: running.saving, box, set, pick, open, close, said };
}

const accounts = async store => (await store.load()).data.accounts;
const kept = (store, id) => store.getDevice(`calculatorState:${id}`);

test('a blank box asks to be filled in; figures follow what is typed', async () => {
  const s = await page();
  await s.open('Loan payment and payoff');
  assert.match(s.said(), /Fill in: Loan amount, Interest rate \(APR %\), Term \(months\)/);
  s.set('amount', '1,200');
  s.set('term', '12');
  assert.match(s.said(), /Fill in: Interest rate/);
  assert.doesNotMatch(s.said(), /\$/);
  s.set('apr', '0');
  assert.match(s.said(), /Monthly payment\$100\.00.*Paid off in12 months \(1 year\).*Total interest\$0\.00/);
  s.set('apr', '1.234567');
  assert.match(s.said(), /at most five decimal places/);
  s.pick('by', 'payment');
  s.set('apr', '12');
  s.set('payment', '5');
  assert.match(s.said(), /does not cover the first month's interest/);
});

test('entries are kept on this device until cleared, and never in the data', async () => {
  const s = await page();
  const before = (await s.store.exportText()).text;
  await s.open('Loan payment and payoff');
  s.set('amount', '4321.09');
  await s.close();
  await settle();
  assert.equal((await s.store.exportText()).text, before);
  assert.deepEqual(await kept(s.store, 'payment'), { fileId: 'file-1', values: { by: 'term', amount: '4321.09' } });

  // After a restart.
  const again = await page(s);
  await again.open('Loan payment and payoff');
  assert.equal(again.box().querySelector('[name=amount]').value, '4321.09');
  click(buttonNamed(again.box(), 'Clear entries'));
  assert.equal(again.box().querySelector('[name=amount]').value, '');
  await settle();
  assert.equal(await kept(again.store, 'payment'), null);
});

test('nothing is left or written after a removal, and another register’s entries are dropped', async () => {
  const { store } = await register();
  const state = C.openCalculatorState({ store, fileId: 'file-1' });
  await state.ready;
  await state.set('extra', { amount: '50' });
  assert.ok(await kept(store, 'extra'));
  await store.deleteDatabase({ backup: (await store.exportText()).text });
  assert.equal(await kept(store, 'extra'), null);
  await state.set('extra', { amount: '60' });
  assert.equal(await kept(store, 'extra'), null);

  await store.create(S.createRegister({ fileId: 'file-2' }));
  await state.set('extra', { amount: '70' });
  const next = C.openCalculatorState({ store, fileId: 'file-3' });
  await next.ready;
  assert.deepEqual(next.get('extra'), {});
  assert.equal(await kept(store, 'extra'), null);
  next.retire();
  await next.set('extra', { amount: '80' });
  assert.equal(await kept(store, 'extra'), null);
});

test('Start a new register keeps no calculator entries', async () => {
  const s = await page();
  await s.open('Compound savings and goal');
  s.set('start', '999');
  await s.close();
  await settle();
  assert.ok(await kept(s.store, 'savings'));
  const plan = await s.saving.leaving();
  assert.ok((await plan.startNew()).ok);
  assert.equal(await kept(s.store, 'savings'), null);
});

test('Create Account fills the new-account form, and a debt is stored as owed', async () => {
  const s = await page();
  await s.open('Loan payment and payoff');
  s.set('amount', '15,000');
  s.set('apr', '6.50');
  s.set('term', '60');
  click(buttonNamed(s.box(), 'Create Account'));
  await settle(() => !s.box() && document.querySelector('dialog[open]'));
  const form = document.querySelector('dialog[open]');
  const value = name => form.querySelector(`[name=${name}]`).value;
  assert.doesNotMatch(form.textContent, /Import from a bank file/);
  assert.deepEqual([value('type'), value('amount'), value('aprPercent'), value('termMonths')],
    ['loan', '15,000.00', '6.5', '60']);
  type(form.querySelector('[name=name]'), 'Example Loan');
  form.querySelector('form').fire('submit');
  await settle(() => !document.querySelector('dialog[open]'));
  const made = (await accounts(s.store)).find(a => a.name === 'Example Loan');
  assert.deepEqual([made.type, made.openingBalanceCents, made.aprBps, made.termMonths], ['loan', -1500000, 650, 60]);
});

test('a finer rate is shown as typed and is not stored rounded', async () => {
  const s = await page();
  await s.open('Loan payment and payoff');
  s.set('amount', '1000');
  s.set('apr', '6.125');
  s.set('term', '12');
  click(buttonNamed(s.box(), 'Create Account'));
  await settle(() => !s.box() && document.querySelector('dialog[open]'));
  const form = document.querySelector('dialog[open]');
  assert.equal(form.querySelector('[name=aprPercent]').value, '6.125');
  assert.match(form.textContent, /two decimal places\. The calculator used 6\.125%/);
  type(form.querySelector('[name=name]'), 'Example Loan');
  form.querySelector('form').fire('submit');
  await settle();
  assert.ok(document.querySelector('dialog[open]'));
  assert.equal((await accounts(s.store)).length, 1);
});

test('a savings goal fills a savings account with its target', async () => {
  const s = await page();
  await s.open('Compound savings and goal');
  s.pick('find', 'time');
  s.set('target', '1000');
  s.set('monthly', '100');
  s.set('apy', '0');
  assert.match(s.said(), /Goal reached in10 months/);
  click(buttonNamed(s.box(), 'Create Account'));
  await settle(() => !s.box() && document.querySelector('dialog[open]'));
  const form = document.querySelector('dialog[open]');
  assert.deepEqual(['type', 'amount', 'target', 'apyPercent'].map(n => form.querySelector(`[name=${n}]`).value),
    ['savings', '', '1,000.00', '0']);
});

test('extra payments, the long table and the comparison', async () => {
  const s = await page();
  await s.open('Extra payments');
  s.set('amount', '1200');
  s.set('apr', '0');
  s.set('term', '12');
  assert.match(s.said(), /Enter a monthly extra or a one-time extra/);
  s.set('oneTime', '5000');
  assert.match(s.said(), /Time saved11 months/);
  assert.match(s.said(), /In month 1 only \$1,100\.00 of extra was needed/);
  assert.match(s.said(), /With the extraMonthly payment, before extra\$100\.00Paid in the last month\$1,200\.00/);
  await s.close();

  await s.open('Amortization table');
  s.set('amount', '100000');
  s.set('apr', '6');
  s.set('term', '360');
  const rows = () => s.box().querySelectorAll('tr').length - 1;
  assert.equal(rows(), 120);
  click(buttonNamed(s.box(), 'Show more'));
  click(buttonNamed(s.box(), 'Show more'));
  assert.equal(rows(), 360);
  await s.close();

  await s.open('Loan comparison');
  s.set('amount0', '1000');
  s.set('apr0', '0');
  s.set('term0', '10');
  assert.match(s.said(), /at least two loans/);
  s.set('amount1', '1000');
  s.set('apr1', '0');
  s.set('term1', '20');
  assert.match(s.said(), /They cost the same\. Lowest monthly payment: Loan 2\./);
  s.set('fee1', '25');
  assert.match(s.said(), /Cheapest \(interest and fees\): Loan 1\./);
  click(buttonNamed(s.box(), 'Add a loan'));
  assert.ok(s.box().querySelector('[name=amount2]'));
  click(buttonNamed(s.box(), 'Remove loan 3'));
  assert.equal(s.box().querySelector('[name=amount2]'), null);
});

test('the predictor’s months: quiet ones are zeros, a partial first one and earlier ones are left out', async () => {
  const { store } = await register({ entries: [['2026-01-15', -500], ['2026-02-03', -10000], ['2026-02-20', 30000],
    ['2026-04-05', -20000], ['2026-05-02', -999]] });
  const { data } = await store.load();
  assert.deepEqual(C.predictorHistory(data, '2026-05-10'), [
    { month: '2026-02', count: 2, expenseCents: 10000, netCents: 20000 },
    { month: '2026-03', count: 0, expenseCents: 0, netCents: 0 },
    { month: '2026-04', count: 1, expenseCents: 20000, netCents: -20000 },
  ]);
  assert.deepEqual(C.predictorHistory((await (await register()).store.load()).data, '2026-05-10'), []);
  // Records that start on the first of a month keep it.
  const first = await register({ entries: [['2026-03-01', -100]] });
  assert.equal(C.predictorHistory((await first.store.load()).data, '2026-05-10')[0].month, '2026-03');
});

test('the predictor’s months stop at the last complete month with entries', async () => {
  const { store } = await register({ entries: [['2025-11-01', -100], ['2026-01-10', -200], ['2026-06-02', -999]] });
  const { data } = await store.load();
  assert.deepEqual(C.predictorHistory(data, '2026-06-10').map(row => [row.month, row.count]),
    [['2025-11', 1], ['2025-12', 0], ['2026-01', 1]]);

  const [year, month] = today().split('-').map(Number);
  const ago = n => new Date(Date.UTC(year, month - 1 - n, 1)).toISOString().slice(0, 10);
  const s = await page(await register({ entries: [[ago(5), -30000], [ago(3), -30000]] }));
  await s.open('Emergency savings');
  assert.match(s.said(), /Monthly expenses\$200\.00 \(average of 3 months\)/);
  assert.ok(s.box().textContent.includes(`Your entries go through ${ago(3).slice(0, 7)}, so later months are not counted.`));
  const rows = s.box().querySelectorAll('.calc-table tr').slice(1).map(row => row.textContent.slice(0, 7));
  assert.deepEqual(rows, [ago(5), ago(4), ago(3)].map(date => date.slice(0, 7)));
});

test('no complete month is unknown, not zero, and typed figures replace it', async () => {
  const s = await page();
  await s.open('Emergency savings');
  assert.match(s.said(), /Monthly expensesUnknown.*Goal: 6 months of expensesUnknown.*Time to reach itUnknown/);
  assert.match(s.said(), /Needs at least one complete month of history/);
  assert.match(s.box().querySelector('.calc-table').textContent, /Not in records/);
  s.set('expenses', '2000');
  s.set('deposit', '500');
  assert.match(s.said(), /\$2,000\.00 \(typed\).*\$12,000\.00.*\$500\.00 \(typed\).*24 months \(2 years\)/);
  assert.equal(s.box().querySelector('.calc-table'), null);
});

test('a payment that only the extra makes enough gives no term to an account', async () => {
  const s = await page();
  await s.open('Extra payments');
  s.set('amount', '1000');
  s.set('apr', '.5');
  s.pick('by', 'payment');
  s.set('payment', '0.10');
  s.set('extraMonthly', '100');
  assert.match(s.said(), /never be paid off/);
  click(buttonNamed(s.box(), 'Create Account'));
  await settle(() => !s.box() && document.querySelector('dialog[open]'));
  const form = document.querySelector('dialog[open]');
  assert.deepEqual(['aprPercent', 'termMonths'].map(n => form.querySelector(`[name=${n}]`).value), ['0.5', '']);
  assert.match(form.textContent, /No term is filled in/);
  assert.doesNotMatch(form.textContent, /two decimal places/);
});

test('interest that reaches the goal early is said', async () => {
  const s = await page();
  await s.open('Compound savings and goal');
  s.pick('find', 'deposit');
  s.set('target', '1010');
  s.set('start', '1000');
  s.set('apy', '12');
  s.set('months', '60');
  assert.match(s.said(), /Deposit each month\$0\.00.*reached in 2 months, sooner than asked/);
});

test('the predictor averages the last complete months, with a typed figure in place of one', async () => {
  const [year, month] = today().split('-').map(Number);
  const ago = n => new Date(Date.UTC(year, month - 1 - n, 1)).toISOString().slice(0, 10);
  const s = await page(await register({
    entries: [[ago(3), -10000], [ago(3), 50000], [ago(1), -20000], [today(), -99999]],
  }));
  await s.open('Emergency savings');
  // Spending 100 + 0 + 200 over three months; income less spending 400 + 0 - 200.
  assert.match(s.said(), /Monthly expenses\$100\.00 \(average of 3 months\)/);
  assert.match(s.said(), /Saved each month\$66\.67 \(average of 3 months\).*9 months/);
  const rows = s.box().querySelectorAll('.calc-table tr').slice(1).map(row => row.textContent);
  assert.deepEqual(rows, [`${ago(3).slice(0, 7)}$100.00$400.002`, `${ago(2).slice(0, 7)}$0.00$0.000`,
    `${ago(1).slice(0, 7)}$200.00-$200.001`]);
  s.set('deposit', '200');
  assert.match(s.said(), /average of 3 months.*\$200\.00 \(typed\).*3 months/);
});

test('fewer complete months than asked are averaged, and said', async () => {
  const [year, month] = today().split('-').map(Number);
  const ago = n => new Date(Date.UTC(year, month - 1 - n, 1)).toISOString().slice(0, 10);
  const two = await page(await register({ entries: [[ago(2), -10000], [ago(1), -30000], [today(), -99999]] }));
  await two.open('Emergency savings');
  two.pick('window', '12');
  assert.match(two.said(), /Monthly expenses\$200\.00 \(average of 2 months\)/);
  assert.ok(two.box().textContent.includes(`Based on 2 months, ${ago(2).slice(0, 7)} to ${ago(1).slice(0, 7)}; 12 asked.`));
  two.set('deposit', '100');
  assert.match(two.said(), /average of 2 months.*\$100\.00 \(typed\)/);
  assert.match(two.said(), /Based on 2 months/);

  const one = await page(await register({ entries: [[ago(1), -30000]] }));
  await one.open('Emergency savings');
  assert.match(one.said(), /Monthly expenses\$300\.00 \(average of 1 month\)/);
  assert.ok(one.box().textContent.includes(`Based on 1 month, ${ago(1).slice(0, 7)}; 3 asked.`));
});

async function loanForm(s) {
  await s.open('Loan payment and payoff');
  s.set('amount', '1,200');
  s.set('apr', '12');
  s.set('term', '12');
  click(buttonNamed(s.box(), 'Create Account'));
  const form = () => document.querySelector('[name=name]')?.parentElement;
  await settle(form);
  const node = name => document.querySelector(`dialog [name=${name}]`);
  const tick = () => {
    node('addRule').checked = true;
    node('addRule').fire('change');
  };
  const submit = async () => {
    let box = node('name');
    while (box.tagName !== 'FORM') box = box.parentElement;
    box.fire('submit');
    await settle();
  };
  return { node, tick, submit };
}
const rulesOf = async store => (await store.load()).data.recurringRules;

test('the payment rule is offered unticked, pre-filled, and saved with its account in one change', async () => {
  const s = await page();
  const f = await loanForm(s);
  assert.equal(f.node('addRule').checked, false);
  assert.equal(f.node('ruleAmount').value, '106.62');
  assert.match(document.querySelector('dialog').textContent, /No interest is worked out/);
  type(f.node('name'), 'Sample Loan');
  f.tick();
  await f.submit();
  assert.match(document.querySelector('dialog').textContent, /Choose the account to pay from/);
  assert.equal((await accounts(s.store)).length, 1);
  f.node('fromAccountId').value = s.account;
  type(f.node('ruleAmount'), '110');
  type(f.node('ruleDate'), '2030-01-31');
  await f.submit();
  const loan = (await accounts(s.store)).find(a => a.name === 'Sample Loan');
  const [rule] = await rulesOf(s.store);
  assert.deepEqual(rule.template, {
    type: 'transfer', fromAccountId: s.account, toAccountId: loan.id, amountCents: 11000, chargeCents: 0,
    chargeCategoryId: '', memo: '',
  });
  assert.equal(rule.pattern.anchorDate, '2030-01-31');
  assert.deepEqual(rule.pattern.days, [31]);
  assert.equal(rule.createdAt, loan.createdAt);
});

test('left unticked, only the account is added', async () => {
  const s = await page();
  const f = await loanForm(s);
  type(f.node('name'), 'Sample Loan');
  await f.submit();
  assert.equal((await accounts(s.store)).length, 2);
  assert.equal((await rulesOf(s.store) ?? []).length, 0);
});

test('with no open account to pay from, the rule is not offered', async () => {
  const s = await register();
  await s.ok(R.closeAccount, { id: s.account, closedDate: '2026-01-01' });
  const p = await page(s);
  const f = await loanForm(p);
  assert.equal(f.node('addRule'), null);
});

test('the monthly figure: with a monthly extra, savings deposits, and none without a deposit', () => {
  const account = (id, values) => C.CALCULATORS.find(c => c.id === id).work(values, {})
    .groups.find(g => g.account).account;
  const loan = { amount: '1200', apr: '0', by: 'term', term: '12' };
  assert.equal(account('payment', loan).monthlyCents, 10000);
  assert.equal(account('extra', { ...loan, extraMonthly: '25' }).monthlyCents, 12500);
  assert.equal(account('amortization', { ...loan, extraMonthly: '25' }).monthlyCents, 12500);
  const goal = { apy: '0', months: '10', target: '1000' };
  const id = 'savings';
  assert.equal(account(id, { ...goal, find: 'deposit' }).monthlyCents, 10000);
  assert.equal(account(id, { ...goal, find: 'grow' }).monthlyCents, undefined);
  assert.equal(account(id, { ...goal, find: 'grow', monthly: '50' }).monthlyCents, 5000);
});

test('the command writes nothing unless both can be, and Undo takes both or neither', async () => {
  const s = await register();
  const input = {
    account: { name: 'Sample Loan', type: 'loan', owedCents: 120000, openingDate: '2026-01-01' },
    rule: { fromAccountId: s.account, amountCents: 10000, date: '2026-02-01' }, today: '2026-01-01',
  };
  const saved = (await s.store.load()).data;
  for (const rule of [{ fromAccountId: 'gone' }, { amountCents: 0 }, { date: '' }]) {
    const refused = addAccountWithRule(saved, { ...input, rule: { ...input.rule, ...rule } }, now());
    assert.equal(refused.ok, false, JSON.stringify(rule));
  }
  const made = addAccountWithRule(saved, input, now());
  assert.ok(made.ok, made.message);
  const lines = changeLines(made.data, saved);
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.equal(line.together.length, 2);
    const undone = undoLine(made.data, saved, line);
    assert.ok(undone.ok, undone.message);
    assert.deepEqual(changeLines(undone.data, saved), []);
    assert.match(undoQuestion({ lines, data: made.data, saved }, line).join(' '), /added together/);
  }
  // Once the payment is accepted, the account is in use.
  const [rule] = made.data.recurringRules;
  const accepted = acceptItem(made.data, {
    ruleId: rule.id, key: '2026-02-01', date: '2026-02-01', shown: ruleToken(rule), today: '2026-02-01',
  }, now());
  assert.ok(accepted.ok, accepted.message);
  const line = changeLines(accepted.data, saved).find(one => one.collection === 'accounts');
  assert.equal(undoLine(accepted.data, saved, line).code, 'in-use');
  // A rule added later for a new account keeps its own Undo.
  const alone = R.addAccount(saved, input.account, now());
  const later = saveRule(alone.data, {
    template: { ...rule.template, toAccountId: alone.id }, pattern: rule.pattern, today: '2026-01-01',
  }, now());
  for (const one of changeLines(later.data, saved)) assert.equal(one.together.length, 1);
});

test('the last "Show more" leaves the focus on the count of rows', async () => {
  const s = await page();
  await s.open('Amortization table');
  s.set('amount', '100000');
  s.set('apr', '6');
  s.set('term', '200');
  const more = buttonNamed(s.box(), 'Show more');
  click(more);
  assert.equal(more.hidden, true);
  assert.equal(document.activeElement.textContent, 'Showing 200 of 200 rows.');
  assert.equal(document.activeElement.getAttribute('tabindex'), '-1');
});

test('an untouched first date keeps the day of today, not of a shorter month', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 31, 12).getTime() });
  const s = await page();
  const f = await loanForm(s);
  type(f.node('name'), 'Sample Loan');
  f.tick();
  assert.equal(f.node('ruleDate').value, '2026-02-28');
  f.node('fromAccountId').value = s.account;
  await f.submit();
  const [rule] = await rulesOf(s.store);
  assert.deepEqual([rule.pattern.anchorDate, rule.pattern.days], ['2026-02-28', [31]]);
});

test('cancelling Edit account or Close account returns the focus to its button', async () => {
  const s = await page();
  globalThis.location.hash = `#a/${s.account}`;
  const root = document.createElement('div');
  document.body.append(root);
  const env = { location: globalThis.location, history: { replaceState() {} }, scrollTo() {} };
  await startApp({ root, store: s.store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  for (const label of ['Edit account', 'Close account']) {
    click(buttonNamed(root, label));
    click(buttonNamed(document.querySelector('dialog'), 'Cancel'));
    await settle(() => !document.querySelector('dialog'));
    assert.equal(document.activeElement, buttonNamed(root, label), label);
  }
  // Written: the header is drawn again, and the new button takes the focus.
  click(buttonNamed(root, 'Edit account'));
  type(document.querySelector('dialog [name=name]'), 'Example Main');
  document.querySelector('dialog form').fire('submit');
  await settle(() => !document.querySelector('dialog'));
  assert.equal(document.activeElement, buttonNamed(root, 'Edit account'));
});

test('debt payoff reads owed balances and keeps payment inputs locally', async () => {
  const held = await register();
  await held.ok(R.addAccount, { name: 'Example Card', type: 'credit', aprBps: 1250, openingBalanceCents: -5000,
    openingDate: '2020-01-01' });
  const s = await page(held);
  click(buttonNamed(s.root, 'Debt payoff'));
  await settle(() => s.box()?.querySelector('[name=rate]'));
  assert.equal(s.box().querySelector('[name=rate]').value, '12.5');
  assert.match(s.box().textContent, /Changing a value clears the results/);
  assert.match(s.box().textContent, /Example Card/);
  assert.match(s.box().textContent, /\$50.00/);
  s.set('rate', '0');
  s.set('minimum', '25');
  click(buttonNamed(s.box(), 'Compare plans'));
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth() + 2, 1);
  assert.ok(s.said().includes('Debt-free in ' + end.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + ' (month 2)'));
  await settle();
  assert.equal((await kept(s.store, 'payoff')).values.debts[0].minimum, '25');
});

test('both payoff plans delay for savings and show match lost during debt payments', async () => {
  const held = await register({ entries: [['2025-01-01', 79999]] });
  await held.ok(R.addAccount, { name: 'Sample Loan', type: 'loan', openingBalanceCents: -50000,
    openingDate: '2020-01-01' });
  const s = await page(held);
  click(buttonNamed(s.root, 'Debt payoff'));
  await settle(() => s.box()?.querySelector('[name=rate]'));
  assert.equal(s.box().querySelector('[name=target]').value, '1000.00');
  s.set('rate', '0');
  s.set('minimum', '100');
  const compare = () => click(buttonNamed(s.box(), 'Compare plans'));
  compare();
  assert.match(s.said(), /Enter a monthly extra/);
  s.set('extra', '100');
  compare();
  assert.match(s.said(), /shortfall: \$200.01.*full in .*?\(month 3\)/);
  assert.equal(s.said().split(/Debt-free in \w+ \d{4} \(month 4\)/).length, 3);
  assert.match(s.said(), /lose \$0.00/);
  s.set('contribution', '80');
  s.set('match', '35.01');
  compare();
  assert.equal(s.said().split('lose $140.04').length, 3);
  s.set('target', '799.99');
  compare();
  assert.match(s.said(), /Starter fund: met.*starts in .*?\(month 1\).*Debt-free in .*?\(month 3\)/);
});

test('debt comparison charts both plans only when payments cover interest', async () => {
  const held = await register();
  for (const name of ['Example Blue', 'Example Green']) {
    await held.ok(R.addAccount, { name, type: 'credit', openingBalanceCents: -50000,
      openingDate: '2020-01-01' });
  }
  const s = await page(held);
  click(buttonNamed(s.root, 'Debt payoff'));
  await settle(() => s.box()?.querySelector('[name=rate]'));
  s.set('target', '0');
  for (const field of s.box().querySelectorAll('[name=rate]')) type(field, '12');
  for (const field of s.box().querySelectorAll('[name=minimum]')) type(field, '50');
  const compare = () => click(buttonNamed(s.box(), 'Compare plans'));
  compare();
  const charts = s.box().querySelectorAll('.calc-results svg');
  assert.equal(charts.length, 1, s.said());
  assert.equal(charts[0].getAttribute('role'), 'img');
  assert.equal(charts[0].querySelectorAll('path').length, 2);
  s.set('minimum', '1');
  compare();
  assert.match(s.said(), /Minimum must exceed/);
  assert.equal(s.box().querySelector('.calc-results svg'), null);
});

test('payoff chart distinguishes plans when the larger debt has higher APR', async () => {
  const held = await register();
  for (const [name, openingBalanceCents] of [['Sample Birch', -30000], ['Sample Elm', -90000]]) {
    await held.ok(R.addAccount, { name, type: 'credit', openingBalanceCents,
      openingDate: '2020-01-01' });
  }
  const s = await page(held);
  click(buttonNamed(s.root, 'Debt payoff'));
  await settle(() => s.box()?.querySelector('[name=rate]'));
  s.set('target', '0');
  s.set('extra', '50');
  const rates = s.box().querySelectorAll('[name=rate]');
  type(rates[0], '3');
  type(rates[1], '18');
  for (const field of s.box().querySelectorAll('[name=minimum]')) type(field, '25');
  click(buttonNamed(s.box(), 'Compare plans'));
  assert.match(s.box().textContent, /Snowball \(smallest balance first\)/);
  assert.match(s.box().textContent, /Avalanche \(highest rate first\)/);
  const chart = s.box().querySelector('.calc-results svg');
  const paths = chart.querySelectorAll('path');
  assert.equal(paths.length, 2);
  assert.notEqual(paths[0].getAttribute('d'), paths[1].getAttribute('d'));
  const labels = chart.querySelectorAll('text');
  const positions = ['Snowball', 'Avalanche'].map((name, index) => {
    const label = [...labels].find(node => node.textContent.startsWith(name + ' · '));
    assert.ok(label);
    const [x, y] = paths[index].getAttribute('d').split('L').at(-1).split(' ').map(Number);
    assert.ok(Number(label.getAttribute('x')) > x);
    const baseline = Number(label.getAttribute('y'));
    assert.ok(Math.abs(baseline - y) <= 16);
    return baseline;
  });
  assert.ok(Math.abs(positions[0] - positions[1]) >= 16);
  assert.ok(![...labels].some(node => node.textContent === '0'));
});
