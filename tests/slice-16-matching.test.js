// Slice 16 task 4: import and matching of paycheck deposits, payers that are never transfers, and proposals in both
// readings of the budget. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { liveIds, merge } from '../app/kit/merge.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { CLASS_WORDS, classWords, itemFlags, itemMark, paycheckNotes } from '../app/js/importpreview.js';
import * as N from '../app/js/nottransfers.js';
import * as P from '../app/js/paycheckcommands.js';
import { saveGroup } from '../app/js/payeegroups.js';
import { paycheckProblems } from '../app/js/paychecks.js';
import { queue } from '../app/js/recurring.js';
import { acceptItem, answerItem, ruleToken, saveRule } from '../app/js/recurringcommands.js';
import * as S from '../app/js/schema.js';
import * as G from '../app/js/setup.js';
import { transferBoard } from '../app/js/transfers.js';

const { manifest } = S;
let clock = Date.UTC(2026, 2, 1);
const now = () => new Date(clock += 1000);
const at = () => new Date(clock += 1000).toISOString();

const account = (id, type = 'checking') => S.makeAccount(
  { name: `Example ${id}`, type, openingBalanceCents: 0, openingDate: '2024-01-01' }, at(), id,
);
const category = (id, kind = 'expense', more = {}) => S.makeCategory({ name: `Example ${id}`, kind, ...more }, at(), id);
const entry = (id, accountId, amountCents, more = {}) => S.makeEntry(
  { accountId, date: '2026-03-13', payee: 'EXAMPLE CO PAYROLL 1234', amountCents, ...more }, at(), id,
);
const transfer = (id, fromAccountId, toAccountId, amountCents, more = {}) => S.makeTransfer(
  { fromAccountId, toAccountId, amountCents, date: '2026-03-13', ...more }, at(), id,
);
const register = (more = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('chk'), account('sav', 'savings'), account('other')],
  categories: [category('pay', 'income'), category('fed'), category('food')],
  ...more,
});

const line = (kind, amountCents, more = {}) => ({ kind, label: kind, amountCents, ...more });
const ok = (data, command, input) => {
  const result = command(data, input, now());
  assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
  return result;
};
// A paycheck of 1,000.00 with 200.00 of tax and one deposit of 800.00 added to checking.
const paid = (data = register(), more = {}) => ok(data, P.savePaycheck, {
  date: '2026-03-13', employer: 'Example Co',
  lines: [line('earning', 100000, { categoryId: 'pay' }), line('tax', 20000, { categoryId: 'fed' })],
  deposits: [{ accountId: 'chk', part: 'deposit', amountCents: 80000, payee: 'EXAMPLE CO PAYROLL 1234' }],
  ...more,
}).data;
const deposit = data => data.entries.find(r => r.paycheckId !== undefined && r.accountId === 'chk');
const row = (date, cents, payee = 'EXAMPLE CO PAYROLL 1234', more = {}) => (
  { date, cents, payee, memo: '', fitid: `f-${date}-${cents}-${payee}`, ...more });
const plan = (data, rows, accountId = 'chk') => {
  const found = planImport(data, accountId, rows);
  assert.ok(found.ok, found.message);
  return found;
};
const apply = (data, found, choices = {}) => {
  const result = applyImport(data, found, choices, now());
  assert.ok(result.ok, `${result.code} ${result.message}`);
  return result;
};
const live = data => data.entries.filter(r => liveIds(data, manifest).get('entries').has(r.id));

// ---------------------------------------------------------------- import after the paycheck

test('a deposit of the same amount is offered at 0, 3, 9 days and not at 11', () => {
  const data = paid();
  for (const [date, cls] of [['2026-03-13', 'possible'], ['2026-03-16', 'possible'], ['2026-03-22', 'repeating'],
    ['2026-03-24', 'new']]) {
    const [item] = plan(data, [row(date, 80000)]).items;
    assert.equal(item.class, cls, date);
    if (cls === 'new') continue;
    assert.equal(item.target.id, deposit(data).id);
    assert.equal(item.default, null, date);
    assert.deepEqual(item.paycheck, { id: deposit(data).paycheckId, date: '2026-03-13' });
  }
});

