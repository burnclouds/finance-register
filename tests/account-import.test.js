// Adding the account while importing, and the payment-app export. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { mapRows, parseDate, parseOfx, readBankFile, suggestProfile } from '../app/js/bankfile.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { startingProfile } from '../app/js/importpreview.js';
import {
  accountName, balanceWith, bankFigure, bitcoinAccount, importWithAccounts, matchAccount, openingFrom, typeFromFile,
} from '../app/js/importaccount.js';
import { APP_CSV, HEADER, OFX } from './account-fixtures.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';

const NOW = new Date(Date.UTC(2026, 2, 1));
const later = n => new Date(NOW.getTime() + n * 1000);
const bytes = text => new TextEncoder().encode(text);
const empty = () => S.createRegister({ fileId: 'file-1' });

const statementOf = text => {
  const read = parseOfx(text);
  assert.ok(read.ok, read.reason);
  return read.statements[0];
};

test('OFX gives the institution and the end of the listed dates', () => {
  const s = statementOf(OFX());
  assert.equal(s.org, 'Example Bank');
  assert.equal(s.endDate, '2026-02-28');
  assert.equal(statementOf(OFX({ end: null })).endDate, undefined);
});

test('the type comes from the file only where it says', () => {
  assert.equal(typeFromFile('CHECKING'), 'checking');
  assert.equal(typeFromFile('SAVINGS'), 'savings');
  assert.equal(typeFromFile('MONEYMRKT'), 'savings');
  assert.equal(typeFromFile('CREDITCARD'), 'credit');
  assert.equal(typeFromFile('CREDITLINE'), 'credit');
  assert.equal(typeFromFile(''), '');
  assert.equal(typeFromFile(undefined), '');
});

test('OFX opening balance is the ledger balance less the rows from the first imported date', () => {
  const s = statementOf(OFX());
  const figure = bankFigure({ statement: s, rows: s.rows, held: [], type: 'savings' });
  assert.deepEqual([figure.settled, figure.balanceCents, figure.date], [true, 100000, '2026-02-28']);
  assert.equal(openingFrom(figure, s.rows, '2026-01-10'), 90000);
  // The first row left out: it is then inside the opening balance.
  assert.equal(openingFrom(figure, s.rows, '2026-01-20'), 87500);
  assert.equal(balanceWith(90000, s.rows, figure.date), 100000);
  assert.equal(balanceWith(90000, s.rows.slice(1), figure.date), 102500);
});

test('rows dated after the ledger date are not in its figure', () => {
  const s = statementOf(OFX({ asOf: '20260115' }));
  const figure = bankFigure({ statement: s, rows: s.rows, held: [], type: 'savings' });
  assert.equal(openingFrom(figure, s.rows, '2026-01-10'), 102500);
  assert.equal(balanceWith(102500, s.rows, figure.date), 100000);
});

test('the OFX figure is not settled where the rows may stop early, rows are held, or a card shows a positive balance', () => {
  for (const [options, held] of [[{ end: '20260201' }, []], [{ end: null }, []], [{}, [{ index: 3 }]],
    [{ card: true, ledger: '40.00' }, []]]) {
    const s = statementOf(OFX(options));
    const figure = bankFigure({ statement: s, rows: s.rows, held, type: options.card ? 'credit' : 'savings' });
    assert.equal(figure.settled, false, JSON.stringify([options, held]));
    assert.ok(figure.why);
  }
  const card = statementOf(OFX({ card: true, ledger: '-500.00' }));
  const figure = bankFigure({ statement: card, rows: card.rows, held: [], type: 'credit' });
  assert.equal(figure.settled, true);
  // Owed 600 before the rows: -25 and +125.
  assert.equal(openingFrom(figure, card.rows, '2026-01-10'), -60000);
  const none = statementOf(OFX({ ledger: null }));
  assert.equal(bankFigure({ statement: none, rows: none.rows, held: [], type: 'savings' }).balanceCents, null);
});

const csvRows = text => {
  const read = readBankFile(bytes(text));
  assert.ok(read.ok, read.reason);
  const { profile } = startingProfile(empty(), '', read);
  const mapped = mapRows(read, profile);
  assert.ok(mapped.ok, mapped.reason);
  return { ...mapped, profile };
};
const RUNNING = 'Date,Description,Amount,Balance\n';

