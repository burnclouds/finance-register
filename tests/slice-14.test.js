// Slice 14: Bitcoin in satoshis, retirement and investment accounts, and default account names. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse, serialize } from '../app/kit/envelopes.js';
import { liveIds, merge } from '../app/kit/merge.js';
import { mapRows, parseCsv, suggestProfile } from '../app/js/bankfile.js';
import { bitcoinAccount, importWithAccounts } from '../app/js/importaccount.js';
import { runningBalances } from '../app/js/importpreview.js';
import { planImport } from '../app/js/importing.js';
import { payeeSuggestions } from '../app/js/suggest.js';
import * as budget from '../app/js/budget.js';
import { formatSats, parseSats, plainSats, valueCents } from '../app/js/btc.js';
import { importQuestion, importShift } from '../app/js/balance.js';
import { registerCsv, monthlyCsv } from '../app/js/csv.js';
import { figuresOf, historyRecords } from '../app/js/history.js';
import { addContribution, saveBitcoin, setBitcoinPrice, updateValue } from '../app/js/investments.js';
import { reconcileView, tickedShown } from '../app/js/reconcile.js';
import * as R from '../app/js/register.js';
import { saveRule } from '../app/js/recurringcommands.js';
import * as S from '../app/js/schema.js';
import { payeeGroups, proposals, recurringPayments, transferPairs } from '../app/js/setup.js';
import { taxYears } from '../app/js/taxyear.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import * as V from '../app/js/view.js';

const { manifest } = S;
let clock = Date.UTC(2026, 4, 1);
const now = () => new Date(clock += 1000);

function device(data = S.createRegister({ fileId: 'file-14' })) {
  const d = { data };
  d.ok = (command, input) => {
    const result = command(d.data, input, now());
    assert.ok(result.ok, `${command.name}: ${result.message}`);
    d.data = result.data;
    return result;
  };
  d.no = (command, input) => {
    const result = command(d.data, input, now());
    assert.equal(result.ok, false, `${command.name} was not refused`);
    return result;
  };
  d.account = (name, type, more = {}) => d.ok(R.addAccount,
    { name, type, openingBalanceCents: 0, openingDate: '2026-01-01', ...more }).id;
  return d;
}

// Bank, a 401(k) started at 1,000.00 and a Bitcoin account holding 0.5 that cost 100.00.
function setup() {
  const d = device();
  const bank = d.account('Invented Checking', 'checking', { openingBalanceCents: 500000 });
  const k = d.account('Invented 401k', '401k', { openingBalanceCents: 100000 });
  const coin = d.account('Invented Bitcoin', 'bitcoin', { openingSats: 50_000_000, openingBalanceCents: 10000 });
  return { d, bank, k, coin };
}

test('satoshis are read and written as digits', () => {
  assert.deepEqual(parseSats('0.00123456'), { ok: true, sats: 123456 });
  assert.deepEqual(parseSats('1,000.5 BTC'), { ok: true, sats: 100_050_000_000 });
  assert.deepEqual(parseSats('-.00000001'), { ok: true, sats: -1 });
  assert.deepEqual(parseSats('0.100000000'), { ok: true, sats: 10_000_000 });
  for (const bad of ['', '0.123456789', '1e-3', 'abc', '1,00', '100000000']) assert.equal(parseSats(bad).ok, false, bad);
  assert.equal(plainSats(-123456), '-0.00123456');
  assert.equal(formatSats(100_050_000_000), '₿100,050,000,000 · 1,000.5 BTC');
  assert.equal(formatSats(null), 'unknown');
});

test('an estimate is taken in whole numbers, halves away from zero', () => {
  assert.equal(valueCents(1, 50_000_000), 1);
  assert.equal(valueCents(-1, 50_000_000), -1);
  assert.equal(valueCents(1, 49_999_999), 0);
  // The product is far above what a double holds exactly.
  assert.equal(valueCents(2_100_000_000_000_001, 100), 2_100_000_000);
  assert.equal(valueCents(Number.MAX_SAFE_INTEGER, 2e8), null);
  assert.equal(valueCents(5, undefined), null);
});

