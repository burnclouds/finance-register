// What is typed in the paycheck window, without the window: rows of text, from a paycheck or the employer's last one,
// and back to the input of `savePaycheck`. Pure.
//
// A row is a line of the paycheck, or money that goes to an account: a `deposit` row, or a `retirement` or `employer`
// row with an account chosen (without one, those two are lines).

import { liveIds } from '../kit/merge.js';
import { plain } from './forms.js';
import { employerSettings } from './limits.js';
import { parseCents } from './money.js';
import { bankConfirmed, isMade, paycheckShown, paycheckTemplate } from './paycheckcommands.js';
import { paycheckIndex, paycheckSums } from './paychecks.js';
import { payeeGroupKey } from './payees.js';
import { INVESTMENT_TYPES, MONEY_TYPES, manifest } from './schema.js';
import { accountList, nameKey } from './view.js';

export const LINE_KINDS = ['earning', 'tax', 'pretax', 'posttax', 'retirement', 'employer'];
const PART_OF = { deposit: 'deposit', retirement: 'employee', employer: 'match' };
const KIND_OF = { employee: 'retirement', match: 'employer' };
const DAY = 24 * 60 * 60 * 1000;

export const blankRow = (kind, more = {}) => ({
  kind, label: '', amount: '', categoryId: '', base: false, taxTreatment: '', hsa: false, limitYear: '', accountId: '',
  payee: '', ...more,
});

// Where this row's money goes: an account, or nowhere here (it is then a line of the paycheck).
export const isDeposit = row => row.kind === 'deposit' || (row.entryId !== undefined)
  || (Boolean(row.accountId) && (row.kind === 'retirement' || row.kind === 'employer'));

// The accounts a row's money may go to.
export function accountsFor(data, kind) {
  const fits = kind === 'deposit' ? type => MONEY_TYPES.includes(type)
    : kind === 'retirement' ? type => INVESTMENT_TYPES.includes(type)
      : type => INVESTMENT_TYPES.includes(type) || type === 'hsa';
  return accountList(data).filter(a => a.status !== 'closed' && fits(a.type));
}

const liveOf = (data, name, live = liveIds(data, manifest)) => (data[name] ?? []).filter(r => live.get(name).has(r.id));

function categoryNamed(data, kind, ...names) {
  const found = liveOf(data, 'categories').filter(c => c.kind === kind && !c.archived);
  for (const name of names) {
    const one = found.find(c => nameKey(c.name) === nameKey(name));
    if (one) return one.id;
  }
  return '';
}

// The employers paid by, the latest first.
export function employers(data) {
  const seen = new Map();
  for (const one of [...paycheckIndex(data).paychecks].reverse()) {
    const key = payeeGroupKey(one.employer);
    if (!seen.has(key)) seen.set(key, one.employer);
  }
  return [...seen.values()];
}

// ---------------------------------------------------------------- the pay date

const clamp = (year, month, day) => {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(day, last))).toISOString().slice(0, 10);
};

// The next pay date after the latest of `dates` (one employer's, in order), or null where it cannot be told.
export function nextPayDate(dates, frequency) {
  const last = dates.at(-1);
  if (!last) return null;
  const after = days => new Date(Date.parse(last) + days * DAY).toISOString().slice(0, 10);
  const [year, month, day] = last.split('-').map(Number);
  if (frequency === 'weekly') return after(7);
  if (frequency === 'biweekly') return after(14);
  if (frequency === 'monthly') return clamp(year + (month === 12), (month % 12) + 1, day);
  const before = dates.at(-2);
  if (frequency === 'semimonthly') {
    const other = before ? Number(before.slice(8)) : day <= 15 ? day + 15 : day - 15;
    return other > day ? clamp(year, month, other) : clamp(year + (month === 12), (month % 12) + 1, other);
  }
  const gap = before ? Math.round((Date.parse(last) - Date.parse(before)) / DAY) : 0;
  return gap >= 6 && gap <= 32 ? after(gap) : null;
}

