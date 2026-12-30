import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge, remove, possibleDuplicates, nextUpdated } from '../app/js/merge.js';
import { emptyBook, newFlight, parseBook } from '../app/js/model.js';
import { serialize } from '../app/js/files.js';
import { book, flight } from './fixtures.js';

const T1 = '2026-02-01T00:00:00Z';
const T1_HALF = '2026-02-01T00:00:00.500Z';
const T2 = '2026-03-01T00:00:00.000Z';
const T3 = '2026-04-01T00:00:00.000Z';

const one = (overrides = {}) => flight({ id: 'f1', total: 1, ...overrides });
const withFlights = (...flights) => book({ flights });
const gone = (id, updated) => ({ id, updated });
const summary = ({ added, replaced, removed, conflicts }) => ({ added, replaced, removed, conflicts });
const NOTHING = { added: 0, replaced: [], removed: 0, conflicts: [] };

// Every merge in these tests must leave its inputs alone and yield a loadable book.
function checked(base, incoming) {
  const before = structuredClone([base, incoming]);
  const result = merge(base, incoming);
  assert.deepEqual([base, incoming], before);
  assert.doesNotThrow(() => parseBook(JSON.stringify(result.book)));
  return result;
}

test('adds a new flight', () => {
  const result = checked(withFlights(), withFlights(one()));
  assert.deepEqual(summary(result), { ...NOTHING, added: 1 });
  assert.deepEqual(result.book.flights, [one()]);
});

test('keeps flights that only one side has, base order first', () => {
  const result = checked(withFlights(one({ id: 'a' })), withFlights(one({ id: 'b' })));
  assert.deepEqual(result.book.flights.map(f => f.id), ['a', 'b']);
  assert.equal(result.removed, 0);
});

test('merging the same file twice changes nothing', () => {
  const base = book({ flights: [one()], deleted: [gone('old', T1)] });
  const incoming = book({ flights: [one({ updated: T2, total: 2 }), one({ id: 'f2' })], deleted: [gone('f9', T1)] });
  const first = checked(base, incoming);
  const second = checked(first.book, incoming);
  assert.deepEqual(summary(second), NOTHING);
  assert.deepEqual(second.book, first.book);
});

test('a newer edit wins and is listed', () => {
  const result = checked(withFlights(one()), withFlights(one({ updated: T2, total: 2 })));
  assert.equal(result.book.flights[0].total, 2);
  assert.deepEqual(summary(result), { ...NOTHING, replaced: [{ id: 'f1' }] });
});

test('an older edit is ignored', () => {
  const result = checked(withFlights(one({ updated: T2, total: 2 })), withFlights(one()));
  assert.equal(result.book.flights[0].total, 2);
  assert.deepEqual(summary(result), NOTHING);
});

test('change times are compared as times, not as text', () => {
  const newer = one({ updated: T1_HALF, total: 2 });
  const older = one({ updated: T1, total: 1 });
  assert.equal(checked(withFlights(older), withFlights(newer)).book.flights[0].total, 2);
  assert.equal(checked(withFlights(newer), withFlights(older)).book.flights[0].total, 2);
});

test('equal change times keep base and report a conflict', () => {
  const base = one({ updated: T1, total: 1 });
  const incoming = one({ updated: '2026-02-01T00:00:00.000Z', total: 2 });
  const result = checked(withFlights(base), withFlights(incoming));
  assert.deepEqual(result.book.flights, [base]);
  assert.deepEqual(summary(result), { ...NOTHING, conflicts: [{ id: 'f1' }] });
});

test('the winning record is taken whole, so an absent field stays absent', () => {
  const newer = one({ updated: T2 });
  delete newer.dual;
  const result = checked(withFlights(one({ dual: 1 })), withFlights(newer));
  assert.equal(Object.hasOwn(result.book.flights[0], 'dual'), false);
});

test('a deleted flight stays deleted when the old copy is merged', () => {
  const old = withFlights(one());
  const base = remove(old, 'f1', T2);
  const result = checked(base, old);
  assert.deepEqual(result.book.flights, []);
  assert.deepEqual(result.book.deleted, [gone('f1', T2)]);
  assert.deepEqual(summary(result), NOTHING);
});

test('a deletion made elsewhere removes the flight', () => {
  const base = withFlights(one());
  const result = checked(base, remove(base, 'f1', T2));
  assert.deepEqual(result.book.flights, []);
  assert.deepEqual(result.book.deleted, [gone('f1', T2)]);
  assert.deepEqual(summary(result), { ...NOTHING, removed: 1 });
});

test('a deletion as old as the record removes it', () => {
  const result = checked(withFlights(one({ updated: T1 })), book({ deleted: [gone('f1', T1)] }));
  assert.deepEqual(result.book.flights, []);
  assert.equal(result.removed, 1);
});

