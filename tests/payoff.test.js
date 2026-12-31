import test from 'node:test';
import assert from 'node:assert/strict';
import { lostMatch, payoff, payoffSeries, starterFund } from '../app/js/payoff.js';

const debt = (balance, bps = 0, minimum = 100) => ({ balance, bps, minimum });
test('order and same-month rollover', () => {
  const debts = [debt(150), debt(400, 1200)];
  const snow = payoff(debts, 'snowball', 100);
  assert.deepEqual(snow.order, [0, 1]);
  assert.equal(snow.rows[0].balance, 254);
  assert.deepEqual(payoff(debts, 'avalanche', 250).order, [1, 0]);
  assert.equal(payoff(debts, 'minimum').rows[1].balance, 207);
});
test('stable ties, zero rate and dated extras', () => {
  const result = payoff([debt(300), debt(300)], 'snowball', 0, [{ month: 2, amount: 500 }]);
  assert.deepEqual(result.order, [0, 1]);
  assert.equal(result.rows[1].paid, 400);
  assert.equal(result.interest, 0);
});
test('single debt rounds half cent up', () => {
  assert.equal(payoff([debt(50, 1200)], 'minimum').interest, 1);
});
test('empty, stalled and too long', () => {
  assert.equal(payoff([], 'minimum').rows.length, 0);
  assert.match(payoff([debt(10000, 1200)], 'minimum').reason, /interest/);
  assert.match(payoff([debt(120001)], 'minimum').reason, /100 years/);
});

test('starter fund delay includes interest and minimum payments for both months', () => {
  const result = payoff([debt(10000, 1200, 1100)], 'snowball', 10000, [], 2);
  assert.deepEqual(result.rows.map(row => row.charges), [100, 90, 80]);
  assert.equal(result.interest, 270);
});

test('starter fund takes whole months before either plan and shifts dated payments', () => {
  const { shortfall, delay } = starterFund(79999, 100000, 10000);
  assert.equal(shortfall, 20001);
  assert.equal(delay, 3);
  for (const method of ['snowball', 'avalanche']) {
    const result = payoff([debt(11000)], method, 10000, [{ month: 1, amount: 900 }], delay);
    assert.deepEqual(result.rows.map(row => row.month), [1, 2, 3, 4]);
  }
  assert.equal(starterFund(0, 100, 0).delay, null);
});

test('met or exceeded target starts immediately even without extra', () => {
  assert.deepEqual(starterFund(100, 100, 0), { shortfall: 0, delay: 0 });
  assert.equal(starterFund(101, 100, 10).delay, 0);
});

test('lost match counts each payoff month in cents', () => {
  assert.equal(lostMatch(1234, 7), 8638);
  assert.equal(lostMatch(0, 7), 0);
  assert.throws(() => lostMatch(Number.MAX_SAFE_INTEGER, 2), /too large/);
});

test('payoff series share opening cents and stop at each final payment', () => {
  const rows = payoff([debt(201)], 'snowball').rows;
  const faster = payoff([debt(201)], 'avalanche', 101).rows;
  const [snow, avalanche] = payoffSeries(rows, faster, 201);
  assert.deepEqual(snow, [201, 101, 1, 0].map((owed, month) => ({ month, owed })));
  assert.deepEqual(avalanche, [{ month: 0, owed: 201 }, { month: 1, owed: 0 }]);
});