// ---------------------------------------------------------------- opening

function settingsOf(data, employer) {
  const { matchBps, payFrequency } = employerSettings(data, employer);
  return { match: String(matchBps / 100), frequency: payFrequency ?? '' };
}

function commonRows(data) {
  const first = kind => accountsFor(data, kind)[0]?.id ?? '';
  const retirement = accountsFor(data, 'retirement').find(a => a.type === 'tsp' || a.type === '401k');
  const chosen = accountsFor(data, 'deposit').find(a => a.type === 'checking')?.id ?? first('deposit');
  return [
    blankRow('earning', { label: 'Base pay', base: true,
      categoryId: categoryNamed(data, 'income', 'Gross pay', 'Paycheck') }),
    ...['Federal tax', 'State tax', 'Social Security', 'Medicare'].map(label => blankRow('tax',
      { label, categoryId: categoryNamed(data, 'expense', label) })),
    blankRow('retirement', { label: retirement?.type === '401k' ? '401(k)' : 'TSP', accountId: retirement?.id ?? '' }),
    blankRow('deposit', { accountId: chosen, categoryId: categoryNamed(data, 'income', 'Paycheck') }),
  ];
}

const lineRow = line => blankRow(line.kind, {
  label: line.label, amount: plain(line.amountCents), categoryId: line.categoryId ?? '', base: line.base === true,
  taxTreatment: line.taxTreatment ?? '', hsa: line.hsa === true, limitYear: String(line.limitYear ?? ''),
});

// A new paycheck of `employer`, or else of whoever paid last: their last one, or common lines.
export function newDraft(data, employer, today) {
  const name = employer || employers(data)[0] || '';
  const last = name ? paycheckTemplate(data, name) : null;
  const settings = settingsOf(data, name);
  const dates = paycheckIndex(data).paychecks.filter(p => payeeGroupKey(p.employer) === payeeGroupKey(name))
    .map(p => p.date);
  const date = (last && nextPayDate(dates, settings.frequency)) || today;
  const rows = last ? [
    ...last.lines.map(lineRow),
    ...last.deposits.map(one => blankRow(KIND_OF[one.part] ?? 'deposit', {
      label: KIND_OF[one.part] ? data.accounts.find(a => a.id === one.accountId)?.name ?? '' : '',
      accountId: one.accountId, amount: plain(one.amountCents), categoryId: one.categoryId ?? '',
      payee: one.payee ?? '', taxTreatment: one.taxTreatment ?? '',
    })),
  ] : commonRows(data);
  return {
    employer: name, date, memo: '', rows, ...settings,
    ...(last && { from: data.paychecks.find(p => p.id === last.paycheckId)?.date, leftOut: last.leftOut }),
  };
}

// A paycheck as it is, to be changed.
export function editDraft(data, id) {
  const paycheck = liveOf(data, 'paychecks').find(p => p.id === id);
  if (!paycheck) return null;
  const linked = liveOf(data, 'entries').filter(r => r.type === 'entry' && r.paycheckId === id)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    id, shown: paycheckShown(data, id), employer: paycheck.employer, date: paycheck.date, memo: paycheck.memo ?? '',
    ...settingsOf(data, paycheck.employer),
    rows: [...paycheck.lines.map(lineRow), ...linked.map(record => entryRow(data, record, id))],
  };
}

// The row of an entry that is there: its amount can be changed only where the paycheck added it and no bank has it.
export function entryRow(data, record, paycheckId) {
  const account = data.accounts.find(a => a.id === record.accountId);
  const was = {
    amount: plain(record.amountCents), categoryId: record.splits?.length === 1 ? record.splits[0].categoryId : '',
    taxTreatment: record.taxTreatment ?? '', limitYear: String(record.limitYear ?? ''),
  };
  return blankRow(KIND_OF[record.flow] ?? 'deposit', {
    ...was, was, entryId: record.id, accountId: record.accountId, payee: record.payee ?? '', date: record.date,
    label: KIND_OF[record.flow] ? account?.name ?? '' : '',
    locked: !(paycheckId && isMade(record, paycheckId) && !bankConfirmed(record)),
  });
}

