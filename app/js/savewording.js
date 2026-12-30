// Words for opening and saving: the line by Quick Save, the review of a merge, and what a save reports. No DOM.

import { categoryLabels } from './view.js';
import { FIELD_NAMES, TYPE_NAMES, droppedLines, money } from './wording.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- the header

export function targetLine(status) {
  if (!status.pickers) return 'Quick Save downloads a copy of your data.';
  return status.target ? `Quick Save writes to ${status.target.name}.` : 'Quick Save has no file yet.';
}

export function unsavedText(status) {
  if (status.writing) return 'Saving…';
  if (status.colour !== 'yellow') return '';
  return status.unsaved ? count(status.unsaved, 'unsaved change') : 'Not yet saved';
}

export const downloadLine = download => (download && !download.confirmed
  ? `Downloaded ${download.name}. Once you have the file, press Got it.` : '');

// ---------------------------------------------------------------- names

// Names from every copy at hand, deleted records too. Later copies win.
export function lookup(...copies) {
  const accounts = new Map();
  const categories = new Map();
  const entries = new Map();
  for (const data of copies) {
    for (const one of data?.accounts ?? []) accounts.set(one.id, one.name);
    for (const one of data?.entries ?? []) entries.set(one.id, one);
    for (const [id, label] of categoryLabels({ categories: data?.categories ?? [] })) categories.set(id, label);
    for (const one of data?.categories ?? []) if (!categories.has(one.id)) categories.set(one.id, one.name);
  }
  return {
    entry: id => entries.get(id),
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

export function recordText(collection, record, names) {
  if (!record) return 'a record that is not there';
  switch (collection) {
    case 'accounts': return `Account ${record.name}`;
    case 'categories': return `Category ${names.category(record.id)}`;
    case 'entries': {
      const what = record.type === 'transfer'
        ? `transfer ${names.account(record.fromAccountId)} to ${names.account(record.toAccountId)}`
        : `${record.payee || '(no payee)'} in ${names.account(record.accountId)}`;
      return `${record.date} ${what} ${money(record.amountCents)}`;
    }
    case 'annualBudgets': return `Yearly budget for ${budget(record.id, names)}: ${money(record.annualCents)}`;
    case 'budgetMonths': return `Budget for ${budget(record.id, names)}: ${money(record.budgetedCents)}`;
    case 'statementCheckpoints':
      return `Statement of ${names.account(record.accountId)} on ${record.statementDate}: ${money(record.endingBalanceCents)}`;
    case 'recurringRules': return `Repeating entry ${record.template?.payee ?? ''}`.trim();
    case 'importProfiles': return `Import settings for ${record.institution}`;
    case 'aliases': return `Payee name ${record.name}, the same as ${record.sameAs}`;
    case 'settings': return 'Settings';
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
  annualCents: 'yearly amount', budgetedCents: 'budgeted amount', remainderMonth: 'month of the remainder',
  closedReason: 'closing reason', convertedTo: 'converted to', convertedFrom: 'converted from',
  reimportedFrom: 'added again from', sameAs: 'same as', enteredBy: 'entered by',
};
// The app's own bookkeeping.
const HIDDEN = /(^|[a-z])UpdatedAt$|[sS]tatusBasis$|^(id|createdAt|updatedAt|deletedAt|notTaken|closedAt)$/;

function valueText(field, value, names) {
  if (value === undefined || value === null || value === '') return 'nothing';
  if (field === 'type') return TYPE_NAMES[value] ?? String(value);
  if (field === 'splits') {
    return value.length ? value.map(s => `${names.category(s.categoryId)} ${money(s.amountCents)}${
      s.memo ? ` (${s.memo})` : ''}`).join(', ') : 'none';
  }
  if (/Cents$/.test(field)) return money(value);
  if (/AccountId$|^accountId$/.test(field)) return names.account(value);
  if (/CategoryId$|^parentId$/.test(field)) return names.category(value);
  if (/^(aprBps|apyBps)$/.test(field)) return `${value / 100}%`;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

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
  switch (warning.type) {
    case 'deadConflict': return `${what()}: changed on both, but it is deleted, so there is nothing to choose.`;
    case 'referencedDeleted': return `${what()}: deleted, but something still uses it, so it is kept.`;
    case 'app': return `${what()}: ${warning.message}`;
    case 'markInvalidated': return `${what()}: a ${warning.stored} mark no longer holds; it now reads ${warning.reads}.`;
    case 'future': return `${what()}: it has a time in the future. Check the clock of the device that changed it.`;
    case 'missingCollection': return `${warning.copy === 'stored' ? 'The data on this device' : 'The file'} had no list of ${
      warning.collection}; it reads as empty.`;
    default: return `${warning.collection ? `${what()}: ` : ''}${warning.message ?? `warning "${warning.type}"`}`;
  }
}

// Problems that would be new: doubled money, a bank transaction twice, a closed account with money.
export function problemLines({ doubleCounted, duplicateBankIds, closedWithBalance }, names, ...copies) {
  return [
    ...doubleCounted.map(({ oldId, newId }) => `The same money may be counted twice: ${
      entryText(oldId, names, ...copies)}; and ${entryText(newId, names, ...copies)}.`),
    ...duplicateBankIds.map(one => `One bank transaction would be on more than one record: ${
      one.ids.map(id => entryText(id, names, ...copies)).join('; ')}.`),
    ...closedWithBalance.map(one => `${names.account(one.accountId)} is closed but would have a balance of ${
      money(one.balanceCents)}.`),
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
  : valueText(amountField(field), value, names));

function amountLines(list, review, names) {
  const what = one => found(one.collection, one.id, names, review.data, review.base, review.incoming);
  return list.flatMap(one => (one.summary
    ? [`${count(one.count, 'record has', 'records have')} different amounts, and only one of each is kept. With no `
      + 'earlier copy to compare, some may be corrections that are lost:', ...one.records.map(what)]
    : [`${what(one)}: ${fieldName(amountField(one.field))} ${amountText(one.field, one.dropped, names)} is not kept; ${
      amountText(one.field, one.kept, names)} is.`]));
}

// [{title, lines}], only those with something in them. The file is the "incoming" copy.
export function reviewSections(review) {
  const names = lookup(review.incoming, review.base, review.data);
  const copies = [review.data, review.base, review.incoming];
  const { checks } = review;
  const listed = (items, record) => items.map(item => itemText(item, record(item), names));
  const lacks = checks.fileLacks ?? [];
  const what = one => found(one.collection, one.id, names, ...copies);
  const sections = [
    ['Deletions the file has lost',
      lacks.filter(one => one.deleted).map(one => `${what(one)}${one.missing ? ': not in the file at all' : ''}`)],
    [review.source === 'quick-save' ? 'Missing from the file, put back by saving'
      : 'Missing from the file; saving to it puts them back',
    lacks.filter(one => !one.deleted).map(one => `${what(one)}${one.missing ? '' : ': the file has an older version'}`)],
    // A record added here may have been deleted on the other side; it is listed apart, and never as a deletion.
    ['In the file and not on this device', listed(review.added.filter(one => one.live !== false), one => one.after)],
    ['In the file, already deleted', listed(review.added.filter(one => one.live === false), one => one.after)],
    ['Changed by the file', review.changed.map(one => (one.id === null && one.collection !== 'settings'
      ? `Other data: ${one.collection}`
      : `${recordText(one.collection, one.after, names)}: ${changes(one.before, one.after, names) || 'marks or bookkeeping only'}`))],
    ['Removed here, because the file has it deleted', listed(review.removed, one => one.before)],
    ['Brought back', listed(review.restored, one => one.after)],
    ['Older values in the file, not taken', review.skipped.map(one => {
      const record = byId(review.data, one.collection, one.id);
      const title = one.id === null && one.collection !== 'settings'
        ? `Other data: ${one.collection}` : recordText(one.collection, record, names);
      return `${title}: ${changes(one.incoming, one.kept, names)}`;
    })],
    ['Money to check', problemLines(checks, names, ...copies)],
    ['Amounts that are not kept', amountLines(checks.droppedAmounts, review, names)],
    ['Converted records that neither copy keeps', checks.lostConversions.map(one => one.ids
      .map(id => entryText(id, names, review.base, review.incoming)).join('; '))],
    ['Will be added again, because the bank sent it after it was deleted', reimportLines(checks.reimports, names)],
    ['Bank transactions left on deleted records, so not added again', [...checks.deletedBankIds, ...checks.notReAdded]
      .map(one => one.ids.map(id => entryText(id, names, ...copies)).join('; '))],
    // The kit warns once for each time field; said once.
    ['Warnings', [...new Set([
      ...checks.missingReferences.map(one => `${found(one.collection, one.id, names, ...copies)}: points at an account or `
        + 'category that is not there.'),
      ...review.warnings.filter(w => w.type !== 'missingReference').map(w => warningText(w, review, names)),
    ])]],
  ];
  return sections.filter(([, lines]) => lines.length).map(([title, lines]) => ({ title, lines }));
}

export function reviewIntro(review) {
  const lines = [];
  if (review.kind === 'adopt') lines.push('This device has no register yet. Opening puts what is in this file on it.');
  else if (review.source === 'quick-save') {
    lines.push(`Check this before ${review.name} is written. Saving merges the file into your data, then writes both to it.`);
  } else lines.push('Opening merges the file into the data on this device.');
  if (review.isCopy) lines.push('This is a saved copy. Quick Save will not write to it.');
  const lost = review.checks.fileLacks?.filter(one => one.deleted).length ?? 0;
  const lacks = (review.checks.fileLacks?.length ?? 0) - lost;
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

// ---------------------------------------------------------------- leaving a register

const LEAVING = {
  new: 'An empty register takes the place of the one in this browser.',
  another: 'A register from another file takes the place of the one in this browser. Nothing is merged, and nothing '
    + 'changes until you have chosen the file and agreed.',
  remove: 'Everything this app keeps in this browser is removed: the register, the copy kept for undo, and where Quick '
    + 'Save writes. No file is touched.',
};

// What would be lost, and whether a file holds it, as far as the app has seen.
function lossLines({ state, colour, unsaved, target }) {
  if (state !== 'ready') {
    return ['The stored data cannot be read, so the app cannot tell what it holds or whether a file has it. A copy is '
      + 'the stored text as it is.'];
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

export const leaveLines = (plan, kind) => [LEAVING[kind], ...lossLines(plan)];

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
    ...another.warnings.filter(w => w.type === 'missingCollection')
      .map(w => `The file had no list of ${w.collection}; it reads as empty.`),
    ...problemLines(checks, names, incoming).map(line => line.replace(' would be ', ' may be ')),
    checks.missingReferences.length && `${count(checks.missingReferences.length, 'record points', 'records point')} at `
      + 'an account or category that is not in the file.',
    checks.reimports.length && `Will be added again, because the bank sent it after it was deleted: ${
      reimportLines(checks.reimports, names).join('; ')}.`,
    ...lossLines(plan),
  ].filter(Boolean);
}

// After leaving: nothing to say where the screen shows it all.
export function leftLines(result) {
  const lines = [];
  if (!result.ok) lines.push(result.message);
  else if (result.action === 'remove') lines.push('Everything this app kept in this browser was removed. No file was touched.');
  if (result.cleared === false) lines.push('Some of what the browser kept for this app could not be cleared.');
  return lines;
}
