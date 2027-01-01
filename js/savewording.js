// Words for opening and saving: the line by Quick Save, the review of a merge, and what a save reports. No DOM.

import { describePattern, handledIds, liveRules } from './recurring.js';
import { SKIPPED } from './recurringcommands.js';
import { liveIds } from '../kit/merge.js';
import { manifest, notRecordedThen, oneSidedMark } from './schema.js';
import { flipsOf, isNewStatement, onlyLink, undoLine } from './unsaved.js';
import { paycheckFigures } from './paychecks.js';
import { categoryLabels } from './view.js';
import { formatSats } from './btc.js';
import { FLOW_WORDS } from './view.js';
import { FIELD_NAMES, TYPE_NAMES, balanceText, droppedLines, money } from './wording.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- the header

export function targetLine(status) {
  if (status.destination === 'drive') {
    const line = status.target ? `Quick Save writes to ${status.target.name} in Google Drive.`
      : 'Quick Save goes to Google Drive, and has no file there yet.';
    if (status.drive === 'on' || status.drive === 'loading') return line;
    return `${line} Google Drive cannot be used now${status.drive === 'off' ? ': it is not set up on this site' : ''}.`;
  }
  if (!status.pickers) return 'Quick Save downloads a copy of your data.';
  return status.target ? `Quick Save writes to ${status.target.name}.` : 'Quick Save has no file yet.';
}

export function unsavedText(status) {
  if (status.writing) return 'Saving…';
  if (status.colour !== 'yellow') return '';
  if (status.unsaved) return count(status.unsaved, 'unsaved change');
  return status.waiting?.length ? 'A written-over save is waiting' : 'Not yet saved';
}

export const downloadLine = download => (download && !download.confirmed
  ? `Downloaded ${download.name}. Once you have the file, press Got it.` : '');

// ---------------------------------------------------------------- names

// Names from every copy at hand, deleted records too. Later copies win.
export function lookup(...copies) {
  const accounts = new Map();
  const categories = new Map();
  const entries = new Map();
  const paychecks = new Map();
  for (const data of copies) {
    for (const one of data?.paychecks ?? []) paychecks.set(one.id, one);
    for (const one of data?.accounts ?? []) accounts.set(one.id, one.name);
    for (const one of data?.entries ?? []) entries.set(one.id, one);
    for (const [id, label] of categoryLabels({ categories: data?.categories ?? [] })) categories.set(id, label);
    for (const one of data?.categories ?? []) if (!categories.has(one.id)) categories.set(one.id, one.name);
  }
  return {
    entry: id => entries.get(id),
    paycheck: id => (paychecks.has(id) ? `the paycheck of ${paychecks.get(id).date}` : 'a missing paycheck'),
    account: id => accounts.get(id) ?? 'a missing account',
    category: id => categories.get(id) ?? 'a missing category',
    // For wording.js.
    data: { accounts: [...accounts].map(([id, name]) => ({ id, name })), categories: copies.flatMap(d => d?.categories ?? []) },
  };
}

const budget = (id, names) => {
  const [, period, category] = id.split(/:([^:]*):(.*)/s);
  return `${names.category(category)}, ${period}`;
};

const LIMIT_WORDS = { retirement: 'TSP and 401(k)', ira: 'IRA', hsa: 'HSA' };
const WORDS = {
  onlyIn: { gross: 'Gross only', takeHome: 'Take-home only' },
  match: { starts: 'starting with', contains: 'containing' },
  budgetReading: { gross: 'Gross', takeHome: 'Take-home' },
  taxTreatment: { traditional: 'traditional', roth: 'Roth' },
  payFrequency: {
    weekly: 'every week', biweekly: 'every two weeks', semimonthly: 'twice a month', monthly: 'every month',
  },
};

// A paycheck line with all that is said of it. Among dropped amounts it comes as a list in this order.
const LINE_ORDER = ['kind', 'label', 'categoryId', 'amountCents', 'base', 'taxTreatment', 'hsa', 'limitYear'];
function lineText(line, names) {
  const one = Array.isArray(line) ? Object.fromEntries(LINE_ORDER.map((key, i) => [key, line[i]])) : line;
  const more = [
    one.categoryId && names.category(one.categoryId), one.base && 'base pay',
    one.taxTreatment && WORDS.taxTreatment[one.taxTreatment], one.hsa && 'counts to HSA',
    one.limitYear && `toward ${one.limitYear}`,
  ].filter(Boolean);
  return `${one.label || one.kind} ${money(one.amountCents)}${more.length ? ` (${more.join(', ')})` : ''}`;
}

export function recordText(collection, record, names) {
  if (!record) return 'a record that is not there';
  switch (collection) {
    case 'accounts': return `Account ${record.name}`;
    case 'categories': return `Category ${names.category(record.id)}`;
    case 'entries': {
      const what = record.type === 'transfer'
        ? `transfer ${names.account(record.fromAccountId)} to ${names.account(record.toAccountId)}`
        : `${record.payee || '(no payee)'} in ${names.account(record.accountId)}`;
      // A skipped repeat is a deletion mark with a time of long ago (recurringcommands.js).
      const skipped = record.id?.startsWith('rec:') && record.deletedAt === SKIPPED ? ' (skipped repeat)' : '';
      const coins = record.sats ?? record.toSats ?? record.fromSats;
      return `${record.date} ${what} ${money(record.amountCents)}${
        coins === undefined ? '' : `, ${formatSats(coins)}`}${skipped}`;
    }
    case 'annualBudgets': return `Yearly budget for ${budget(record.id, names)}: ${money(record.annualCents)}`;
    case 'budgetMonths': return `Budget for ${budget(record.id, names)}: ${money(record.budgetedCents)}`;
    case 'budgetCovers':
      return `Cover in ${record.month}: ${money(record.amountCents)} from ${names.category(record.fromCategoryId)} to ${
        names.category(record.toCategoryId)}`;
    case 'statementCheckpoints':
      return `Statement of ${names.account(record.accountId)} dated ${record.statementDate}`;
    case 'recurringRules': return record.template?.type === 'transfer'
      ? `Repeating transfer ${names.account(record.template.fromAccountId)} to ${names.account(record.template.toAccountId)}`
      : `Repeating entry ${record.template?.payee ?? ''}`.trim();
    case 'importProfiles': return `Import settings for ${record.institution}`;
    case 'aliases': return `${record.match
      ? `Payee rule: text ${record.match === 'starts' ? 'starting with' : 'containing'} ${record.name} is ${record.sameAs}`
      : `Payee name ${record.name}, the same as ${record.sameAs}`}${
      record.categoryId ? `, category ${names.category(record.categoryId)}` : ''}`;
    case 'settings': return 'Settings';
    case 'paychecks': {
      const gross = record.lines.filter(l => l.kind === 'earning').reduce((all, l) => all + l.amountCents, 0);
      return `Paycheck of ${record.employer} dated ${record.date}, gross ${money(gross)}`;
    }
    case 'notTransfers': return `Never a transfer: ${record.name}`;
    case 'employers': return `Employer settings for ${record.name}`;
    case 'yearLimits': {
      const [, year, kind] = record.id.split(':');
      return `${year} limit for ${LIMIT_WORDS[kind] ?? kind}: ${money(record.limitCents)}`;
    }
    default: return `Other data: ${collection}`;
  }
}

