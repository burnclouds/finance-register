// The commands that change a register. Each is (data, input, now) -> {ok: true, data, id?} or {ok: false, code,
// message}. It builds the next data and leaves what it was given alone. Write through `run`, which hands a command the
// data as stored at that moment.

import { deleteRecord, effectiveMark, liveIds, putRecord, setMark } from '../kit/merge.js';
import { canonical, fingerprint } from '../kit/records.js';
import {
  ACCOUNT_TYPES, canCloseAccount, closeAccount as closed, convertToEntry, convertToTransfer, makeAccount, makeCategory,
  makeEntry, makeTransfer, manifest, openingFromOwed, reopenAccount as reopened, accountBalanceCents,
} from './schema.js';
import { isReservedCategoryName, nameKey } from './view.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const done = (data, id, more) => ({ ok: true, data, id, ...more });
const spec = name => manifest.collections[name];

// ---------------------------------------------------------------- running a command

// {ok: true, written, data, id?, warnings} or the refusal. `warnings` are the store's (marks that no longer hold).
// Storage failures reject.
export async function run(store, command, input, now = new Date()) {
  let result;
  const saved = await store.change(data => {
    try {
      result = command(data, input, now);
    } catch (error) {
      result = refused('invalid', error.message);
    }
    return result.ok ? result.data : null;
  });
  if (!saved.ok) return saved;
  if (!result.ok) return result;
  return { ...result, written: saved.written, warnings: saved.warnings ?? [] };
}

// ---------------------------------------------------------------- shared

const blank = value => value === undefined || value === null || value === '';

// Only the named fields that were given. A blank optional one is `undefined`, never null.
const pick = (input, fields, optional = []) => Object.fromEntries(fields
  .filter(field => input[field] !== undefined || (optional.includes(field) && field in input))
  .map(field => [field, optional.includes(field) && blank(input[field]) ? undefined : input[field]]));

// The record, if it is there and live.
function liveRecord(data, collection, id, live = liveIds(data, manifest)) {
  return live.get(collection).has(id) ? data[collection].find(r => r.id === id) : undefined;
}

// A reference that this write would newly make to something missing or deleted. Referring to a deleted record would
// silently bring it back. What the old record already pointed at is left alone.
function badReference(data, collection, record, old, live = liveIds(data, manifest)) {
  for (const { from, to, ids } of manifest.references) {
    if (from !== collection) continue;
    const before = new Set(old ? ids(old) : []);
    for (const id of ids(record) ?? []) {
      if (blank(id) || before.has(id) || live.get(to).has(id)) continue;
      return refused(`missing-${to === 'accounts' ? 'account' : 'category'}`,
        `That ${to === 'accounts' ? 'account' : 'category'} is not there.`, { targetId: id });
    }
  }
  return null;
}

const invalid = (collection, record) => {
  const errors = spec(collection).validate(record);
  return errors.length ? refused('invalid', errors.join('; ')) : null;
};

const replaced = (data, collection, record) => ({
  ...data, [collection]: data[collection].map(r => (r.id === record.id ? record : r)),
});

function added(data, collection, record) {
  const problem = badReference(data, collection, record);
  return problem ?? done({ ...data, [collection]: [...data[collection], record] }, record.id);
}

// A factory throws on a record that is not valid.
function made(data, collection, factory) {
  let record;
  try {
    record = factory();
  } catch (error) {
    return refused('invalid', error.message);
  }
  return added(data, collection, record);
}

// The edit of one live record. Writes nothing new if `changes` is empty.
function edited(data, collection, old, changes, now, live) {
  if (!Object.keys(changes).length) return done(data, old.id);
  const record = putRecord(old, changes, spec(collection), now);
  return invalid(collection, record) ?? badReference(data, collection, record, old, live)
    ?? done(replaced(data, collection, record), old.id);
}

