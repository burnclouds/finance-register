import test from 'node:test';
import assert from 'node:assert/strict';

import { matchAircraft, resolveAircraft, matchAirports, typedValue } from '../app/js/search.js';
import { parseList } from '../app/js/airports.js';
import { findAirport } from '../app/js/model.js';

const plane = (tail, model) => ({ id: `ac:${tail}`, tail, model });
const planes = [plane('N2ZZ', 'Made Up 180'), plane('N1TEST', 'Invented 172'), plane('AN1T', ''),
  plane('N1T', 'Sample'), { id: 'ac:N9NONE', tail: 'N9NONE' }];
const tails = found => found.map(a => a.tail);

const apt = (code, name, extra = {}) => ({
  id: `ap:${code}`, code, name, state: 'OH', lat: 39, lon: -84, aliases: [], ...extra,
});
const rows = (...pairs) => parseList(pairs.map(([code, name]) => [code, name, 'OH', 40, -83]));
const own = [apt('ZZV', 'Invented Municipal'), apt('MWO', 'Made Up Field', { aliases: ['OLD'] })];
const list = rows(['ABC', 'Ordway Field'], ['ORD', 'Invented International'], ['QZB', 'Sample Municipal'],
  ['MWO', 'Made Up Field']);
const values = found => found.map(a => a.value);

test('aircraft: exact tail, then tail start, then the rest by tail', () => {
  assert.deepEqual(tails(matchAircraft(planes, 'n1t')), ['N1T', 'N1TEST', 'AN1T']);
});

test('aircraft: any part of the model, spaces ignored', () => {
  assert.deepEqual(tails(matchAircraft(planes, 'madeup')), ['N2ZZ']);
  assert.deepEqual(tails(matchAircraft(planes, 'n 1te')), ['N1TEST']);
  assert.deepEqual(matchAircraft(planes, 'nothing'), []);
});

test('aircraft: an empty search gives all by tail and leaves the list as it was', () => {
  const before = tails(planes);
  assert.deepEqual(tails(matchAircraft(planes, '  ')), ['AN1T', 'N1T', 'N1TEST', 'N2ZZ', 'N9NONE']);
  assert.deepEqual(tails(planes), before);
});

test('aircraft text resolves only when it is exactly one aircraft', () => {
  assert.equal(resolveAircraft(planes, 'N1TE'), null);
  assert.equal(resolveAircraft(planes, 'n1test'), 'ac:N1TEST');
  assert.equal(resolveAircraft(planes, ' N1TEST · invented 172 '), 'ac:N1TEST');
  assert.equal(resolveAircraft(planes, 'n9none'), 'ac:N9NONE');
  assert.equal(resolveAircraft(planes, 'Invented 172'), null);
  assert.equal(resolveAircraft(planes, '  '), '');
  const twins = [plane('N3TW', 'One'), { id: 'ac:other', tail: 'N3TW', model: 'Two' }];
  assert.equal(resolveAircraft(twins, 'n3tw'), null);
  assert.equal(resolveAircraft(twins, 'n3tw · two'), 'ac:other');
});

test('airports: an exact code comes before a name that holds it', () => {
  assert.deepEqual(matchAirports(own, list, 'ord'), [
    { value: 'ORD', label: 'Invented International' }, { value: 'ABC', label: 'Ordway Field' },
  ]);
});

test('airports: a late exact code is found among many weaker matches', () => {
  const many = rows(...Array.from({ length: 30 }, (_, i) => [`A${i}`, `Ordway ${i}`]), ['ORD', 'Late']);
  const found = matchAirports(own, many, 'ord');
  assert.equal(found.length, 20);
  assert.equal(found[0].value, 'ORD');
  assert.equal(matchAirports(own, many, 'ord', 3).length, 3);
});

test('airports: rank first, then the logbook before the list', () => {
  const mine = [apt('QRS', 'Near Abx'), apt('ABX', 'Mine')];
  assert.deepEqual(values(matchAirports(mine, rows(['AB', 'Short'], ['ABZ', 'Theirs']), 'ab')),
    ['AB', 'ABX', 'ABZ', 'QRS']);
});

test('airports: found by name, from the logbook and the list', () => {
  assert.deepEqual(values(matchAirports(own, list, 'municipal')), ['ZZV', 'QZB']);
  assert.deepEqual(values(matchAirports(own, list, '  sample   MUNI ')), ['QZB']);
  assert.deepEqual(matchAirports(own, rows(['XYZ', 'Major Drive']), 'ord'), []);
});