const byId = (data, collection, id) => (id === null || id === undefined ? data?.[collection]
  : data?.[collection]?.find?.(one => one.id === id));

// The record an ID stands for, in the first copy that has it.
const found = (collection, id, names, ...copies) => recordText(
  collection, copies.map(data => byId(data, collection, id)).find(Boolean), names,
);
const entryText = (id, names, ...copies) => found('entries', id, names, ...copies);

const MORE_NAMES = {
  status: 'mark', statusBasis: '', fromStatus: 'mark in the "from" account', toStatus: 'mark in the "to" account',
  splits: 'categories', parentId: 'parent category', kind: 'kind', archived: 'archived', rollover: 'rollover',
  weekStart: 'first day of the week', postedDate: 'posted date', sortOrder: 'place in the day',
  lines: 'lines', employer: 'employer', paycheckId: 'paycheck', onlyIn: 'budget counts in', budgetReading: 'budget reading',
  limitYear: 'counts toward the year', matchBps: 'match', payFrequency: 'pay dates', limitCents: 'limit', name: 'name',
  categoryId: 'category', match: 'rule', annualCents: 'yearly amount', budgetedCents: 'budgeted amount', remainderMonth: 'month of the remainder',
  closedReason: 'closing reason', convertedTo: 'converted to', convertedFrom: 'converted from',
  template: 'details', pattern: 'schedule', reimportedFrom: 'added again from', pairedFrom: 'paired with', answers: 'stands for the repeating item of', bankCategory: 'bank’s category', statementDate: 'statement date', month: 'month', fromCategoryId: 'from category', toCategoryId: 'to category', sameAs: 'same as', enteredBy: 'entered by',
};
// The app's own bookkeeping.
const HIDDEN = /(^|[a-z])UpdatedAt$|[sS]tatusBasis$|^(id|createdAt|updatedAt|deletedAt|notTaken|closedAt|imports|covers|inAmounts|typedAt|toUnset|reconciledAt|entryIds|heldIds|priorIds|excludedIds|endingBalanceCents)$/;

function valueText(field, value, names) {
  if (value === undefined || value === null || value === '') return 'nothing';
  if (field === 'type') return TYPE_NAMES[value] ?? String(value);
  if (field === 'lines') return value.map(line => lineText(line, names)).join(', ') || 'none';
  if (field === 'paycheckId') return names.paycheck(value);
  if (field === 'matchBps') return `${value / 100}%`;
  if (WORDS[field]) return WORDS[field][value] ?? String(value);
  if (/sats$/i.test(field)) return formatSats(value);
  if (field === 'flow') return FLOW_WORDS[value] ?? String(value);
  if (field === 'pattern') return describePattern(value);
  // The scheduled date ends the ID.
  if (field === 'answers') return value.slice(-10);
  if (field === 'template') return templateText(value, names);
  if (field === 'splits') {
    return value.length ? value.map(s => `${names.category(s.categoryId)} ${money(s.amountCents)}${
      s.memo ? ` (${s.memo})` : ''}`).join(', ') : 'none';
  }
  if (/Cents$/.test(field)) return money(value);
  if (/AccountId$|^accountId$/.test(field)) return names.account(value);
  if (/CategoryId$|^(categoryId|parentId)$/.test(field)) return names.category(value);
  if (/^(aprBps|apyBps)$/.test(field)) return `${value / 100}%`;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

// What a rule would post.
const templateText = (t, names) => (t.type === 'transfer'
  ? [`${names.account(t.fromAccountId)} to ${names.account(t.toAccountId)} ${money(t.amountCents ?? 0)}`,
    t.chargeCents ? `charge ${money(t.chargeCents)}` : '', t.memo]
  : [`${t.payee || '(no payee)'} in ${names.account(t.accountId)} ${money(t.amountCents ?? 0)}`,
    (t.splits ?? []).map(s => `${names.category(s.categoryId)} ${money(s.amountCents)}`).join(', '), t.memo]
).filter(Boolean).join(', ');

const fieldName = field => FIELD_NAMES[field] ?? MORE_NAMES[field] ?? field;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const differing = (a, b) => [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])]
  .filter(field => !HIDDEN.test(field) && !same(a?.[field], b?.[field]));

// "field old → new" for what differs.
function changes(before, after, names) {
  if (!isObject(before) || !isObject(after)) return `${valueText('', before, names)} → ${valueText('', after, names)}`;
  return differing(before, after)
    .map(f => `${fieldName(f)} ${valueText(f, before[f], names)} → ${valueText(f, after[f], names)}`).join('; ');
}

const itemText = (item, record, names) => (item.id === null && item.collection !== 'settings'
  ? `Other data: ${item.collection}` : recordText(item.collection, record, names));

// ---------------------------------------------------------------- a conflict

