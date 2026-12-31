// What the paychecks come to, read from the data. Nothing here writes. A paycheck moves no money: it says what was
// earned and held back, and entries with its `paycheckId` are the money that moved.
//
// It must not import register.js, which imports budget.js.

import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { balanceOnly, manifest } from './schema.js';

const exact = big => (Number.isSafeInteger(Number(big)) ? Number(big) : null);
const sum = list => list.reduce((all, one) => all + BigInt(one.amountCents), 0n);
const linesOf = (paycheck, ...kinds) => paycheck.lines.filter(line => kinds.includes(line.kind));

// What a linked entry is: a deposit, an own contribution or an employer match. A value or Bitcoin record is none.
function partOf(record) {
  if (record.type !== 'entry') return null;
  if (!balanceOnly(record)) return 'deposits';
  return record.flow === 'employee' ? 'contributions' : record.flow === 'match' ? 'matches' : null;
}

const nothingHeld = () => ({ deposits: [], contributions: [], matches: [], missing: [] });

// {paychecks: the live ones by date, held: Map of paycheck ID to what names it, linked: the IDs of the entries that are
// part of a live paycheck, loose: live entries whose paycheck is not live}. Only live entries count.
export function paycheckIndex(data, live = liveIds(data, manifest)) {
  const paychecks = (data.paychecks ?? []).filter(p => live.get('paychecks').has(p.id))
    .sort((a, b) => compare(a.date, b.date) || compare(a.id, b.id));
  const held = new Map(paychecks.map(p => [p.id, nothingHeld()]));
  const linked = new Set();
  const loose = [];
  // Listed again by the bank: the newer record says what became of the money.
  const replaced = new Set((data.entries ?? []).map(r => r.reimportedFrom).filter(id => id !== undefined));
  for (const record of data.entries ?? []) {
    if (record.paycheckId === undefined || record.type !== 'entry') continue;
    const found = held.get(record.paycheckId);
    if (live.get('entries').has(record.id)) {
      if (!found) {
        loose.push(record);
        continue;
      }
      linked.add(record.id);
      found[partOf(record)]?.push(record);
    } else if (found && record.convertedTo === undefined && !replaced.has(record.id)) {
      found.missing.push(record);
    }
  }
  return { paychecks, held, linked, loose };
}

// The sums of one paycheck as BigInt, so that none is lost however large.
export function paycheckSums(paycheck, held = nothingHeld()) {
  const gross = sum(linesOf(paycheck, 'earning'));
  const withheld = sum(linesOf(paycheck, 'tax', 'pretax', 'posttax'));
  const contributed = sum(linesOf(paycheck, 'retirement')) + sum(held.contributions);
  const deposited = sum(held.deposits);
  const employer = sum(linesOf(paycheck, 'employer')) + sum(held.matches);
  return { gross, withheld, contributed, deposited, employer, unallocated: gross - withheld - contributed - deposited };
}

// {grossCents, withheldCents, contributedCents, depositedCents, unallocatedCents, employerCents, deposits,
// contributions, matches, missing}. A sum is null where it cannot be held. `unallocatedCents` above zero: not all of the
// gross is accounted for; below: too much is. `missing`: deleted entries that still name it.
export function paycheckFigures(data, paycheck, index = paycheckIndex(data)) {
  const held = index.held.get(paycheck.id) ?? nothingHeld();
  const s = paycheckSums(paycheck, held);
  return {
    grossCents: exact(s.gross), withheldCents: exact(s.withheld), contributedCents: exact(s.contributed),
    depositedCents: exact(s.deposited), unallocatedCents: exact(s.unallocated), employerCents: exact(s.employer),
    ...held,
  };
}

// {off: [{paycheckId, cents}], loose: [{entryId, paycheckId}]}: paychecks that do not come to zero (`cents` null where
// the difference cannot be held), and deposits whose paycheck is deleted or not there.
export function paycheckProblems(data) {
  const index = paycheckIndex(data);
  return {
    off: index.paychecks.map(p => ({ paycheckId: p.id, cents: paycheckFigures(data, p, index).unallocatedCents }))
      .filter(one => one.cents !== 0),
    loose: index.loose.map(r => ({ entryId: r.id, paycheckId: r.paycheckId })),
  };
}

// ---------------------------------------------------------------- the year report

// In the order shown. The parts from `tax` to `unallocated` add up to the earnings; the match is apart.
export const PAY_PARTS = ['earning', 'tax', 'pretax', 'posttax', 'contribution', 'deposit', 'unallocated', 'match'];

// What one paycheck puts in the report: [{part, categoryId, accountId, label, cents: BigInt}]. A tax or deduction goes
// by its category, else its label; money with an account here by the account.
function reportItems(paycheck, held) {
  const item = (part, cents, { categoryId = null, accountId = null, label = '' } = {}) =>
    ({ part, categoryId, accountId, label, cents });
  const byLine = (part, line) => item(part, BigInt(line.amountCents),
    line.categoryId && part !== 'earning' ? { categoryId: line.categoryId } : { label: line.label });
  const byAccount = (part, record) => item(part, BigInt(record.amountCents), { accountId: record.accountId });
  return [
    ...linesOf(paycheck, 'earning').map(line => byLine('earning', line)),
    ...linesOf(paycheck, 'tax', 'pretax', 'posttax').map(line => byLine(line.kind, line)),
    ...linesOf(paycheck, 'retirement').map(line => byLine('contribution', line)),
    ...held.contributions.map(record => byAccount('contribution', record)),
    ...held.deposits.map(record => byAccount('deposit', record)),
    item('unallocated', paycheckSums(paycheck, held).unallocated),
    ...linesOf(paycheck, 'employer').map(line => byLine('match', line)),
    ...held.matches.map(record => byAccount('match', record)),
  ];
}

// The paychecks paid in `year`: {year, columns: [{paycheckId, date, employer}], rows: [{part, categoryId, accountId,
// label, cents: [one for each column], totalCents}], totals: {grossCents, taxCents, deductionsCents, contributedCents,
// depositedCents, unallocatedCents, employerCents}}. Unallocated is always there. Null where a sum cannot be held.
export function payYear(data, year) {
  const index = paycheckIndex(data);
  const paid = index.paychecks.filter(p => p.date.startsWith(`${String(year).padStart(4, '0')}-`));
  const rows = new Map();
  paid.forEach((paycheck, at) => {
    for (const { cents, ...key } of reportItems(paycheck, index.held.get(paycheck.id))) {
      const id = JSON.stringify([key.part, key.categoryId, key.accountId, key.label]);
      if (!rows.has(id)) rows.set(id, { ...key, cents: paid.map(() => 0n) });
      rows.get(id).cents[at] += cents;
    }
  });
  const list = [...rows.values()].sort((a, b) => PAY_PARTS.indexOf(a.part) - PAY_PARTS.indexOf(b.part));
  const total = (...parts) => exact(list.filter(r => parts.includes(r.part))
    .reduce((all, r) => r.cents.reduce((one, c) => one + c, all), 0n));
  return {
    year,
    columns: paid.map(p => ({ paycheckId: p.id, date: p.date, employer: p.employer })),
    rows: list.map(r => ({ ...r, cents: r.cents.map(exact), totalCents: exact(r.cents.reduce((all, c) => all + c, 0n)) })),
    totals: {
      grossCents: total('earning'), taxCents: total('tax'), deductionsCents: total('pretax', 'posttax'),
      contributedCents: total('contribution'), depositedCents: total('deposit'),
      unallocatedCents: total('unallocated'), employerCents: total('match'),
    },
  };
}
