// Slice 15: transfer suggestions, "other half is not here", joining, Undo, later imports and merges. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { editRecord, effectiveMark, liveIds, merge, setMark } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import { applyImport, planImport } from '../app/js/importing.js';
import { accountList } from '../app/js/view.js';
import { changeLines, undoLine } from '../app/js/unsaved.js';
import { undoQuestion } from '../app/js/savewording.js';
import { reviewChecks } from '../app/js/review.js';
import * as G from '../app/js/setup.js';
import { transferBoard } from '../app/js/transfers.js';

const { manifest } = S;
const spec = manifest.collections.entries;
const t = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const NOW = t(100_000);
const LATER = t(200_000);

const account = (id, name, more = {}) => S.makeAccount(
  { name, type: 'checking', openingBalanceCents: 100_000, openingDate: '2026-01-01', ...more }, t(1), id,
);
const entry = (id, over = {}) => S.makeEntry(
  { accountId: 'chk', date: '2026-02-01', payee: 'Example Grocer', amountCents: -2500, ...over }, t(2), id,
);
const register = (entries = [], more = {}) => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('chk', 'Maple Checking'), account('s1', 'Birch Savings'), account('s2', 'Cedar Savings')],
  categories: [S.makeCategory({ name: 'Groceries' }, t(1), 'c1')],
  entries,
  ...more,
});
const live = data => data.entries.filter(r => liveIds(data, manifest).get('entries').has(r.id));
const ok = result => {
  assert.equal(result.ok, true, result.message);
  return result;
};
const balances = data => Object.fromEntries(accountList(data).map(a => [a.id, a.balanceCents]));
const row = (over = {}) => ({ line: 2, date: '2026-02-01', payee: 'Transfer', memo: '', cents: -10_000, ...over });
const imported = (data, accountId, rows, id = `i-${accountId}`) => {
  const plan = ok(planImport(data, accountId, rows));
  return ok(applyImport(data, plan, {}, t(50), { importId: id })).data;
};
const out = (id, over) => entry(id, { amountCents: -10_000, payee: 'Online transfer', ...over });
const into = (id, over) => entry(id, { accountId: 's1', amountCents: 10_000, payee: 'Online transfer', ...over });
const reasons = card => card.reasons.join('; ');

test('the owner’s case: two equal amounts from two savings are both offered, and neither is chosen', () => {
  const data = register([
    entry('o1', { accountId: 's1', amountCents: -10_000, payee: 'Transfer to checking' }),
    entry('o2', { accountId: 's2', amountCents: -10_000, payee: 'Transfer to checking' }),
    entry('i', { amountCents: 10_000, payee: 'Transfer from savings' }),
  ]);
  const found = transferBoard(data);
  assert.equal(found.cards.length, 1);
  assert.deepEqual([found.cards[0].sure, found.cards[0].chosen], ['check', false]);
  assert.deepEqual(found.cards[0].options.map(o => o.a).sort(), ['o1', 'o2']);
  assert.deepEqual(found.loose.map(l => l.id), ['o2']);
});

test('reasons are said in words: amount, days, transfer wording, names, reference, shared words, route', () => {
  const before = S.makeTransfer({ fromAccountId: 'chk', toAccountId: 's1', amountCents: 5, date: '2026-01-03' }, t(2), 'old');
  const data = register([
    before,
    out('o', { payee: 'Transfer to Birch Savings', memo: 'ref 88213377 harvest' }),
    into('i', { date: '2026-02-03', payee: 'Deposit 88213377 harvest' }),
  ]);
  const [card] = transferBoard(data).cards;
  assert.equal(card.sure, 'likely');
  for (const words of [/Same amount/, /2 days apart/, /says transfer/, /names Birch Savings/, /Same reference number 88213377/,
    /Shared words: harvest/, /this way 1 time before/]) assert.match(reasons(card), words);
});

test('the same amount and day with nothing else is to check; a category is too', () => {
  const data = register([
    out('o', { payee: 'Invented Shop' }), into('i', { payee: 'Refund' }),
    out('o2', { amountCents: -700, splits: [{ categoryId: 'c1', amountCents: -700, memo: '' }] }),
    into('i2', { amountCents: 700 }),
  ]);
  const found = transferBoard(data);
  assert.deepEqual(found.counts, { likely: 0, check: 2, unmatched: 0 });
  assert.match(found.cards.find(c => c.a === 'o2').cautions.join(' '), /category/);
});

