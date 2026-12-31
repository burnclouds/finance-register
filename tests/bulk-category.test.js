// One category for many ticked entries at once. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { effectiveMark } from '../app/kit/merge.js';
import { planCategory, setCategory } from '../app/js/bulkcategory.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
const spec = S.manifest.collections.entries;

function seed() {
  let data = S.createRegister({ fileId: 'file-1' });
  const ok = (command, input) => {
    const result = command(data, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    data = result.data;
    return result.id;
  };
  const account = name => ok(R.addAccount, { name, type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' });
  const checking = account('Example Checking');
  const savings = account('Example Savings');
  const food = ok(R.addCategory, { name: 'Sample Food' });
  const fun = ok(R.addCategory, { name: 'Sample Fun' });
  const add = more => ok(R.addEntry, { accountId: checking, date: '2026-02-01', amountCents: -200, payee: 'Sample Shop', ...more });
  const blank = add();
  const other = add({ categoryId: fun });
  const same = add({ categoryId: food });
  const split = add({ splits: [{ categoryId: food, amountCents: -100 }, { categoryId: fun, amountCents: -100 }] });
  const marked = add();
  ok(R.setStatus, { id: marked, accountId: checking, value: 'reconciled' });
  const moved = ok(R.addTransfer, { fromAccountId: checking, toAccountId: savings, amountCents: 100, date: '2026-02-02' });
  return { data, food, fun, blank, other, same, split, marked, moved, ids: [blank, other, same, split, marked, moved, 'gone'] };
}
const record = (data, id) => data.entries.find(r => r.id === id);

test('the plan counts what will change and what is left', () => {
  const s = seed();
  const plan = planCategory(s.data, { ids: [...s.ids, s.blank], categoryId: s.food });
  assert.ok(plan.ok);
  assert.deepEqual([plan.set, plan.change, plan.unchanged, plan.split, plan.reconciled, plan.transfer, plan.gone],
    [2, 1, 1, 1, 1, 1, 1]);
});

test('all ticked entries get the category in one write; splits and transfers stay, the reconciled mark stays', () => {
  const s = seed();
  const result = setCategory(s.data, { ids: s.ids, categoryId: s.food, expectChange: 1, expectReconciled: 1 }, now());
  assert.ok(result.ok, result.message);
  assert.equal(result.categorised, 3);
  for (const id of [s.blank, s.other, s.marked]) {
    assert.deepEqual(record(result.data, id).splits, [{ categoryId: s.food, amountCents: -200, memo: '' }]);
  }
  assert.equal(effectiveMark(record(result.data, s.marked), spec, 'status'), 'reconciled');
  for (const id of [s.same, s.split, s.moved]) assert.equal(record(result.data, id), record(s.data, id));
  assert.equal(result.data.aliases.length, 0);
});

test('nothing is written if the counts shown are no longer true, or nothing would change', () => {
  const s = seed();
  assert.equal(setCategory(s.data, { ids: s.ids, categoryId: s.food, expectChange: 0, expectReconciled: 1 }, now()).code,
    'changed-elsewhere');
  assert.equal(setCategory(s.data, { ids: s.ids, categoryId: s.food, expectChange: 1, expectReconciled: 0 }, now()).code,
    'changed-elsewhere');
  assert.equal(setCategory(s.data, { ids: [s.same, s.moved], categoryId: s.food, expectChange: 0, expectReconciled: 0 },
    now()).code, 'nothing');
  assert.equal(setCategory(s.data, { ids: [s.blank], categoryId: 'no-such', expectChange: 0, expectReconciled: 0 }, now()).code,
    'bad-category');
});
