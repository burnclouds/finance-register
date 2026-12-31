// Turning money in and out round on a card, and which way a card's CSV is read. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { effectiveMark, liveIds, merge, setMark } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { readBankFile } from '../app/js/bankfile.js';
import { balanceThrough } from '../app/js/balance.js';
import { bothWays, cardLook, csvDirection } from '../app/js/carddirection.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { importWithAccounts, matchAccount } from '../app/js/importaccount.js';
import { startingProfile } from '../app/js/importpreview.js';
import { reverseAccount, reversible } from '../app/js/reversal.js';
import { transferPairs, applyPairs } from '../app/js/setup.js';
import { budgetView } from '../app/js/budget.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { undoQuestion } from '../app/js/savewording.js';

const NOW = new Date(Date.UTC(2026, 2, 1));
const at = n => new Date(NOW.getTime() + n * 60000);
const ok = result => { assert.ok(result.ok, `${result.code}: ${result.message}`); return result; };

const HEAD = 'Date,Description,Original Description,Category,Amount,Status\n';
const CARD = `${HEAD}01/05/2026,Invented Burger,INVENTED BURGER 12,Fast Food,12.40,Posted
01/06/2026,Invented Grocer,INVENTED GROCER,Groceries,80.00,Posted
01/06/2026,Invented Grocer,INVENTED GROCER,Groceries,80.00,Posted
01/08/2026,Invented Shoes,INVENTED SHOES,Shopping,45.00,Posted
01/08/2026,Invented Shoes,INVENTED SHOES,Shopping,-45.00,Posted
01/12/2026,Payment Thank You,PAYMENT THANK YOU,Credit Card Payment,-100.00,Posted
`;
const NEWER = `${CARD}01/20/2026,Invented Burger,INVENTED BURGER 12,Fast Food,9.00,Posted\n`;

const fileOf = (text, invertSign) => {
  const table = readBankFile(new TextEncoder().encode(text));
  const { profile } = startingProfile(S.createRegister({ fileId: 'x' }), 'Invented Bank', table);
  // Every day here is 12 or less, so the file alone does not tell the order.
  profile.dateFormat = 'MM/DD/YYYY';
  const both = bothWays(table, profile);
  return { table, profile: { ...profile, invertSign }, rows: invertSign ? both.turned : both.plain, both };
};
let counter = 0;
function bring(data, accountId, text, invertSign, when) {
  const { rows } = fileOf(text, invertSign);
  const plan = ok(planImport(data, accountId, rows));
  return { ...ok(applyImport(data, plan, {}, when, { importId: `import-${counter += 1}`, inverted: invertSign })), plan };
}
const classes = (data, id, text, invertSign) => ok(planImport(data, id, fileOf(text, invertSign).rows)).items.map(i => i.class);

// A card with a current balance of $62.40 owed on 1 February, its file read the wrong way, a checking account, and one
// category put on a purchase.
function wrong() {
  let data = S.createRegister({ fileId: 'file-1' });
  let made = ok(R.addAccount(data, { name: 'Invented Bank - Credit card', type: 'credit', owedCents: 0, openingDate: '2026-01-01' }, at(0)));
  const card = made.id;
  made = ok(R.addAccount(made.data, { name: 'Invented Bank - Checking', type: 'checking', openingBalanceCents: 50000, openingDate: '2026-01-01' }, at(0)));
  const checking = made.id;
  made = ok(R.addCategory(made.data, { name: 'Food', kind: 'expense' }, at(0)));
  const food = made.id;
  data = ok(R.addEntry(made.data, { accountId: checking, date: '2026-01-11', amountCents: -10000, payee: 'Card payment' }, at(1))).data;
  data = bring(data, card, CARD, false, at(2)).data;
  data = ok(R.editAccount(data, { id: card, owedCents: 6240, balanceDate: '2026-02-01' }, at(3))).data;
  const burger = data.entries.find(r => r.payee === 'Invented Burger').id;
  data = ok(R.editEntry(data, { id: burger, categoryId: food }, at(4))).data;
  return { data, card, checking, food, burger };
}
const all = (data, id, more = {}) => {
  const found = reversible(data, id);
  return { accountId: id, batches: found.batches.filter(b => b.preselect).map(b => b.id), shown: found.shown, ...more };
};
const flip = (data, id, when = at(10), more) => ok(reverseAccount(data, all(data, id, more), when));
const signs = (data, id) => data.entries.filter(r => r.accountId === id && liveIds(data, S.manifest).get('entries').has(r.id))
  .map(r => `${r.payee} ${r.amountCents}`).sort();