test('a unique shared reference number settles it between two that fit', () => {
  const data = register([
    out('o1', { payee: 'Transfer 5550001' }), out('o2', { accountId: 's2', payee: 'Transfer 5550002' }),
    into('i', { payee: 'Transfer 5550002' }),
  ]);
  const [card] = transferBoard(data).cards;
  assert.deepEqual([card.a, card.sure], ['o2', 'likely']);
});

test('each half carries its account, payee, memo, amount and balance after it', () => {
  const data = register([out('o', { memo: 'for later' }), into('i')]);
  const found = transferBoard(data);
  assert.deepEqual(found.item('o'), {
    id: 'o', accountId: 'chk', date: '2026-02-01', payee: 'Online transfer', memo: 'for later', cents: -10_000,
    balanceCents: 90_000,
  });
  assert.equal(found.item('i').balanceCents, 110_000);
});

test('a row that says transfer and has no candidate is listed; a set-aside one is not', () => {
  const data = register([out('o'), entry('shop')]);
  assert.deepEqual(transferBoard(data).loose.map(l => l.id), ['o']);
  assert.deepEqual(transferBoard(data, { dismissed: ['o'] }).loose, []);
});

test('two picked by hand may be far apart, but not of other amounts', () => {
  const data = register([out('o'), into('i', { date: '2026-02-20' }), into('j', { amountCents: 9_999 })]);
  const pair = { outId: 'o', inId: 'i' };
  assert.equal(G.applyPairs(data, { pairs: [pair] }, NOW).code, 'changed');
  const done = ok(G.applyPairs(data, { pairs: [{ ...pair, byHand: true }] }, NOW));
  assert.deepEqual(balances(done.data), balances(data));
  assert.equal(live(done.data).find(r => r.type === 'transfer').toPostedDate, '2026-02-20');
  assert.equal(G.applyPairs(data, { pairs: [{ outId: 'o', inId: 'j', byHand: true }] }, NOW).ok, false);
});

// ---------------------------------------------------------------- other half is not here

const half = (data, entryId = 'o', otherAccountId = 's1', more = {}) =>
  ok(G.addOtherHalf(data, { entryId, otherAccountId, ...more }, NOW));
const transfers = data => live(data).filter(r => r.type === 'transfer');

test('not here adds the side to the chosen account only, keeping the known mark and bank ID', () => {
  const data = imported(register(), 'chk', [row({ fitid: 'F1' })]);
  const [o] = live(data);
  const done = half(data, o.id);
  assert.deepEqual(balances(done.data), { ...balances(data), s1: 110_000 });
  const [made] = transfers(done.data);
  assert.equal(live(done.data).length, 1);
  assert.equal(made.fromFitid, 'F1');
  assert.equal(effectiveMark(made, spec, 'from'), 'cleared');
  assert.equal(effectiveMark(made, spec, 'to'), 'unreconciled');
  assert.equal(S.addedSide(made), 'to');
  assert.deepEqual(S.doubleCounted(done.data), []);
});

test('not here refuses a reconciled entry, a closed or coin account, and warns of an entry already there', () => {
  const data = register([out('o'), into('i', { date: '2026-02-09' })], {
    accounts: [account('chk', 'Maple Checking'), account('s1', 'Birch Savings'),
      account('shut', 'Old', { status: 'closed', closedDate: '2026-01-02' }),
      account('btc', 'Coins', { type: 'bitcoin', openingSats: 0 })],
  });
  for (const id of ['chk', 'shut', 'btc', 'nobody']) {
    assert.equal(G.addOtherHalf(data, { entryId: 'o', otherAccountId: id }, NOW).ok, false, id);
  }
  const there = G.addOtherHalf(data, { entryId: 'o', otherAccountId: 's1' }, NOW);
  assert.deepEqual([there.code, there.entryIds], ['may-be-there', ['i']]);
  ok(G.addOtherHalf(data, { entryId: 'o', otherAccountId: 's1', anyway: true }, NOW));
  const marked = { ...data, entries: data.entries.map(r => (r.id === 'o' ? setMark(r, spec, 'status', 'reconciled', t(60)) : r)) };
  assert.equal(G.addOtherHalf(marked, { entryId: 'o', otherAccountId: 's1', anyway: true }, NOW).ok, false);
});