// {title, note, base, incoming}: what each choice keeps.
export function conflictText(conflict, review, names) {
  const { collection, id, group, base, incoming } = conflict;
  if (group === null) {
    return { title: `Other data: ${collection}`, note: '', base: JSON.stringify(base), incoming: JSON.stringify(incoming) };
  }
  const record = byId(review.data, collection, id);
  const title = recordText(collection, record, names);
  const fields = differing(base, incoming);
  const side = values => (fields.length
    ? fields.map(f => `${fieldName(f)} ${valueText(f, values?.[f], names)}`).join('; ') : title);
  return {
    title,
    note: group === '*' ? `The two cannot be combined (${(conflict.errors ?? []).join('; ')}), so one is kept whole.`
      : 'Changed at the same moment on both.',
    base: side(base),
    incoming: side(incoming),
  };
}

// ---------------------------------------------------------------- the lists of a review

function warningText(warning, review, names) {
  const what = () => found(warning.collection, warning.id, names, review.data, review.base, review.incoming);
  const row = names.entry(warning.id);
  if (warning.collection === 'entries' && isPair(row) && ['deadConflict', 'referencedDeleted'].includes(warning.type)) {
    return pairText(row, names) + ': ' + pairNote;
  }
  switch (warning.type) {
    case 'deadConflict': return `${what()}: changed on both, but it is deleted, so there is nothing to choose.`;
    case 'referencedDeleted': return `${what()}: deleted, but something still uses it, so it is kept.`;
    case 'app': return `${what()}: ${warning.message}`;
    case 'fieldsRemoved': {
      const gone = warning.fields.filter(f => !HIDDEN.test(f)).map(fieldName).filter(Boolean);
      return `${what()}: the backup’s version has no ${gone.join(', ') || 'such bookkeeping'}, so that goes.`;
    }
    case 'markInvalidated': return `${what()}: a ${warning.stored} mark no longer holds; it now reads ${warning.reads}.`;
    case 'future': return `${what()}: it has a time in the future. Check the clock of the device that changed it.`;
    case 'missingCollection': return `${warning.copy === 'stored' ? 'The data on this device' : 'The file'} had no list of ${
      warning.collection}; it reads as empty.`;
    default: return `${warning.collection ? `${what()}: ` : ''}${warning.message ?? `warning "${warning.type}"`}`;
  }
}

// A paycheck that does not come to zero, with the deposits it lost, or a deposit whose paycheck is gone.
function paycheckLine(one, names, copies) {
  if (one.entryId !== undefined) return `${entryText(one.entryId, names, ...copies)}: its paycheck was deleted.`;
  const data = copies.find(copy => copy?.paychecks?.some(p => p.id === one.paycheckId));
  const paycheck = data?.paychecks.find(p => p.id === one.paycheckId);
  const what = paycheck ? recordText('paychecks', paycheck, names) : 'A paycheck';
  const off = one.cents === null ? 'cannot be added up'
    : one.cents > 0 ? `is short by ${money(one.cents)}: not all of the gross is accounted for`
      : `is over by ${money(-one.cents)}: more is listed than the gross`;
  const lost = paycheck ? paycheckFigures(data, paycheck).missing : [];
  return `${what} ${off}.${lost.length ? ` Deleted: ${lost.map(r => `${names.account(r.accountId)} ${
    money(r.amountCents)}, deleted`).join('; ')}.` : ''}`;
}

// Problems that would be new: doubled money, a bank transaction twice, a closed account with money, a paycheck off.
export function problemLines(problems, names, ...copies) {
  const { doubleCounted, duplicateBankIds, closedWithBalance, overCovered = [], paychecks = [] } = problems;
  return [
    ...paychecks.map(one => paycheckLine(one, names, copies)),
    ...overCovered.map(one => `The budget for ${names.category(one.categoryId)} in ${one.month} would be ${
      money(-one.cents)} below zero: more was taken to cover other categories than it had.`),
    ...doubleCounted.map(({ oldId, newId }) => `The same money may be counted twice: ${
      entryText(oldId, names, ...copies)}; and ${entryText(newId, names, ...copies)}.`),
    ...duplicateBankIds.map(one => `One bank transaction would be on more than one record: ${
      one.ids.map(id => entryText(id, names, ...copies)).join('; ')}.`),
    ...closedWithBalance.map(one => `${names.account(one.accountId)} is closed but would have a balance of ${
      one.sats === undefined ? money(one.balanceCents) : formatSats(one.sats)}.`),
  ];
}

const reimportLines = (list, names) => list.flatMap(one => [
  recordText('entries', one.record, names),
  ...droppedLines(one.dropped ?? [], names.data).map(line => `Not carried over: ${line}`),
]);

// A dropped amount may be inside a repeating entry's template.
const amountField = field => field.replace(/^template\./, '');
// Splits come as [categoryId, cents] pairs; the rest are cents.
const amountText = (field, value, names) => (amountField(field) === 'splits'
  ? (value ?? []).map(([category, cents]) => `${category ? names.category(category) : 'no category'} ${money(cents)}`).join(', ')
    || 'none'
  : valueText(amountField(field), value ?? (field === 'lines' ? [] : value), names));

// `from` is the copy that had the entry reconciled: 'base' is this device's, 'incoming' the file's.
function markWeakenedLines(list, review, names) {
  const file = review.source === 'restore' ? 'the backup' : 'the file';
  return list.map(one => {
    const record = [review.data, review.base, review.incoming].map(data => byId(data, 'entries', one.id)).find(Boolean);
    const side = one.group === 'status' ? '' : ` in ${names.account(record?.[`${one.group}AccountId`])}`;
    const [was, kept] = one.from === 'base' ? ['on this device', `in ${file}`] : [`in ${file}`, 'on this device'];
    return `${entryText(one.id, names, review.data, review.base, review.incoming)} was reconciled${side} ${was}, but a `
      + `later mark ${kept} is kept, so it reads ${one.reads}. Reconcile it again if that is wrong.`;
  });
}