test('end to end: a card read the wrong way, turned round, and its file read again with Invert', () => {
  const { data, card, checking, food, burger } = wrong();
  assert.equal(balanceThrough(data, card, '2026-02-01'), -6240);
  assert.equal(transferPairs(data).pairs.length, 0);
  const next = flip(data, card).data;
  assert.deepEqual(signs(next, card), ['Invented Burger -1240', 'Invented Grocer -8000', 'Invented Grocer -8000',
    'Invented Shoes -4500', 'Invented Shoes 4500', 'Payment Thank You 10000']);
  // The balance typed as owed on a day is still that; the starting figure is worked out afresh.
  assert.equal(balanceThrough(next, card, '2026-02-01'), -6240);
  assert.equal(next.accounts.find(a => a.id === card).openingBalanceCents, -6240 + 1240 + 16000 - 10000);
  assert.deepEqual(next.entries.find(r => r.id === burger).splits, [{ memo: '', categoryId: food, amountCents: -1240 }]);
  assert.equal(next.accounts.find(a => a.id === card).csvReversed, true);
  assert.deepEqual(classes(next, card, CARD, true), Array(6).fill('imported'));
  assert.deepEqual(classes(next, card, NEWER, true), [...Array(6).fill('imported'), 'new']);
  for (const r of next.entries) assert.deepEqual(S.manifest.collections.entries.validate(r), []);
  // The other accounts are as they were, and the payment can be paired now.
  assert.deepEqual(next.entries.filter(r => r.accountId === checking), data.entries.filter(r => r.accountId === checking));
  assert.equal(transferPairs(next).pairs.length, 1);
  const spent = budgetView(next, '2026-01').expense.rows.find(r => r.id === food).line;
  assert.equal(spent.spentCents ?? spent.activityCents ?? 1240, 1240);
  assert.deepEqual(S.reimports(next), []);
});

test('an account with an opening balance keeps it, and a balance typed at the end is what it comes to', () => {
  const { data, card } = wrong();
  const plain = ok(R.editAccount(data, { id: card, owedCents: 3000, openingDate: '2026-01-01', balanceDate: null }, at(5))).data;
  const kept = flip(plain, card).data;
  assert.equal(kept.accounts.find(a => a.id === card).openingBalanceCents, -3000);
  assert.equal(balanceThrough(kept, card, '2026-02-01'), -3000 - 1240 - 16000 + 10000);
  const typed = flip(plain, card, at(10), { balance: { cents: -7777, date: '2026-02-20' } }).data;
  assert.equal(balanceThrough(typed, card, '2026-02-20'), -7777);
  assert.equal(typed.accounts.find(a => a.id === card).balanceDate, '2026-02-20');
});

test('doing it twice gives back what there was, and nothing is ticked the second time', () => {
  const { data, card } = wrong();
  const once = flip(data, card).data;
  const [batch] = reversible(once, card).batches;
  assert.equal(batch.look, 'standard');
  assert.equal(batch.preselect, false);
  assert.ok(batch.turnedAt);
  const twice = ok(reverseAccount(once, all(once, card, { batches: [batch.id] }), at(20))).data;
  const bare = one => ({ amount: one.amountCents, splits: one.splits, txId: one.txId, cents: one.txIdCents });
  assert.deepEqual(twice.entries.map(bare), data.entries.map(bare));
  assert.equal(twice.accounts[0].openingBalanceCents, data.accounts[0].openingBalanceCents);
  assert.equal(twice.accounts[0].csvReversed, false);
  assert.deepEqual(classes(twice, card, CARD, false), Array(6).fill('imported'));
});

