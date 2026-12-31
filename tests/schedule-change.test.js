// Changing a rule's schedule: what is dropped is named, and a later "applies from" alone counts. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as C from '../app/js/recurringcommands.js';
import * as E from '../app/js/recurring.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);
// A Tuesday.
const TODAY = '2026-03-10';
const keys = items => items.map(one => one.key);

async function setup(pattern) {
  const store = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const data = async () => (await store.load()).data;
  const run = (command, input) => R.run(store, command, input, now());
  const ok = async (command, input) => {
    const result = await run(command, input);
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const account = (await ok(R.addAccount,
    { name: 'Example Checking', type: 'checking', openingBalanceCents: 0, openingDate: '2025-01-01' })).id;
  const template = { type: 'entry', accountId: account, payee: 'Invented Club', memo: '', amountCents: -700, splits: [] };
  const full = more => ({ interval: 1, weekend: 'keep', endRule: { type: 'never' }, ...pattern, ...more });
  const id = (await ok(C.saveRule, { template, pattern: full(), today: TODAY })).id;
  const rule = async () => (await data()).recurringRules.find(r => r.id === id);
  const change = async (more, over = {}) => run(C.saveRule, {
    id, template, pattern: full(more), today: TODAY, shown: C.ruleToken(await rule()), ...over,
  });
  const skip = async key => ok(C.skipItem, { ruleId: id, key, shown: C.ruleToken(await rule()), today: TODAY });
  return { data, rule, change, skip, template };
}

const weekly = {
  frequency: 'weekly', weekdays: [1], anchorDate: '2026-03-16', endRule: { type: 'count', count: 5 },
};
const monthly = { frequency: 'monthlyDate', days: [1], anchorDate: '2026-04-01' };

test('an upcoming date before the last one dealt with is named, not dropped unsaid, and not counted', async () => {
  const s = await setup(weekly);
  await s.skip('2026-03-23');
  const asked = await s.change({ weekdays: [2] });
  assert.equal(asked.code, 'needs-confirmation');
  assert.deepEqual(asked.dates, ['2026-03-16']);
  assert.ok((await s.change({ weekdays: [2] }, { confirm: asked.confirm })).ok);
  const { pattern } = await s.rule();
  assert.deepEqual([pattern.from, pattern.used], ['2026-03-24', 1]);
  assert.deepEqual(keys(E.queue(await s.data(), '2026-06-01').due),
    ['2026-03-24', '2026-03-31', '2026-04-07', '2026-04-14']);
});

test('a later "applies from" date alone is a change: asked about, then applied', async () => {
  const s = await setup(monthly);
  const asked = await s.change({ from: '2026-06-01' });
  assert.equal(asked.code, 'needs-confirmation');
  assert.deepEqual(asked.dates, ['2026-04-01', '2026-05-01']);
  assert.equal((await s.rule()).pattern.from, undefined);
  assert.ok((await s.change({ from: '2026-06-01' }, { confirm: asked.confirm })).ok);
  assert.equal((await s.rule()).pattern.from, '2026-06-01');
  assert.deepEqual(keys(E.queue(await s.data(), '2026-05-10').due), []);

  // A change of template, with the box blank, keeps the stored date; so does the same date typed again.
  for (const more of [{}, { from: '2026-06-01' }]) {
    const before = (await s.rule()).scheduleUpdatedAt;
    assert.ok((await s.change(more, { template: { ...s.template, payee: 'Invented Society' } })).ok);
    assert.deepEqual([(await s.rule()).pattern.from, (await s.rule()).scheduleUpdatedAt], ['2026-06-01', before]);
  }

  // An earlier date resumes it.
  assert.ok((await s.change({ from: '2026-04-01' })).ok);
  assert.deepEqual(keys(E.queue(await s.data(), '2026-05-10').due), ['2026-04-01', '2026-05-01']);
});

test('a later "applies from" alone still waits for what is due', async () => {
  const s = await setup({ frequency: 'monthlyDate', days: [1], anchorDate: '2026-03-01' });
  assert.equal((await s.change({ from: '2026-06-01' })).code, 'overdue');
});
