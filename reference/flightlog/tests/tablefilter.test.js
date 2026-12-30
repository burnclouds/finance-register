import test from 'node:test';
import assert from 'node:assert/strict';

import { parseFilter, applyTable, describeState } from '../app/js/tablefilter.js';

const matches = (text, type, value) => parseFilter(text, type).test(value);
const check = (text, type, yes, no = []) => {
  for (const value of yes) assert.equal(matches(text, type, value), true, `${text} should match ${value}`);
  for (const value of no) assert.equal(matches(text, type, value), false, `${text} should not match ${value}`);
};
const unreadable = (type, ...texts) => {
  for (const text of texts) assert.equal(typeof parseFilter(text, type).error, 'string', text);
};

test('a blank filter is no filter', () => {
  for (const type of ['text', 'hours', 'count', 'date']) {
    assert.equal(parseFilter('', type), null);
    assert.equal(parseFilter('   ', type), null);
    assert.equal(parseFilter(undefined, type), null);
  }
});

test('text matches any part, whatever the case, and unknown matches nothing', () => {
  check(' aB ', 'text', ['xaby', 'AB'], ['a b', '', null, undefined]);
  check('-1', 'text', ['N-12'], ['N12']);
});

test('a whole number of hours takes in all its tenths', () => {
  check('4', 'hours', [4, 4.1, 4.9, 4.949], [3.9, 5, 4.95, 0, -4]);
  check('4.', 'hours', [4, 4.9], [5]);
  check('=4', 'hours', [4, 4.9], [5]);
  check('0', 'hours', [0, 0.9, undefined, ''], [1, -0.5, null]);
});

test('hours with tenths are exact, as shown', () => {
  check('4.1', 'hours', [4.1, 4.12, 4.05], [4, 4.2]);
  check('4.0', 'hours', [4, 4.04], [4.1, 3.9]);
  check('4.9', 'hours', [4.949], [4.951]);
  check('.5', 'hours', [0.5], [5]);
  check('1,234.5', 'hours', [1234.5], [234.5]);
});

test('a negative number is a number, not a range', () => {
  check('-1', 'hours', [-1, -1.5, -1.9], [1, 1.5, -0.9, -2, 0]);
  check('-1.0', 'hours', [-1], [-1.1, 1]);
  check('-1.3', 'hours', [-1.3], [1.3]);
  check('-2', 'count', [-2], [2]);
});

test('hour ranges include both ends', () => {
  check('2-5', 'hours', [2, 5, 5.9], [1.9, 6]);
  check('2..5', 'hours', [2, 5.9], [1.9, 6]);
  check(' 2 - 5 ', 'hours', [3], [7]);
  check('2.5-5.0', 'hours', [2.5, 5], [2.4, 5.1]);
  check('5-5', 'hours', [5, 5.9], [4.9, 6]);
});

test('ranges may be negative', () => {
  check('-2..-1', 'hours', [-2.9, -2, -1], [-3, -0.9, 1.5]);
  check('-2--1', 'hours', [-2, -1], [1.5]);
  check('-1..1', 'hours', [-1.9, 0, 1.9], [-2, 2]);
  check('-2-1', 'count', [-2, 0, 1], [-3, 2]);
});

test('above and below use the number typed', () => {
  check('>4', 'hours', [4.1, 100], [4, 4.04, null, -5]);
  check('<4', 'hours', [3.9, 0, -1], [4, null]);
  check('> 4.', 'hours', [4.1], [4]);
  check('>-1', 'hours', [-0.9, 0], [-1, -2]);
  check('<-1', 'hours', [-1.1], [-1, 0]);
  check('>2', 'count', [3], [2, null]);
});

test('counts are exact', () => {
  check('4', 'count', [4], [4.4, 4.5, 5, 3, null]);
  check('5', 'count', [5], [4.5]);
  check('4.', 'count', [4], [5]);
  check('2-5', 'count', [2, 5], [1, 6]);
  check('=0', 'count', [0, undefined, ''], [1, null]);
});