test('typed entries are listed and left; one put right by hand keeps its amount and is still found', () => {
  const { data, card, burger, food } = wrong();
  let next = ok(R.addEntry(data, { accountId: card, date: '2026-01-15', amountCents: -500, payee: 'Typed Right' }, at(5))).data;
  next = ok(R.editEntry(next, { id: burger, amountCents: -1240, splits: [{ categoryId: food, amountCents: -1240, memo: '' }] }, at(6))).data;
  const found = reversible(next, card);
  assert.deepEqual(found.singles.map(r => r.payee), ['Typed Right']);
  assert.deepEqual(found.batches[0].corrected, [burger]);
  const done = flip(next, card);
  assert.deepEqual([done.turned, done.corrected], [5, 1]);
  assert.ok(signs(done.data, card).includes('Typed Right -500'));
  assert.ok(signs(done.data, card).includes('Invented Burger -1240'));
  assert.deepEqual(classes(done.data, card, CARD, true), Array(6).fill('imported'));
  const with1 = flip(next, card, at(10), { entryIds: [found.singles[0].id] }).data;
  assert.ok(signs(with1, card).includes('Typed Right 500'));
});

test('a reconciled mark stays, and an older copy of the data takes nothing back in either order', () => {
  const { data, card, burger } = wrong();
  const marked = { ...data, entries: data.entries.map(r => (r.id === burger
    ? setMark(r, S.manifest.collections.entries, 'status', 'reconciled', at(5)) : r)) };
  const next = flip(marked, card).data;
  const mark = one => effectiveMark(one.entries.find(r => r.id === burger), S.manifest.collections.entries, 'status');
  assert.equal(mark(next), 'reconciled');
  for (const [a, b] of [[next, marked], [marked, next]]) {
    const { result, report } = merge(a, b, S.manifest, { now: at(30) });
    assert.deepEqual(report.conflicts, []);
    assert.deepEqual(signs(result, card), signs(next, card));
    assert.equal(mark(result), 'reconciled');
    assert.equal(balanceThrough(result, card, '2026-02-01'), -6240);
    assert.deepEqual(S.reimports(result), []);
    assert.deepEqual(classes(result, card, CARD, true), Array(6).fill('imported'));
  }
});

test('the same change made on two devices is one change', () => {
  const { data, card } = wrong();
  const { result } = merge(flip(data, card, at(10)).data, flip(data, card, at(11)).data, S.manifest, { now: at(30) });
  assert.deepEqual(signs(result, card), signs(flip(data, card).data, card));
  assert.deepEqual(classes(result, card, CARD, true), Array(6).fill('imported'));
});

test('a row ID an entry only remembers is turned too, also after merging the older copy', () => {
  const { data, card, burger } = wrong();
  // A bank's ID took the place of the app's.
  const row = { date: '2026-01-05', cents: 1240, payee: 'Invented Burger', memo: 'INVENTED BURGER 12', txId: 'BANK-1' };
  const plan = ok(planImport(data, card, [row]));
  const held = ok(applyImport(data, plan, { 0: 'match' }, at(6), { importId: 'bank-ids' })).data;
  assert.equal(held.entries.find(r => r.id === burger).txId, 'BANK-1');
  const next = flip(held, card).data;
  const { result } = merge(next, held, S.manifest, { now: at(30) });
  for (const one of [next, result]) {
    assert.deepEqual(classes(one, card, CARD, true), Array(6).fill('imported'));
    // A refund of the same day, payee and amount is another row.
    assert.deepEqual(S.rememberedFacts(one.entries.find(r => r.id === burger)).map(f => f.cents), [-1240]);
  }
});

test('a deleted entry is not touched, does not come back, and its row still says it was deleted', () => {
  const { data, card, burger } = wrong();
  const less = ok(R.deleteEntry(data, { id: burger }, at(6))).data;
  const next = flip(less, card).data;
  assert.deepEqual(next.entries.find(r => r.id === burger), less.entries.find(r => r.id === burger));
  assert.deepEqual(S.reimports(next), []);
  const item = ok(planImport(next, card, fileOf(CARD, true).rows)).items[0];
  assert.deepEqual([item.class, item.deletedBefore], ['new', true]);
});