test('a value change up, down and to zero, and contributions, are in no income or spending figure', () => {
  const { d, bank, k } = setup();
  const food = d.ok(R.addCategory, { name: 'Food' }).id;
  d.ok(R.addEntry, { accountId: bank, date: '2026-02-03', payee: 'Invented Grocer', amountCents: -2500, categoryId: food });
  d.ok(R.addEntry, { accountId: bank, date: '2026-02-04', payee: 'Invented Pay', amountCents: 9000 });
  const before = () => [budget.budgetView(d.data, '2026-02'), budget.budgetView(d.data, '2026-03'),
    budget.yearReview(d.data, 2026), figuresOf(historyRecords(d.data)), monthlyCsv(d.data, '2026'),
    proposals(d.data, 2027, 2026), payeeGroups(d.data), transferPairs(d.data), recurringPayments(d.data)];
  const was = before();

  d.ok(updateValue, { accountId: k, valueCents: 120000, date: '2026-02-28' });
  d.ok(updateValue, { accountId: k, valueCents: 90000, date: '2026-03-05' });
  d.ok(updateValue, { accountId: k, valueCents: 0, date: '2026-03-20' });
  d.ok(addContribution, { accountId: k, cents: 2500, date: '2026-02-15', source: 'employee' });
  d.ok(addContribution, { accountId: k, cents: 9000, date: '2026-03-25', source: 'match' });
  // A transfer from the bank is money moved, not spent.
  d.ok(R.addTransfer, { fromAccountId: bank, toAccountId: k, amountCents: 30000, date: '2026-02-10' });
  assert.deepEqual(before(), was);
  // The amounts of the value changes are kept, so what is dated before them moves the total.
  assert.equal(S.accountBalanceCents(d.data, k), 41500);
});

test('what an investment account came to adds up, this year and in all', () => {
  const { d, bank, k } = setup();
  d.ok(R.addTransfer, { fromAccountId: bank, toAccountId: k, amountCents: 30000, date: '2025-02-10' });
  d.ok(addContribution, { accountId: k, cents: 5000, date: '2026-02-15', source: 'employee' });
  d.ok(addContribution, { accountId: k, cents: 2500, date: '2026-02-15', source: 'match' });
  d.ok(R.addTransfer, { fromAccountId: k, toAccountId: bank, amountCents: 1000, date: '2026-03-01' });
  d.ok(updateValue, { accountId: k, valueCents: 150000, date: '2026-04-01' });
  const found = V.investmentFigures(d.data, k, '2026');
  assert.equal(found.valueCents, 150000);
  assert.deepEqual(found.all, {
    transferredCents: 29000, employeeCents: 5000, matchCents: 2500, contributedCents: 36500, changeCents: 13500,
  });
  assert.equal(found.year.contributedCents, 6500);
  assert.equal(found.year.changeCents, 13500);
  assert.equal(found.startCents + found.all.contributedCents + found.all.changeCents, found.valueCents);
});

test('a value change is kept as its amount, can be edited and deleted, and takes no category', () => {
  const { d, bank, k } = setup();
  const food = d.ok(R.addCategory, { name: 'Food' }).id;
  const id = d.ok(updateValue, { accountId: k, valueCents: 120000, date: '2026-02-28' }).id;
  d.ok(R.addTransfer, { fromAccountId: bank, toAccountId: k, amountCents: 100, date: '2026-02-01' });
  assert.equal(d.data.entries.find(e => e.id === id).amountCents, 20000);
  d.no(R.editEntry, { id, categoryId: food });
  d.no(R.editEntry, { id, accountId: bank });
  d.no(R.toTransfer, { id, otherAccountId: bank });
  d.ok(R.editEntry, { id, amountCents: 25000, memo: 'statement' });
  assert.equal(S.accountBalanceCents(d.data, k), 125100);
  d.ok(R.deleteEntry, { id });
  assert.equal(S.accountBalanceCents(d.data, k), 100100);
  assert.equal(d.no(updateValue, { accountId: k, valueCents: 100100, date: '2026-03-01' }).code, 'no-change');
  assert.equal(d.no(updateValue, { accountId: k, valueCents: 1, date: '2026-03-01', shownDeltaCents: 4 }).code, 'balance-changed');
  d.no(R.addEntry, { accountId: k, date: '2026-03-01', payee: 'x', amountCents: 5 });
});

test('the same value update on two devices is one record', () => {
  const { d, k } = setup();
  const other = device(d.data);
  const input = { accountId: k, valueCents: 120000, date: '2026-02-28' };
  assert.equal(d.ok(updateValue, input).id, other.ok(updateValue, input).id);
});