function amountLines(list, review, names) {
  const what = one => found(one.collection, one.id, names, review.data, review.base, review.incoming);
  return list.flatMap(one => (one.summary
    ? [`${count(one.count, 'record has', 'records have')} different amounts, and only one of each is kept. With no `
      + 'earlier copy to compare, some may be corrections that are lost:', ...one.records.map(what)]
    : [`${what(one)}: ${fieldName(amountField(one.field))} ${amountText(one.field, one.dropped, names)} is not kept; ${
      amountText(one.field, one.kept, names)} is.`]));
}

// [{title, lines}], only those with something in them. The file is the "incoming" copy.
function fileSummary(data) {
  const live = liveIds(data, manifest);
  const records = key => data[key].filter(row => live.get(key).has(row.id));
  const entries = records('entries');
  const dates = entries.map(row => row.date).sort();
  const names = lookup(data);
  return {
    title: 'Accounts',
    lines: records('accounts').map(row => recordText('accounts', row, names)),
    summary: [
      count(entries.length, 'entry', 'entries'),
      count(records('categories').length, 'category', 'categories'),
      count(entries.filter(row => row.type === 'transfer').length, 'transfer'),
      dates.length ? dates[0] + ' to ' + dates.at(-1) : 'No entry dates',
    ],
  };
}

const isPair = record => record?.convertedTo !== undefined;
export const pairNote = 'The two bank rows are now one transfer. Nothing is lost.';

function pairText(row, names) {
  const target = names.entry(row.convertedTo);
  return target?.type === 'transfer' ? recordText('entries', target, names)
    : 'Transfer unavailable. Original row: ' + recordText('entries', row, names);
}

function pairSection(rows, names) {
  const pairs = new Map();
  for (const row of rows) {
    if (isPair(row)) pairs.set(row.convertedTo, pairText(row, names));
  }
  return ['Paired into transfers', [...pairs.values()], pairNote];
}

function sectionWords([title, lines, note]) {
  return note ? { title, lines, note } : { title, lines };
}

export function reviewSections(review) {
  const restoring = review.source === 'restore';
  // A restore's "incoming" is not the backup, which names what only it has.
  const names = lookup(...[review.backup, review.incoming, review.base, review.data].filter(Boolean));
  const copies = [review.data, review.base, review.incoming, review.backup];
  const { checks } = review;
  const listed = (items, record) => items.map(item => itemText(item, record(item), names));
  const lacks = checks.fileLacks ?? [];
  const lostPairs = lacks.filter(one => one.deleted && isPair(byId(review.base, one.collection, one.id)));
  const what = one => found(one.collection, one.id, names, ...copies);
  const adopting = review.kind === 'adopt';
  const comparison = adopting ? [] : [
    pairSection([...review.added.filter(one => one.live === false), ...review.removed].map(one => one.after)
      .concat(lostPairs.map(one => byId(review.base, one.collection, one.id))), names),
    ['Deletions the file has lost',
      lacks.filter(one => one.deleted && !lostPairs.includes(one)).map(one => `${what(one)}${one.missing ? ': not in the file at all' : ''}`)],
    [review.source === 'quick-save' ? 'Missing from the file, put back by saving'
      : 'Missing from the file; saving to it puts them back',
    lacks.filter(one => !one.deleted).map(one => `${what(one)}${one.missing ? '' : ': the file has an older version'}`)],
    // A record added here may have been deleted on the other side; it is listed apart, and never as a deletion.
    [restoring ? 'Added from the backup' : 'In the file and not on this device', listed(review.added.filter(one => one.live !== false), one => one.after)],
    ['In the file, already deleted', listed(review.added.filter(one => one.live === false && !isPair(one.after)), one => one.after)],
    [restoring ? 'Changed to the backup’s values' : 'Changed by the file', review.changed.map(one => (one.id === null && one.collection !== 'settings'
      ? `Other data: ${one.collection}`
      : `${recordText(one.collection, one.after, names)}: ${changes(one.before, one.after, names) || 'marks or bookkeeping only'}`))],
    ['Removed here, because the file has it deleted', listed(review.removed.filter(one => !isPair(one.after)), one => one.before)],
    ['Brought back', listed(review.restored, one => one.after)],
    ['Older values in the file, not taken', review.skipped.map(one => {
      const record = byId(review.data, one.collection, one.id);
      const title = one.id === null && one.collection !== 'settings'
        ? `Other data: ${one.collection}` : recordText(one.collection, record, names);
      return `${title}: ${changes(one.incoming, one.kept, names)}`;
    })],
  ];
  const sections = comparison;
  sections.push(
    ['Money to check', problemLines(checks, names, ...copies)],
    ['May be counted twice: a transfer side added by hand (see Match transfers)', (checks.possibleDoubles ?? [])
      .map(one => `${entryText(one.transferId, names, ...copies)}; and ${entryText(one.entryId ?? one.otherId, names, ...copies)}.`)],
    ['No longer counted: two devices marked a transfer differently (unmark it in Match transfers)', (checks.stranded ?? [])
      .map(one => `${entryText(one.entryId, names, ...copies)}.`)],
    ['Dated before the account opened', (checks.beforeOpening ?? []).map(one => entryText(one.id, names, ...copies))],
    ['Used by what you ticked, also in the backup, and not ticked',
      (review.bringAlong ?? []).map(one => found(one.collection, one.id, names, review.backup))],
    ['Amounts that are not kept', amountLines(checks.droppedAmounts, review, names)],
    ['Reconciled marks that are not kept', markWeakenedLines(checks.weakenedMarks ?? [], review, names)],
    ['Converted records that neither copy keeps', checks.lostConversions.map(one => one.ids
      .map(id => entryText(id, names, review.base, review.incoming)).join('; '))],
    ['Will be added again, because the bank sent it after it was deleted', reimportLines(checks.reimports, names)],
    ['Bank transactions left in history, so not added again', [...checks.deletedBankIds, ...checks.notReAdded]
      .map(one => one.ids.map(id => entryText(id, names, ...copies)).join('; '))],
    // The kit warns once for each time field; said once.
    ['Warnings', [...new Set([
      ...checks.missingReferences.map(one => `${found(one.collection, one.id, names, ...copies)}: points at an account or `
        + 'category that is not there.'),
      ...review.warnings.filter(w => w.type !== 'missingReference' && !notRecordedThen(w)).map(w => warningText(w, review, names)),
    ])]],
  );
  const result = sections.filter(([, lines]) => lines.length).map(sectionWords);
  if (adopting) result.unshift(fileSummary(review.data));
  return result;
}