test('the wording names the paycheck, not a repeating entry', () => {
  const [item] = plan(paid(), [row('2026-03-22', 80000)]).items;
  assert.equal(classWords(item), 'May be a deposit of the paycheck of 2026-03-13');
  assert.equal(classWords({ class: 'repeating' }), CLASS_WORDS.repeating);
  assert.notEqual(itemMark(item), itemMark({ ...item, paycheck: undefined }));
  assert.ok(!itemFlags(item).some(text => /repeating/i.test(text)));
});

test('another amount from the employer offers the bank’s, and the paycheck is then off', () => {
  const data = paid();
  const found = plan(data, [row('2026-03-20', 79500)]);
  assert.equal(found.items[0].class, 'repeating');
  assert.deepEqual(found.items[0].choices, ['match-bank', 'match', 'add']);
  const result = apply(data, found, { 0: 'match-bank' });
  assert.equal(live(result.data).length, 1);
  assert.equal(deposit(result.data).amountCents, 79500);
  assert.equal(deposit(result.data).paycheckId, deposit(data).paycheckId);
  assert.deepEqual(result.paychecks, [{ paycheckId: deposit(data).paycheckId, cents: 500 }]);
  assert.deepEqual(result.unmatchedPaycheck, []);
});

test('the same amount from another payee is asked about up to 10 days', () => {
  const data = paid();
  for (const date of ['2026-03-13', '2026-03-23']) {
    const [item] = plan(data, [row(date, 80000, 'DIRECT DEP 999')]).items;
    assert.equal(item.class, 'maybe', date);
    assert.equal(item.paycheck.date, '2026-03-13');
  }
});

test('another amount and another payee is added as new, and the deposit is said to be unmatched', () => {
  const data = paid();
  const found = plan(data, [row('2026-03-14', 12345, 'SOMEONE ELSE')]);
  assert.equal(found.items[0].class, 'new');
  const result = apply(data, found);
  assert.deepEqual(result.unmatchedPaycheck, [deposit(data).id]);
  // A file of another time says nothing of it.
  const later = plan(data, [row('2026-06-01', 12345, 'SOMEONE ELSE')]);
  assert.deepEqual(apply(data, later).unmatchedPaycheck, []);
});

test('a deposit of a deleted paycheck is an ordinary entry', () => {
  let data = paid();
  const id = deposit(data).paycheckId;
  data = { ...data, paychecks: [] };
  assert.equal(deposit(data).paycheckId, id);
  const [item] = plan(data, [row('2026-03-22', 80000)]).items;
  assert.equal(item.class, 'new');
});

test('the same file twice changes nothing', () => {
  const data = paid();
  const rows = [row('2026-03-19', 80000)];
  const first = apply(data, plan(data, rows), { 0: 'match' }).data;
  const again = plan(first, rows);
  assert.equal(again.items[0].class, 'imported');
  assert.equal(live(apply(first, again).data).length, 1);
});

test('the same file on two devices merges to one deposit', () => {
  const data = paid();
  const rows = [row('2026-03-19', 80000)];
  const one = apply(data, plan(data, rows), { 0: 'match' }).data;
  const two = apply(data, plan(data, rows), { 0: 'match' }).data;
  const merged = merge(one, two, manifest).result;
  assert.equal(live(merged).length, 1);
  assert.equal(deposit(merged).amountCents, 80000);
});

test('a same-day entry of the amount is offered before a paycheck deposit 9 days off', () => {
  let data = paid();
  data = { ...data, entries: [...data.entries, entry('typed', 'chk', 80000, { date: '2026-03-22', payee: 'Refund' })] };
  const [item] = plan(data, [row('2026-03-22', 80000, 'DIRECT DEP 999')]).items;
  assert.equal(item.target.id, 'typed');
  assert.equal(item.paycheck, undefined);
});

