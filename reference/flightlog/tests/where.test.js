// Where the header's Open and Save go, and what opening several files does.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  place, wantsDrive, choiceMemory, becomesTarget, targetText, deviceFileText, removalLines, planMerge, joinOptions,
} from '../app/js/where.js';
import { book, flight } from './fixtures.js';

const file = { id: 'f1', name: 'logbook.json' };

test('with Drive not set up it is always this device', () => {
  for (const choice of [null, 'drive', 'device']) {
    for (const remembered of [null, file]) assert.equal(place({ driveSetUp: false, choice, file: remembered }), 'device');
  }
});

test('with Drive set up: the choice, else a remembered file, else ask', () => {
  const at = (choice, remembered) => place({ driveSetUp: true, choice, file: remembered });
  assert.equal(at(null, null), 'ask');
  assert.equal(at(null, file), 'drive');
  assert.equal(at('drive', null), 'drive');
  assert.equal(at('device', file), 'device');
  assert.equal(at('device', null), 'device');
});

test('until it is known whether Drive is set up, only a chosen device goes ahead', () => {
  const at = (choice, remembered) => place({ driveSetUp: undefined, choice, file: remembered });
  assert.equal(at('device', file), 'device');
  assert.equal(at(null, file), 'wait');
  assert.equal(at('drive', null), 'wait');
  assert.equal(at(null, null), 'wait');
});

test('settings that could not be read never turn a Drive user into a device user', () => {
  const at = (choice, remembered) => place({ driveSetUp: null, choice, file: remembered });
  assert.equal(at('drive', null), 'lost');
  assert.equal(at('drive', file), 'lost');
  assert.equal(at(null, file), 'lost');
  assert.equal(at('device', file), 'device');
  assert.equal(at(null, null), 'device');
});

test('who uses Drive is told by what is remembered', () => {
  assert.equal(wantsDrive({ choice: 'drive', file: null }), true);
  assert.equal(wantsDrive({ choice: null, file }), true);
  assert.equal(wantsDrive({ choice: 'device', file }), false);
  assert.equal(wantsDrive({ choice: null, file: null }), false);
});

test('the choice is remembered, and only the two answers count', () => {
  const values = new Map();
  const storage = {
    getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k),
  };
  const memory = choiceMemory(() => storage);
  assert.equal(memory.read(), null);
  memory.write('drive');
  assert.equal(choiceMemory(() => storage).read(), 'drive');
  memory.write('device');
  assert.equal(memory.read(), 'device');
  memory.forget();
  assert.equal(memory.read(), null);
  values.set([...values.keys()][0] ?? 'flightlog-shared-where', 'elsewhere');
  assert.equal(memory.read(), null);
});

test('a storage that refuses keeps the choice for this visit', () => {
  const memory = choiceMemory(() => { throw new Error('refused'); });
  assert.equal(memory.read(), null);
  memory.write('device');
  assert.equal(memory.read(), 'device');
  memory.forget();
  assert.equal(memory.read(), null);
});

test('only one ordinary file, chosen alone, becomes the save target', () => {
  assert.equal(becomesTarget([{ name: 'logbook.json' }]), true);
  assert.equal(becomesTarget([{ name: 'logbook-phone-20260101-000000.json.txt' }]), false);
  assert.equal(becomesTarget([{ name: 'logbook.json' }, { name: 'bad.txt', error: 'no' }]), false);
  assert.equal(becomesTarget([{ name: 'logbook.json', error: 'no' }]), false);
  assert.equal(becomesTarget([]), false);
});

test('the target sentence says where Save writes', () => {
  const at = (where, extra = {}) => targetText({ where, driveFile: null, handle: null, saveOver: true, ...extra });
  assert.equal(at('drive', { driveFile: file }), 'Saves to logbook.json in Google Drive');
  assert.equal(at('drive'), 'Saves to Google Drive');
  assert.equal(at('ask'), 'Save will ask: Google Drive or this device');
  assert.equal(at('device', { handle: { name: 'mine.json' } }), 'Saves to mine.json');
  assert.equal(at('device'), 'Save will ask for your file');
  assert.equal(at('device', { saveOver: false }), 'Save downloads logbook.json');
  assert.equal(at('wait'), '');
  assert.equal(at('lost'), 'Google Drive cannot be used now: Save will ask');
  assert.equal(at('device', { handle: { name: 'mine.json' }, noDrive: true }),
    'Saves to mine.json. Google Drive is not set up here');
});