for (const days of [0, 3, 5]) {
  for (const way of ['out', 'in']) {
    test(`a later import matches the added side and does not double it: ${way}, ${days} days`, () => {
      const sign = way === 'out' ? -1 : 1;
      const data = imported(register(), 'chk', [row({ fitid: 'F1', date: '2026-02-10', cents: sign * 10_000 })]);
      const [o] = live(data);
      const paired = half(data, o.id).data;
      // The other bank may post before or after.
      const date = `2026-02-${String(10 - sign * days).padStart(2, '0')}`;
      const rows = [row({ fitid: 'F2', date, cents: -sign * 10_000, payee: 'From checking' })];
      const plan = ok(planImport(paired, 's1', rows));
      const [item] = plan.items;
      assert.deepEqual([item.class, item.default, item.addedHalf], ['maybe', null, true]);
      assert.equal(applyImport(paired, plan, {}, LATER).code, 'undecided');
      const after = ok(applyImport(paired, plan, { 0: 'match' }, LATER, { importId: 'later' })).data;
      assert.deepEqual(balances(after), balances(paired));
      assert.equal(live(after).length, 1);
      assert.equal(S.addedSide(live(after)[0]), undefined);
      assert.deepEqual(planImport(after, 's1', rows).items.map(i => i.class), ['imported']);
      assert.deepEqual(planImport(after, 'chk', [row({ fitid: 'F1', date: '2026-02-10', cents: sign * 10_000 })])
        .items.map(i => i.class), ['imported']);
    });
  }
}

test('a CSV with no bank IDs, later, reads as imported once matched', () => {
  const data = imported(register(), 'chk', [row()]);
  const paired = half(data, live(data)[0].id).data;
  const rows = [row({ cents: 10_000, date: '2026-02-05' })];
  const after = ok(applyImport(paired, planImport(paired, 's1', rows), { 0: 'match' }, LATER)).data;
  assert.deepEqual(planImport(after, 's1', rows).items.map(i => i.class), ['imported']);
});

// ---------------------------------------------------------------- Undo

const undo = (data, saved, pick = l => l.kind === 'added' && l.now?.type === 'transfer') => {
  const lines = changeLines(data, saved);
  const line = lines.find(l => l.collection === 'entries' && pick(l));
  const said = undoQuestion({ lines, data, saved }, line).join(' ');
  return { said, data: ok(undoLine(data, saved, line)).data };
};

test('Undo of not here brings the entry back, saved or not', () => {
  const saved = imported(register(), 'chk', [row({ fitid: 'F1' })]);
  for (const base of [saved, register()]) {
    const paired = half(saved, live(saved)[0].id).data;
    const back = undo(paired, base);
    assert.doesNotMatch(back.said, /neither record will be left/);
    assert.deepEqual(balances(back.data), balances(saved));
    assert.deepEqual(live(back.data).map(r => [r.type, r.amountCents, r.fitid]), [['entry', -10_000, 'F1']]);
  }
});

test('Accept all likely is one Undo, saved or not', () => {
  const saved = register([out('o'), into('i'), out('o2', { amountCents: -700 }), into('i2', { amountCents: 700 })]);
  const pairs = transferBoard(saved).cards.map(c => ({ outId: c.a, inId: c.b }));
  const done = ok(G.applyPairs(saved, { pairs }, NOW)).data;
  assert.equal(live(undo(done, saved).data).length, 4);
  assert.equal(live(undo(done, register()).data).length, 4);
});

test('two entries picked by hand come apart again with one Undo', () => {
  const saved = register([out('o'), into('i', { date: '2026-02-20' })]);
  const done = ok(G.applyPairs(saved, { pairs: [{ outId: 'o', inId: 'i', byHand: true }] }, NOW)).data;
  assert.equal(live(undo(done, saved).data).length, 2);
});

// ---------------------------------------------------------------- the same money twice