test('buys, sells, received and sent move satoshis and dollars put in', () => {
  const { d, bank, coin } = setup();
  const spent = figuresOf(historyRecords(d.data));
  d.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-02-01', sats: 1_000_000, cents: 60000, otherAccountId: bank });
  d.ok(saveBitcoin, { accountId: coin, move: 'sell', date: '2026-02-02', sats: 400_000, cents: 30000, otherAccountId: bank });
  d.ok(saveBitcoin, { accountId: coin, move: 'in', date: '2026-02-03', sats: 5 });
  d.ok(saveBitcoin, { accountId: coin, move: 'out', date: '2026-02-04', sats: 1_005 });
  assert.equal(S.accountSats(d.data, coin), 50_000_000 + 1_000_000 - 400_000 + 5 - 1005);
  const found = V.bitcoinFigures(d.data, coin);
  assert.deepEqual([found.costCents, found.valueCents, found.differenceCents, found.price], [40000, null, null, null]);
  assert.deepEqual(figuresOf(historyRecords(d.data)), spent);
  assert.equal(budget.budgetView(d.data, '2026-02').uncategorised.outCents, 0);
  const rows = V.registerView(d.data, coin).rows;
  assert.deepEqual(rows.map(r => r.sats), [1_000_000, -400_000, 5, -1005]);
  assert.equal(rows.at(-1).runningSats, S.accountSats(d.data, coin));
  // Nothing can move dollars to or from it without a quantity.
  d.no(R.addTransfer, { fromAccountId: bank, toAccountId: coin, amountCents: 100, date: '2026-02-05' });
  d.no(R.addEntry, { accountId: coin, date: '2026-02-05', payee: 'x', amountCents: 5 });
  d.no(R.editAccount, { id: coin, type: 'savings' });
  d.no(R.editAccount, { id: bank, type: 'bitcoin' });
  d.no(R.editAccount, { id: bank, type: 'ira' });
});

test('a Bitcoin record is edited from its account, and keeps what a reconciled one asks', () => {
  const { d, bank, coin } = setup();
  const id = d.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-02-01', sats: 100, cents: 6000, otherAccountId: bank }).id;
  d.no(R.editTransfer, { id, amountCents: 5 });
  d.no(R.toEntry, { id, accountId: bank });
  d.no(saveBitcoin, { id, accountId: coin, move: 'sell', date: '2026-02-01', sats: 100, cents: 6000, otherAccountId: bank });
  d.ok(saveBitcoin, { id, accountId: coin, move: 'buy', date: '2026-02-02', sats: 200, cents: 6000, otherAccountId: bank });
  assert.equal(S.accountSats(d.data, coin), 50_000_200);
  d.ok(R.setStatus, { id, accountId: coin, value: 'reconciled' });
  const asked = d.no(saveBitcoin, { id, accountId: coin, move: 'buy', date: '2026-02-02', sats: 300, cents: 6000, otherAccountId: bank });
  assert.equal(asked.code, 'needs-confirmation');
});

test('the price is the latest of the one typed and the latest trade, and value is unknown with neither', () => {
  const { d, bank, coin } = setup();
  assert.equal(V.accountList(d.data).find(a => a.id === coin).balanceCents, null);
  const buy = d.ok(saveBitcoin, {
    accountId: coin, move: 'buy', date: '2026-02-01', sats: 100, cents: 6000, otherAccountId: bank, priceCents: 6_000_000,
  }).id;
  assert.equal(V.bitcoinFigures(d.data, coin).price.cents, 6_000_000);
  d.ok(setBitcoinPrice, { accountId: coin, priceCents: 9_000_000, priceDate: '2026-03-01' });
  assert.deepEqual(V.bitcoinFigures(d.data, coin).price, { cents: 9_000_000, date: '2026-03-01', typed: true });
  d.ok(saveBitcoin, {
    id: buy, accountId: coin, move: 'buy', date: '2026-04-01', sats: 100, cents: 6000, otherAccountId: bank,
  });
  const found = V.bitcoinFigures(d.data, coin);
  assert.equal(found.price.cents, 6_000_000);
  assert.equal(found.valueCents, valueCents(50_000_100, 6_000_000));
  assert.equal(found.differenceCents, found.valueCents - 16000);
});

test('an opening quantity with no cost leaves the difference unknown', () => {
  const d = device();
  const coin = d.account('C', 'bitcoin', { openingSats: 100_000_000, openingCostUnknown: true });
  d.ok(setBitcoinPrice, { accountId: coin, priceCents: 500, priceDate: '2026-03-01' });
  const found = V.bitcoinFigures(d.data, coin);
  assert.deepEqual([found.costKnown, found.valueCents, found.differenceCents], [false, 500, null]);
});