// A name another live record of the collection has, whatever its status; categories only under the same parent.
function takenName(data, collection, { name, parentId, id }) {
  const live = liveIds(data, manifest).get(collection);
  const other = data[collection].find(r => r.id !== id && live.has(r.id)
    && (r.parentId || '') === (parentId || '') && nameKey(r.name) === nameKey(name));
  if (!other) return null;
  return refused('duplicate-name', collection === 'accounts'
    ? `There is already an account called "${other.name.trim()}"${other.status === 'closed' ? ', which is closed' : ''}.`
    : `There is already a category called "${other.name.trim()}" there.`, { targetId: other.id });
}

// ---------------------------------------------------------------- accounts

const balanceChanged = balanceCents =>
  refused('balance-changed', 'The balance changed while you were choosing.', { balanceCents });

const OPTIONAL_ACCOUNT = ['creditLimitCents', 'aprBps', 'termMonths', 'statementCloseDay', 'dueDay', 'targetCents', 'apyBps'];
const ACCOUNT_FIELDS = ['name', 'type', 'openingBalanceCents', 'openingDate', ...OPTIONAL_ACCOUNT];
export const DEBT_TYPES = ['credit', 'loan'];

// `owedCents` ("amount owed", loan and credit) in place of `openingBalanceCents`.
function accountFields(input, type) {
  const fields = pick(input, ACCOUNT_FIELDS, OPTIONAL_ACCOUNT);
  if (input.owedCents === undefined) return { fields };
  if (!DEBT_TYPES.includes(type)) return { problem: refused('invalid', 'Only a loan or credit account has an amount owed.') };
  if (fields.openingBalanceCents !== undefined) {
    return { problem: refused('invalid', 'Give an opening balance or an amount owed, not both.') };
  }
  if (!Number.isSafeInteger(input.owedCents)) return { problem: refused('invalid', 'The amount owed must be whole cents.') };
  return { fields: { ...fields, openingBalanceCents: openingFromOwed(input.owedCents) } };
}

export function addAccount(data, input, now) {
  if (!ACCOUNT_TYPES.includes(input.type)) return refused('invalid', 'Choose an account type.');
  const { fields, problem } = accountFields(input, input.type);
  return problem ?? takenName(data, 'accounts', fields) ?? made(data, 'accounts', () => makeAccount(fields, now));
}

export function editAccount(data, input, now) {
  const old = liveRecord(data, 'accounts', input.id);
  if (!old) return refused('not-found', 'That account is not there.');
  const { fields, problem } = accountFields(input, input.type ?? old.type);
  if (problem) return problem;
  const changes = changed(old, fields);
  // Only a name that changes is checked, so that two left by a merge can still be edited.
  const taken = typeof changes.name === 'string' && nameKey(changes.name) !== nameKey(old.name)
    && takenName(data, 'accounts', { name: changes.name, id: old.id });
  return taken || edited(data, 'accounts', old, changes, now);
}

// A balance that is not zero is a warning: `override: true` closes the account anyway, with `balanceCents` the balance
// the user was shown, and `settle` first brings it to zero (see `settleAndClose`).
export function closeAccount(data, input, now) {
  if (input.settle !== undefined) return settleAndClose(data, input, now);
  const { id, closedDate, closedReason, override } = input;
  const can = canCloseAccount(data, id);
  // "Anyway" answers for one balance. If it is another now, even zero, the user is asked again.
  if (override === true && (can.ok || can.code === 'nonzero-balance') && input.balanceCents !== can.balanceCents) {
    return balanceChanged(can.balanceCents);
  }
  if (!can.ok && !(can.code === 'nonzero-balance' && override === true)) {
    const messages = {
      'not-found': 'That account is not there.',
      'already-closed': 'That account is already closed.',
      'nonzero-balance': 'The account still has a balance.',
      'balance-out-of-range': 'The balance of this account cannot be worked out exactly.',
    };
    return refused(can.code, messages[can.code], can.balanceCents === undefined ? {} : { balanceCents: can.balanceCents });
  }
  const record = closed(liveRecord(data, 'accounts', id), { closedDate, closedReason: closedReason || undefined }, now);
  return invalid('accounts', record) ?? done(replaced(data, 'accounts', record), id);
}