export function reviewIntro(review) {
  const lines = [];
  if (review.source === 'restore') {
    lines.push('Restoring puts the ticked records back as the backup has them. Nothing else is removed, and no file is changed.');
  } else if (review.kind === 'adopt') lines.push('This device has no register yet. Opening puts what is in this file on it.');
  else if (review.source === 'quick-save') {
    lines.push(`Check this before ${review.name} is written. Saving merges the file into your data, then writes both to it.`);
  } else if (review.source === 'drive-version') {
    lines.push(`Saving went over ${review.name}, which someone else had saved. It is kept in Google Drive. Merge it in `
      + 'here, then save again. Until then neither Quick Save nor Save as to Drive writes to Google Drive.');
  } else lines.push('Opening merges the file into the data on this device.');
  if (review.isCopy && review.source !== 'restore') lines.push('This is a saved copy. Quick Save will not write to it.');
  const lost = review.checks.fileLacks?.filter(one => one.deleted && !isPair(byId(review.base, one.collection, one.id))).length ?? 0;
  const lacks = review.checks.fileLacks?.filter(one => !one.deleted).length ?? 0;
  if (lost) {
    lines.push(`The file has lost ${count(lost, 'deletion')} it had before (listed below). What was deleted stays deleted ${
      review.source === 'quick-save' ? 'here; saving deletes it in the file again.'
        : 'on this device; saving to the file deletes it there again.'}`);
  }
  if (lacks) {
    const them = lacks === 1 ? 'it' : 'them';
    lines.push(`The file is missing ${count(lacks, 'record')} it had before, or holds an older version (listed below). ${
      review.source === 'quick-save' ? `Saving puts ${them} back.` : `They stay on this device; saving to the file puts ${them} back.`}`);
  }
  const quiet = !['added', 'changed', 'removed', 'restored', 'conflicts'].some(key => review[key].length)
    && !review.checks.reimports.length;
  if (quiet && !lacks && !lost && review.kind !== 'adopt') {
    lines.push(review.source === 'quick-save'
      ? 'The file has changed since it was last read or written, but nothing on this device changes.'
      : 'Nothing on this device changes.');
  }
  return lines;
}

export const invalidText = errors => errors.map(one => `${one.collection} ${one.id ?? ''}: ${one.message}`);

// ---------------------------------------------------------------- what a save or an open reports

// Lines for a finished result; none when there is nothing to tell. `data` is the data after it.
export function doneLines(result, data) {
  const lines = [];
  const names = lookup(data);
  if (result.restoredFrom) {
    lines.push(result.written ? `Restored from ${result.restoredFrom}.` : 'Nothing needed changing.');
  }
  if (result.replacedWith) {
    lines.push(`All data was replaced with ${result.replacedWith}. Quick Save has no file now: use Save as, or Open a file.`);
  }
  if (result.copied) lines.push(`Saved a copy to Google Drive: ${result.name}. It changes nothing about saving.`);
  if (result.merged) {
    lines.push('Merged. Now save: Quick Save, or Save as to Drive again if that is what you were doing.');
  }
  if (result.checked) {
    lines.push(result.kept
      ? 'Nothing more to merge for now. The written-over save stays listed until Undo can no longer take it out, or a '
        + 'save to Google Drive is checked.'
      : 'Nothing from a written-over save is missing here.');
  }
  if (result.secondFile) lines.push('An earlier try had also made a file in Google Drive. It holds older data.');
  if (result.unchecked) {
    lines.push('Saved. It could not be checked whether someone else’s save was written over; the next Quick Save looks '
      + 'again.');
  }
  if (result.reimported?.length) {
    lines.push(`Added again from the bank: ${reimportLines(result.reimported, names).join('; ')}.`);
  }
  if (result.notices) lines.push(...problemLines(result.notices, names, data).map(line => line.replace(' would ', ' may ')));
  return lines;
}

// Nothing when the line under the header says it all: a first file.
export function saveAsLines(result) {
  if (!result.reusedKnown && !result.oldName) return [];
  const lines = [`Quick Save now writes to ${result.target.name}.`];
  if (result.reusedKnown) lines.push(`${result.target.name} was saved to before, and has been replaced.`);
  if (result.oldName) lines.push(`${result.oldName} is left as it is. Other devices still use it until you open the new file there.`);
  return lines;
}

// A refusal, naming both registers where the file is another one.
export function refusalLines(result) {
  if (result.code !== 'different-file' || !result.other) return [result.message];
  const one = (label, side) => `${label}${side.name ? `, ${side.name}` : ''}: ${
    side.accounts.length ? `accounts ${side.accounts.join(', ')}` : 'no accounts'} (register ${side.fileId}).`;
  return [result.message, one('On this device', result.current), one('In the file', result.other)];
}

// ---------------------------------------------------------------- unsaved changes and Undo

const KINDS = {
  added: 'Added', changed: 'Changed', deleted: 'Deleted', linked: 'Linked', file: 'In the saved file', other: 'Changed',
};

// A deleted record is named as it was saved: that is what an Undo brings back.
const lineRecord = ({ data, saved }, line) => itemText(
  line, (line.kind === 'deleted' ? line.was : line.now) ?? line.now ?? line.was, lookup(saved, data),
);

const pairing = line => line.goneThere ? line.was : line.kind === 'deleted' ? line.now : null;

export const lineTitle = (listed, line) => isPair(pairing(line))
  ? `${line.goneThere ? 'Paired in the saved file' : 'Paired into transfers'}: ${pairText(pairing(line), lookup(listed.saved, listed.data))}`
  : `${line.goneThere ? 'Deleted in the saved file' : KINDS[line.kind]}: ${
  lineRecord(listed, line)}`;