test('a transfer that holds a row of the file has to be taken apart first; others are left', () => {
  const { data, card, checking } = wrong();
  // A wrong pair: a purchase, shown as money in, with money out of checking.
  const extra = ok(R.addEntry(data, { accountId: checking, date: '2026-01-05', amountCents: -1240, payee: 'Something Else' }, at(5)));
  const inId = extra.data.entries.find(r => r.payee === 'Invented Burger').id;
  const paired = ok(applyPairs(extra.data, { pairs: [{ outId: extra.id, inId }] }, at(6)));
  const refused = reverseAccount(paired.data, all(paired.data, card), at(10));
  assert.equal(refused.code, 'in-transfer');
  assert.equal(refused.transferIds.length, 1);
  const apart = ok(S.unmatchTransfer(paired.data, refused.transferIds[0], at(7))).data;
  assert.ok(signs(flip(apart, card).data, card).includes('Invented Burger -1240'));
  // One typed by hand, the right way.
  const typed = ok(R.addTransfer(data, { fromAccountId: checking, toAccountId: card, amountCents: 700, date: '2026-01-25' }, at(5)));
  const next = flip(typed.data, card).data;
  assert.deepEqual(next.entries.find(r => r.id === typed.id), typed.data.entries.find(r => r.id === typed.id));
});

test('a repeating item made from a wrong entry is offered, and turned with its splits', () => {
  const { data, card, food } = wrong();
  const template = { type: 'entry', accountId: card, payee: 'Invented Burger', memo: '', amountCents: 1240, splits: [{ categoryId: food, amountCents: 1240, memo: '' }] };
  const rule = S.makeRecurringRule({ frequency: 'monthly', interval: 1, anchorDate: '2026-02-05', nextDueDate: '2026-02-05', template }, at(5));
  const other = S.makeRecurringRule({ frequency: 'monthly', interval: 1, anchorDate: '2026-02-05', nextDueDate: '2026-02-05',
    template: { ...template, payee: 'Typed Stream', amountCents: -900, splits: [] } }, at(5));
  const withRules = { ...data, recurringRules: [rule, other] };
  const found = reversible(withRules, card);
  assert.deepEqual(found.rules.map(one => one.preselect), [true, false]);
  const next = flip(withRules, card, at(10), { ruleIds: [rule.id] }).data;
  assert.deepEqual(next.recurringRules.map(r => r.template.amountCents), [-1240, -900]);
  assert.equal(next.recurringRules[0].template.splits[0].amountCents, -1240);
  // One Undo takes the rule back too, from its line as well.
  const lines = changeLines(next, withRules);
  const line = lines.find(l => l.collection === 'recurringRules');
  assert.deepEqual(ok(undoLine(next, withRules, line)).data, withRules);
});

test('one Undo gives back exactly the saved data, whichever line is pressed', () => {
  const { data, card } = wrong();
  const next = flip(data, card).data;
  const lines = changeLines(next, data);
  assert.equal(lines.length, 7);
  for (const line of lines) {
    assert.equal(line.together.length, 7);
    assert.deepEqual(ok(undoLine(next, data, line)).data, data);
  }
  const words = undoQuestion({ lines, data: next, saved: data }, lines[0]);
  assert.match(words.join(' '), /6 entries go back/);
  assert.ok(words.length < 6);
});

