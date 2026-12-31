// Slice 15: the match board, which knows nothing of money. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { board, pairKey } from '../app/js/matching.js';

const c = (a, b, more = {}) => ({ a, b, score: 0, reasons: [], ...more });
const shown = found => found.cards.map(x => [x.a, x.b, x.sure, x.chosen]);
const loose = found => found.loose.map(x => x.id);

test('one candidate both ways, and strong, is likely; without evidence it is to check', () => {
  const found = board({ candidates: [c('o1', 'i1', { strong: true }), c('o2', 'i2')] });
  assert.deepEqual(shown(found), [['o2', 'i2', 'check', true], ['o1', 'i1', 'likely', true]]);
  assert.deepEqual(found.counts, { likely: 1, check: 1, unmatched: 0 });
});

test('two for one: nothing is chosen, both are listed, and the loser is not hidden', () => {
  const candidates = [c('o1', 'i', { score: 2, strong: true }), c('o2', 'i', { strong: true })];
  const found = board({ candidates });
  assert.deepEqual(shown(found), [['o1', 'i', 'check', false]]);
  assert.deepEqual(found.cards[0].options.map(o => [o.a, o.b]), [['o1', 'i'], ['o2', 'i']]);
  assert.deepEqual(loose(found), ['o2']);
  assert.deepEqual(found.loose[0].options.map(o => [o.a, o.b, o.takenElsewhere]), [['o2', 'i', true]]);
});

test('choosing takes the other from its card, which updates', () => {
  const candidates = [c('o1', 'i1', { score: 2 }), c('o2', 'i1'), c('o2', 'i2')];
  assert.deepEqual(shown(board({ candidates })).map(x => x.slice(0, 2)), [['o1', 'i1'], ['o2', 'i2']]);
  const picked = board({ candidates, picks: { o2: 'i1' } });
  assert.deepEqual(shown(picked), [['o2', 'i1', 'check', true]]);
  assert.equal(picked.cards[0].picked, true);
  assert.deepEqual(loose(picked), ['o1', 'i2']);
});

test('decisive evidence is likely though something else could fit', () => {
  const found = board({ candidates: [c('o1', 'i', { score: 9, decisive: true }), c('o2', 'i')] });
  assert.deepEqual(shown(found), [['o1', 'i', 'likely', true]]);
});

test('refused pairs and items set aside are gone, and what they leave is still listed', () => {
  const candidates = [c('o1', 'i1'), c('o2', 'i1')];
  const found = board({ candidates, refused: new Set([pairKey('o1', 'i1')]), lonely: ['z'] });
  assert.deepEqual(shown(found).map(x => x.slice(0, 2)), [['o2', 'i1']]);
  assert.deepEqual(loose(found), ['o1', 'z']);
  const aside = board({ candidates, dismissed: new Set(['i1', 'z']), lonely: ['z'] });
  assert.deepEqual(aside.cards, []);
  assert.deepEqual(loose(aside), ['o1', 'o2']);
});

test('a pick that is no longer a candidate is reported and ignored', () => {
  const found = board({ candidates: [c('o1', 'i1')], picks: { o9: 'i1' } });
  assert.deepEqual(found.stale, ['o9']);
  assert.equal(found.cards[0].a, 'o1');
});

test('choosing moves neither the card nor the order of what it offers', () => {
  const candidates = [c('o1', 'i1'), c('o2', 'i2'), c('o3', 'i1', { score: 1 })];
  const before = board({ candidates });
  const after = board({ candidates, picks: { o1: 'i1' } });
  const view = found => found.cards.map(x => [x.b, x.options.map(o => o.a)]);
  assert.deepEqual(view(after), view(before));
});