test('an edit after a deletion brings the flight back, from either side', () => {
  const deleted = book({ deleted: [gone('f1', T2)] });
  const edited = withFlights(one({ updated: T3, total: 2 }));
  for (const [base, incoming, added] of [[deleted, edited, 1], [edited, deleted, 0]]) {
    const result = checked(base, incoming);
    assert.deepEqual(result.book.flights, edited.flights);
    assert.deepEqual(result.book.deleted, []);
    assert.deepEqual(summary(result), { ...NOTHING, added });
  }
});

test('the latest of two deletion times is kept, once', () => {
  const result = checked(book({ deleted: [gone('f1', T1)] }), book({ deleted: [gone('f1', T3)] }));
  assert.deepEqual(result.book.deleted, [gone('f1', T3)]);
  assert.equal(checked(result.book, withFlights(one({ updated: T2 }))).book.flights.length, 0);
});

test('a repeated deletion entry counts at its latest time', () => {
  const base = book({ deleted: [gone('f1', T3), gone('f1', T1)] });
  const result = checked(base, withFlights(one({ updated: T2 })));
  assert.deepEqual(result.book.flights, []);
  assert.deepEqual(result.book.deleted, [gone('f1', T3)]);
});

test('every record list is merged', () => {
  const base = book();
  const incoming = book();
  incoming.aircraft[0] = { ...incoming.aircraft[0], updated: T2, model: 'Changed' };
  incoming.airports.push({ id: 'ap:DDD', updated: T1, code: 'DDD', lat: 40, lon: -84, aliases: [] });
  incoming.people.push({ id: 'p:pat example', updated: T1, name: 'Pat Example' });
  incoming.prior.push({ id: 'prior1', updated: T1, aircraftId: 'ac:N1TEST', total: 5 });
  incoming.deleted.push(gone('ac:N2TEST', T2));
  const result = checked(base, incoming);
  assert.equal(result.book.aircraft[0].model, 'Changed');
  assert.deepEqual(result.book.people, incoming.people);
  assert.deepEqual(result.book.prior, incoming.prior);
  assert.equal(result.book.airports.length, 4);
  assert.equal(result.book.aircraft.some(a => a.id === 'ac:N2TEST'), false);
  assert.deepEqual(summary(result), { ...NOTHING, added: 3, replaced: [{ id: 'ac:N1TEST' }], removed: 1 });
});

test('a filled-in pilot beats a blank one, from either side', () => {
  const blank = book();
  const filled = book();
  filled.pilot = { ...filled.pilot, updated: T1, medicalDate: '2026-01-15' };
  const taken = checked(blank, filled);
  assert.deepEqual(taken.book.pilot, filled.pilot);
  assert.deepEqual(taken.replaced, [{ id: 'pilot' }]);
  const kept = checked(filled, blank);
  assert.deepEqual(kept.book.pilot, filled.pilot);
  assert.deepEqual(kept.replaced, []);
});

test('unknown top-level fields survive', () => {
  const result = checked(book({ mine: 1, both: 'base' }), book({ theirs: 2, both: 'incoming' }));
  assert.deepEqual([result.book.mine, result.book.theirs, result.book.both], [1, 2, 'base']);
});

test('a different logbook is refused and base is unchanged', () => {
  const base = withFlights(one());
  const before = structuredClone(base);
  assert.throws(() => merge(base, book({ bookId: 'other' })), /different logbook/);
  assert.deepEqual(base, before);
});

test('a logbook with only prior experience is not empty', () => {
  const base = book({ prior: [{ id: 'prior1', updated: T1, total: 5 }] });
  assert.throws(() => merge(base, book({ bookId: 'other' })), /different logbook/);
});

test('an empty logbook adopts the incoming one', () => {
  const incoming = withFlights(one());
  const result = checked(emptyBook(), incoming);
  assert.equal(result.book.bookId, 'book-test');
  assert.deepEqual(result.book.flights, incoming.flights);
});

test('a list with the same ID twice is refused rather than collapsed', () => {
  const twice = withFlights(one(), one({ total: 2 }));
  assert.throws(() => merge(twice, withFlights()), /same ID.*f1|f1.*same ID/);
  assert.throws(() => merge(withFlights(), twice), /"f1"/);
});

test('remove records the deletion without touching its input', () => {
  const base = withFlights(one(), one({ id: 'f2' }));
  const before = structuredClone(base);
  const result = remove(base, 'f1', new Date(T2));
  assert.deepEqual(base, before);
  assert.deepEqual(result.flights.map(f => f.id), ['f2']);
  assert.deepEqual(result.deleted, [gone('f1', T2)]);
});

