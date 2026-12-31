// The paycheck window's form, without the page: rows to the command's input and back. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import * as D from '../app/js/paycheckdraft.js';
import * as P from '../app/js/paycheckcommands.js';
import * as S from '../app/js/schema.js';

let clock = Date.UTC(2026, 2, 1);
const now = () => new Date(clock += 1000);
const at = () => new Date(clock += 1000).toISOString();
const account = (id, type) => S.makeAccount(
  { name: `Example ${id}`, type, openingBalanceCents: 0, openingDate: '2024-01-01' }, at(), id,
);
const category = (id, name, kind = 'expense') => S.makeCategory({ name, kind }, at(), id);
const register = () => ({
  ...S.createRegister({ fileId: 'file-1' }),
  accounts: [account('chk', 'checking'), account('tsp', 'tsp')],
  categories: [category('gross', 'Gross pay', 'income'), category('pay', 'Paycheck', 'income'),
    category('fed', 'Federal tax')],
});
const ok = (data, command, input) => {
  const result = command(data, input, now());
  assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
  return result;
};
const row = (draft, kind, label) => draft.rows.find(r => r.kind === kind && (label === undefined || r.label === label));
const fill = (draft, kind, label, amount) => { row(draft, kind, label).amount = amount; };

test('a first paycheck has common lines ready, with categories and accounts chosen', () => {
  const data = register();
  const draft = D.newDraft(data, '', '2026-03-13');
  assert.equal(row(draft, 'earning').base, true);
  assert.equal(row(draft, 'earning').categoryId, 'gross');
  assert.equal(row(draft, 'tax', 'Federal tax').categoryId, 'fed');
  assert.equal(row(draft, 'retirement').accountId, 'tsp');
  assert.equal(row(draft, 'deposit').accountId, 'chk');
  assert.equal(row(draft, 'deposit').categoryId, 'pay');
});

test('the difference follows the typing, and is unknown while an amount cannot be read', () => {
  const draft = D.newDraft(register(), '', '2026-03-13');
  assert.equal(D.difference(draft), 0n);
  fill(draft, 'earning', undefined, '1,000.00');
  fill(draft, 'tax', 'Federal tax', '100');
  fill(draft, 'retirement', undefined, '50');
  fill(draft, 'deposit', undefined, '800');
  assert.equal(D.difference(draft), 5000n);
  row(draft, 'deposit').amount = '900';
  assert.equal(D.difference(draft), -5000n);
  row(draft, 'deposit').amount = '9x';
  assert.equal(D.difference(draft), null);
});

test('blank rows are left out, a zero line is kept, and each kind goes where it should', () => {
  const data = register();
  const draft = D.newDraft(data, '', '2026-03-13');
  draft.employer = 'Example Co';
  fill(draft, 'earning', undefined, '1000');
  fill(draft, 'tax', 'Federal tax', '0');
  fill(draft, 'retirement', undefined, '50');
  fill(draft, 'deposit', undefined, '950');
  draft.rows.push(D.blankRow('employer', { label: 'Match', amount: '40', accountId: 'tsp' }));
  draft.rows.push(D.blankRow('employer', { label: 'Elsewhere', amount: '10' }));
  draft.rows.push(D.blankRow('deposit'));
  const made = D.toInput(data, draft);
  assert.ok(made.ok, made.reason);
  assert.deepEqual(made.input.lines.map(l => [l.kind, l.label, l.amountCents]), [
    ['earning', 'Base pay', 100000], ['tax', 'Federal tax', 0], ['employer', 'Elsewhere', 1000],
  ]);
  assert.deepEqual(made.input.deposits.map(d => [d.part, d.accountId, d.amountCents]), [
    ['employee', 'tsp', 5000], ['deposit', 'chk', 95000], ['match', 'tsp', 4000],
  ]);
  const saved = ok(data, P.savePaycheck, made.input);
  assert.equal(saved.unallocatedCents, 0);
});

test('an amount with no account to go to, and one that cannot be read, are said', () => {
  const data = register();
  const draft = D.newDraft(data, '', '2026-03-13');
  draft.employer = 'Example Co';
  fill(draft, 'earning', undefined, '1000');
  Object.assign(row(draft, 'deposit'), { amount: '10', accountId: '' });
  assert.match(D.toInput(data, draft).reason, /account/);
  Object.assign(row(draft, 'deposit'), { amount: 'ten', accountId: 'chk' });
  assert.equal(D.toInput(data, draft).row, row(draft, 'deposit'));
});

test('editing sends back every mark, and only what changed of a deposit', () => {
  let data = register();
  data = ok(data, P.savePaycheck, {
    date: '2026-01-02', employer: 'Example Co', memo: 'first',
    lines: [
      { kind: 'earning', label: 'Base pay', amountCents: 100000, categoryId: 'gross', base: true },
      { kind: 'pretax', label: 'HSA', amountCents: 5000, hsa: true, limitYear: 2025 },
      { kind: 'retirement', label: 'TSP', amountCents: 5000, taxTreatment: 'roth' },
    ],
    deposits: [{ accountId: 'chk', part: 'deposit', amountCents: 90000, categoryId: 'pay', payee: 'EXAMPLE PAY' }],
  }).data;
  const paycheck = data.paychecks[0];
  const draft = D.editDraft(data, paycheck.id);
  assert.equal(draft.memo, 'first');
  const made = D.toInput(data, draft);
  assert.deepEqual(made.input.lines, paycheck.lines);
  const entryId = data.entries[0].id;
  assert.deepEqual(made.input.deposits, [{ entryId }]);
  const again = ok(data, P.savePaycheck, made.input);
  assert.deepEqual(again.data.paychecks, data.paychecks);
  row(draft, 'deposit').amount = '899';
  assert.deepEqual(D.toInput(data, draft).input.deposits, [{ entryId, amountCents: 89900 }]);
});

test('the next paycheck starts from the last, a pay period later, with nothing counted to an old year', () => {
  let data = register();
  for (const date of ['2026-03-06', '2026-03-20']) {
    data = ok(data, P.savePaycheck, {
      date, employer: 'Example Co',
      lines: [{ kind: 'earning', label: 'Base pay', amountCents: 100000, categoryId: 'gross', base: true }],
      deposits: [{ accountId: 'chk', part: 'deposit', amountCents: 100000, categoryId: 'pay', payee: 'EXAMPLE PAY' }],
      anyway: data.entries.map(r => r.id),
    }).data;
  }
  const draft = D.newDraft(data, undefined, '2026-03-30');
  assert.equal(draft.employer, 'Example Co');
  assert.equal(draft.date, '2026-04-03');
  assert.equal(row(draft, 'earning').amount, '1,000.00');
  assert.deepEqual([row(draft, 'deposit').amount, row(draft, 'deposit').payee], ['1,000.00', 'EXAMPLE PAY']);
  assert.equal(row(draft, 'deposit').entryId, undefined);
});