export function lineDetail({ data, saved, pickers }, line) {
  const { kind, now, was } = line;
  if (isPair(pairing(line))) return pairNote;
  if (line.goneThere) {
    return pickers ? 'It is still here. The next Quick Save will offer the deletion.'
      : 'It is still here. Opening the file again will offer the deletion.';
  }
  if (kind === 'file') return now ? 'The saved file has a newer version than this device.' : 'It is not on this device.';
  if (kind === 'linked' || onlyLink(line)) {
    const names = lookup(saved, data);
    return now.paycheckId === undefined ? `It was taken off ${names.paycheck(was.paycheckId)}.`
      : `It was linked to ${names.paycheck(now.paycheckId)}.`;
  }
  if (kind !== 'changed') return '';
  return changes(was ?? {}, now, lookup(saved, data)) || 'Marks or bookkeeping only.';
}

// Whether the Undo of `line` makes a time of a repeating item wait again. Told by what it would leave: an accept, a
// conversion or an answer taken back may still be stood for by what was saved.
function dueAgain(data, saved, line) {
  const result = undoLine(data, saved, line);
  if (!result.ok) return false;
  const left = handledIds(result.data);
  const rules = liveRules(result.data).filter(rule => rule.active === true);
  return [...handledIds(data)].some(id => !left.has(id) && rules.some(rule => id.startsWith(`rec:${rule.id}:`)));
}

// Of an Undo that touches a paycheck: the entries whose link alone moves, and what each paycheck is then off by.
function paidLines({ lines, data, saved }, line, names) {
  const result = undoLine(data, saved, line);
  if (!result.ok) return [];
  const members = line.together.map(key => lines.find(one => one.key === key));
  const out = [];
  const touched = new Set(members.filter(one => one.collection === 'paychecks').map(one => one.id));
  const after = new Map(result.data.entries.map(r => [r.id, r]));
  for (const record of data.entries) {
    const next = after.get(record.id);
    if (!next || next.paycheckId === record.paycheckId) continue;
    for (const id of [record.paycheckId, next.paycheckId]) if (id !== undefined) touched.add(id);
    // Said by its own line where it goes as a whole.
    if (members.some(one => one.id === record.id)) continue;
    const what = recordText('entries', record, names);
    out.push(next.paycheckId === undefined ? `${what} stays, and is taken off ${names.paycheck(record.paycheckId)}.`
      : `${what} goes back on ${names.paycheck(next.paycheckId)}.`);
  }
  for (const { collection, now, was } of members) {
    if (collection === 'entries') for (const one of [now, was]) if (one?.paycheckId) touched.add(one.paycheckId);
  }
  const live = liveIds(result.data, manifest).get('paychecks');
  for (const id of touched) {
    if (!live.has(id)) continue;
    const cents = paycheckFigures(result.data, result.data.paychecks.find(p => p.id === id)).unallocatedCents;
    if (cents === 0) continue;
    out.push(`${names.paycheck(id).replace(/^t/, 'T')} will then be ${cents > 0 ? 'short' : 'over'} by ${
      money(cents === null ? null : Math.abs(cents))}.`);
  }
  return out;
}

// What undoing `line` does, with the lines that go with it.
export function undoQuestion(listed, line) {
  const { lines, data, saved } = listed;
  const names = lookup(saved, data);
  const members = line.together.map(key => lines.find(one => one.key === key));
  if (line.kind === 'linked') {
    return [`Take ${lineRecord(listed, line)} off ${names.paycheck(line.now.paycheckId)}. The entry stays.`,
      ...paidLines(listed, line, names)];
  }
  // Hundreds of entries may have been turned round at once: they are counted, not listed.
  const turned = members.filter(one => flipsOf(one).length && !(one.now.imports ?? []).some(n => n.made
    && !(one.was?.imports ?? []).some(had => had.id === n.id)));
  const out = members.filter(one => !turned.includes(one)).map(one => {
    const what = lineRecord(listed, one);
    if (one.kind === 'added') {
      return `Take out: ${what}. It was added since your last save.`;
    }
    if (one.kind === 'deleted') {
      // The link a conversion leaves is not an edit of the user's.
      const lost = changes(one.now, { ...one.was, convertedTo: one.now.convertedTo }, names);
      return `Bring back: ${what}.${lost
        ? ` It was edited after your last save, before it was ${isPair(one.now) ? 'paired' : 'deleted'}, and that edit is not kept: ${lost}.` : ''}`;
    }
    return `Put back the saved values of ${what}: ${changes(one.now, one.was ?? {}, names) || 'marks or bookkeeping only'}.`;
  });
  if (turned.length) {
    out.unshift(`${count(turned.length, 'entry goes', 'entries go')} back to the money in and money out ${
      turned.length === 1 ? 'it' : 'they'} had. Categories and other changes made to them since stay.`);
    if (members.some(one => one.kind === 'added' && one.now?.type === 'transfer')) {
      out.push('To take back a transfer alone, press Unmark on Match transfers instead.');
    }
  }
  if (dueAgain(data, saved, line)) out.push('The repeating item will be due again.');
  out.push(...paidLines(listed, line, names));
  // An opening balance that an import moved goes back with its rows.
  const tried = undoLine(data, saved, line);
  for (const account of tried.ok ? data.accounts : []) {
    const left = tried.data.accounts.find(a => a.id === account.id);
    if (!left || members.some(one => one.collection === 'accounts' && one.id === account.id)
      || (left.openingBalanceCents === account.openingBalanceCents && left.openingDate === account.openingDate
        && left.openingSats === account.openingSats)) continue;
    const opening = one => (one.type === 'bitcoin' ? formatSats(one.openingSats ?? 0)
      : balanceText(one.type, one.openingBalanceCents));
    out.push(`The opening balance of “${account.name}” goes back from ${opening(account)} on ${
      account.openingDate} to ${opening(left)} on ${left.openingDate}.`);
  }
  if (isNewStatement(line)) {
    out.push('The entries it reconciled go back to ticked. Nothing else about them changes.');
  }
  const paired = members.some(one => one.kind === 'added' && one.now?.pairedFrom !== undefined);
  if (paired) out.push('The two entries each of these transfers was made from come back.');
  const oneSided = !paired && members.find(one => one.kind === 'added' && one.collection === 'entries' && oneSidedMark(one.now));
  if (oneSided) {
    out.push(`The entry the transfer was made from comes back, and the side added to “${
      names.account(oneSided.now[`${oneSidedMark(oneSided.now)}AccountId`])}” is taken out.`);
  }
  if (members.some(one => one.kind === 'changed' && one.collection === 'entries' && one.now.pairedFrom !== undefined
    && one.was.pairedFrom === undefined)) out.push('The entry that was joined to it comes back.');
  if (members.length > 1) {
    out.unshift(turned.length ? 'Money in and out were turned round on all of these in one step, so they are undone together.'
      : members.some(one => one.collection === 'categories' && one.kind === 'deleted')
      ? 'Deleting a category changed all of these, so they are undone together.'
      : members.some(one => one.collection === 'paychecks')
      ? 'A paycheck and the deposits it added are undone together.'
      : members.some(one => one.collection === 'recurringRules')
      ? 'The account and its repeating transfer were added together, so they are undone together.'
      : members.some(one => one.collection === 'accounts') ? 'The account and the import that made it are undone together.'
      : paired ? 'These were marked in one step, so they are undone together.' : line.collection.startsWith('budget') ? 'Budget was moved between these, so they are undone together.'
      : 'These belong to one conversion, so they are undone together.');
  }
  // Converted from a record that was itself added since the save: nothing will stand in its place.
  const there = new Set(members.map(one => one.id));
  const alone = !members.some(one => one.kind === 'deleted') && members.some(one => one.kind === 'added' && one.now.convertedFrom !== undefined
    && one.now.pairedFrom === undefined && !oneSidedMark(one.now)
    && !there.has(one.now.convertedFrom) && !saved?.entries?.some(e => e.id === one.now.convertedFrom));
  if (alone) {
    out.push('What it was converted from was added since your last save too, so neither record will be left.');
  }
  return out;
}