// ---------------------------------------------------------------- reading

// {cents}: null for an empty box, NaN for one that is not an amount.
export function readAmount(text) {
  if (!String(text).trim()) return null;
  const found = parseCents(String(text));
  return found.ok ? found.cents : NaN;
}

// Gross less everything listed, as `paycheckSums` has it, in BigInt cents; null where a box cannot be read.
export function difference(draft) {
  const lines = [];
  const held = { deposits: [], contributions: [], matches: [], missing: [] };
  const lists = { deposit: held.deposits, retirement: held.contributions, employer: held.matches };
  for (const row of draft.rows) {
    const cents = readAmount(row.amount);
    if (cents === null) continue;
    if (Number.isNaN(cents)) return null;
    if (isDeposit(row)) lists[row.kind].push({ amountCents: cents });
    else lines.push({ kind: row.kind, amountCents: cents });
  }
  return paycheckSums({ lines }, held).unallocated;
}

const NAMES = {
  earning: 'earnings', tax: 'tax', pretax: 'pre-tax', posttax: 'after-tax', retirement: 'TSP or 401(k)',
  employer: 'employer', deposit: 'deposit',
};
export const rowName = row => (row.label.trim() ? `${row.label.trim()} (${NAMES[row.kind]})` : `The ${NAMES[row.kind]} row`);

// {ok, input} for `savePaycheck`, or {ok: false, reason, row?}. Blank rows are left out; so is a new deposit of zero.
export function toInput(data, draft) {
  const fail = (reason, row) => ({ ok: false, reason, ...(row && { row }) });
  const lines = [];
  const deposits = [];
  for (const row of draft.rows) {
    const cents = readAmount(row.amount);
    if (Number.isNaN(cents)) return fail(`${rowName(row)}: ${parseCents(row.amount).reason}`, row);
    if (row.entryId !== undefined) {
      if (cents === null) return fail(`${rowName(row)}: give the amount, or remove the row.`, row);
      const was = row.was ?? {};
      const changed = key => row.was && row[key] !== was[key];
      deposits.push({
        entryId: row.entryId,
        ...(!row.locked && changed('amount') && { amountCents: cents }),
        ...(!row.locked && row.kind === 'deposit' && changed('categoryId') && { categoryId: row.categoryId }),
        ...(changed('taxTreatment') && { taxTreatment: row.taxTreatment }),
        ...(changed('limitYear') && { limitYear: row.limitYear ? Number(row.limitYear) : '' }),
      });
    } else if (cents === null) continue;
    else if (isDeposit(row)) {
      if (cents === 0) continue;
      if (!row.accountId) return fail(`${rowName(row)}: choose the account.`, row);
      deposits.push({
        accountId: row.accountId, part: PART_OF[row.kind], amountCents: cents,
        ...(row.kind === 'deposit' && row.categoryId && { categoryId: row.categoryId }),
        ...(row.kind === 'deposit' && row.payee.trim() && { payee: row.payee }),
        ...(row.taxTreatment && { taxTreatment: row.taxTreatment }),
        ...(row.limitYear && { limitYear: Number(row.limitYear) }),
      });
    } else {
      lines.push({
        kind: row.kind, label: row.label.trim(), amountCents: cents,
        ...(row.categoryId && !['retirement', 'employer'].includes(row.kind) && { categoryId: row.categoryId }),
        ...(row.base && row.kind === 'earning' && { base: true }),
        ...(row.taxTreatment && row.kind === 'retirement' && { taxTreatment: row.taxTreatment }),
        ...(row.hsa && { hsa: true }),
        ...(row.limitYear && row.hsa && { limitYear: Number(row.limitYear) }),
      });
    }
  }
  return {
    ok: true,
    input: {
      ...(draft.id && { id: draft.id, shown: draft.shown }),
      date: draft.date, employer: draft.employer, memo: draft.memo, lines, deposits,
    },
  };
}