test('a current quantity works the opening one back, with its cost', () => {
  const { d, bank } = setup();
  const coin = d.account('C', 'bitcoin', { openingSats: 0 });
  d.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-02-01', sats: 100, cents: 600, otherAccountId: bank });
  d.ok(R.editAccount, { id: coin, openingSats: 1000, openingBalanceCents: 900, balanceDate: '2026-03-01' });
  const account = d.data.accounts.find(a => a.id === coin);
  assert.deepEqual([account.openingSats, account.openingBalanceCents], [900, 300]);
  assert.equal(S.accountSats(d.data, coin), 1000);
  assert.ok(importQuestion(account, [{ date: '2026-02-20', cents: 0 }]));
});

test('groups: cash, debts and investments are apart, and an unknown value is named, not counted as zero', () => {
  const { d, k, coin } = setup();
  d.account('Invented Card', 'credit', { openingBalanceCents: -700 });
  let groups = V.accountGroups(V.accountList(d.data));
  assert.deepEqual(groups.map(g => [g.id, g.totalCents]), [['cash', 500000], ['debts', -700], ['invested', 100000]]);
  assert.deepEqual(groups[2].unknown, ['Invented Bitcoin']);
  d.ok(setBitcoinPrice, { accountId: coin, priceCents: 200, priceDate: '2026-03-01' });
  groups = V.accountGroups(V.accountList(d.data));
  assert.deepEqual([groups[2].totalCents, groups[2].estimate, groups[2].unknown], [100100, true, []]);
  assert.ok(k);
});

test('closing goes by the Bitcoin held, not the dollars', () => {
  const { d, bank, coin } = setup();
  d.ok(saveBitcoin, { accountId: coin, move: 'sell', date: '2026-02-01', sats: 50_000_000, cents: 90000, otherAccountId: bank });
  assert.equal(S.accountBalanceCents(d.data, coin), -80000);
  d.ok(R.closeAccount, { id: coin, closedDate: '2026-03-01' });
  assert.deepEqual(V.warnings(d.data).closedWithBalance, []);
  d.ok(R.reopenAccount, { id: coin });
  d.ok(saveBitcoin, { accountId: coin, move: 'in', date: '2026-03-02', sats: 7 });
  const asked = d.no(R.closeAccount, { id: coin, closedDate: '2026-03-03' });
  assert.deepEqual([asked.code, asked.sats], ['nonzero-balance', 7]);
  d.no(R.closeAccount, { id: coin, closedDate: '2026-03-03', settle: 'adjust', balanceCents: 7 });
  d.ok(R.closeAccount, { id: coin, closedDate: '2026-03-03', override: true, balanceCents: 7 });
  assert.equal(V.warnings(d.data).closedWithBalance[0].sats, 7);
  assert.deepEqual(S.closedWithBalance(d.data), V.warnings(d.data).closedWithBalance);
});

test('closing a 401(k) by an adjustment records a value change', () => {
  const { d, k } = setup();
  d.ok(R.closeAccount, { id: k, closedDate: '2026-03-01', settle: 'adjust', balanceCents: 100000 });
  assert.equal(d.data.entries[0].flow, 'value');
  assert.equal(figuresOf(historyRecords(d.data)).count, 0);
});

test('reconciling: Bitcoin in satoshis, a 401(k) adjustment as a value change, and the years close', () => {
  const { d, k, coin } = setup();
  d.ok(saveBitcoin, { accountId: coin, move: 'in', date: '2026-02-01', sats: 100 });
  let view = reconcileView(d.data, coin, 50_000_100);
  assert.deepEqual([view.unit, view.countedCents, view.differenceCents], ['sats', 50_000_000, 100]);
  d.ok(R.tickThrough, { accountId: coin, through: '2026-03-01', expected: view.rows.map(r => r.id) });
  view = reconcileView(d.data, coin, 50_000_150);
  assert.equal(view.differenceCents, 50);
  d.ok(R.addAdjustment, {
    accountId: coin, statementDate: '2026-03-01', endingBalanceCents: 50_000_150, differenceCents: 50, reason: 'missed',
  });
  view = reconcileView(d.data, coin, 50_000_150);
  d.ok(R.finishReconcile, {
    accountId: coin, statementDate: '2026-03-01', endingBalanceCents: 50_000_150, ticked: tickedShown(view),
  });
  const years = taxYears(V.registerView(d.data, coin), [], '2027');
  assert.deepEqual(years.closed, [{ year: '2026', startCents: 50_000_000, endCents: 50_000_150 }]);
  assert.equal(years.start.cents, 50_000_150);

  d.ok(R.addAdjustment, {
    accountId: k, statementDate: '2026-03-01', endingBalanceCents: 100500, differenceCents: 500, reason: 'r',
  });
  assert.equal(d.data.entries.at(-1).flow, 'value');
});