test('an entry beside an added side is reported, joined by the user, and the join can be undone', () => {
  const alone = imported(register(), 'chk', [row({ fitid: 'F1' })]);
  const paired = half(alone, live(alone)[0].id).data;
  // Eight days off: the import takes it as new, so the money is there twice.
  const rows = [row({ cents: 10_000, date: '2026-02-09', fitid: 'F2' })];
  const doubled = imported(paired, 's1', rows);
  assert.equal(balances(doubled).s1, 120_000);
  const [found] = transferBoard(doubled).doubles;
  assert.equal(found.side, 'to');
  const joined = ok(G.joinOtherHalf(doubled, { transferId: found.transferId, entryId: found.entryId }, LATER)).data;
  assert.equal(balances(joined).s1, 110_000);
  assert.equal(live(joined).length, 1);
  assert.deepEqual(transferBoard(joined).doubles, []);
  assert.deepEqual(planImport(joined, 's1', rows).items.map(i => i.class), ['imported']);
  assert.deepEqual(S.doubleCounted(joined), []);
  assert.deepEqual(S.reimports(joined), []);
  // Back to two, whether the transfer or the joined entry was ever saved or not.
  for (const saved of [doubled, paired, alone, register()]) {
    const lines = changeLines(joined, saved);
    const line = lines.find(l => l.collection === 'entries' && l.id === found.transferId);
    const back = ok(undoLine(joined, saved, line)).data;
    // Where the conversion was never saved it is undone with the join: the two entries, once each.
    assert.equal(balances(back).s1, saved === doubled || saved === paired ? 120_000 : 110_000);
    assert.equal(live(back).length, 2);
    assert.equal(balances(back).chk, 90_000);
  }
});

test('Undo of a join brings the joined entry back', () => {
  const paired = half(register([out('o')])).data;
  const doubled = { ...paired, entries: [...paired.entries, into('i')] };
  const [found] = transferBoard(doubled).doubles;
  const joined = ok(G.joinOtherHalf(doubled, found, LATER)).data;
  for (const saved of [doubled, paired]) {
    const back = undo(joined, saved, l => l.id === found.transferId).data;
    assert.equal(balances(back).s1, 120_000);
    assert.equal(live(back).length, 2);
  }
});

// ---------------------------------------------------------------- two devices

const both = (a, b) => merge(a, b, manifest, { now: t(900_000) });

test('the same pairing, or the same not here, on two devices does not double', () => {
  const data = register([out('o'), into('i')]);
  const pair = when => ok(G.applyPairs(data, { pairs: [{ outId: 'o', inId: 'i' }] }, when)).data;
  const one = both(pair(NOW), pair(LATER)).result;
  assert.equal(live(one).length, 1);
  assert.deepEqual(balances(one), balances(data));
  const only = register([out('o')]);
  const away = when => ok(G.addOtherHalf(only, { entryId: 'o', otherAccountId: 's1' }, when)).data;
  const two = both(away(NOW), away(LATER)).result;
  assert.equal(live(two).length, 1);
  assert.equal(balances(two).s1, 110_000);
});

test('paired on one device and not here on the other is still one transfer', () => {
  const data = register([out('o'), into('i')]);
  const paired = ok(G.applyPairs(data, { pairs: [{ outId: 'o', inId: 'i' }] }, NOW)).data;
  const away = ok(G.addOtherHalf(data, { entryId: 'o', otherAccountId: 's1', anyway: true }, LATER)).data;
  for (const merged of [both(paired, away).result, both(away, paired).result]) {
    assert.equal(live(merged).length, 1);
    assert.equal(balances(merged).s1, 110_000);
  }
});

test('not here on one device and the import on another is reported by the merge and offered to join', () => {
  const data = imported(register(), 'chk', [row({ fitid: 'F1' })]);
  const a = half(data, live(data)[0].id).data;
  const b = imported(data, 's1', [row({ cents: 10_000, fitid: 'F2' })]);
  const result = both(a, b);
  const checks = reviewChecks({ kind: 'merge', base: a, incoming: b, result: result.result, report: result.report }, null);
  assert.equal(checks.possibleDoubles.length, 1);
  const [found] = transferBoard(result.result).doubles;
  assert.equal(balances(ok(G.joinOtherHalf(result.result, found, LATER)).data).s1, 110_000);
});

test('not here on each half, on two devices, is reported', () => {
  const data = register([out('o'), into('i')]);
  const a = ok(G.addOtherHalf(data, { entryId: 'o', otherAccountId: 's1', anyway: true }, NOW)).data;
  const b = ok(G.addOtherHalf(data, { entryId: 'i', otherAccountId: 'chk', anyway: true }, LATER)).data;
  const [found, ...more] = transferBoard(both(a, b).result).doubles;
  assert.ok(found.otherId);
  assert.deepEqual(more, []);
});