test('a CSV running balance is used in either file order', () => {
  const lines = ['01/10/2026,Invented Grocer,-25.00,475.00', '01/10/2026,Invented Cafe,-5.00,470.00',
    '01/20/2026,Invented Pay,100.00,570.00'];
  for (const order of [lines, [...lines].reverse()]) {
    const found = csvRows(RUNNING + order.join('\n'));
    assert.equal(found.profile.balanceCol, 'Balance');
    const figure = bankFigure({ rows: found.rows, held: found.held, type: 'checking' });
    assert.deepEqual([figure.settled, figure.balanceCents, figure.date], [true, 57000, '2026-01-20']);
    assert.equal(openingFrom(figure, found.rows, '2026-01-10'), 50000);
  }
});

test('a CSV running balance of money owed is read as owed', () => {
  // Purchases are negative amounts, the balance column is what is owed.
  const found = csvRows(`${RUNNING}01/10/2026,Invented Grocer,-25.00,325.00\n01/20/2026,Invented Payment,100.00,225.00`);
  const figure = bankFigure({ rows: found.rows, held: found.held, type: 'credit' });
  assert.deepEqual([figure.settled, figure.balanceCents], [true, -22500]);
  assert.equal(openingFrom(figure, found.rows, '2026-01-10'), -30000);
  // For money held, the same column does not add up, so nothing is taken from it.
  assert.equal(bankFigure({ rows: found.rows, held: found.held, type: 'checking' }).settled, false);
});

test('a balance column that does not settle the figure is not used', () => {
  for (const [body, type] of [
    ['01/13/2026,A,-25.00,475.00\n01/20/2026,B,100.00,999.00', 'checking'],
    // One row cannot show which sign a card uses.
    ['01/13/2026,A,-25.00,325.00', 'credit'],
    ['01/13/2026,A,-25.00,\n01/20/2026,B,100.00,570.00', 'checking'],
    ['01/13/2026,A,-25.00,475.00\n01/20/2026,B,100.00,575.00', ''],
  ]) {
    const found = csvRows(RUNNING + body);
    assert.equal(bankFigure({ rows: found.rows, held: found.held, type }).settled, false, `${body} ${type}`);
  }
  const plain = csvRows('Date,Description,Amount\n01/13/2026,A,-25.00');
  assert.equal(bankFigure({ rows: plain.rows, held: [], type: 'checking' }).balanceCents, null);
});

test('the default name follows institution and type, and adds 2 where taken', () => {
  let data = empty();
  assert.equal(accountName(data, ' Example Bank ', 'savings'), 'Example Bank - Savings');
  assert.equal(accountName(data, 'Example Bank', ''), '');
  assert.equal(accountName(data, '', 'savings'), '');
  data = R.addAccount(data, { name: 'example bank - savings', type: 'savings', openingBalanceCents: 0, openingDate: '2026-01-01' }, NOW).data;
  assert.equal(accountName(data, 'Example Bank', 'savings'), 'Example Bank - Savings 2');
});

const NEW = { id: 'new-1', name: 'Example Bank - Savings', type: 'savings', openingBalanceCents: 90000, openingDate: '2026-01-10' };

const provisional = (data, id) => ({ ...data, accounts: [...data.accounts,
  S.makeAccount({ name: `\u0000${id}`, type: 'checking', openingBalanceCents: 0, openingDate: '1900-01-01' }, NOW, id)] });

const input = (data, rows, more = {}) => ({
  plan: planImport(provisional(data, 'new-1'), 'new-1', rows), choices: {}, profile: { institution: 'Example Bank' },
  importId: 'import-1', account: NEW, ...more,
});

test('the account is written with the rows, and Undo takes both back, from either line', () => {
  const data = empty();
  const rows = statementOf(OFX()).rows;
  const written = importWithAccounts(data, input(data, rows), later(1));
  assert.ok(written.ok, written.message);
  assert.equal(written.accountId, 'new-1');
  assert.equal(written.data.accounts.length, 1);
  assert.equal(S.accountBalanceCents(written.data, 'new-1'), 100000);
  const lines = changeLines(written.data, data);
  for (const collection of ['accounts', 'entries']) {
    const line = lines.find(l => l.collection === collection);
    assert.equal(line.together.length, 3, collection);
    const undone = undoLine(written.data, data, line);
    assert.ok(undone.ok, undone.message);
    assert.deepEqual([undone.data.accounts, undone.data.entries], [[], []]);
  }
});

test('an import that would add nothing makes no account', () => {
  const data = empty();
  const rows = statementOf(OFX()).rows;
  const result = importWithAccounts(data, input(data, rows, { choices: { 0: 'skip', 1: 'skip' } }), later(1));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'nothing-added');
});