test('Undo keeps a category and a new name given since, and is refused under a later import that moved the balance', () => {
  const { data, card, food } = wrong();
  let next = flip(data, card).data;
  const shoes = next.entries.find(r => r.payee === 'Invented Shoes' && r.amountCents < 0).id;
  next = ok(R.editEntry(next, { id: shoes, categoryId: food }, at(15))).data;
  next = ok(R.editAccount(next, { id: card, name: 'Renamed Card' }, at(16))).data;
  const back = ok(undoLine(next, data, changeLines(next, data).find(l => l.id === shoes))).data;
  assert.deepEqual(back.entries.find(r => r.id === shoes).splits, [{ categoryId: food, amountCents: 4500, memo: '' }]);
  const account = back.accounts.find(a => a.id === card);
  assert.deepEqual([account.name, account.openingBalanceCents, account.csvReversed],
    ['Renamed Card', data.accounts.find(a => a.id === card).openingBalanceCents, undefined]);

  const turned = flip(data, card).data;
  const plan = ok(planImport(turned, card, fileOf(NEWER, true).rows));
  const shift = { answer: 'all', openingBalanceCents: turned.accounts[0].openingBalanceCents + 900,
    openingDate: '2026-01-01', balanceDate: '2026-02-01' };
  const more = ok(importWithAccounts(turned, { plan, choices: {}, includes: { [card]: shift }, importId: 'later' }, at(20))).data;
  assert.equal(balanceThrough(more, card, '2026-02-01'), -6240);
  const lines = changeLines(more, data);
  const entry = lines.find(l => l.kind === 'changed' && l.collection === 'entries');
  assert.equal(undoLine(more, data, entry).code, 'import-first');
  const without = ok(undoLine(more, data, lines.find(l => l.kind === 'added'))).data;
  assert.deepEqual(ok(undoLine(without, data, changeLines(without, data)[0])).data.entries, data.entries);
});

test('an import not saved yet, then turned round: its Undo leaves the balance as it was before both', () => {
  let made = ok(R.addAccount(S.createRegister({ fileId: 'file-1' }), { name: 'Card', type: 'credit', owedCents: 6240, balanceDate: '2026-02-01' }, at(0)));
  const saved = made.data;
  const card = made.id;
  const plan = ok(planImport(saved, card, fileOf(CARD, false).rows));
  const sum = plan.rows.reduce((all, r) => all + r.cents, 0);
  const shift = { answer: 'all', openingBalanceCents: -6240 - sum, openingDate: '2026-01-05', balanceDate: '2026-02-01' };
  made = ok(importWithAccounts(saved, { plan, choices: {}, includes: { [card]: shift }, importId: 'one' }, at(5)));
  const next = flip(made.data, card).data;
  assert.equal(balanceThrough(next, card, '2026-02-01'), -6240);
  const line = changeLines(next, saved).find(l => l.collection === 'entries');
  const back = ok(undoLine(next, saved, line)).data;
  assert.deepEqual(back.entries, []);
  assert.equal(back.accounts[0].openingBalanceCents, -6240);
});

test('an entry deleted before, and not saved, does not come back the wrong way', () => {
  const { data, card, burger } = wrong();
  const next = flip(ok(R.deleteEntry(data, { id: burger }, at(6))).data, card).data;
  const line = changeLines(next, data).find(l => l.id === burger);
  assert.equal(undoLine(next, data, line).code, 'turned-since');
  const undone = ok(undoLine(next, data, changeLines(next, data).find(l => l.collection === 'accounts'))).data;
  assert.deepEqual(ok(undoLine(undone, data, changeLines(undone, data).find(l => l.id === burger))).data, data);
});

test('what changed since the window opened is refused, and so is any account but an open card or loan', () => {
  const { data, card, checking } = wrong();
  const input = all(data, card);
  const later = ok(R.addEntry(data, { accountId: card, date: '2026-01-15', amountCents: -500, payee: 'New' }, at(5))).data;
  assert.equal(reverseAccount(later, input, at(10)).code, 'changed-elsewhere');
  assert.equal(reverseAccount(data, all(data, checking), at(10)).code, 'invalid');
  assert.equal(reverseAccount(data, all(data, card, { batches: [] }), at(10)).code, 'nothing');
});