test('repeating items: none for Bitcoin, only transfers for an investment account', () => {
  const { d, bank, k, coin } = setup();
  const pattern = { frequency: 'monthlyDate', interval: 1, anchorDate: '2026-06-01', days: [1], weekend: 'keep', endRule: { type: 'never' } };
  const entry = accountId => ({ type: 'entry', accountId, payee: 'p', memo: '', amountCents: 100, splits: [] });
  const to = toAccountId => ({ type: 'transfer', fromAccountId: bank, toAccountId, amountCents: 100, chargeCents: 0, memo: '' });
  d.no(saveRule, { template: entry(k), pattern, today: '2026-05-01' });
  d.no(saveRule, { template: entry(coin), pattern, today: '2026-05-01' });
  d.no(saveRule, { template: to(coin), pattern, today: '2026-05-01' });
  d.ok(saveRule, { template: to(k), pattern, today: '2026-05-01' });
});

test('CSV shows the quantity and names what a record is', () => {
  const { d, bank, k, coin } = setup();
  d.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-02-01', sats: 123456, cents: 6000, otherAccountId: bank });
  d.ok(updateValue, { accountId: k, valueCents: 100500, date: '2026-02-28' });
  const none = { text: '', categoryId: '', status: '', dateFrom: '', dateTo: '' };
  const [head, ...lines] = registerCsv(d.data, { accountId: coin, filters: none }).text.trim().split('\r\n');
  assert.match(head, /BTC,BTC balance$/);
  assert.match(lines[0], /,Transfer,.*,0\.00123456,0\.50123456$/);
  assert.match(registerCsv(d.data, { accountId: k, filters: none }).text, /,Value change,/);
  assert.doesNotMatch(registerCsv(d.data, { accountId: bank, filters: none }).text, /BTC balance/);
  assert.match(registerCsv(d.data, { accountId: '', filters: none }).text, /,BTC\r\n/);
});

test('merge and Undo keep satoshis and prices, and a file round trips', () => {
  const { d, bank, coin } = setup();
  const saved = d.data;
  const other = device(saved);
  d.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-02-01', sats: 100, cents: 6000, otherAccountId: bank });
  d.ok(setBitcoinPrice, { accountId: coin, priceCents: 9_000_000, priceDate: '2026-03-01' });
  other.ok(saveBitcoin, { accountId: coin, move: 'in', date: '2026-02-02', sats: 7 });
  const merged = merge(d.data, other.data, manifest, { now: now().toISOString() });
  assert.deepEqual(merged.report.conflicts, []);
  assert.equal(S.accountSats(merged.result, coin), 50_000_107);
  assert.equal(V.bitcoinFigures(merged.result, coin).price.cents, 9_000_000);
  const read = parse(serialize(merged.result), manifest);
  assert.ok(read.ok, read.message);
  assert.equal(S.accountSats(read.data, coin), 50_000_107);
  let data = d.data;
  for (let lines = changeLines(data, saved); lines.length; lines = changeLines(data, saved)) {
    const undone = undoLine(data, saved, lines[0]);
    assert.ok(undone.ok, undone.message);
    data = undone.data;
  }
  assert.equal(S.accountSats(data, coin), 50_000_000);
  assert.equal(data.accounts.find(a => a.id === coin).priceCents, undefined);
  assert.equal(liveIds(data, manifest).get('entries').size, 0);
});

test('the file format refuses a category on a balance record and a price without its date', () => {
  const { d, k, coin } = setup();
  d.ok(updateValue, { accountId: k, valueCents: 1, date: '2026-02-28' });
  const bad = change => {
    const copy = structuredClone(d.data);
    change(copy);
    return parse(serialize(copy), manifest).ok;
  };
  assert.equal(bad(() => {}), true);
  assert.equal(bad(c => { c.entries[0].splits = [{ categoryId: 'x', amountCents: c.entries[0].amountCents }]; }), false);
  assert.equal(bad(c => { c.accounts.find(a => a.id === coin).priceCents = 5; }), false);
  assert.equal(bad(c => { delete c.accounts.find(a => a.id === coin).openingSats; }), false);
  assert.equal(bad(c => { c.entries[0].sats = 0.5; }), false);
});