test('an ordinary conversion in the register is not taken for an added side', () => {
  const data = register([out('o'), into('i')]);
  const converted = ok(S.convertToTransfer(data, 'o', { otherAccountId: 's1' }, NOW)).data;
  assert.equal(S.addedSide(transfers(converted)[0]), undefined);
  assert.deepEqual(transferBoard(converted).doubles, []);
});

// ---------------------------------------------------------------- unmarking, with no saved file

const unmark = (data, transferId) => G.unmarkTransfer(data, { transferId: transferId ?? transfers(data)[0].id }, LATER);
const shape = data => live(data).map(r => [r.id, r.type, r.accountId, r.amountCents, r.payee, r.splits?.length ?? 0,
  effectiveMark(r, spec, 'status')]).sort();

test('unmarking brings both entries back, with payee, category, mark and bank ID; it can be marked again', () => {
  const data = imported(register([into('i', { splits: [{ categoryId: 'c1', amountCents: 10_000, memo: '' }] })]),
    'chk', [row({ fitid: 'F1' })]);
  const o = live(data).find(r => r.fitid === 'F1');
  const marked = ok(G.applyPairs(data, { pairs: [{ outId: o.id, inId: 'i' }] }, NOW)).data;
  const back = ok(unmark(marked)).data;
  assert.deepEqual(shape(back), shape(data));
  assert.deepEqual(balances(back), balances(data));
  assert.deepEqual(S.doubleCounted(back), []);
  assert.deepEqual(S.reimports(back), []);
  assert.deepEqual(planImport(back, 'chk', [row({ fitid: 'F1' })]).items.map(i => i.class), ['imported']);
  const again = ok(G.applyPairs(back, { pairs: [{ outId: o.id, inId: 'i' }] }, t(300_000))).data;
  assert.equal(live(again).length, 1);
  assert.deepEqual(balances(again), balances(data));
});

test('unmarking a one-sided transfer takes the added side out; a mark ticked since is kept', () => {
  const data = register([out('o')]);
  const marked = half(data).data;
  const [made] = transfers(marked);
  const ticked = { ...marked, entries: marked.entries.map(r => (r.id === made.id ? setMark(r, spec, 'from', 'cleared', t(150_000)) : r)) };
  const back = ok(unmark(ticked)).data;
  assert.deepEqual(balances(back), balances(data));
  assert.equal(effectiveMark(live(back)[0], spec, 'status'), 'cleared');
});

test('unmarking is refused where it would lose something: reconciled, changed, or matched since', () => {
  const data = register([out('o'), into('i')]);
  const marked = ok(G.applyPairs(data, { pairs: [{ outId: 'o', inId: 'i' }] }, NOW)).data;
  const [made] = transfers(marked);
  const change = fn => ({ ...marked, entries: marked.entries.map(r => (r.id === made.id ? fn(r) : r)) });
  assert.equal(unmark(change(r => setMark(r, spec, 'to', 'reconciled', t(150_000)))).code, 'reconciled');
  assert.equal(unmark(change(r => editRecord(r, { amountCents: 9_000 }, spec, t(150_000)))).code, 'changed');
  const away = half(register([out('o')])).data;
  const matched = ok(applyImport(away, planImport(away, 's1', [row({ cents: 10_000, fitid: 'F9' })]), { 0: 'match' }, LATER)).data;
  assert.equal(unmark(matched).code, 'matched-since');
  const plain = ok(S.convertToTransfer(data, 'o', { otherAccountId: 's1' }, NOW)).data;
  assert.equal(unmark(plain).code, 'not-marked');
});

test('an unmark can itself be undone, and merges with a device that still has the transfer', () => {
  const data = register([out('o'), into('i')]);
  const marked = ok(G.applyPairs(data, { pairs: [{ outId: 'o', inId: 'i' }] }, NOW)).data;
  const back = ok(unmark(marked)).data;
  for (const merged of [both(back, marked).result, both(marked, back).result]) {
    assert.deepEqual(shape(merged), shape(data));
    assert.deepEqual(balances(merged), balances(data));
  }
  const again = undo(back, marked, l => l.collection === 'entries').data;
  assert.deepEqual(live(again).map(r => r.type), ['transfer']);
});