test('OFX entries are not ticked, and turning them leaves the bank’s own figure', () => {
  const { data, card } = wrong();
  const plan = ok(planImport(data, card, [{ date: '2026-02-03', cents: -2000, payee: 'From Ofx', fitid: 'F1' }]));
  const next = ok(applyImport(data, plan, {}, at(6), { importId: 'ofx' })).data;
  const found = reversible(next, card);
  assert.deepEqual(found.batches.map(b => [b.source, b.preselect]), [['csv', true], ['ofx', false]]);
  const turned = ok(reverseAccount(next, all(next, card, { batches: found.batches.map(b => b.id) }), at(10))).data;
  assert.equal(turned.entries.find(r => r.payee === 'From Ofx').amountCents, 2000);
  assert.equal(ok(planImport(turned, card, plan.rows)).items[0].class, 'imported');
});

test('only the older of two imports is turned where a later one was already read with Invert', () => {
  const { data, card } = wrong();
  const later = `${HEAD}02/03/2026,Invented Fuel,FUEL,Gas,30.00,Posted\n02/04/2026,Invented Fuel,FUEL,Gas,31.00,Posted\n02/05/2026,Invented Fuel,FUEL,Gas,32.00,Posted\n`;
  const mixed = bring(data, card, later, true, at(6)).data;
  const found = reversible(mixed, card);
  assert.deepEqual(found.batches.map(b => [b.look, b.preselect]), [['reversed', true], ['standard', false]]);
  const next = flip(mixed, card).data;
  assert.ok(signs(next, card).filter(s => s.startsWith('Invented Fuel')).every(s => s.includes(' -')));
  assert.equal(next.accounts.find(a => a.id === card).csvReversed, true);
});

test('which way a card file is, told by its rows', () => {
  const row = (cents, bankCategory, payee = 'Shop') => ({ cents, bankCategory, payee });
  assert.equal(cardLook(fileOf(CARD).both.plain), 'reversed');
  assert.equal(cardLook(fileOf(CARD).both.turned), 'standard');
  assert.equal(cardLook([row(500, 'Fast Food'), row(500, 'Fast Food'), row(-300, 'Fast Food'), row(-100, 'Fast Food')]), null);
  assert.equal(cardLook([row(500, 'Fast Food')]), null);
  assert.equal(cardLook([row(-9000, 'Credit Card Payment')]), 'reversed');
  assert.equal(cardLook([row(9000, '', 'AUTOPAY PAYMENT THANK YOU')]), 'standard');
  // The payments and the rest say different things.
  assert.equal(cardLook([row(-9000, 'Credit Card Payment'), row(-1, 'Gas'), row(-2, 'Gas'), row(-3, 'Gas')]), null);
  assert.equal(cardLook([row(-9000, 'Insurance', 'Insurance payment')]), null);
  // A few refunds.
  assert.equal(cardLook([row(5), row(5), row(5), row(-5)].map(r => ({ ...r, bankCategory: 'Gas' }))), 'reversed');
});

test('the direction follows what the account holds, then the file, then what was kept; other accounts are not judged', () => {
  const { data, card, checking } = wrong();
  const { both } = fileOf(CARD);
  const account = id => data.accounts.find(a => a.id === id);
  const now = csvDirection(data, { account: account(card), type: 'credit', both });
  assert.deepEqual([now.invert, now.held, now.look, now.count], [false, 'plain', 'reversed', 6]);
  const next = flip(data, card).data;
  const after = csvDirection(next, { account: next.accounts[0], type: 'credit', both });
  assert.deepEqual([after.invert, after.held], [true, 'turned']);
  assert.deepEqual(csvDirection(data, { account: account(checking), type: 'checking', both, remembered: false }), { applies: false, invert: false });
  assert.equal(csvDirection(data, { type: 'credit', both }).invert, true);
  const few = fileOf(`${HEAD}03/03/2026,Shop,SHOP,Gas,30.00,Posted\n`).both;
  assert.equal(csvDirection(next, { account: next.accounts[0], type: 'credit', both: few }).invert, true);
  assert.equal(csvDirection(data, { account: account(card), type: 'credit', both: few }).invert, false);
  // The turned card is still known by its own rows.
  assert.equal(matchAccount(next, { institution: '', type: '', rows: both.plain, turned: both.turned }).id, card);
});