test('remove works when the clock is behind the record', () => {
  const base = withFlights(one({ updated: T3 }));
  const result = remove(base, 'f1', T2);
  assert.deepEqual(result.deleted, [gone('f1', '2026-04-01T00:00:00.001Z')]);
  assert.deepEqual(checked(result, base).book.flights, []);
});

test('remove replaces an earlier deletion entry', () => {
  const base = book({ flights: [one({ updated: T2 })], deleted: [gone('f1', T1)] });
  assert.deepEqual(remove(base, 'f1', T3).deleted, [gone('f1', T3)]);
});

test('remove of an unknown ID changes nothing', () => {
  const base = withFlights(one());
  assert.deepEqual(remove(base, 'nope', T2), base);
});

test('two matching flights are both kept and reported', () => {
  const result = checked(withFlights(one({ id: 'a' })), withFlights(one({ id: 'b' })));
  assert.equal(result.book.flights.length, 2);
  assert.deepEqual(possibleDuplicates(result.book.flights), [['a', 'b']]);
});

test('possible duplicates allow totals 0.2 apart and report every pair', () => {
  const flights = [one({ id: 'a', total: 2 }), one({ id: 'x', from: 'BBB' }), one({ id: 'b', total: 2.2 }),
    one({ id: 'c', total: 2.1 })];
  assert.deepEqual(possibleDuplicates(flights), [['a', 'b'], ['a', 'c'], ['b', 'c']]);
});

test('flights that differ are not duplicates', () => {
  const others = [{ date: '2026-01-02' }, { aircraftId: 'ac:N2TEST' }, { from: 'BBB' }, { to: 'BBB' }, { total: 1.3 }];
  for (const other of others) {
    assert.deepEqual(possibleDuplicates([one({ id: 'a' }), one({ id: 'b', ...other })]), []);
  }
});

test('flights from the same Garmin entry are duplicates whatever was edited since', () => {
  const edited = { aircraftId: 'ac:N2TEST', from: 'BBB', date: '2026-01-02', total: 9 };
  const row = { Date: '2026-01-01', 'Time Off': '2026-01-01T10:00:00Z', Departure: 'AAA' };
  const reordered = { Departure: 'AAA', 'Time Off': '2026-01-01T10:00:00Z', Date: '2026-01-01' };
  const pairs = (x, y) => possibleDuplicates([one({ id: 'a', imported: x }), one({ id: 'b', ...edited, imported: y })]);
  assert.deepEqual(pairs({ garmin: 'k' }, { garmin: 'k' }), [['a', 'b']]);
  assert.deepEqual(pairs({ garmin: 'k', garminRow: row }, { garmin: 'k#2', garminRow: reordered }), [['a', 'b']]);
  assert.deepEqual(pairs({ garmin: 'k', garminRow: row }, { garmin: 'm', garminRow: { ...row, Departure: 'BBB' } }), []);
});

test('flights with nothing from Garmin are not taken for one entry', () => {
  const edited = { total: 9 };
  for (const imported of [undefined, null, {}, { garmin: '' }, { garminRow: null }, { garminRow: {} }]) {
    const flights = [one({ id: 'a', imported }), one({ id: 'b', ...edited, imported })];
    assert.deepEqual(possibleDuplicates(flights), [], JSON.stringify(imported));
  }
});

test('a correction is no duplicate of a flight like it', () => {
  const pairs = (x, y) => possibleDuplicates([one({ id: 'a', ...x }), one({ id: 'b', ...y })]);
  assert.deepEqual(pairs({}, { correction: true }), []);
  assert.deepEqual(pairs({ correction: true }, {}), []);
  assert.deepEqual(pairs({ correction: false }, {}), [['a', 'b']]);
  const imported = { garmin: 'k' };
  assert.deepEqual(pairs({ imported }, { imported, correction: true }), [['a', 'b']]);
});

test('two corrections are duplicates only if all their hours are equal', () => {
  const pairs = other => possibleDuplicates([
    one({ id: 'a', correction: true, total: 0.3, pic: 0.3 }), one({ id: 'b', correction: true, total: 0.3, pic: 0.3, ...other })]);
  assert.deepEqual(pairs({}), [['a', 'b']]);
  assert.deepEqual(pairs({ total: 0.1 + 0.2, simTime: 0 }), [['a', 'b']]);
  for (const other of [{ total: 0.4 }, { pic: 0 }, { night: 0.1 }, { cfi: 0.1 }, { simTime: 0.1 }, { groundGiven: 1 }]) {
    assert.deepEqual(pairs(other), [], JSON.stringify(other));
  }
});

const blankExcept = overrides => ({ ...emptyBook(), ...overrides });
const person = { id: 'p:pat example', updated: T1, name: 'Pat Example' };