test('a name taken meanwhile writes nothing', () => {
  const data = R.addAccount(empty(), { name: NEW.name, type: 'savings', openingBalanceCents: 0, openingDate: '2026-01-01' }, NOW).data;
  const result = importWithAccounts(data, input(data, statementOf(OFX()).rows), later(1));
  assert.equal(result.code, 'duplicate-name');
});

test('the account of an import is not taken back while a later entry is in it', () => {
  const data = empty();
  const written = importWithAccounts(data, input(data, statementOf(OFX()).rows), later(1));
  const added = R.addEntry(written.data, { accountId: 'new-1', date: '2026-02-01', amountCents: -100, payee: 'Typed' }, later(9));
  const line = changeLines(added.data, data).find(l => l.collection === 'accounts');
  const undone = undoLine(added.data, data, line);
  assert.equal(undone.ok, false);
  assert.equal(undone.code, 'in-use');
});

test('an account is chosen only for rows already in it; a name alone asks; else New', () => {
  const data = empty();
  const rows = statementOf(OFX()).rows;
  assert.equal(matchAccount(data, { institution: 'Example Bank', type: 'savings', rows }).id, 'new');
  const written = importWithAccounts(data, input(data, rows, {
    account: { ...NEW, name: 'Hand Named' },
  }), later(1)).data;
  assert.equal(matchAccount(written, { institution: 'Else', type: 'checking', rows }).id, 'new-1');
  const named = R.addAccount(data, { name: 'Example Bank - Savings', type: 'savings', openingBalanceCents: 0, openingDate: '2026-01-01' }, NOW);
  const byName = matchAccount(named.data, { institution: 'example bank', type: 'savings', rows });
  assert.equal(byName.id, '');
  assert.match(byName.why, /may be for Example Bank - Savings/);
  // A CSV does not say the type: the same.
  assert.equal(matchAccount(named.data, { institution: 'Example Bank', type: '', rows: [] }).id, '');
  const two = R.addAccount(named.data, { name: 'Example Bank - Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2026-01-01' }, NOW);
  assert.equal(matchAccount(two.data, { institution: 'Example Bank', type: '', rows: [] }).id, '');
  assert.equal(matchAccount(two.data, { institution: 'Example Bank', type: 'credit', rows: [] }).id, 'new');
});

// ---------------------------------------------------------------- the payment-app export

test('a date with a named zone is read as written', () => {
  assert.equal(parseDate('2026-01-05 23:59:59 EST', 'YYYY-MM-DD'), '2026-01-05');
  assert.equal(parseDate('2026-01-05 00:00:01 CDT', 'YYYY-MM-DD'), '2026-01-05');
});

test('the payment-app export loads with no column choices', () => {
  const found = csvRows(APP_CSV);
  assert.equal(found.profile.amountCol, 'Net Amount');
  assert.equal(found.profile.balanceCol, undefined);
  assert.equal(found.profile.dateFormat, 'YYYY-MM-DD');
  assert.equal(suggestProfile(HEADER.split(',')).payeeCol, 'Name of sender/receiver');
  const by = Object.fromEntries(found.rows.map(row => [row.txId, row]));
  assert.deepEqual(Object.keys(by).sort(), ['p1', 'p10', 'p11', 'p2', 'p3', 'p4', 'p5', 'p6']);
  assert.deepEqual([by.p1.payee, by.p1.cents, by.p1.elsewhere], ['Deposits', 150000, undefined]);
  assert.deepEqual([by.p3.payee, by.p3.memo], ['Invented Friend', 'lunch share']);
  assert.deepEqual([by.p4.payee, by.p4.memo], ['parking', '']);
  assert.equal(by.p10.elsewhere, 'Visa Debit 0000');
  assert.equal(by.p11.elsewhere, undefined);
  assert.equal(by.p5.bitcoin, true);
  assert.equal(by.p6.bitcoin, true);
  assert.equal(by.p2.bitcoin, undefined);
  assert.equal(found.held.length, 3);
  assert.match(found.held.map(h => h.reason).join(' '), /DECLINED.*zero.*EUR/i);
});

test('a card or bank row starts left out and may be ticked', () => {
  const data = empty();
  const item = planImport(provisional(data, 'new-1'), 'new-1', csvRows(APP_CSV).rows).items.find(i => i.row.elsewhere);
  assert.equal(item.default, 'skip');
  assert.deepEqual(item.choices, ['skip', 'add']);
});

const appInput = (data, more = {}) => ({
  ...input(data, csvRows(APP_CSV).rows, { account: { ...NEW, name: 'Payment App - Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2026-01-05' } }),
  bitcoin: { id: 'btc-1', name: 'Payment App - Bitcoin', type: 'bitcoin', openingSats: 0, openingBalanceCents: 5000, openingDate: '2026-01-09' },
  ...more,
});