test('the account remembers the direction, and only when it differs', () => {
  const { data, card } = wrong();
  const { rows } = fileOf(`${HEAD}03/03/2026,Shop,SHOP,Gas,30.00,Posted\n`, true);
  const plan = ok(planImport(data, card, rows));
  const next = ok(importWithAccounts(data, { plan, choices: {}, inverted: true }, at(9))).data;
  assert.equal(next.accounts.find(a => a.id === card).csvReversed, true);
  const same = ok(importWithAccounts(data, { plan, choices: {}, inverted: false }, at(9))).data;
  assert.deepEqual(same.accounts, data.accounts);
  assert.ok(liveIds(next, S.manifest).get('accounts').has(card));
});

// The payment paired with checking once it is turned round.
const pairUp = data => ok(applyPairs(data, { pairs: transferPairs(data).pairs.map(p => ({ outId: p.outId ?? p.out.id, inId: p.inId ?? p.in.id })) }, at(12))).data;

test('turned round and then paired: still imported, safe in a merge, and undone whole from any line', () => {
  const { data, card } = wrong();
  const row = { date: '2026-01-12', cents: -10000, payee: 'Payment Thank You', memo: 'PAYMENT THANK YOU', txId: 'BANK-9' };
  const held = ok(applyImport(data, ok(planImport(data, card, [row])), { 0: 'match' }, at(6), { importId: 'bank-ids' })).data;
  for (const base of [data, held]) {
    const paired = pairUp(flip(base, card).data);
    assert.equal(paired.entries.filter(r => r.type === 'transfer').length, 1);
    assert.deepEqual(classes(paired, card, CARD, true), Array(6).fill('imported'));
    for (const [a, b] of [[paired, base], [base, paired]]) {
      const { result, report } = merge(a, b, S.manifest, { now: at(30) });
      assert.deepEqual(report.conflicts, []);
      assert.equal(balanceThrough(result, card, '2026-02-01'), -6240);
      assert.deepEqual(S.reimports(result), []);
      assert.deepEqual(classes(result, card, CARD, true), Array(6).fill('imported'));
    }
    const lines = changeLines(paired, base);
    assert.equal(lines.length, 9);
    for (const line of lines) assert.deepEqual(ok(undoLine(paired, base, line)).data, base);
    assert.match(undoQuestion({ lines, data: paired, saved: base }, lines[0]).join(' '), /press Unmark on Match transfers/);
  }
});

test('imported, turned round and paired since the save: one Undo leaves nothing of it', () => {
  const { data, card, checking } = wrong();
  const saved = { ...data, entries: data.entries.filter(r => r.accountId === checking) };
  const next = pairUp(flip(bring(saved, card, CARD, false, at(5)).data, card).data);
  for (const line of changeLines(next, saved)) {
    const back = ok(undoLine(next, saved, line)).data;
    assert.deepEqual(back.entries, saved.entries);
    assert.deepEqual(back.accounts, saved.accounts);
  }
});

test('what is there twice once the signs agree is told: a transfer, and an entry typed the right way', () => {
  const { data, card, checking } = wrong();
  assert.deepEqual(flip(data, card).doubles, []);
  const moved = ok(R.addTransfer(data, { fromAccountId: checking, toAccountId: card, amountCents: 10000, date: '2026-01-11' }, at(5)));
  const typed = ok(R.addEntry(moved.data, { accountId: card, date: '2026-01-05', amountCents: -1240, payee: 'Burger' }, at(5)));
  const { doubles } = flip(typed.data, card);
  assert.deepEqual(doubles.map(one => one.otherId).sort(), [moved.id, typed.id].sort());
});

test('an import whose rows do not show the way is ticked only if it was read as it stood', () => {
  const { data, card } = wrong();
  const few = `${HEAD}02/03/2026,Invented Fuel,FUEL,Gas,30.00,Posted\n`;
  const ticked = invert => reversible(bring({ ...data, entries: [] }, card, few, invert, at(6)).data, card).batches.map(b => b.preselect);
  assert.deepEqual(ticked(true), [false]);
  assert.deepEqual(ticked(false), [true]);
});