test('a wrong choice is unmarked and the right one marked, leaving nothing of the first', () => {
  const data = register([out('o1'), out('o2', { accountId: 's2' }), into('i')]);
  const wrong = ok(G.applyPairs(data, { pairs: [{ outId: 'o1', inId: 'i' }] }, NOW)).data;
  const right = ok(G.applyPairs(ok(unmark(wrong)).data, { pairs: [{ outId: 'o2', inId: 'i' }] }, t(300_000))).data;
  const direct = ok(G.applyPairs(data, { pairs: [{ outId: 'o2', inId: 'i' }] }, NOW)).data;
  assert.deepEqual(balances(right), balances(direct));
  assert.deepEqual(live(right).map(r => [r.type, r.accountId ?? r.fromAccountId]).sort(),
    live(direct).map(r => [r.type, r.accountId ?? r.fromAccountId]).sort());
  assert.deepEqual(S.doubleCounted(right), []);
});

test('a wrong account for the other half is unmarked and another chosen', () => {
  const data = register([out('o')]);
  const wrong = half(data).data;
  const back = ok(unmark(wrong)).data;
  const right = ok(G.addOtherHalf(back, { entryId: 'o', otherAccountId: 's2' }, t(300_000))).data;
  const direct = ok(G.addOtherHalf(data, { entryId: 'o', otherAccountId: 's2' }, NOW)).data;
  assert.deepEqual(balances(right), balances(direct));
  assert.equal(live(right).length, 1);
  assert.deepEqual(S.doubleCounted(right), []);
  assert.deepEqual(S.possibleDoubles(right), []);
});

test('a joined transfer can be unmarked, giving back both entries', () => {
  const away = half(register([out('o')])).data;
  const late = { ...away, entries: [...away.entries, into('late')] };
  const [made] = transfers(late);
  const joined = ok(G.joinOtherHalf(late, { transferId: made.id, entryId: 'late' }, t(300_000))).data;
  const back = ok(unmark(joined)).data;
  assert.deepEqual(live(back).map(r => r.id).sort(), ['late', 'o']);
});

const apart = (data, one, two) => {
  const a = ok(G.applyPairs(data, { pairs: [one] }, NOW)).data;
  const b = ok(G.applyPairs(data, { pairs: [two] }, LATER)).data;
  const { result, report } = merge(a, b, manifest, { now: t(400_000) });
  return { merged: result, checks: reviewChecks({ kind: 'merge', base: a, incoming: b, result, report }, null) };
};

test('two devices take one money-in for different money-out: reported, and unmarking either puts it right', () => {
  const data = register([out('o1'), out('o2', { accountId: 's2' }), into('i')]);
  const { merged, checks } = apart(data, { outId: 'o1', inId: 'i' }, { outId: 'o2', inId: 'i' });
  assert.equal(checks.doubleCounted.length, 1);
  for (const [gone, kept, back] of [['conv:o1', 'conv:o2', 'o1'], ['conv:o2', 'conv:o1', 'o2']]) {
    const fixed = ok(unmark(merged, gone)).data;
    assert.deepEqual(live(fixed).map(r => r.id).sort(), [kept, back].sort());
    assert.deepEqual(balances(fixed), balances(data));
    assert.deepEqual(S.doubleCounted(fixed), []);
  }
});

test('two devices take different money-in for one money-out: the one left out is reported, and unmarking restores all', () => {
  const data = register([out('o'), into('i1'), into('i2', { accountId: 's2' })]);
  const { merged, checks } = apart(data, { outId: 'o', inId: 'i1' }, { outId: 'o', inId: 'i2' });
  assert.deepEqual(S.strandedEntries(merged), [{ transferId: 'conv:o', entryId: 'i1' }]);
  assert.equal(checks.stranded.length, 1);
  const fixed = ok(unmark(merged, 'conv:o')).data;
  assert.deepEqual(live(fixed).map(r => r.id).sort(), ['i1', 'i2', 'o']);
  assert.deepEqual(balances(fixed), balances(data));
  assert.deepEqual(S.strandedEntries(fixed), []);
  assert.deepEqual(S.strandedEntries(ok(G.applyPairs(data, { pairs: [{ outId: 'o', inId: 'i1' }] }, NOW)).data), []);
});
