import test from 'node:test';
import assert from 'node:assert/strict';
import { createNudge } from '../app/js/nudge.js';

const MINUTE = 60000;
const T = 1e12;

test('20 changes or 15 minutes make a save overdue', () => {
  const nudge = createNudge();
  nudge.update({ count: 0 }, T);
  assert.equal(nudge.overdue(T + 60 * MINUTE), false);
  nudge.update({ count: 1 }, T);
  assert.equal(nudge.overdue(T + 14.9 * MINUTE), false);
  nudge.update({ count: 2 }, T + 5 * MINUTE);
  assert.equal(nudge.overdue(T + 15 * MINUTE), true);
  assert.equal(nudge.text(T + 16 * MINUTE), 'Changes from the last 16 minutes not saved yet');
  nudge.update({ count: 20 }, T + 6 * MINUTE);
  assert.equal(nudge.text(T + 6 * MINUTE), '20 changes not saved yet');
});

test('Later starts both counts again, and a save or an undo of all ends it', () => {
  const nudge = createNudge();
  nudge.update({ count: 25 }, T);
  nudge.later(T);
  assert.equal(nudge.overdue(T + 14 * MINUTE), false);
  assert.equal(nudge.overdue(T + 15 * MINUTE), true);
  nudge.update({ count: 44 }, T + MINUTE);
  assert.equal(nudge.overdue(T + MINUTE), false);
  nudge.update({ count: 45 }, T + MINUTE);
  assert.equal(nudge.overdue(T + MINUTE), true);
  // Fewer after an undo: the next twenty are counted from there.
  nudge.later(T + MINUTE);
  nudge.update({ count: 5 }, T + MINUTE);
  nudge.update({ count: 25 }, T + MINUTE);
  assert.equal(nudge.overdue(T + MINUTE), true);
  nudge.update({ count: 0 }, T + MINUTE);
  assert.equal(nudge.overdue(T + 99 * MINUTE), false);
  assert.equal(nudge.text(T + 99 * MINUTE), '');
});

test('entries of which nothing is known count by time only, and changes from before the page was opened by theirs', () => {
  const nudge = createNudge();
  nudge.update({ count: 900, known: false }, T);
  assert.equal(nudge.overdue(T), false);
  assert.equal(nudge.text(T + 15 * MINUTE), 'Your logbook may not be saved yet');
  nudge.reset();
  nudge.update({ count: 1 }, T, T - 20 * MINUTE);
  assert.equal(nudge.overdue(T), true);
  assert.equal(nudge.text(T + 200 * MINUTE), '1 change not saved yet');
  nudge.reset();
  // A clock that was ahead.
  nudge.update({ count: 1 }, T, T + 500 * MINUTE);
  assert.equal(nudge.overdue(T + 15 * MINUTE), true);
});