// Brings the balance to zero and closes, as one change. `settle` is 'transfer' (to or from `otherAccountId`) or
// 'adjust' (an entry). `balanceCents` is the balance the user was shown: nothing is moved if it is no longer that.
function settleAndClose(data, input, now) {
  const { id, closedDate, closedReason, settle, otherAccountId, balanceCents } = input;
  const plain = { id, closedDate, closedReason };
  const can = canCloseAccount(data, id);
  if (!can.ok && can.code !== 'nonzero-balance') return closeAccount(data, plain, now);
  if (balanceCents !== can.balanceCents) return balanceChanged(can.balanceCents);
  if (can.ok) return closeAccount(data, plain, now);
  let moved;
  if (settle === 'transfer') {
    const other = liveRecord(data, 'accounts', otherAccountId);
    if (!other || other.status === 'closed' || other.id === id) return refused('bad-account', 'Choose another open account.');
    // Money held goes out to the other account; a debt is paid from it. The same for every type.
    const out = balanceCents > 0;
    moved = addTransfer(data, {
      fromAccountId: out ? id : other.id, toAccountId: out ? other.id : id, amountCents: Math.abs(balanceCents),
      date: closedDate, memo: 'Closing balance',
    }, now);
    if (moved.ok && accountBalanceCents(moved.data, other.id) === null) {
      return refused('balance-out-of-range', 'The balance of the other account could not be held exactly.');
    }
  } else if (settle === 'adjust') {
    moved = addEntry(data, {
      accountId: id, date: closedDate, payee: 'Balance adjustment', memo: 'Closing balance',
      amountCents: 0 - balanceCents,
    }, now);
  } else {
    return refused('invalid', 'Choose how to bring the balance to zero.');
  }
  if (!moved.ok) return moved;
  // No override: closing checks that the balance did come to zero.
  const result = closeAccount(moved.data, plain, now);
  return result.ok ? { ...result, movedId: moved.id } : result;
}

export function reopenAccount(data, { id }, now) {
  const old = liveRecord(data, 'accounts', id);
  if (!old) return refused('not-found', 'That account is not there.');
  if (old.status !== 'closed') return refused('not-closed', 'That account is not closed.');
  return done(replaced(data, 'accounts', reopened(old, now)), id);
}

// ---------------------------------------------------------------- categories

// With `parentId` this is a subcategory, of its parent's kind.
export function addCategory(data, input, now) {
  if (isReservedCategoryName(input.name)) {
    return refused('reserved-name', '“Transfer” is kept for money moved between your accounts, so no category can have '
      + 'that name. To record a transfer, choose the other account as the payee.');
  }
  const fields = pick(input, ['name', 'kind', 'rollover']);
  if (!blank(input.parentId)) {
    const parent = liveRecord(data, 'categories', input.parentId);
    if (!parent) return refused('missing-category', 'That category is not there.', { targetId: input.parentId });
    if (fields.kind !== undefined && fields.kind !== parent.kind) {
      return refused('invalid', 'A subcategory is of the same kind as its parent.');
    }
    Object.assign(fields, { parentId: parent.id, kind: parent.kind });
  }
  return takenName(data, 'categories', fields) ?? made(data, 'categories', () => makeCategory(fields, now));
}

// ---------------------------------------------------------------- entries and transfers

// Split lists alike but for an empty memo, which is the same as none.
const plainSplits = splits => canonical((splits ?? []).map(split => (split.memo ? split : { ...split, memo: undefined })));
const EMPTY = { payee: '', memo: '', splits: [], chargeCents: 0, chargeCategoryId: '' };

// Of `fields`, those that really differ. A needless change would break a reconciled mark.
function changed(old, fields) {
  return Object.fromEntries(Object.entries(fields).filter(([key, value]) => {
    if (key === 'splits') return plainSplits(old.splits) !== plainSplits(value);
    const was = old[key] ?? EMPTY[key];
    const next = value ?? EMPTY[key];
    return was === undefined || next === undefined ? was !== next : canonical(was) !== canonical(next);
  }));
}