// ---------------------------------------------------------------- the payment-app export

const HEAD = 'Date,Transaction ID,Transaction Type,Currency,Amount,Fee,Net Amount,Asset Type,Asset Price,Asset Amount,Status,Notes,Name of sender/receiver,Account';
const appLine = (day, id, type, { currency = 'USD', net, qty = '', status = 'COMPLETE', account = 'Your Cash', fee = '$0' }) => [
  `2026-03-${day} 10:00:00 EST`, id, type, currency, `"${net}"`, `"${fee}"`, `"${net}"`, 'BTC', '"$100,000.00"', qty, status, '', '',
  account].join(',');
const appRows = (...lines) => {
  const table = parseCsv([HEAD, ...lines].join('\n'));
  return mapRows(table, { ...suggestProfile(table.header), dateFormat: 'YYYY-MM-DD' });
};
const BUY = appLine('02', 'b1', 'Bitcoin Buy', { net: '-$100.00', qty: '0.00100000', fee: '$1.75' });
const SELL = appLine('03', 'b2', 'Bitcoin Sell', { net: '$40.00', qty: '0.00040000' });
const OUT = appLine('04', 'b3', 'Bitcoin Withdrawal', { currency: 'BTC', net: '-0.00010000', qty: '0.00010000' });
const IN = appLine('05', 'b4', 'Bitcoin Deposit', { currency: 'BTC', net: '0.00000005' });
const CARD = appLine('06', 'b5', 'Bitcoin Buy', { net: '-$10.00', qty: '0.00010000', account: 'Visa Debit 0000' });

test('import rows: quantity, price and fee of a trade; a row in BTC moves quantity only', () => {
  const found = appRows(BUY, SELL, OUT, IN, appLine('07', 'b6', 'Bitcoin Buy', { net: '-$5.00' }),
    appLine('08', 'b7', 'Bitcoin Withdrawal', { currency: 'BTC', net: '-0.001', qty: '0.001', status: 'FAILED' }));
  const by = Object.fromEntries(found.rows.map(row => [row.txId, row]));
  assert.deepEqual([by.b1.cents, by.b1.sats, by.b1.priceCents, by.b1.fee], [-10000, 100000, 10_000_000, 175]);
  assert.match(by.b1.memo, /0\.001 BTC, at \$100,000\.00, fee \$1\.75/);
  assert.deepEqual([by.b2.cents, by.b2.sats], [4000, -40000]);
  assert.deepEqual([by.b3.cents, by.b3.sats, by.b3.coinOnly], [0, -10000, true]);
  assert.deepEqual([by.b4.cents, by.b4.sats], [0, 5]);
  assert.equal(found.held.length, 2);
  assert.match(found.held.map(h => h.reason).join(' '), /quantity.*FAILED/);
});

function imported(d, rows, account, coinId, choices = {}, importId = 'i1') {
  const plan = planImport(d.data, account, rows);
  assert.ok(plan.ok, plan.message);
  const result = d.ok(importWithAccounts, { plan, choices, importId, transferTo: coinId });
  return { plan, result };
}

test('import: trades are transfers with quantities, the rest entries on the Bitcoin account, and nothing doubles', () => {
  const { d, bank, coin } = setup();
  const spent = figuresOf(historyRecords(d.data));
  const rows = appRows(BUY, SELL, OUT, IN, CARD).rows;
  // The card's row is ticked: its quantity goes to the Bitcoin account.
  imported(d, rows, bank, coin, { [rows.findIndex(r => r.elsewhere)]: 'add' });
  assert.equal(S.accountSats(d.data, coin), 50_000_000 + 100000 - 40000 - 10000 + 5 + 10000);
  assert.equal(S.accountBalanceCents(d.data, bank), 500000 - 10000 + 4000);
  assert.equal(S.accountBalanceCents(d.data, coin), 10000 + 10000 - 4000 + 1000);
  assert.deepEqual(figuresOf(historyRecords(d.data)), spent);
  assert.equal(V.bitcoinFigures(d.data, coin).price.cents, 10_000_000);
  const again = planImport(d.data, bank, rows);
  assert.deepEqual(again.items.map(i => i.class), rows.map(() => 'imported'));
  assert.deepEqual(again.items.map(i => i.default), rows.map(() => 'skip'));
});

