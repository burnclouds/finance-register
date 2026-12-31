// Payee groups: names, rules, categories. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { merge, effectiveMark, liveIds, setMark } from '../app/kit/merge.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as P from '../app/js/payeegroups.js';
import { namer, autofill, payeeSuggestions } from '../app/js/suggest.js';
import { planImport } from '../app/js/importing.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const must = result => {
  assert.ok(result.ok, `${result.code} ${result.message}`);
  return result;
};

function register() {
  let data = S.createRegister({ fileId: 'f1' });
  const ids = {};
  const run = (command, input) => {
    const result = must(command(data, input, now()));
    data = result.data;
    return result;
  };
  ids.account = run(R.addAccount, { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' }).id;
  for (const name of ['Flying', 'Other', 'Music']) ids[name] = run(R.addCategory, { name }).id;
  const add = (payee, cents, categoryId, date = '2026-03-01') => run(R.addEntry,
    { accountId: ids.account, date, amountCents: cents, payee, ...(categoryId && { categoryId }) }).id;
  return { ids, run, add, get data() { return data; }, set data(next) { data = next; } };
}

const RADIO = ['RadioCo', 'RCO*RADIOCO.COM/ACCT 888-555-0100 NY'];
const entryOf = (data, id) => data.entries.find(e => e.id === id);

test('every payee is listed with count and total, and the raw texts are searched', () => {
  const r = register();
  r.add(RADIO[0], -500);
  r.add(RADIO[1], -600, r.ids.Other);
  r.add('Check #1001', -100);
  r.add('Check #996001', -200);
  const all = P.payeeList(r.data).payees;
  assert.equal(all.length, 4);
  assert.equal(all.find(p => p.name === 'RadioCo').totalCents, -500);
  assert.deepEqual(P.payeeList(r.data, { search: '888-555' }).payees.map(p => p.name), [RADIO[1]]);
  assert.deepEqual(P.payeeList(r.data, { search: '#99' }).payees.map(p => p.name), ['Check #996001']);
});

test('ticked payees get one name and one category, and the raw text stays', () => {
  const r = register();
  const a = r.add(RADIO[0], -500);
  const b = r.add(RADIO[1], -600, r.ids.Other);
  const input = { texts: RADIO, name: 'Radio Company', categoryId: r.ids.Music };
  const plan = P.planGroup(r.data, input);
  assert.equal(plan.set, 1);
  assert.equal(plan.change, 1);
  r.run(P.saveGroup, input);
  assert.equal(entryOf(r.data, a).splits[0].categoryId, r.ids.Music);
  assert.equal(entryOf(r.data, b).splits[0].categoryId, r.ids.Other, 'already categorised is left unless asked');
  assert.equal(entryOf(r.data, b).payee, RADIO[1]);
  assert.deepEqual(P.payeeList(r.data).payees.map(p => [p.name, p.count, p.totalCents]), [['Radio Company', 2, -1100]]);
  r.run(P.saveGroup, { ...input, recategorise: true, expectChange: 1 });
  assert.equal(entryOf(r.data, b).splits[0].categoryId, r.ids.Music);
});

test('changing categorised entries needs the count that was shown', () => {
  const r = register();
  r.add(RADIO[0], -500, r.ids.Other);
  const result = P.saveGroup(r.data, { texts: [RADIO[0]], categoryId: r.ids.Music, recategorise: true, expectChange: 0 }, now());
  assert.equal(result.code, 'changed-elsewhere');
});

test('a reconciled entry keeps its mark, and split entries are left alone', () => {
  const r = register();
  const id = r.add('Pat Doe Bill', -900, r.ids.Other);
  r.data = { ...r.data, entries: r.data.entries.map(e => (e.id === id
    ? setMark(e, S.manifest.collections.entries, 'status', 'reconciled', now()) : e)) };
  const split = r.run(R.addEntry, { accountId: r.ids.account, date: '2026-03-02', amountCents: -300, payee: 'Pat Doe Bill',
    splits: [{ categoryId: r.ids.Other, amountCents: -100 }, { categoryId: r.ids.Music, amountCents: -200 }] }).id;
  const plan = P.planGroup(r.data, { texts: ['Pat Doe Bill'], categoryId: r.ids.Flying });
  assert.deepEqual([plan.change, plan.multi, plan.reconciled], [1, 1, 1]);
  r.run(P.saveGroup, { texts: ['Pat Doe Bill'], categoryId: r.ids.Flying, recategorise: true, expectChange: 1 });
  assert.equal(entryOf(r.data, id).splits[0].categoryId, r.ids.Flying);
  assert.equal(effectiveMark(entryOf(r.data, id), S.manifest.collections.entries, 'status'), 'reconciled');
  assert.equal(entryOf(r.data, split).splits.length, 2);
});

test('a starts-with rule catches later variants, for names, hand entry and import', () => {
  const r = register();
  r.add('Pat Doe Bill', -500);
  r.add('Pat Doe Bill G Xyz', -500);
  const input = { texts: ['Pat Doe Bill'], rules: [{ match: 'starts', text: 'pat doe bill' }], name: 'Pat Doe', categoryId: r.ids.Flying };
  const plan = P.planGroup(r.data, input);
  assert.deepEqual(plan.texts.sort(), ['Pat Doe Bill', 'Pat Doe Bill G Xyz']);
  assert.equal(plan.set, 2);
  r.run(P.saveGroup, input);
  const name = namer(r.data);
  assert.equal(name('PAT DOE BILL a Qrs'), 'Pat Doe');
  assert.equal(name('Mr Pat Doe Bill'), 'Mr Pat Doe Bill');
  assert.equal(autofill(r.data, { payee: 'Pat Doe Bill a Qrs', amountCents: -1 }).fill.categoryId, r.ids.Flying);
  assert.ok(payeeSuggestions(r.data, 'qrs').length === 0);
  const items = planImport(r.data, r.ids.account,
    [{ date: '2026-04-01', cents: -700, payee: 'Pat Doe Bill a Qrs' }]).items;
  assert.equal(items[0].categoryId, r.ids.Flying);
});

test('a group category wins over the latest entry, which may be categorised otherwise', () => {
  const r = register();
  r.add(RADIO[0], -500, r.ids.Other);
  r.run(P.saveGroup, { texts: [RADIO[0]], categoryId: r.ids.Music });
  assert.equal(autofill(r.data, { payee: 'RadioCo', amountCents: -1 }).fill.categoryId, r.ids.Music);
});

test('matching an import prefers the same raw text within a group', () => {
  const r = register();
  const first = r.add(RADIO[1], -500);
  const second = r.add(RADIO[0], -500);
  r.run(P.saveGroup, { texts: RADIO, name: 'Radio Company' });
  const items = planImport(r.data, r.ids.account,
    [{ date: '2026-03-01', cents: -500, payee: RADIO[0] }, { date: '2026-03-01', cents: -500, payee: RADIO[1] }]).items;
  assert.deepEqual(items.map(i => i.target.id), [second, first]);
});

test('single checks are named and categorised, and others with the same text are counted', () => {
  const r = register();
  const one = r.add('Check', -100);
  const two = r.add('Check', -200);
  const plan = P.planGroup(r.data, { entryIds: [one], name: 'Landlord', categoryId: r.ids.Other });
  assert.equal(plan.sharedOthers, 1);
  r.run(P.saveGroup, { entryIds: [one], categoryId: r.ids.Other });
  assert.equal(entryOf(r.data, one).splits[0].categoryId, r.ids.Other);
  assert.equal(entryOf(r.data, two).splits.length, 0);
  assert.equal(r.data.aliases.length, 0, 'with no name a single entry makes no lasting rule');
});

test('a group can be renamed, have a text taken out, and be removed and made again', () => {
  const r = register();
  r.add('Pat Doe Bill', -500);
  r.add('Pat Doe Bill G Xyz', -500);
  r.run(P.saveGroup, { texts: ['Pat Doe Bill'], rules: [{ match: 'starts', text: 'Pat Doe Bill' }], name: 'Pat' });
  r.run(P.saveGroup, { texts: P.payeeList(r.data).payees[0].texts, wholeNames: ['Pat'], name: 'Pat Doe' });
  assert.equal(namer(r.data)('Pat Doe Bill Zed'), 'Pat Doe');
  assert.equal(namer(r.data)('Pat'), 'Pat');
  r.run(P.removeFromGroup, { name: 'Pat Doe', texts: ['Pat Doe Bill G Xyz'] });
  assert.equal(namer(r.data)('Pat Doe Bill G Xyz'), 'Pat Doe Bill G Xyz');
  assert.equal(namer(r.data)('Pat Doe Bill'), 'Pat Doe');
  r.run(P.removeGroup, { name: 'Pat Doe' });
  assert.equal(namer(r.data)('Pat Doe Bill'), 'Pat Doe Bill');
  r.run(P.saveGroup, { texts: ['Pat Doe Bill'], name: 'Pat Doe' });
  assert.equal(namer(r.data)('Pat Doe Bill'), 'Pat Doe');
  // The text taken out stays held under its own name.
  assert.equal(liveIds(r.data, S.manifest).get('aliases').size, 2);
});

test('naming a group after one of its own texts leaves no chain', () => {
  const r = register();
  r.add('A Shop', -1);
  r.add('B Shop', -1);
  r.run(P.saveGroup, { texts: ['A Shop'], name: 'B Shop' });
  r.run(P.saveGroup, { texts: ['B Shop', 'A Shop'], wholeNames: ['B Shop'], name: 'A Shop' });
  const name = namer(r.data);
  assert.equal(name('A Shop'), 'A Shop');
  assert.equal(name('B Shop'), 'A Shop');
});

test('groups merge between two devices and are valid records', () => {
  const r = register();
  r.add('Pat Doe Bill', -500);
  const base = r.data;
  r.run(P.saveGroup, { texts: ['Pat Doe Bill'], rules: [{ match: 'contains', text: 'doe bill' }], name: 'Pat Doe' });
  const merged = merge(base, r.data, S.manifest, { now: now() });
  assert.equal(namer(merged.result)('X Doe Bill'), 'Pat Doe');
  for (const alias of merged.result.aliases) assert.deepEqual(S.manifest.collections.aliases.validate(alias), []);
});

test('grouping does not change what an import takes for a duplicate', () => {
  const r = register();
  r.add('Pat Doe Bill G Xyz', -500);
  const rows = [{ date: '2026-03-02', cents: -500, payee: 'Pat Doe Bill a Qrs' }];
  const said = () => planImport(r.data, r.ids.account, rows).items.map(i => [i.class, i.default]);
  const before = said();
  r.run(P.saveGroup, { texts: ['Pat Doe Bill G Xyz'], rules: [{ match: 'starts', text: 'Pat Doe Bill' }], name: 'Pat Doe' });
  assert.deepEqual(said(), before);
});

test('an entry typed under the group name still matches the bank row', () => {
  const r = register();
  r.add('Radio Company', -500);
  r.run(P.saveGroup, { texts: [RADIO[1]], name: 'Radio Company' });
  const [item] = planImport(r.data, r.ids.account, [{ date: '2026-03-01', cents: -500, payee: RADIO[1] }]).items;
  assert.equal(item.class, 'possible');
});