export const undoFileLines = (label, clears = false) => [`${label}?`, label === 'Undo the last change'
  ? 'This restores the register on this device to just before your last change. No file is changed.'
  : clears
  ? 'This device goes back to having no register. Everything this app keeps in this browser for it goes, anything '
    + 'half typed included, in this tab or another. No file is changed.'
  : 'The data on this device goes back to how it was just before. What that brought in is taken out of the register '
    + 'here again. No file is changed.'];

export function undoneLines(result) {
  if (result.kind === 'adopt') return ['Undone: what opening brought in is gone again. No file was changed.'];
  if (result.kind === 'replace') {
    return ['Undone: the data from before is back, and so is where Quick Save writes. No file was changed.'];
  }
  if (result.kind !== 'merge') return ['Undone.'];
  if (result.version) {
    return ['Undone. A written-over save is still waiting: Merge written-over save, or the next Quick Save to Google '
      + 'Drive, looks at it again.'];
  }
  return [result.pickers
    ? 'Undone. The file still holds what was merged, so the next Quick Save to it will offer the same changes.'
    : 'Undone. The file still holds what was merged, so opening it again will offer the same changes.'];
}

// ---------------------------------------------------------------- leaving a register

const LEAVING = {
  new: 'An empty register takes the place of the one in this browser.',
  another: 'A register from another file takes the place of the one in this browser. Nothing is merged, and nothing '
    + 'changes until you have chosen the file and agreed.',
  remove: 'Everything this app keeps in this browser is removed: the register, the copy kept for undo, and where Quick '
    + 'Save writes. No file is touched.',
};

// Said before another register takes this one's place.
const FOR_GOOD = 'The register now in this browser is permanently removed from it. This cannot be undone.';

// What would be lost, and whether a file holds it, as far as the app has seen.
function lossLines({ state, colour, unsaved, target }) {
  if (state !== 'ready') {
    return ['The stored data cannot be read, so the app cannot tell what it holds or whether a file has it. A copy is '
      + 'the stored text as it is.', 'A downloaded copy of that raw text is the only copy that will be left.'];
  }
  const one = unsaved === 1;
  let line;
  if (colour === 'blue') {
    line = target ? `When it was last read or written, ${target.name} held all of this register.`
      : 'A file you opened, or a download you confirmed, holds all of this register.';
  } else if (!unsaved) {
    line = target ? `${target.name} may not hold all of this register. What it lacks would be lost.`
      : 'As far as the app knows, no file holds this register.';
  } else {
    const changes = count(unsaved, 'unsaved change');
    line = target ? `${changes} ${one ? 'is' : 'are'} not in ${target.name}, and would be lost.`
      : `${changes}: as far as the app knows, no file holds ${one ? 'it, and it' : 'them, and they'} would be lost.`;
  }
  return [line, 'Anything half typed or not added, in this tab or another, is discarded.'];
}

export const leaveLines = (plan, kind) => [LEAVING[kind], ...(kind === 'remove' ? [] : [FOR_GOOD]), ...lossLines(plan),
  ...heldLines(plan, plan.state === 'ready')];

// Saves in Drive that were written over, or may have been, which this device is about to forget. `merge` says that
// the button to merge them is there.
function heldLines({ waiting, unchecked }, merge) {
  const lines = [];
  if (waiting?.length) {
    const which = waiting.map(one => `"${one.name}" saved ${new Date(one.date).toLocaleString()}`).join('; ');
    lines.push(`Written over in Google Drive and not yet merged: ${which}. This device will forget ${
      waiting.length === 1 ? 'it' : 'them'}. Google Drive keeps ${waiting.length === 1 ? 'it' : 'them'} under the file’s `
      + `Manage versions.${merge ? ' To merge first, cancel and choose Merge written-over save.' : ''}`);
  }
  if (unchecked) {
    lines.push('A save to Google Drive has not been checked for having gone over someone else’s. This device will '
      + 'forget to check. If it did, that save is under the file’s Manage versions.');
  }
  return lines;
}