test('a payee group name typed as the deposit payee matches the bank text', () => {
  let data = paid(register(), {
    deposits: [{ accountId: 'chk', part: 'deposit', amountCents: 80000, payee: 'Example Co' }],
  });
  data = ok(data, saveGroup, { rules: [{ match: 'contains', text: 'EXCO DIRECT' }], name: 'Example Co' }).data;
  const [item] = plan(data, [row('2026-03-20', 79000, 'EXCO DIRECT 5551')]).items;
  assert.equal(item.class, 'repeating');
  assert.equal(item.target.id, deposit(data).id);
});

test('a deposit already there under the payee group is found by the paycheck', () => {
  let data = register({ entries: [entry('bank', 'chk', 70000, { payee: 'EXCO DIRECT 5551' })] });
  data = ok(data, saveGroup, { rules: [{ match: 'contains', text: 'EXCO DIRECT' }], name: 'Example Co' }).data;
  const found = P.depositCandidates(data, { accountId: 'chk', amountCents: 80000, date: '2026-03-13', employer: 'Example Co' });
  assert.deepEqual(found.map(one => one.id), ['bank']);
});

test('a repeating rule’s entry is linked, not doubled, whether it comes before or after the paycheck', () => {
  const posted = entry('rec:r1:2026-03-13', 'chk', 80000);
  // Before: the paycheck takes the posted entry.
  const data = register({ entries: [posted] });
  const linked = ok(data, P.savePaycheck, {
    date: '2026-03-13', employer: 'Example Co',
    lines: [line('earning', 80000, { categoryId: 'pay' })], deposits: [{ entryId: posted.id }],
  }).data;
  assert.equal(live(linked).length, 1);
  for (const [date, cents] of [['2026-03-14', 80000], ['2026-03-20', 80000], ['2026-03-20', 81000]]) {
    const [item] = plan(linked, [row(date, cents)]).items;
    assert.equal(item.target.id, posted.id, `${date} ${cents}`);
    assert.ok(item.paycheck, `${date} ${cents}`);
  }
  // After: the deposit the paycheck added stands where the rule would post, and the bank's row matches it once.
  const after = paid();
  const found = plan(after, [row('2026-03-13', 80000), row('2026-03-14', 80000)]);
  assert.equal(found.items.filter(item => item.target?.id === deposit(after).id).length, 1);
});

// ---------------------------------------------------------------- linked entries are never paired

test('linked entries are in no pair, board, hand pick or other half', () => {
  let data = paid();
  const d = deposit(data).id;
  data = { ...data, entries: [...data.entries, entry('out', 'sav', -80000, { payee: 'Transfer to checking' })] };
  assert.deepEqual(G.transferPairs(data).pairs, []);
  const board = transferBoard(data, { picks: { out: d } });
  assert.deepEqual(board.cards, []);
  assert.ok(!board.usable.some(r => r.id === d));
  assert.ok(!board.loose.some(one => one.id === d));
  assert.equal(G.applyPairs(data, { pairs: [{ outId: 'out', inId: d, byHand: true }] }, now()).ok, false);
  // The deposit is still said to be there: adding this half would count the money twice.
  const half = G.addOtherHalf(data, { entryId: 'out', otherAccountId: 'chk' }, now());
  assert.equal(half.code, 'may-be-there');
  assert.deepEqual(half.entryIds, [d]);
});

// ---------------------------------------------------------------- never a transfer

const pairable = (more = []) => register({
  entries: [
    entry('out', 'sav', -5000, { payee: 'Transfer to checking' }),
    entry('in', 'chk', 5000, { payee: 'ZELLE FROM PAT SMITH 884412' }),
    ...more,
  ],
});
const never = (data, name) => ok(data, N.addNotTransfer, { name, shownKey: N.neverCoverage(data, name).key }).data;