const titles = plan => plan.accepted.map(a => a.file.name);

test('several files are merged one after another, and a refused one is named', () => {
  const base = book({ flights: [flight({ id: 'a' })] });
  const second = book({ flights: [flight({ id: 'b' })] });
  const third = book({ flights: [flight({ id: 'c' })] });
  const other = book({ bookId: 'book-other', flights: [flight({ id: 'z' })] });
  const plan = planMerge(base, [
    { name: 'one.json', book: second },
    { name: 'broken.json', error: 'The file is not valid JSON.' },
    { name: 'other.json', book: other },
    { name: 'two.json', book: third },
  ]);
  assert.deepEqual(titles(plan), ['one.json', 'two.json']);
  assert.deepEqual(plan.book.flights.map(f => f.id).sort(), ['a', 'b', 'c']);
  assert.equal(plan.refused.length, 2);
  assert.equal(plan.refused[0], 'broken.json: The file is not valid JSON.');
  assert.match(plan.refused[1], /^other\.json: /);
});

test('the file a save to this device writes is named', () => {
  assert.equal(deviceFileText({ handle: { name: 'mine.json' }, saveOver: true }), 'mine.json');
  assert.equal(deviceFileText({ handle: null, saveOver: true }), 'asks which file');
  assert.equal(deviceFileText({ handle: null, saveOver: false }), 'downloads logbook.json');
});

test('removing the logbook says what is in no file, and what is only in another place', () => {
  const at = (lost, unsaved, drive, name = '') => removalLines({ lost, unsaved, drive, name });
  assert.deepEqual(at(0, 0, true), { text: ['No change is waiting to be saved.'], warn: false });
  assert.deepEqual(at(2, 2, false), { text: ['2 changes are not in any saved file and will be lost.'], warn: true });
  assert.deepEqual(at(1, 3, true, 'logbook.json'), {
    text: ['1 change is not in any saved file and will be lost.',
      '2 changes are in another saved file, but not known to be in logbook.json in Google Drive.'],
    warn: true,
  });
  assert.deepEqual(at(0, 1, true).text, ['1 change is in another saved file, but not known to be in Google Drive.']);
  assert.deepEqual(at(0, 1, false).text, ['1 change is in Google Drive or another file, but not in a file saved on this device.']);
});

const having = options => ({ name: 'logbook.json', book: { ...book(), options } });

test('several files: the options of the one logbook file are taken, never those of a phone copy', () => {
  const off = { correctionCheckbox: false };
  const on = { correctionCheckbox: true };
  const phone = options => ({ ...having(options), name: 'logbook-phone-1.json' });
  assert.deepEqual(joinOptions(off, [phone(off), having(on)]), { options: on, differ: [] });
  assert.deepEqual(joinOptions(on, [phone(on), having(off)]), { options: off, differ: [] });
  assert.deepEqual(joinOptions(off, [phone(on), phone(on)]), { options: off, differ: [] });
});

test('several logbook files that differ in an option: the one somebody set is kept, and it is reported', () => {
  const off = { correctionCheckbox: false };
  const on = { correctionCheckbox: true };
  assert.deepEqual(joinOptions(off, [having(on), having(off)]), { options: on, differ: ['correctionCheckbox'] });
  assert.deepEqual(joinOptions(off, [having(off), having(on)]), { options: on, differ: ['correctionCheckbox'] });
  assert.deepEqual(joinOptions(on, [having(off), having(undefined)]), { options: on, differ: ['correctionCheckbox'] });
  assert.deepEqual(joinOptions(off, [having(off), having(off)]), { options: off, differ: [] });
  assert.deepEqual(joinOptions(undefined, [having(undefined), having({ other: 'x' })]),
    { options: { other: 'x' }, differ: ['other'] });
  assert.deepEqual(joinOptions(undefined, [having(undefined), having(undefined)]), { options: undefined, differ: [] });
});