test('airports: one character searches the logbook only', () => {
  assert.deepEqual(values(matchAirports(own, list, 'o')), ['OLD']);
  assert.deepEqual(values(matchAirports(own, list, 'q')), []);
  assert.deepEqual(values(matchAirports(own, list, 'qz')), ['QZB']);
});

test('airports: K forms and aliases give the code that matched', () => {
  assert.deepEqual(values(matchAirports(own, list, 'KORD')), ['KORD']);
  assert.deepEqual(values(matchAirports(own, list, 'kmw')), ['KMWO']);
  assert.deepEqual(values(matchAirports(own, list, 'old')), ['OLD']);
  const aliased = [apt('ORDX', 'Alias', { aliases: ['ORD'] })];
  assert.equal(matchAirports(aliased, [], 'ord')[0].value, 'ORD');
});

test('airports: a listed airport already in the logbook is not repeated', () => {
  assert.deepEqual(values(matchAirports(own, list, 'mwo')), ['MWO']);
  assert.deepEqual(values(matchAirports(own, list, 'made up')), ['MWO']);
});

test('airports: a code held abroad does not stand for the listed US airport', () => {
  const mine = [apt('MAN', 'Faraway', { lat: 53.35, lon: -2.27, state: '' })];
  const us = rows(['MAN', 'Invented Nearby']);
  assert.deepEqual(values(matchAirports(mine, us, 'nearby')), ['KMAN']);
  assert.deepEqual(values(matchAirports(mine, us, 'man')), ['MAN', 'KMAN']);
  assert.deepEqual(values(matchAirports(mine, us, 'kman')), ['KMAN']);
});

test('airports: an empty search gives the whole logbook by code', () => {
  const many = Array.from({ length: 25 }, (_, i) => apt(`B${String(24 - i).padStart(2, '0')}`, 'x'));
  const found = matchAirports(many, list, ' ');
  assert.equal(found.length, 25);
  assert.equal(found[0].value, 'B00');
  assert.equal(many[0].code, 'B24');
  assert.deepEqual(matchAirports([{ code: 'NNN' }], undefined, ''), [{ value: 'NNN', label: '' }]);
  assert.deepEqual(matchAirports([{ code: 'NNN' }], undefined, 'nn'), [{ value: 'NNN', label: '' }]);
});

// Each logbook result's code must be the airport whose name is shown.
const offers = (mine, query) => {
  const found = matchAirports(mine, [], query);
  for (const { value, label } of found) assert.equal(findAirport(mine, value)?.name, label, `${query}: ${value}`);
  return values(found);
};

test('airports: a logbook code never stands for another logbook airport', () => {
  const abroad = apt('MAN', 'Faraway', { lat: 53.35, lon: -2.27, state: '' });
  const man = [apt('KMAN', 'Invented Nearby'), abroad];
  assert.deepEqual(offers(man, 'man'), ['MAN', 'KMAN']);
  assert.deepEqual(offers(man, 'kman'), ['KMAN']);
  assert.deepEqual(offers(man, 'nearby'), ['KMAN']);
  assert.deepEqual(offers([apt('KMRT', 'With K'), apt('MRT', 'Without')], 'mrt'), ['MRT', 'KMRT']);
  const aliased = [apt('AAA', 'Has Alias', { aliases: ['XYZ'] }), apt('XYZ', 'Own Code')];
  assert.deepEqual(offers(aliased, 'xyz'), ['XYZ', 'AAA']);
  assert.deepEqual(offers(aliased, 'xy'), ['AAA', 'XYZ']);
});

test('typing the text of the choice before does not pick between aircraft it fits', () => {
  const twins = [{ id: 'ac:NDUP', tail: 'NDUP', model: '' }, { id: 'ac:NDUP#2', tail: 'NDUP', model: 'Two' }];
  const offered = () => twins.map(a => ({ value: a.id }));
  const resolve = text => resolveAircraft(twins, text);
  assert.equal(typedValue('NDUP', { value: 'ac:NDUP', text: 'NDUP' }, offered, resolve), null);
  assert.equal(typedValue('NDUP · Two', { value: 'ac:NDUP', text: 'NDUP' }, offered, resolve), 'ac:NDUP#2');
  // An aircraft not in the logbook keeps its ID when its label is typed back.
  const gone = { value: 'ac:NGONE', text: 'NGONE (not in the logbook)' };
  assert.equal(typedValue(gone.text, gone, offered, resolve), 'ac:NGONE');
});