test('suggested before, not after, and reference numbers are ignored', () => {
  let data = pairable();
  assert.equal(G.transferPairs(data).pairs.length, 1);
  assert.equal(transferBoard(data).cards.length, 1);
  data = never(data, 'ZELLE FROM PAT SMITH 100001');
  assert.deepEqual(G.transferPairs(data).pairs, []);
  const board = transferBoard(data, { picks: { out: 'in' } });
  assert.deepEqual(board.cards, []);
  assert.ok(!board.usable.some(r => r.id === 'in'));
  assert.ok(!board.loose.some(one => one.id === 'in'));
  const refused = G.applyPairs(data, { pairs: [{ outId: 'out', inId: 'in', byHand: true }] }, now());
  assert.equal(refused.code, 'never-transfer');
});

test('the memo stands for a missing payee, and nothing blank is covered', () => {
  let data = register({ entries: [
    entry('out', 'sav', -5000, { payee: '', memo: 'PAT SMITH RENT 123456' }), entry('in', 'chk', 5000, { payee: '' }),
  ] });
  data = never(data, 'PAT SMITH RENT');
  assert.deepEqual(G.transferPairs(data).pairs, []);
  const test_ = N.neverTransfer(data);
  assert.equal(test_({ payee: '', memo: '' }), false);
  assert.equal(N.addNotTransfer(data, { name: '  ', shownKey: '' }, now()).ok, false);
});

test('the window’s figures: payees, entries, marked transfers and a name too general', () => {
  let data = pairable([entry('in2', 'chk', 6000, { payee: 'ZELLE FROM PAT SMITH 99' , date: '2026-04-01'}),
    entry('out2', 'sav', -6000, { payee: 'Transfer to checking', date: '2026-04-01' })]);
  data = ok(data, G.applyPairs, { pairs: [{ outId: 'out', inId: 'in' }] }).data;
  const marked = data.entries.find(r => r.type === 'transfer');
  const coverage = N.neverCoverage(data, 'ZELLE FROM PAT SMITH');
  assert.equal(coverage.count, 1);
  assert.deepEqual(coverage.payees, ['ZELLE FROM PAT SMITH 99']);
  assert.deepEqual(coverage.marked, [marked.id]);
  assert.equal(coverage.tooGeneral, false);
  assert.equal(N.neverCoverage(data, 'ONLINE TRANSFER 12345').tooGeneral, true);
  // Marked transfers stay as they are.
  const after = never(data, 'ZELLE FROM PAT SMITH');
  assert.equal(after.entries, data.entries);
  assert.deepEqual(N.notTransferList(after).map(one => [one.name, one.count, one.marked.length]),
    [['ZELLE FROM PAT SMITH', 1, 1]]);
});

test('a payee group is covered by its name', () => {
  let data = pairable();
  data = ok(data, saveGroup, { texts: ['ZELLE FROM PAT SMITH 884412'], name: 'Pat' }).data;
  data = never(data, 'Pat');
  assert.deepEqual(G.transferPairs(data).pairs, []);
});

test('a key that changed since it was shown is refused', () => {
  const data = pairable();
  assert.equal(N.addNotTransfer(data, { name: 'PAT SMITH', shownKey: 'other' }, now()).code, 'changed-elsewhere');
});

// Only new pairing is stopped: a transfer already there is still offered, or the money would be counted twice.
test('a later import of a listed payer is still offered a transfer the owner typed', () => {
  let data = register({ entries: [transfer('t1', 'sav', 'chk', 5000, { memo: 'from savings' })] });
  const rows = [row('2026-03-13', 5000, 'ZELLE FROM PAT SMITH 1')];
  data = never(data, 'ZELLE FROM PAT SMITH');
  assert.equal(plan(data, rows).items[0].class, 'maybe');
  const held = apply(data, plan(data, rows), { 0: 'match' }).data;
  assert.equal(plan(held, rows).items[0].class, 'imported');
});

