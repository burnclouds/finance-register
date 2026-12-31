// Payers that are never a transfer: what such a payer covers, and adding and removing one. Commands are
// (data, input, now), run by `run` of register.js. Pure.
//
// The payee as it was seen is stored. Payers are compared by the group key of the name their text goes by, worked out
// when read, so that renaming and grouping payees are followed. Where there is no payee the memo stands for it.

import { deleteRecord, liveIds, putRecord } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { namer } from './payeenames.js';
import { payeeGroupKey, tooGeneral } from './payees.js';
import { balanceOnly, makeNotTransfer, manifest, notTransferId, wasMatched } from './schema.js';

const refused = (code, message) => ({ ok: false, code, message });
const spec = manifest.collections.notTransfers;
const textOf = record => ((record.payee ?? '').trim() ? record.payee : record.memo ?? '');
const liveOf = (data, name, live) => (data[name] ?? []).filter(r => live.get(name).has(r.id));

// A function from text to its key, '' for none.
function keyer(data, live) {
  const name = namer(data, live);
  return text => (String(text ?? '').trim() ? payeeGroupKey(name(text)) : '');
}

// A function: whether an entry (or a row of a bank file) is from a listed payer.
export function neverTransfer(data, live = liveIds(data, manifest)) {
  const listed = liveOf(data, 'notTransfers', live);
  if (!listed.length) return () => false;
  const key = keyer(data, live);
  const keys = new Set(listed.map(one => key(one.name)));
  return record => keys.has(key(textOf(record)));
}

// What covering a payer would take in, to be shown before it is saved: {name, key, payees: [texts], count, tooGeneral,
// marked: [IDs of transfers already marked from that payer, which stay as they are]}.
export function neverCoverage(data, name, live = liveIds(data, manifest)) {
  const keyOf = keyer(data, live);
  const key = keyOf(name);
  const mine = record => key !== '' && keyOf(textOf(record)) === key;
  const entries = liveOf(data, 'entries', live);
  const covered = entries.filter(r => r.type === 'entry' && !balanceOnly(r) && mine(r));
  const byId = new Map(data.entries.map(r => [r.id, r]));
  const marked = entries.filter(t => wasMatched(t)
    && (mine(t) || [t.convertedFrom, t.pairedFrom].some(id => byId.has(id) && mine(byId.get(id)))));
  return {
    name, key, payees: [...new Set(covered.map(textOf))].sort(), count: covered.length,
    tooGeneral: tooGeneral(namer(data, live)(name)), marked: marked.map(t => t.id).sort(),
  };
}

// The list for its screen, one line to a payer: [{name, key, payees, count, tooGeneral, marked}].
export function notTransferList(data) {
  const live = liveIds(data, manifest);
  const found = new Map();
  for (const one of liveOf(data, 'notTransfers', live).sort((a, b) => compare(a.name, b.name))) {
    const coverage = neverCoverage(data, one.name, live);
    if (!found.has(coverage.key)) found.set(coverage.key, coverage);
  }
  return [...found.values()];
}

// {name, shownKey}: `shownKey` is the `key` of the coverage the user saw.
export function addNotTransfer(data, { name, shownKey }, now) {
  const text = String(name ?? '').trim();
  const live = liveIds(data, manifest);
  const key = keyer(data, live);
  if (!text) return refused('invalid', 'This has no payee or memo to go by.');
  if (shownKey !== key(text)) {
    return refused('changed-elsewhere', 'What this would cover changed while you were looking. Look again.');
  }
  if (liveOf(data, 'notTransfers', live).some(one => key(one.name) === key(text))) return { ok: true, data };
  const id = notTransferId(text);
  const old = data.notTransfers.find(one => one.id === id);
  const record = old ? putRecord(old, { name: text }, spec, now) : makeNotTransfer({ name: text }, now);
  return {
    ok: true,
    id,
    data: {
      ...data,
      notTransfers: old ? data.notTransfers.map(one => (one.id === id ? record : one)) : [...data.notTransfers, record],
    },
  };
}

// {name}: every record of that payer's group, so that no other one keeps it listed.
export function removeNotTransfer(data, { name }, now) {
  const live = liveIds(data, manifest);
  const key = keyer(data, live);
  const gone = new Set(liveOf(data, 'notTransfers', live).filter(one => key(one.name) === key(name)).map(one => one.id));
  if (!gone.size) return refused('not-found', 'That payer is not on the list.');
  return {
    ok: true,
    data: { ...data, notTransfers: data.notTransfers.map(r => (gone.has(r.id) ? deleteRecord(r, spec, now) : r)) },
  };
}