// `categoryId` is short for one split of the whole amount; '' is uncategorised.
const oneSplit = (categoryId, amountCents, memo = '') => (blank(categoryId) ? [] : [{ categoryId, amountCents, memo }]);

export function addEntry(data, input, now) {
  const fields = pick(input, ['accountId', 'date', 'payee', 'memo', 'amountCents', 'splits', 'enteredBy']);
  if (input.categoryId !== undefined) {
    if (fields.splits?.length) return refused('invalid', 'Give a category or splits, not both.');
    fields.splits = oneSplit(input.categoryId, fields.amountCents);
  }
  return made(data, 'entries', () => makeEntry(fields, now));
}

const TRANSFER_FIELDS = [
  'fromAccountId', 'toAccountId', 'amountCents', 'date', 'memo', 'enteredBy', 'chargeCents', 'chargeCategoryId',
];

// A charge is spending, so it needs a real category: not one called "Transfer", which an older file may hold.
function chargeProblem(data, categoryId) {
  const category = (data.categories ?? []).find(c => c.id === categoryId);
  return category && isReservedCategoryName(category.name)
    ? refused('bad-category', 'A transfer charge cannot be put in “Transfer”. Choose the category the charge is spent in.')
    : null;
}

export const addTransfer = (data, input, now) => chargeProblem(data, input.chargeCategoryId)
  ?? made(data, 'entries', () => makeTransfer(pick(input, TRANSFER_FIELDS), now));

const MARK_GROUPS = { entry: ['status'], transfer: ['from', 'to'] };
const reconciledSides = record => MARK_GROUPS[record.type]
  .filter(group => effectiveMark(record, spec('entries'), group) === 'reconciled');

// What a confirmation answers: this action, with this input, on this record as it was shown. If any of them differs,
// the question is asked again.
const token = (action, input, record) => fingerprint([action, { ...input, confirm: undefined }, record]);
const confirmed = (action, input, record) => input.confirm === token(action, input, record);
const ask = (action, input, record, message, more) => refused('needs-confirmation', message, {
  confirm: token(action, input, record), reconciled: reconciledSides(record), ...more,
});

// The live record of `type` ('entry', 'transfer' or either), or a refusal.
function target(data, id, type) {
  const old = liveRecord(data, 'entries', id);
  if (!old) return { problem: refused('not-found', 'That record is not there.') };
  if (type && old.type !== type) {
    return { problem: refused('wrong-type', `That record is not ${type === 'entry' ? 'an entry' : 'a transfer'}.`) };
  }
  return { old };
}

function confirmedEdit(data, old, fields, input, now) {
  const changes = changed(old, fields);
  // Worked out first, so that nobody confirms a change that is then refused.
  const result = edited(data, 'entries', old, changes, now);
  if (result.ok && Object.keys(changes).length && reconciledSides(old).length && !confirmed('edit', input, old)) {
    return ask('edit', input, old, 'This is reconciled. Confirm to change it.');
  }
  return result;
}

export function editEntry(data, input, now) {
  const { old, problem } = target(data, input.id, 'entry');
  if (problem) return problem;
  const fields = pick(input, ['accountId', 'date', 'payee', 'memo', 'amountCents', 'splits']);
  if (input.categoryId !== undefined) {
    if (input.splits !== undefined) return refused('invalid', 'Give a category or splits, not both.');
    const held = old.splits ?? [];
    if (held.length > 1) return refused('has-splits', 'This entry is split. Change the splits instead.');
    const amountCents = fields.amountCents ?? old.amountCents;
    const same = held[0]?.categoryId === input.categoryId && held[0]?.amountCents === amountCents;
    if (!same) {
      fields.splits = blank(input.categoryId) ? [] : [{ memo: '', ...held[0], categoryId: input.categoryId, amountCents }];
    }
  }
  return confirmedEdit(data, old, fields, input, now);
}

// Fields held by one side of a transfer alone.
const SIDE_FIELDS = ['Status', 'PostedDate', 'SortOrder', 'Fitid', 'TxId'];
const hasSideData = record => ['from', 'to'].some(side => SIDE_FIELDS.some(name => {
  const value = record[`${side}${name}`];
  return value !== undefined && value !== 'unreconciled';
}));