test('and one that a repeating item posted', () => {
  const posted = transfer('rec:r1:2026-03-05', 'sav', 'chk', 5000, { date: '2026-03-05' });
  const rows = [row('2026-03-13', 5000, 'ZELLE FROM PAT SMITH 1')];
  const data = never(register({ entries: [posted] }), 'ZELLE FROM PAT SMITH');
  assert.equal(plan(data, rows).items[0].class, 'repeating');
});

test('removed again, and added again after that', () => {
  let data = never(never(pairable(), 'ZELLE FROM PAT SMITH'), 'ZELLE FROM PAT SMITH 7');
  data = ok(data, N.removeNotTransfer, { name: 'ZELLE FROM PAT SMITH' }).data;
  assert.equal(G.transferPairs(data).pairs.length, 1);
  assert.deepEqual(N.notTransferList(data), []);
  assert.equal(N.removeNotTransfer(data, { name: 'ZELLE FROM PAT SMITH' }, now()).code, 'not-found');
  data = never(data, 'ZELLE FROM PAT SMITH');
  assert.deepEqual(G.transferPairs(data).pairs, []);
});

test('added on two devices is one record', () => {
  const data = pairable();
  const merged = merge(never(data, 'ZELLE FROM PAT SMITH'), never(data, 'zelle from pat smith'), manifest).result;
  assert.equal(merged.notTransfers.length, 1);
  assert.deepEqual(G.transferPairs(merged).pairs, []);
});

// ---------------------------------------------------------------- proposals

// Three months of 2025: a paycheck of 1,000.00 with 200.00 tax on the 2nd, its deposit the same day.
function year() {
  let data = register({ categories: [
    category('pay', 'income'), category('fed', 'expense', { onlyIn: 'gross' }), category('food'),
    category('net', 'income', { onlyIn: 'takeHome' }),
  ] });
  for (const month of ['01', '02', '03']) {
    data = paid(data, {
      date: `2025-${month}-02`,
      lines: [line('earning', 100000, { categoryId: 'pay' }), line('tax', 20000, { categoryId: 'fed' })],
      deposits: [{ accountId: 'chk', part: 'deposit', amountCents: 80000, categoryId: 'net', payee: 'EXAMPLE CO' }],
    });
    data = { ...data, entries: [...data.entries, entry(`food${month}`, 'chk', -10000,
      { date: `2025-${month}-10`, payee: 'Grocer', splits: [{ categoryId: 'food', amountCents: -10000 }] })] };
  }
  return data;
}
const lines = found => found.lines.map(one => [one.categoryId, one.actualCents]).sort();
const leftOut = found => found.leftOut.map(one => [one.categoryId, one.why]).sort();
const inGross = data => ({ ...data, settings: { ...data.settings, budgetReading: 'gross' } });

test('proposals in Take-home are as without paychecks', () => {
  const data = year();
  const without = { ...data, paychecks: [] };
  assert.deepEqual(G.proposals(data, 2026), G.proposals(without, 2026));
  assert.deepEqual(lines(G.proposals(data, 2026)), [['food', 30000], ['net', 240000]]);
});

test('proposals in Gross count the paychecks on their pay dates', () => {
  const found = G.proposals(inGross(year()), 2026);
  assert.deepEqual(lines(found), [['fed', 60000], ['food', 30000], ['pay', 300000]]);
  // The income of the linked deposits is replaced, so no repeating payment is claimed for it.
  assert.equal(found.lines.find(one => one.categoryId === 'pay').recurring.length, 0);
  assert.equal(found.coveredMonths, 3);
});