test('Bitcoin buys and sells become transfers with a second account, undone with the rest', () => {
  const data = empty();
  const written = importWithAccounts(data, appInput(data), later(1));
  assert.ok(written.ok, written.message);
  assert.equal(written.data.accounts.length, 2);
  const transfers = written.data.entries.filter(e => e.type === 'transfer')
    .map(e => [e.fromAccountId, e.toAccountId, e.amountCents, e.splits]);
  assert.deepEqual(transfers.sort(), [['btc-1', 'new-1', 20000, undefined], ['new-1', 'btc-1', 100000, undefined]]);
  assert.equal(S.accountBalanceCents(written.data, 'btc-1'), 85000);
  assert.equal(S.accountSats(written.data, 'btc-1'), 800000);
  assert.equal(S.accountBalanceCents(written.data, 'new-1'), 150000 - 1250 - 2000 - 300 - 100000 + 20000 - 100);
  // The same file again: every row reads as imported.
  const again = planImport(written.data, 'new-1', csvRows(APP_CSV).rows);
  assert.deepEqual([...new Set(again.items.filter(i => !i.row.elsewhere).map(i => i.class))], ['imported']);
  for (const line of changeLines(written.data, data).filter(l => l.collection !== 'importProfiles')) {
    const undone = undoLine(written.data, data, line);
    assert.ok(undone.ok, undone.message);
    assert.deepEqual([undone.data.accounts, undone.data.entries], [[], []]);
  }
  assert.equal(bitcoinAccount(written.data, 'Payment App', 'new-1'), 'btc-1');
  assert.equal(bitcoinAccount(data, 'Payment App', 'new-1'), null);
});

test('with the Bitcoin offer unticked they are ordinary rows, and no second account is made', () => {
  const data = empty();
  const written = importWithAccounts(data, appInput(data, { bitcoin: undefined }), later(1));
  assert.ok(written.ok, written.message);
  assert.equal(written.data.accounts.length, 1);
  assert.equal(written.data.entries.filter(e => e.type === 'transfer').length, 0);
});

test('a Bitcoin account is not made when no Bitcoin row is added', () => {
  const data = empty();
  const rows = csvRows(APP_CSV).rows;
  const choices = Object.fromEntries(rows.map((row, i) => [i, row.bitcoin ? 'skip' : undefined]).filter(([, v]) => v));
  const written = importWithAccounts(data, appInput(data, { choices }), later(1));
  assert.ok(written.ok, written.message);
  assert.equal(written.data.accounts.length, 1);
});

test('an import into an existing account is as before', () => {
  const made = R.addAccount(empty(), { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2026-01-01' }, NOW);
  const rows = statementOf(OFX()).rows;
  const given = { plan: planImport(made.data, made.id, rows), choices: {}, profile: { institution: 'Example Bank' }, importId: 'i' };
  assert.deepEqual(importWithAccounts(made.data, given, later(1)).data,
    applyImport(made.data, given.plan, {}, later(1), { profile: given.profile, importId: 'i' }).data);
});

test('a later payment-app file uses the Bitcoin account already there, and Undo keeps both accounts', () => {
  const first = importWithAccounts(empty(), appInput(empty()), later(1)).data;
  const rows = csvRows([HEADER, '2026-02-02 10:00:00 EST,p20,Bitcoin Buy,USD,"-$30.00",$0,"-$30.00",BTC,"$100,000.00",0.00030000,COMPLETE,,,Your Cash'].join('\n')).rows;
  const written = importWithAccounts(first, {
    plan: planImport(first, 'new-1', rows), choices: {}, profile: { institution: 'Payment App' }, importId: 'import-2',
    transferTo: 'btc-1',
  }, later(20));
  assert.ok(written.ok, written.message);
  assert.equal(written.data.accounts.length, 2);
  assert.equal(S.accountBalanceCents(written.data, 'btc-1'), 88000);
  assert.equal(S.accountSats(written.data, 'btc-1'), 830000);
  const undone = undoLine(written.data, first, changeLines(written.data, first).find(l => l.collection === 'entries'));
  assert.ok(undone.ok, undone.message);
  assert.deepEqual([undone.data.accounts.length, undone.data.entries.length], [2, first.entries.length]);
});

test('a card balance shown as positive gives no figure to go by', () => {
  const s = statementOf(OFX({ card: true, ledger: '40.00' }));
  assert.equal(bankFigure({ statement: s, rows: s.rows, held: [], type: 'credit' }).unsigned, true);
});