test('unreadable numbers say so', () => {
  for (const type of ['hours', 'count']) {
    unreadable(type, '-', '2-', '2..', '..5', '>', '<', '=', '>abc', 'abc', '5-2', '-1..-2', '>=4', '=2-5', '1,2');
  }
  unreadable('hours', '4.15');
});

test('a date, whole or partial, is a prefix', () => {
  check('2026', 'date', ['2026-01-01'], ['2025-12-31', '', null]);
  check('2026-06', 'date', ['2026-06-30'], ['2026-07-01']);
  check('=2026-06', 'date', ['2026-06-01'], ['2026-05-31']);
  for (const half of ['202', '2026-', '2026-0', '2026-06-']) check(half, 'date', ['2026-06-02']);
});

test('date ranges and comparisons go by the length typed', () => {
  check('2026-01..2026-06', 'date', ['2026-01-01', '2026-06-30'], ['2025-12-31', '2026-07-01', null, '']);
  check('2026-06..2026', 'date', ['2026-06-01', '2026-12-31'], ['2026-05-31']);
  check('>2026-06', 'date', ['2026-07-01'], ['2026-06-30', null, '']);
  check('<2026', 'date', ['2025-12-31'], ['2026-01-01', null, '']);
});

test('unreadable dates say so', () => {
  unreadable('date', '>', '<2026-', '2026-06..', '..2026', '2027..2026', '2026-06..2026-05', 'june', '2026-01-2026-06');
});

const columns = [
  { key: 'name', label: 'Name', type: 'text', value: r => r.name },
  { key: 'time', label: 'Total', type: 'hours', value: r => r.time },
  { key: 'ldg', label: 'Landings', type: 'count', value: r => r.ldg },
  { key: 'date', label: 'Date', type: 'date', value: r => r.date },
];
const rows = [
  { id: 1, name: 'beta', time: 2, ldg: 1, date: '2026-02-01' },
  { id: 2, name: null, time: null, ldg: null, date: '' },
  { id: 3, name: 'Alpha', time: -1, ldg: 0, date: '2025-02-01' },
  { id: 4, name: 'gamma', time: 2.04, ldg: 3, date: '2026-03-01' },
];
const ids = result => result.rows.map(r => r.id);

test('with nothing set the rows keep their order, in a new array', () => {
  const result = applyTable(rows, columns, {}, null);
  assert.deepEqual(ids(result), [1, 2, 3, 4]);
  assert.notEqual(result.rows, rows);
  assert.deepEqual(result.errors, {});
});

test('filters combine', () => {
  assert.deepEqual(ids(applyTable(rows, columns, { time: '2', name: 'a' }, null)), [1, 4]);
  assert.deepEqual(ids(applyTable(rows, columns, { time: '2', ldg: '3', name: '' }, null)), [4]);
});

test('an unreadable filter filters nothing and is reported; the others still apply', () => {
  const result = applyTable(rows, columns, { time: '2-', name: 'mm' }, null);
  assert.deepEqual(ids(result), [4]);
  assert.deepEqual(Object.keys(result.errors), ['time']);
  assert.ok(result.errors.time);
});

test('sorting puts unknown last both ways and keeps ties in order', () => {
  const sorted = (key, dir) => ids(applyTable(rows, columns, {}, { key, dir }));
  assert.deepEqual(sorted('time', 'asc'), [3, 1, 4, 2]);
  assert.deepEqual(sorted('time', 'desc'), [1, 4, 3, 2]);
  assert.deepEqual(sorted('ldg', 'asc'), [3, 1, 4, 2]);
  assert.deepEqual(sorted('ldg', 'desc'), [4, 1, 3, 2]);
  assert.deepEqual(sorted('date', 'asc'), [3, 1, 4, 2]);
  assert.deepEqual(sorted('date', 'desc'), [4, 1, 3, 2]);
  assert.deepEqual(sorted('name', 'asc'), [3, 1, 4, 2]);
  assert.deepEqual(sorted('name', 'desc'), [4, 1, 3, 2]);
  assert.deepEqual(rows.map(r => r.id), [1, 2, 3, 4]);
});