export function editTransfer(data, input, now) {
  const { old, problem } = target(data, input.id, 'transfer');
  if (problem) return problem;
  const fields = pick(input, TRANSFER_FIELDS.filter(f => f !== 'enteredBy'), ['chargeCategoryId']);
  const from = fields.fromAccountId ?? old.fromAccountId;
  const to = fields.toAccountId ?? old.toAccountId;
  // Marks and bank facts stay with "from" and "to", so turning a transfer round would give them to the wrong account.
  if ((from === old.toAccountId || to === old.fromAccountId) && hasSideData(old)) {
    return refused('cannot-reverse',
      'This transfer has marks or bank details for each account, so it cannot be turned round. Delete it and add it again.');
  }
  // One already stored is left as it is.
  const wrong = fields.chargeCategoryId !== old.chargeCategoryId && chargeProblem(data, fields.chargeCategoryId);
  return wrong || confirmedEdit(data, old, fields, input, now);
}

// An entry or a transfer.
export function deleteEntry(data, input, now) {
  const { old, problem } = target(data, input.id);
  if (problem) return problem;
  if (reconciledSides(old).length && !confirmed('delete', input, old)) {
    return ask('delete', input, old, 'This is reconciled. Confirm to delete it.');
  }
  return done(replaced(data, 'entries', deleteRecord(old, spec('entries'), now)), old.id);
}

// Sets the mark of a record in one account: 'unreconciled', 'cleared' or 'reconciled'.
export function setStatus(data, input, now) {
  const { old, problem } = target(data, input.id);
  if (problem) return problem;
  if (!['unreconciled', 'cleared', 'reconciled'].includes(input.value)) return refused('invalid', 'That is not a status.');
  const sides = old.type === 'transfer' ? ['from', 'to'] : [''];
  const side = sides.find(one => old[one ? `${one}AccountId` : 'accountId'] === input.accountId);
  if (side === undefined) return refused('bad-account', 'The record is not in that account.');
  const group = side || 'status';
  const reads = effectiveMark(old, spec('entries'), group);
  const stored = old[side ? `${side}Status` : 'status'] ?? 'unreconciled';
  if (reads === input.value && stored === input.value) return done(data, old.id);
  if (reads === 'reconciled' && !confirmed('status', input, old)) {
    return ask('status', input, old, 'This is reconciled. Confirm to change the mark.');
  }
  return done(replaced(data, 'entries', setMark(old, spec('entries'), group, input.value, now)), old.id);
}

// ---------------------------------------------------------------- conversion

// Always asks first, with `dropped`: what the new record will not hold. Run again with the `confirm` returned.
function converted(data, action, input, result) {
  if (!result.ok) return result;
  const old = data.entries.find(r => r.id === input.id);
  if (!confirmed(action, input, old)) {
    return ask(action, input, old, 'The record will be replaced, and its marks start over.', { dropped: result.dropped });
  }
  return done(result.data, result.id, { dropped: result.dropped });
}

export const toTransfer = (data, input, now) => chargeProblem(data, input.chargeCategoryId)
  ?? converted(data, 'toTransfer', input, convertToTransfer(data, input.id, {
    otherAccountId: input.otherAccountId,
    chargeCents: input.chargeCents ?? 0,
    chargeCategoryId: input.chargeCategoryId || undefined,
  }, now));

export function toEntry(data, input, now) {
  const { old, problem } = target(data, input.id, 'transfer');
  if (problem) return problem;
  let { splits } = input;
  if (input.categoryId !== undefined) {
    if (splits !== undefined) return refused('invalid', 'Give a category or splits, not both.');
    const amount = input.accountId === old.fromAccountId ? -old.amountCents : old.amountCents - (old.chargeCents ?? 0);
    splits = oneSplit(input.categoryId, amount);
  }
  return converted(data, 'toEntry', input, convertToEntry(data, input.id, {
    accountId: input.accountId, payee: input.payee ?? '', splits: splits ?? [],
  }, now));
}