test('only an entirely blank book adopts another book ID', () => {
  const filledPilot = { ...emptyBook().pilot, updated: T1, medicalDate: '2026-01-15' };
  const notBlank = {
    pilot: { pilot: filledPilot },
    deleted: { deleted: [gone('f1', T1)] },
    aircraft: { aircraft: [book().aircraft[0]] },
    airports: { airports: [book().airports[0]] },
    people: { people: [person] },
  };
  for (const [name, overrides] of Object.entries(notBlank)) {
    assert.throws(() => merge(blankExcept(overrides), withFlights(one())), /different logbook/, name);
  }
});

test('identical records with keys in another order are not a conflict', () => {
  const reordered = Object.fromEntries(Object.entries(one({ updated: T1 })).reverse());
  reordered.updated = '2026-02-01T00:00:00.000Z';
  const base = book({ flights: [one({ updated: T1 })] });
  const incoming = book({ flights: [reordered] });
  base.pilot = { ...base.pilot, certificates: { a: '1', b: '2' } };
  incoming.pilot = { ...incoming.pilot, certificates: { b: '2', a: '1' } };
  assert.deepEqual(summary(checked(base, incoming)), NOTHING);
});

test('a pilot changed at the same time on both sides is a conflict', () => {
  const base = book();
  const incoming = book();
  base.pilot = { ...base.pilot, updated: T1, medicalDate: '2026-01-15' };
  incoming.pilot = { ...base.pilot, medicalDate: '2026-01-16' };
  const result = checked(base, incoming);
  assert.deepEqual(result.book.pilot, base.pilot);
  assert.deepEqual(result.conflicts, [{ id: 'pilot' }]);
});

test('differences in lists or absent fields are conflicts', () => {
  const blankDual = one();
  delete blankDual.dual;
  for (const other of [blankDual, one({ passengers: ['Pat Example'] })]) {
    assert.deepEqual(checked(withFlights(one()), withFlights(other)).conflicts, [{ id: 'f1' }]);
  }
});

test('nextUpdated is now, or just after the old time when the clock is behind', () => {
  assert.equal(nextUpdated(T1, new Date(T2)), T2);
  assert.equal(nextUpdated(T3, new Date(T2)), '2026-04-01T00:00:00.001Z');
  assert.equal(nextUpdated(T2, new Date(T2)), '2026-03-01T00:00:00.001Z');
  for (const missing of [undefined, '']) assert.equal(nextUpdated(missing, new Date(T2)), T2);
  assert.ok(Date.parse(nextUpdated(T1)) > Date.parse(T1));
});

const on = { correctionCheckbox: true };
const off = { correctionCheckbox: false };

test('the base logbook keeps its options, and having none means off', () => {
  const mine = book({ flights: [one()], options: on });
  const theirs = book({ flights: [one()], options: off });
  assert.deepEqual(merge(mine, theirs).book.options, on);
  assert.deepEqual(merge(theirs, mine).book.options, off);
  const { options, ...none } = mine;
  assert.equal('options' in merge(none, mine).book, false);
});

test('a blank logbook takes the options of the one merged into it', () => {
  const blank = { ...emptyBook(), bookId: 'book-test' };
  assert.deepEqual(merge(blank, book({ flights: [one()], options: on })).book.options, on);
});

test('options stay near the top of the file, where they are easy to edit', () => {
  const { options, ...none } = book({ flights: [one()] });
  for (const incoming of [none, book({ options: off })]) {
    const merged = merge(book({ flights: [one()], options: on }), incoming).book;
    assert.deepEqual(Object.keys(merged).slice(0, 4), ['app', 'schema', 'bookId', 'options']);
  }
});

test('fields this build does not know are kept, on records and on the book', () => {
  const T = '2026-01-01T00:00:00.000Z';
  const base = { ...emptyBook(), bookId: 'x', later: 1 };
  const incoming = {
    ...emptyBook(), bookId: 'x',
    people: [{ id: 'p:a', updated: T, name: 'A', safetyPilot: true, later: 'p' }],
    flights: [newFlight({ id: 'f', updated: T, safetyPilotIds: ['p:a'], later: 'f' })],
  };
  const { book } = merge(base, incoming);
  assert.deepEqual([book.later, book.people, book.flights], [1, incoming.people, incoming.flights]);
});

test('corrections that differ only in typed solo are not duplicates', () => {
  const correction = (id, solo) => ({ id, correction: true, date: '2026-01-01', aircraftId: 'a', from: 'AAA', to: 'AAA', total: 5, cfi: 5, solo });
  assert.deepEqual(possibleDuplicates([correction('1', 1), correction('2', 2)]), []);
});

test('typed solo survives a merge and writing and reading the file', () => {
  const b = emptyBook();
  b.flights = [newFlight({ id: 'f1', total: 2, cfi: 2, solo: 1.25 })];
  const merged = merge(emptyBook(), b).book;
  assert.equal(parseBook(serialize(merged)).flights[0].solo, 1.25);
});