// Before a file takes the place of the data: what it holds, anything wrong in it, and what goes.
export function anotherLines(another, plan, changed) {
  const { name, accounts, entries, checks, incoming } = another;
  const names = lookup(incoming);
  let after = 'Quick Save downloads a copy of your data.';
  if (another.isCopy) after = 'It is a saved copy, so Quick Save will not write to it.';
  else if (another.becomesTarget) after = `Quick Save will write to ${name}.`;
  return [
    changed && 'The file changed while you were looking. Check it again.',
    `${name} holds ${accounts.length ? `accounts ${accounts.join(', ')}` : 'no accounts'}, and ${
      count(entries, 'entry', 'entries')}.`,
    after,
    ...another.warnings.filter(w => w.type === 'missingCollection' && !notRecordedThen(w))
      .map(w => `The file had no list of ${w.collection}; it reads as empty.`),
    ...problemLines(checks, names, incoming).map(line => line.replace(' would be ', ' may be ')),
    checks.missingReferences.length && `${count(checks.missingReferences.length, 'record points', 'records point')} at `
      + 'an account or category that is not in the file.',
    checks.reimports.length && `Will be added again, because the bank sent it after it was deleted: ${
      reimportLines(checks.reimports, names).join('; ')}.`,
    FOR_GOOD,
    ...lossLines(plan),
    ...heldLines(plan, true),
  ].filter(Boolean);
}

// After leaving: nothing to say where the screen shows it all.
export function leftLines(result) {
  const lines = [];
  if (!result.ok) lines.push(result.message);
  else if (result.action === 'undo') lines.push('Undone: this device has no register again. No file was changed.');
  else if (result.action === 'remove') lines.push('Everything this app kept in this browser was removed. No file was touched.');
  if (result.cleared === false) lines.push('Some of what the browser kept for this app could not be cleared.');
  return lines;
}

// ---------------------------------------------------------------- Restore from a backup

export const RESTORE_GROUPS = [
  ['paired', 'Paired into transfers'], ['deleted', 'Deleted on this device'], ['missing', 'Not on this device'], ['changed', 'Different on this device'],
  ['gone', 'Deleted in the backup: it stays here, and cannot be restored'],
];

export function restoreIntro({ rows, quiet, onlyHere, otherData }) {
  return [
    'Tick what to bring back. Restoring never deletes, and what you do not tick stays as it is.',
    onlyHere && `${count(onlyHere, 'record')} on this device ${onlyHere === 1 ? 'is' : 'are'} not in the backup, and ${
      onlyHere === 1 ? 'stays' : 'stay'}.`,
    quiet && `${count(quiet, 'more record differs', 'more records differ')} with nothing to bring back: only in change `
      + 'times or bookkeeping, or inactive in the backup or on both.',
    otherData.length && `Other data in the backup differs and is not restored: ${otherData.join(', ')}.`,
    !rows.length && 'Nothing in this backup differs from what is here.',
  ].filter(Boolean);
}

export function restoreRowText({ data, backup }, row) {
  const names = lookup(backup, data);
  if (row.kind === 'paired') return pairText(row.selectable ? row.current : row.backup, names);
  if (row.kind === 'gone') return recordText(row.collection, row.current, names);
  if (row.kind !== 'changed') return recordText(row.collection, row.backup, names);
  return `${recordText(row.collection, row.current, names)}: ${
    changes(row.current, row.backup, names) || 'marks or bookkeeping only'}`;
}

// ---------------------------------------------------------------- Replace all data

export function replaceIntro(replace) {
  const lines = [`Everything on this device is replaced with what ${replace.name} holds. Nothing is merged.`];
  if (replace.unreadable) {
    lines.push('The stored data cannot be read, so the app cannot list what will be lost. Download it first: the raw '
      + 'text is the copy of it you will have.');
  }
  lines.push(...heldLines(replace, true));
  lines.push('Other copies of this register, on other devices or in files, still hold what is removed here and can '
    + 'bring it back when they are merged.');
  lines.push('Quick Save will have no file afterwards: the next save is Save as. No file is changed now.');
  if (replace.quiet) {
    lines.push(`${count(replace.quiet, 'record differs', 'records differ')} only in change times, bookkeeping or what `
      + 'a historical record held.');
  }
  lines.push('Undo in the File menu can put back the data, and where Quick Save writes, until the data is changed again.');
  return lines;
}

export function replaceSections(replace) {
  const { base, incoming, final, checks } = replace;
  const names = lookup(...[base, incoming, final].filter(Boolean));
  const listed = (items, side) => items.map(item => itemText(item, item[side], names));
  const changed = item => `${itemText(item, item.current, names)}: ${
    changes(item.current, item.incoming, names) || 'marks or bookkeeping only'}`;
  const ids = list => list.map(one => one.ids.map(id => entryText(id, names, final)).join('; '));
  return [
    pairSection([...replace.deleted, ...replace.addedDeleted].map(one => one.incoming)
      .concat(replace.forgotten.map(one => one.current)), names),
    ['Only on this device: will be lost', listed(replace.lost, 'current')],
    ['Deleted here: the deletion is forgotten', listed(replace.forgotten.filter(one => !isPair(one.current)), 'current')],
    ['Will be deleted', listed(replace.deleted.filter(one => !isPair(one.incoming)), 'current')],
    ['Deleted here, and comes back', listed(replace.returning, 'incoming')],
    ['Changed to the file’s values', replace.changed.map(changed)],
    ['Added from the file', listed(replace.added, 'incoming')],
    ['Added from the file, already deleted', listed(replace.addedDeleted.filter(one => !isPair(one.incoming)), 'incoming')],
    ['Other data that changes', replace.unknown.map(one => one.key)],
    ['Money to check', [
      ...problemLines(checks, names, final).map(line => line.replace(' would be ', ' may be ')),
      ...checks.missingReferences.map(one => `${found(one.collection, one.id, names, final)}: points at an account or `
        + 'category that is not there.'),
    ]],
    ['Will be added again, because the bank sent it after it was deleted', reimportLines(checks.reimports, names)],
    ['Bank transactions left in history, so not added again', ids([...checks.deletedBankIds, ...checks.notReAdded])],
    ['Warnings', replace.warnings.filter(w => w.type === 'missingCollection' && !notRecordedThen(w))
      .map(w => `The file had no list of ${w.collection}; it reads as empty.`)],
  ].filter(([, lines]) => lines.length).map(sectionWords);
}