test('numbers inside text sort as numbers', () => {
  const each = [{ name: '10 / 1' }, { name: '2 / 9' }, { name: '2 / 10' }];
  const result = applyTable(each, columns, {}, { key: 'name', dir: 'asc' });
  assert.deepEqual(result.rows.map(r => r.name), ['2 / 9', '2 / 10', '10 / 1']);
});

test('a filter or sort for no column is ignored', () => {
  assert.deepEqual(ids(applyTable(rows, columns, { gone: 'x' }, { key: 'gone', dir: 'asc' })), [1, 2, 3, 4]);
});

test('the active filters and sort are stated for printing', () => {
  assert.equal(describeState(columns, {}, null), '');
  assert.equal(describeState(columns, { name: ' ', time: '2-' }, null), '');
  assert.equal(describeState(columns, { time: ' >4 ', name: 'al', ldg: '5-2' }, { key: 'date', dir: 'desc' }),
    'Filters: Name “al”, Total “>4”. Sorted by Date, newest first.');
  assert.equal(describeState(columns, {}, { key: 'name', dir: 'asc' }), 'Sorted by Name, A to Z.');
  assert.equal(describeState(columns, { ldg: '1' }, null), 'Filters: Landings “1”.');
  assert.equal(describeState(columns, {}, { key: 'time', dir: 'desc' }), 'Sorted by Total, largest first.');
});

test('text that only starts no date says so', () => {
  unreadable('date', '2026-6', '2026-13', '2026-99', '2026-02-99', '2026-00', '2026-06-4', '2026-06-00', '=2026-6');
  for (const half of ['2026-1', '2026-06-3', '2026-06-0', '3000', '3000-1']) {
    assert.equal(parseFilter(half, 'date').error, undefined, half);
  }
});

test('an en dash or em dash from a phone keyboard reads as a hyphen', () => {
  for (const dash of ['\u2013', '\u2014']) {
    check(`2${dash}5`, 'hours', [2, 5.9], [6]);
    check(`2 ${dash} 5`, 'count', [2, 5], [6]);
    check(`${dash}1`, 'hours', [-1.5], [1]);
    unreadable('hours', `2${dash}`);
  }
});

test('blank text sorts last both ways', () => {
  const some = [{ name: '' }, { name: 'b' }, {}, { name: '  ' }, { name: 'a' }, { name: null }];
  const sorted = dir => applyTable(some, columns, {}, { key: 'name', dir }).rows.map(r => r.name);
  assert.deepEqual(sorted('asc'), ['a', 'b', '', undefined, '  ', null]);
  assert.deepEqual(sorted('desc'), ['b', 'a', '', undefined, '  ', null]);
});

test('rows of one date turn round with the date order, and undated rows stay last', () => {
  // As a table gets them: newest first, a day's later leg before its earlier one.
  const rows = [{ id: 'next', date: '2026-02-02' }, { id: 'leg2', date: '2026-02-01' }, { id: 'leg1', date: '2026-02-01' },
    { id: 'none', date: '' }];
  const columns = [{ key: 'last', label: 'Last', type: 'date', value: row => row.date, newestFirst: true }];
  const ids = dir => applyTable(rows, columns, {}, { key: 'last', dir }).rows.map(row => row.id);
  assert.deepEqual(ids('asc'), ['leg1', 'leg2', 'next', 'none']);
  assert.deepEqual(ids('desc'), ['next', 'leg2', 'leg1', 'none']);
  assert.deepEqual(rows.map(row => row.id), ['next', 'leg2', 'leg1', 'none']);
});

test('rows that do not arrive newest first keep their order within one date', () => {
  const rows = [{ name: 'Ada' }, { name: 'Bo' }, { name: 'Cy' }].map(row => ({ ...row, first: '2026-02-01' }));
  const columns = [{ key: 'first', label: 'First', type: 'date', value: row => row.first }];
  for (const dir of ['asc', 'desc']) {
    assert.deepEqual(applyTable(rows, columns, {}, { key: 'first', dir }).rows.map(row => row.name), ['Ada', 'Bo', 'Cy'], dir);
  }
});