test('a category of the other reading is left out, with the reason', () => {
  let data = year();
  data = { ...data, entries: [...data.entries, entry('extra', 'chk', 500,
    { date: '2025-03-20', payee: 'Refund', splits: [{ categoryId: 'fed', amountCents: 500 }] })] };
  assert.deepEqual(leftOut(G.proposals(data, 2026)), [['fed', 'its budget counts only in Gross']]);
  const gross = inGross({ ...data, entries: [...data.entries, entry('gift', 'chk', 900,
    { date: '2025-03-21', payee: 'Gift', splits: [{ categoryId: 'net', amountCents: 900 }] })] });
  assert.deepEqual(leftOut(G.proposals(gross, 2026)), [['net', 'its budget counts only in Take-home']]);
});

test('a month with only a pay date is covered in Gross', () => {
  let data = year();
  data = ok(data, P.savePaycheck, {
    date: '2025-05-02', employer: 'Example Co',
    lines: [line('earning', 1000, { categoryId: 'pay' }), line('tax', 1000, { categoryId: 'fed' })], deposits: [],
  }).data;
  assert.equal(G.proposals(data, 2026).lastMonth, '2025-03');
  assert.equal(G.proposals(inGross(data), 2026).lastMonth, '2025-05');
});

test('the import result says what is still unmatched and what a paycheck is now off by', () => {
  const data = paid();
  const missed = apply(data, plan(data, [row('2026-03-14', 12345, 'SOMEONE ELSE')]));
  assert.deepEqual(paycheckNotes(missed.data, missed), ['A paycheck deposit in this account is still not matched.']);
  const taken = apply(data, plan(data, [row('2026-03-20', 79500)]), { 0: 'match-bank' });
  assert.deepEqual(paycheckNotes(taken.data, taken), [
    'The paycheck of 2026-03-13 is now short by $5.00: not all of the gross is accounted for.',
  ]);
  assert.deepEqual(paycheckNotes(data, {}), []);
});

// ---------------------------------------------------------------- a real repeating rule

const TODAY = '2026-03-14';
const withRule = data => ok(data, saveRule, {
  template: {
    type: 'entry', accountId: 'chk', payee: 'EXAMPLE CO PAYROLL 1234', memo: '', amountCents: 80000,
    splits: [{ categoryId: 'pay', amountCents: 80000 }],
  },
  pattern: {
    frequency: 'monthlyDate', interval: 1, days: [13], anchorDate: '2026-03-13', weekend: 'keep',
    endRule: { type: 'never' },
  },
  today: '2026-03-01',
}).data;
const due = data => queue(data, TODAY).due[0];

test('paycheck first: the due item offers its deposit, and saying so adds nothing', () => {
  const data = withRule(paid());
  const item = due(data);
  assert.equal(item.match?.id, deposit(data).id);
  const answered = ok(data, answerItem, {
    ruleId: item.rule.id, key: item.key, entryId: item.match.id, shown: ruleToken(item.rule), today: TODAY,
  }).data;
  assert.equal(live(answered).length, 1);
  assert.equal(deposit(answered).paycheckId, deposit(data).paycheckId);
  assert.deepEqual(queue(answered, TODAY).due, []);
  assert.deepEqual(paycheckProblems(answered).off, []);
});

test('rule first: the paycheck asks about the posted entry, and linking it leaves one', () => {
  let data = withRule(register());
  const item = due(data);
  data = ok(data, acceptItem, {
    ruleId: item.rule.id, key: item.key, date: item.date, shown: ruleToken(item.rule), today: TODAY,
  }).data;
  const posted = live(data)[0];
  const input = {
    date: '2026-03-13', employer: 'Example Co', lines: [line('earning', 80000, { categoryId: 'pay' })],
    deposits: [{ accountId: 'chk', part: 'deposit', amountCents: 80000 }],
  };
  assert.equal(P.savePaycheck(data, input, now()).code, 'may-be-there');
  const linked = ok(data, P.savePaycheck, { ...input, deposits: [{ entryId: posted.id }] }).data;
  assert.equal(live(linked).length, 1);
  assert.deepEqual(paycheckProblems(linked).off, []);
});