test('import: a withdrawal typed by hand is asked about, and with no Bitcoin account it is left out and counted', () => {
  const { d, bank, coin } = setup();
  d.ok(saveBitcoin, { accountId: coin, move: 'out', date: '2026-03-04', sats: 10000 });
  const rows = appRows(OUT).rows;
  const [item] = planImport(d.data, bank, rows).items;
  assert.deepEqual([item.class, item.default, item.choices], ['entered', null, ['skip', 'add']]);
  const other = setup();
  const { result } = imported(other.d, rows, other.bank, undefined);
  assert.equal(result.coinsLeft, 1);
  assert.equal(other.d.data.entries.length, 0);
});

test('import: a trade of another quantity is not taken for one already there, and no file goes into a balance account', () => {
  const { d, bank, k, coin } = setup();
  d.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-03-02', sats: 5, cents: 10000, otherAccountId: bank });
  const rows = appRows(BUY).rows;
  assert.equal(planImport(d.data, bank, rows).items[0].class, 'new');
  assert.equal(planImport(d.data, k, rows).code, 'balance-record');
  assert.equal(planImport(d.data, coin, rows).code, 'balance-record');
});

// ---------------------------------------------------------------- the other places figures come from

test('suggestions, repeating candidates and setup take no notice of balance records', () => {
  const { d, k, coin } = setup();
  d.ok(updateValue, { accountId: k, valueCents: 200000, date: '2026-02-28' });
  d.ok(addContribution, { accountId: k, cents: 5000, date: '2026-02-15', source: 'match' });
  d.ok(saveBitcoin, { accountId: coin, move: 'in', date: '2026-02-03', sats: 5 });
  assert.deepEqual(payeeSuggestions(d.data, ''), []);
  assert.deepEqual(payeeGroups(d.data).groups, []);
  assert.deepEqual(recurringPayments(d.data), recurringPayments(setup().d.data));
  assert.deepEqual(figuresOf(historyRecords(d.data)).count, 0);
});

// The build of the last commit, which is what is published.
test('the committed build refuses a file that holds Bitcoin, and says why', async t => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'old-build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('sh', ['-c', `git -C "$0" archive db313b2 app | tar x -C "$1"`, root, dir]);
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const old = await import(join(dir, 'app/js/schema.js'));
  const envelopes = await import(join(dir, 'app/kit/envelopes.js'));
  const { d, bank, coin } = setup();
  d.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-02-01', sats: 100, cents: 6000, otherAccountId: bank });
  const read = envelopes.parse(serialize(d.data), old.manifest);
  assert.equal(read.ok, false);
});

test('Undo of an import that moved an opening quantity puts it back', () => {
  const d = device();
  const bank = d.account('Invented Checking', 'checking', { openingBalanceCents: 500000, balanceDate: '2026-04-01' });
  const coin = d.account('Invented Bitcoin', 'bitcoin', { openingSats: 300000, balanceDate: '2026-04-01' });
  const saved = d.data;
  const rows = appRows(BUY).rows;
  const plan = planImport(d.data, bank, rows);
  const given = { plan, choices: {}, importId: 'i2', transferTo: coin };
  assert.equal(d.no(importWithAccounts, given).code, 'include-unanswered');
  const change = id => importShift(d.data.accounts.find(a => a.id === id),
    [{ date: '2026-03-02', cents: id === bank ? -10000 : 10000, ...(id === coin && { sats: 100000 }) }], 'all').changes;
  d.ok(importWithAccounts, { ...given, includes: {
    [bank]: { answer: 'all', ...change(bank) }, [coin]: { answer: 'all', ...change(coin) },
  } });
  assert.equal(S.accountSats(d.data, coin), 300000);
  assert.equal(d.data.accounts.find(a => a.id === coin).openingSats, 200000);
  let data = d.data;
  for (let lines = changeLines(data, saved).filter(l => l.collection === 'entries'); lines.length;
    lines = changeLines(data, saved).filter(l => l.collection === 'entries')) {
    const undone = undoLine(data, saved, lines[0]);
    assert.ok(undone.ok, undone.message);
    data = undone.data;
  }
  assert.equal(data.accounts.find(a => a.id === coin).openingSats, 300000);
  assert.equal(S.accountSats(data, coin), 300000);
});

test('a later file finds the Bitcoin account though an older savings account had the plain name', () => {
  const d = device();
  d.account('Payment App - Bitcoin', 'savings');
  const coin = d.account('Payment App - Bitcoin 2', 'bitcoin');
  assert.equal(bitcoinAccount(d.data, 'Payment App'), coin);
  assert.equal(bitcoinAccount(d.data, 'Other'), null);
});

// ---------------------------------------------------------------- the balance after each row

test('running balances: the register first on a day, then the file in time order', () => {
  const found = runningBalances(1000, [{ id: 'a', date: '2026-03-02', amount: -100 }, { id: 'b', date: '2026-03-05', amount: 50 }],
    [{ index: 0, date: '2026-03-03', amount: -5, order: 2 }, { index: 1, date: '2026-03-02', amount: -1, order: 1 },
      { index: 2, date: '2026-03-02', amount: -2, order: 0 }, { index: 3, date: '2026-03-09', amount: 7, order: 3 }]);
  assert.deepEqual([...found.byId], [['a', 900], ['b', 942]]);
  assert.deepEqual([found.byIndex.get(2), found.byIndex.get(1), found.byIndex.get(0), found.byIndex.get(3)],
    [898, 897, 892, 949]);
  assert.equal(runningBalances(Number.MAX_SAFE_INTEGER, [], [{ index: 0, date: '2026-01-01', amount: 1, order: 0 }]).byIndex.get(0), null);
});

test('rows of one day keep the file’s order in the register, for a file that runs newest first too', () => {
  for (const rows of [['First', 'Second', 'Third'], ['Third', 'Second', 'First']]) {
    const d = device();
    const bank = d.account('C', 'checking');
    const newest = rows[0] === 'Third';
    const list = rows.map(payee => ({ date: '2026-03-02', payee, cents: -1, txId: `z-${{ First: 3, Second: 2, Third: 1 }[payee]}` }));
    // An earlier day at the end tells a newest-first file.
    list[newest ? 'push' : 'unshift']({ date: '2026-03-01', payee: 'Before', cents: -1, txId: 'z-0' });
    if (newest) list.unshift({ date: '2026-03-03', payee: 'After', cents: -1, txId: 'z-9' });
    d.ok(importWithAccounts, { plan: planImport(d.data, bank, list), choices: {}, importId: 'i' });
    assert.deepEqual(V.registerView(d.data, bank).rows.map(r => r.payee).filter(p => p !== 'After'),
      ['Before', 'First', 'Second', 'Third']);
  }
});

test('value changes, contributions and Bitcoin together: merge, Undo, the years and every figure', () => {
  const { d, bank, k, coin } = setup();
  d.ok(R.addEntry, { accountId: bank, date: '2026-02-01', payee: 'Invented Grocer', amountCents: -2500 });
  const saved = d.data;
  const other = device(saved);
  const figures = data => [budget.budgetView(data, '2026-02'), budget.yearReview(data, 2026),
    figuresOf(historyRecords(data)), monthlyCsv(data, '2026'), proposals(data, 2027, 2026), payeeGroups(data),
    transferPairs(data), recurringPayments(data), payeeSuggestions(data)];
  const was = figures(saved);
  d.ok(updateValue, { accountId: k, valueCents: 120000, date: '2026-02-28' });
  d.ok(saveBitcoin, { accountId: coin, move: 'in', date: '2026-02-03', sats: 5 });
  other.ok(addContribution, { accountId: k, cents: 2500, date: '2026-02-15', source: 'match' });
  other.ok(saveBitcoin, { accountId: coin, move: 'buy', date: '2026-02-04', sats: 100, cents: 600, otherAccountId: bank });
  const merged = merge(d.data, other.data, manifest, { now: now().toISOString() });
  assert.deepEqual(merged.report.conflicts, []);
  assert.equal(S.accountBalanceCents(merged.result, k), 122500);
  assert.equal(S.accountSats(merged.result, coin), 50_000_105);
  assert.deepEqual(figures(merged.result), was);
  for (const id of [k, coin]) {
    const years = taxYears(V.registerView(merged.result, id), [], '2027');
    assert.deepEqual([...years.open], [['2026', 2]], id);
  }
  let data = merged.result;
  for (let lines = changeLines(data, saved); lines.length; lines = changeLines(data, saved)) {
    const undone = undoLine(data, saved, lines[0]);
    assert.ok(undone.ok, undone.message);
    data = undone.data;
  }
  assert.equal(liveIds(data, manifest).get('entries').size, 1);
  assert.equal(S.accountBalanceCents(data, k), 100000);
});
