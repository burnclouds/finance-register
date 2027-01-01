// The commands that change a register. Each is (data, input, now) -> {ok: true, data, id?} or {ok: false, code,
// message}. It builds the next data and leaves what it was given alone. Write through `run`, which hands a command the
// data as stored at that moment.

import { MIXED, mixedKinds } from './budgettransfer.js';
import { deleteRecord, editRecord, effectiveMark, liveIds, putRecord, setMark } from '../kit/merge.js';
import { canonical, fingerprint } from '../kit/records.js';
import {
  ACCOUNT_TYPES, canCloseAccount, closeAccount as closed, convertToEntry, convertToTransfer, makeAccount, makeCategory,
  makeEntry, makeTransfer, manifest, openingFromOwed, reopenAccount as reopened, accountBalanceCents,
  annualBudgetId, budgetMonthId, isDate, makeAnnualBudget, makeBudgetCover, makeBudgetMonth, makeCheckpoint,
  INVESTMENT_TYPES, BUDGET_READINGS, balanceOnly, mayCountToward,
} from './schema.js';
import { paycheckFigures } from './paychecks.js';
import { formatCents } from './money.js';
import { entryEffects, fromCurrent, inSats } from './balance.js';
import { reconcileView, tickedShown } from './reconcile.js';
import { budgetOverrides, budgetView, coverSources, isMonth } from './budget.js';
import { categoryTwin, isReservedCategoryName, nameKey, pathKey, placeCategory } from './view.js';

export const refused = (code, message, more) => ({ ok: false, code, message, ...more });
export const done = (data, id, more) => ({ ok: true, data, id, ...more });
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
  }, { undo: {} });
  if (!saved.ok) return saved;
  if (!result.ok) return result;
  return { ...result, written: saved.written, warnings: saved.warnings ?? [] };
}

// ---------------------------------------------------------------- shared

export const blank = value => value === undefined || value === null || value === '';

// Only the named fields that were given. A blank optional one is `undefined`, never null.
const pick = (input, fields, optional = []) => Object.fromEntries(fields
  .filter(field => input[field] !== undefined || (optional.includes(field) && field in input))
  .map(field => [field, optional.includes(field) && blank(input[field]) ? undefined : input[field]]));

// The record, if it is there and live.
export function liveRecord(data, collection, id, live = liveIds(data, manifest)) {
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

export const invalid = (collection, record) => {
  const errors = spec(collection).validate(record);
  return errors.length ? refused('invalid', errors.join('; ')) : null;
};

export const replaced = (data, collection, record) => ({
  ...data, [collection]: data[collection].map(r => (r.id === record.id ? record : r)),
});

function added(data, collection, record) {
  const problem = badReference(data, collection, record);
  return problem ?? done({ ...data, [collection]: [...data[collection], record] }, record.id);
}

// A factory throws on a record that is not valid.
export function made(data, collection, factory) {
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

const OPTIONAL_ACCOUNT = ['creditLimitCents', 'aprBps', 'termMonths', 'statementCloseDay', 'dueDay', 'targetCents', 'apyBps',
  'iraKind', 'openingCostUnknown', 'plannedSavingCents', 'spendByDate'];
const ACCOUNT_FIELDS = ['name', 'type', 'openingBalanceCents', 'openingDate', 'openingSats', ...OPTIONAL_ACCOUNT];
export const DEBT_TYPES = ['credit', 'loan'];

// `owedCents` ("amount owed", loan and credit) in place of `openingBalanceCents`.
function typedFields(input, type) {
  const fields = pick(input, ACCOUNT_FIELDS, OPTIONAL_ACCOUNT);
  if (input.owedCents === undefined) return { fields };
  if (!DEBT_TYPES.includes(type)) return { problem: refused('invalid', 'Only a loan or credit account has an amount owed.') };
  if (fields.openingBalanceCents !== undefined) {
    return { problem: refused('invalid', 'Give an opening balance or an amount owed, not both.') };
  }
  if (!Number.isSafeInteger(input.owedCents)) return { problem: refused('invalid', 'The amount owed must be whole cents.') };
  return { fields: { ...fields, openingBalanceCents: openingFromOwed(input.owedCents) } };
}

// With `balanceDate` a day, the figure given is the balance at the end of that day, and the opening balance and date
// are worked out from the entries up to it; `shownOpeningCents` is the figure the user was shown. `balanceDate` null,
// or another opening balance or date typed, takes the day off the account.
function accountFields(data, input, type, old) {
  const { fields, problem } = typedFields(input, type);
  if (problem) return { problem };
  const coin = type === 'bitcoin';
  const figure = coin ? 'openingSats' : 'openingBalanceCents';
  if (typeof input.balanceDate === 'string') {
    if (!isDate(input.balanceDate)) return { problem: refused('invalid', 'Give the date of the balance.') };
    if (fields[figure] === undefined) return { problem: refused('invalid', 'Give the balance on that date.') };
    const effects = old ? entryEffects(data, old.id) : [];
    const found = fromCurrent(fields[figure], input.balanceDate, coin ? inSats(effects) : effects, old?.openingDate);
    if (!found) return { problem: refused('balance-out-of-range', 'The starting balance cannot be worked out exactly.') };
    if (input.shownOpeningCents !== undefined && input.shownOpeningCents !== found.openingBalanceCents) {
      return { problem: balanceChanged(found.openingBalanceCents) };
    }
    const { openingBalanceCents, openingDate } = found;
    const worked = { openingDate, balanceDate: input.balanceDate, [figure]: openingBalanceCents };
    // The dollar cost typed beside it is that of what is held, so it is worked back in the same way.
    if (coin) {
      const cost = fields.openingCostUnknown === true ? { openingBalanceCents: 0 }
        : fields.openingBalanceCents === undefined ? null
          : fromCurrent(fields.openingBalanceCents, input.balanceDate, effects, openingDate);
      if (cost) worked.openingBalanceCents = cost.openingBalanceCents;
    }
    return { fields: { ...fields, ...worked } };
  }
  const retyped = old?.balanceDate !== undefined && (input.balanceDate === null
    || [figure, 'openingDate'].some(key => fields[key] !== undefined && fields[key] !== old[key]));
  return { fields: retyped ? { ...fields, balanceDate: undefined } : fields };
}

// A change of type keeps what the entries mean: money accounts, balance-only ones and Bitcoin are read differently.
const classOf = type => (type === 'bitcoin' ? 'bitcoin' : INVESTMENT_TYPES.includes(type) ? 'investment' : 'money');

// Where an employee contribution or employer money can be recorded without going through an account here.
export const takesContributions = type => type === 'hsa' || INVESTMENT_TYPES.includes(type);

function retypeProblem(data, old, type) {
  if (type === undefined) return null;
  // Within the everyday accounts: only an HSA holds balance records.
  if (old.type === 'hsa' && !takesContributions(type)) {
    const live = liveIds(data, manifest);
    if (data.entries.some(r => live.get('entries').has(r.id) && r.accountId === old.id && balanceOnly(r))) {
      return refused('invalid', 'This account has contributions recorded on it, so it must stay an HSA or become a '
        + 'retirement or investment account.');
    }
  }
  if (classOf(type) === classOf(old.type)) return null;
  if (classOf(old.type) === 'bitcoin' || classOf(type) === 'bitcoin') {
    return refused('invalid', 'An account cannot be changed to or from Bitcoin. Add a new account.');
  }
  const live = liveIds(data, manifest);
  const used = data.entries.some(r => live.get('entries').has(r.id)
    && [r.accountId, r.fromAccountId, r.toAccountId].includes(old.id));
  return used ? refused('invalid', 'This account has entries, so it cannot change between an everyday account and a '
    + 'retirement or investment one: they would stop, or start, counting as spending and income.') : null;
}

export function addAccount(data, input, now) {
  if (!ACCOUNT_TYPES.includes(input.type)) return refused('invalid', 'Choose an account type.');
  const { fields, problem } = accountFields(data, input, input.type);
  if (input.type === 'bitcoin' && !problem) {
    fields.openingSats ??= 0;
    fields.openingBalanceCents ??= 0;
  }
  return problem ?? takenName(data, 'accounts', fields) ?? made(data, 'accounts', () => makeAccount(fields, now, input.id));
}

export function editAccount(data, input, now) {
  const old = liveRecord(data, 'accounts', input.id);
  if (!old) return refused('not-found', 'That account is not there.');
  const wrong = retypeProblem(data, old, input.type);
  if (wrong) return wrong;
  const { fields, problem } = accountFields(data, input, input.type ?? old.type, old);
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
    return refused(can.code, messages[can.code], can.balanceCents === undefined ? {}
      : { balanceCents: can.balanceCents, ...(can.sats !== undefined && { sats: can.sats }) });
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
  const type = liveRecord(data, 'accounts', id).type;
  if (type === 'bitcoin') {
    return refused('invalid', 'Record the Bitcoin sold or sent on the account first, or close and keep what it holds.');
  }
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
    const fields = {
      accountId: id, date: closedDate, payee: 'Balance adjustment', memo: 'Closing balance',
      amountCents: 0 - balanceCents,
    };
    // On a retirement or investment account it is a change in value, not spending or income.
    moved = INVESTMENT_TYPES.includes(type)
      ? made(data, 'entries', () => makeEntry({ ...fields, payee: 'Value change', flow: 'value' }, now))
      : addEntry(data, fields, now);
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

const liveCategories = data => {
  const live = liveIds(data, manifest).get('categories');
  return data.categories.filter(c => live.has(c.id));
};
const reserved = () => refused('reserved-name', '“Transfer” is kept for money moved between your accounts, so no '
  + 'category can have that name. To record a transfer, choose the other account as the payee.');
const repeated = (categories, parentId) => refused('repeats-parent', `“${categories.find(c => c.id === parentId).name.trim()}” `
  + 'is the category this goes inside. Give the part under it a name of its own.');
const twice = other => refused('duplicate-name', `There is already a category called "${other.name.trim()}" there.`,
  { targetId: other.id });

// With `parentId`, or a name written "Parent: Child", this is a subcategory, of its parent's kind.
export function addCategory(data, input, now) {
  const categories = liveCategories(data);
  const fields = pick(input, ['name', 'kind', 'rollover', 'onlyIn'], ['onlyIn']);
  const chosen = blank(input.parentId) ? '' : input.parentId;
  if (chosen) {
    const parent = liveRecord(data, 'categories', chosen);
    if (!parent) return refused('missing-category', 'That category is not there.', { targetId: chosen });
    if (fields.kind !== undefined && fields.kind !== parent.kind) {
      return refused('invalid', 'A subcategory is of the same kind as its parent.');
    }
  }
  const place = typeof fields.name === 'string' ? placeCategory(categories, { name: fields.name, parentId: chosen })
    : { name: fields.name, parentId: chosen };
  if (isReservedCategoryName(place.name)) return reserved();
  if (place.repeats) return repeated(categories, place.parentId);
  fields.name = place.name;
  if (place.parentId) {
    Object.assign(fields, { parentId: place.parentId, kind: categories.find(c => c.id === place.parentId).kind });
  }
  const twin = typeof place.name === 'string' && categoryTwin(categories, place);
  return twin ? twice(twin) : made(data, 'categories', () => makeCategory(fields, now));
}

// Only what differs is changed. A name is checked only where it changes, so that one a file or a merge left can
// still be archived.
export function editCategory(data, input, now) {
  const old = liveRecord(data, 'categories', input.id);
  if (!old) return refused('not-found', 'That category is not there.');
  const categories = liveCategories(data);
  const fields = pick(input, ['name', 'rollover', 'archived', 'onlyIn'], ['onlyIn']);
  const unset = { name: old.name, rollover: false, archived: false };
  if (typeof fields.name === 'string' && fields.name.trim() !== old.name) {
    const place = placeCategory(categories, { name: fields.name, parentId: old.parentId, id: old.id });
    if (place.repeats) return repeated(categories, place.parentId);
    fields.name = place.name;
    if (place.parentId !== (old.parentId || '')) {
      if (categories.find(c => c.id === place.parentId).kind !== old.kind) {
        return refused('invalid', 'A subcategory is of the same kind as its parent.');
      }
      fields.parentId = place.parentId;
    }
  } else if (typeof fields.name === 'string') fields.name = fields.name.trim();
  const changes = Object.fromEntries(Object.entries(fields)
    .filter(([key, value]) => (key === 'name' || key === 'parentId' ? value !== old[key] : value !== (old[key] ?? unset[key]))));
  const renamed = changes.name !== undefined && nameKey(changes.name) !== nameKey(old.name);
  if (renamed && isReservedCategoryName(changes.name)) return reserved();
  if (renamed || changes.parentId !== undefined) {
    const twin = categoryTwin(categories,
      { name: fields.name ?? old.name, parentId: fields.parentId ?? old.parentId ?? '', id: old.id });
    if (twin) return twice(twin);
  }
  if (renamed) {
    // A subcategory that would come to repeat the new name, and does not repeat the old one.
    const repeats = (child, name) => `${pathKey(child.name)}:`.startsWith(`${pathKey(name)}:`);
    const child = categories.find(c => c.parentId === old.id && repeats(c, changes.name) && !repeats(c, old.name));
    if (child) {
      return refused('invalid', `The subcategory “${child.name.trim()}” would then repeat “${changes.name}”. `
        + 'Rename the subcategory first.');
    }
  }
  return edited(data, 'categories', old, changes, now);
}

// A new budget line with its first amount, in one change. `scope` is 'month' (that month only), 'monthly' (that much
// every month of the year) or 'yearly'; `cents` null is no amount.
export function addBudgetLine(data, { category, cents = null, scope, month, year }, now) {
  const line = addCategory(data, category, now);
  if (!line.ok || cents === null) return line;
  const set = scope === 'month' ? setMonthBudget(line.data, { month, categoryId: line.id, cents }, now)
    : setYearBudget(line.data,
      { year, categoryId: line.id, cents: scope === 'monthly' ? cents * 12 : cents, clear: false }, now);
  return set.ok ? { ...set, id: line.id } : set;
}

// `onlyIn` for several categories in one change: 'gross', 'takeHome', or '' for both.
export function setOnlyIn(data, { ids, onlyIn }, now) {
  return ids.reduce((so, id) => (so.ok ? editCategory(so.data, { id, onlyIn }, now) : so), done(data));
}

// Which way the budget is read. It changes what is shown and nothing that is stored.
export function setBudgetReading(data, { reading }, now) {
  if (!BUDGET_READINGS.includes(reading)) return refused('invalid', 'Choose Take-home or Gross.');
  if ((data.settings.budgetReading ?? 'takeHome') === reading) return done(data);
  return done({ ...data, settings: editRecord(data.settings, { budgetReading: reading }, manifest.singletons.settings, now) });
}

// ---------------------------------------------------------------- budgets

const BAD_AMOUNT = 'A budget amount is whole cents, zero or more.';
const amount = cents => cents === null || (Number.isSafeInteger(cents) && cents >= 0);

// Writes one budget record under its fixed ID: a new one, or the one there, deleted or not.
function upsert(data, collection, id, fields, factory, now) {
  const old = data[collection].find(r => r.id === id);
  if (!old) return made(data, collection, factory);
  const record = putRecord(old, fields, spec(collection), now);
  return invalid(collection, record) ?? done(replaced(data, collection, record), id);
}

// The record marked deleted, if it is there and live.
function removed(data, collection, id, now) {
  const old = data[collection].find(r => r.id === id);
  if (!old || !liveIds(data, manifest).get(collection).has(id)) return done(data, id);
  return done(replaced(data, collection, deleteRecord(old, spec(collection), now)), id);
}

// Checked before anything else: writing a budget for a deleted category would bring it back.
const noCategory = (data, id) => (liveRecord(data, 'categories', id) ? null
  : refused('missing-category', 'That category is not there.', { targetId: id }));

// `cents` null takes the month amount away, so that the yearly share, if there is one, applies again.
export function setMonthBudget(data, { month, categoryId, cents }, now) {
  if (!isMonth(month)) return refused('invalid', 'That is not a month.');
  if (!amount(cents)) return refused('invalid', BAD_AMOUNT);
  const gone = noCategory(data, categoryId);
  if (gone) return gone;
  const id = budgetMonthId(month, categoryId);
  if (cents === null) return removed(data, 'budgetMonths', id, now);
  // The category's own amount, before covers.
  return upsert(data, 'budgetMonths', id, { budgetedCents: cents },
    () => makeBudgetMonth({ month, categoryId, budgetedCents: cents }, now), now);
}

// The yearly amount, or `cents` null to take it away. Where the year has month amounts, `clear` says whether they are
// cleared; with true, `overrides` are those the user was shown.
export function setYearBudget(data, input, now) {
  const { year, categoryId, cents, clear, overrides } = input;
  if (!Number.isInteger(year) || year < 1900 || year > 9999) return refused('invalid', 'That is not a year.');
  if (!amount(cents)) return refused('invalid', BAD_AMOUNT);
  const gone = noCategory(data, categoryId);
  if (gone) return gone;
  const held = budgetOverrides(data, categoryId, year);
  if (held.length && typeof clear !== 'boolean') {
    return refused('has-overrides', 'Some months of this year have amounts of their own. Say whether to keep them.',
      { overrides: held });
  }
  if (clear && canonical(held) !== canonical(overrides ?? [])) {
    return refused('changed-elsewhere', 'The month amounts changed while you were choosing. Look at them again.',
      { overrides: held });
  }
  const id = annualBudgetId(year, categoryId);
  const old = liveRecord(data, 'annualBudgets', id);
  const remainderMonth = input.remainderMonth ?? old?.remainderMonth ?? 1;
  let result;
  if (cents === null) result = removed(data, 'annualBudgets', id, now);
  else if (old && old.annualCents === cents && (old.remainderMonth ?? 1) === remainderMonth) result = done(data, id);
  else {
    result = upsert(data, 'annualBudgets', id, { annualCents: cents, remainderMonth },
      () => makeAnnualBudget({ year, categoryId, annualCents: cents, remainderMonth }, now), now);
  }
  if (!result.ok || !clear) return result;
  return held.reduce((so, one) => done(removed(so.data, 'budgetMonths', one.id, now).data, id), result);
}

// An ID made from what a record holds, so that the same act on two devices makes one record. The number is the first
// not in the data, deleted records counted: a second one made on purpose is kept, and a deleted one is not brought
// back. These IDs are never read back.
export function freeId(list, stem) {
  const taken = new Set((list ?? []).map(r => r.id));
  let n = 1;
  while (taken.has(`${stem}:${n}`)) n += 1;
  return `${stem}:${n}`;
}

// Moves this month's budget from one category to an overspent one, as one record: the month amounts stay, and what is
// budgeted is worked out from both (budget.js). `shortfallCents` is what the user was shown.
export function coverOverspend(data, { month, targetId, sourceId, cents, shortfallCents }, now) {
  if (!isMonth(month)) return refused('invalid', 'That is not a month.');
  if (!Number.isSafeInteger(cents) || cents <= 0) return refused('invalid', 'Enter an amount above zero.');
  const gone = noCategory(data, targetId) ?? noCategory(data, sourceId);
  if (gone) return gone;
  const view = budgetView(data, month, { showArchived: true });
  const target = view.expense.rows.find(r => r.id === targetId)?.line;
  if (!target || target.remainingCents === null || 0 - target.remainingCents !== shortfallCents || shortfallCents <= 0) {
    return refused('changed-elsewhere', 'The shortfall changed while you were choosing. Close this and look again.');
  }
  const source = coverSources(view, targetId).find(one => one.id === sourceId);
  if (!source) return refused('invalid', 'Cover takes from another expense category.');
  if (source.why) return refused('unavailable', `${source.name}: ${source.why}.`);
  if (cents > source.maxCents) {
    return refused('too-much', `${source.name} can give ${formatCents(source.maxCents)} at most.`);
  }
  if (target.budgetedCents === undefined || !Number.isSafeInteger((target.budgetedCents ?? 0) + cents)) {
    return refused('invalid', 'That amount is too large.');
  }
  const id = freeId(data.budgetCovers, `cover:${month}:${sourceId}:${targetId}:${cents}`);
  return made(data, 'budgetCovers', () => makeBudgetCover(
    { month, fromCategoryId: sourceId, toCategoryId: targetId, amountCents: cents }, now, id,
  ));
}

// Takes a cover back, which restores both sides. One that is inside the month amounts cannot be.
export function removeCover(data, { id }, now) {
  const old = liveRecord(data, 'budgetCovers', id);
  if (!old) return refused('not-found', 'That cover is not there.');
  if (old.inAmounts === true) {
    return refused('in-amounts', 'This cover is already inside the month amounts. Change the amounts instead.');
  }
  return removed(data, 'budgetCovers', id, now);
}

// A year's amounts for several categories in one change: all, or none. Each item is {categoryId, cents,
// remainderMonth, months: [{mm, cents}], clear, annualCents, overrides}; the last two are what the user was shown there.
// `cents` is the yearly amount, or null for a line set up month by month. Without `clear`, nothing already there is
// written over but the yearly amount; with it, the year is left holding only what the item gives.
export function setYearBudgets(data, { year, items }, now) {
  let so = done(data);
  for (const item of items) {
    const { categoryId, cents, remainderMonth, months = [], clear, annualCents, overrides } = item;
    const held = liveRecord(so.data, 'annualBudgets', annualBudgetId(year, categoryId))?.annualCents ?? null;
    if (held !== annualCents || canonical(budgetOverrides(so.data, categoryId, year)) !== canonical(overrides)) {
      return refused('changed-elsewhere', 'These amounts changed while you were choosing. Look at them again.');
    }
    if (cents === null && !months.length) return refused('invalid', BAD_AMOUNT);
    if (cents !== null || clear) {
      so = setYearBudget(so.data, { year, categoryId, cents, remainderMonth, clear: false }, now);
      if (!so.ok) return so;
    }
    const writes = new Map(months.map(one => [`${year}-${one.mm}`, one.cents]));
    const there = new Set(overrides.map(one => one.month));
    if (clear) for (const month of there) if (!writes.has(month)) writes.set(month, null);
    for (const [month, budgeted] of writes) {
      if (!clear && !item.typed && there.has(month)) continue;
      so = setMonthBudget(so.data, { month, categoryId, cents: budgeted }, now);
      if (!so.ok) return so;
    }
  }
  return so;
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

// Why an ordinary entry cannot go to an account, or a transfer touch it, or null.
function notHere(data, accountId) {
  const type = data.accounts.find(a => a.id === accountId)?.type;
  if (type === 'bitcoin') return refused('bitcoin-account', 'Record this from the Bitcoin account, with its quantity.');
  return INVESTMENT_TYPES.includes(type) ? refused('balance-account', 'A retirement or investment account takes no '
    + 'ordinary entry. Use Update value or Add contribution on its register, or record a transfer.') : null;
}
const noBitcoin = (data, ids) => ids.map(id => (data.accounts.find(a => a.id === id)?.type === 'bitcoin'
  ? notHere(data, id) : null)).find(Boolean) ?? null;
const holdsCoin = record => record.sats !== undefined || record.fromSats !== undefined || record.toSats !== undefined;
const BY_BITCOIN = () => refused('bitcoin-record', 'Change a Bitcoin record from the Bitcoin account’s register.');

// The live paycheck an entry is part of, or undefined.
const paycheckOf = (data, record) => (record.paycheckId === undefined ? undefined
  : liveRecord(data, 'paychecks', record.paycheckId));

// Why a record cannot hold the tax treatment or the year counted toward that it has, or null.
export function contributionProblem(data, record) {
  const type = id => data.accounts.find(a => a.id === id)?.type;
  if (record.taxTreatment !== undefined
    && !(record.flow === 'employee' && ['tsp', '401k'].includes(type(record.accountId)))) {
    return refused('invalid', 'Traditional or Roth is said of your own TSP or 401(k) contributions only.');
  }
  if (record.limitYear === undefined) return null;
  let counts;
  if (record.type === 'transfer') {
    const [from, to] = [type(record.fromAccountId), type(record.toAccountId)];
    counts = (to === 'ira' && !INVESTMENT_TYPES.includes(from)) || (to === 'hsa' && from !== 'hsa');
  } else {
    const kind = type(record.accountId);
    counts = (kind === 'ira' && record.flow === 'employee') || (kind === 'hsa' && (record.flow === 'employee'
      || record.flow === 'match' || (!balanceOnly(record) && record.amountCents > 0)));
  }
  if (!counts) return refused('limit-year', 'Only an IRA or HSA contribution can be said to count toward a year.');
  const date = paycheckOf(data, record)?.date ?? record.date;
  return mayCountToward(record.limitYear, date) ? null
    : refused('limit-year', `A contribution of ${date} counts toward that year or the one before.`);
}

// What can make a stored contribution tag wrong. Nothing else asks, so that odd data a merge left can still be edited.
const TAG_FIELDS = ['taxTreatment', 'limitYear', 'date', 'accountId', 'fromAccountId', 'toAccountId', 'flow'];

// What a paycheck is off by after a change to one of its entries, to be said: {paycheckOff: {paycheckId, cents}}.
function offNote(data, old) {
  const paycheck = paycheckOf(data, old);
  if (!paycheck) return {};
  const cents = paycheckFigures(data, paycheck).unallocatedCents;
  return cents === 0 ? {} : { paycheckOff: { paycheckId: paycheck.id, cents } };
}

function checkedAdd(data, factory) {
  const result = made(data, 'entries', factory);
  if (!result.ok) return result;
  return contributionProblem(data, result.data.entries.at(-1)) ?? result;
}

export function addEntry(data, input, now) {
  const elsewhere = notHere(data, input.accountId);
  if (elsewhere) return elsewhere;
  const fields = pick(input, ['accountId', 'date', 'payee', 'memo', 'amountCents', 'splits', 'enteredBy', 'limitYear'],
    ['limitYear']);
  if (input.categoryId !== undefined) {
    if (fields.splits?.length) return refused('invalid', 'Give a category or splits, not both.');
    fields.splits = oneSplit(input.categoryId, fields.amountCents);
  }
  if (fields.amountCents === 0 && mixedKinds(data, fields.splits ?? [])) return refused('invalid', MIXED);
  return checkedAdd(data, () => makeEntry(fields, now));
}

const TRANSFER_FIELDS = [
  'fromAccountId', 'toAccountId', 'amountCents', 'date', 'memo', 'enteredBy', 'chargeCents', 'chargeCategoryId', 'limitYear',
];

// A charge is spending, so it needs a real category: not one called "Transfer", which an older file may hold.
function chargeProblem(data, categoryId) {
  const category = (data.categories ?? []).find(c => c.id === categoryId);
  return category && isReservedCategoryName(category.name)
    ? refused('bad-category', 'A transfer charge cannot be put in “Transfer”. Choose the category the charge is spent in.')
    : null;
}

export const addTransfer = (data, input, now) => chargeProblem(data, input.chargeCategoryId)
  ?? noBitcoin(data, [input.fromAccountId, input.toAccountId])
  ?? checkedAdd(data, () => makeTransfer(pick(input, TRANSFER_FIELDS, ['limitYear']), now));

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

export function confirmedEdit(data, old, fields, input, now) {
  const changes = changed(old, fields);
  // Worked out first, so that nobody confirms a change that is then refused.
  let result = edited(data, 'entries', old, changes, now);
  if (result.ok && TAG_FIELDS.some(field => field in changes)) {
    result = contributionProblem(data, result.data.entries.find(r => r.id === old.id)) ?? result;
  }
  if (result.ok && ['amountCents', 'accountId'].some(field => field in changes)) {
    result = { ...result, ...offNote(result.data, old) };
  }
  if (result.ok && Object.keys(changes).length && reconciledSides(old).length && !confirmed('edit', input, old)) {
    return ask('edit', input, old, 'This is reconciled. Confirm to change it.');
  }
  return result;
}

export function editEntry(data, input, now) {
  const { old, problem } = target(data, input.id, 'entry');
  if (problem) return problem;
  if (old.sats !== undefined) return BY_BITCOIN();
  const fields = pick(input, ['accountId', 'date', 'payee', 'memo', 'amountCents', 'splits', 'taxTreatment', 'limitYear'],
    ['taxTreatment', 'limitYear']);
  if (old.flow !== undefined) {
    const type = data.accounts.find(a => a.id === (fields.accountId ?? old.accountId))?.type;
    if (!(old.flow === 'value' ? INVESTMENT_TYPES.includes(type) : takesContributions(type))) {
      return refused('invalid', 'This records a balance, so it stays on a retirement or investment account.');
    }
    if (input.categoryId || input.splits?.length) {
      return refused('invalid', 'This is not spending or income, so it has no category.');
    }
    delete fields.splits;
    if ((fields.amountCents ?? old.amountCents) === 0) return refused('invalid', 'Delete it instead of making it zero.');
    return confirmedEdit(data, old, fields, input, now);
  }
  if (fields.accountId !== undefined && fields.accountId !== old.accountId) {
    const elsewhere = notHere(data, fields.accountId);
    if (elsewhere) return elsewhere;
  }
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
  if ((fields.amountCents ?? old.amountCents) === 0 && (fields.splits || fields.amountCents !== undefined)
    && mixedKinds(data, fields.splits ?? old.splits ?? [])) return refused('invalid', MIXED);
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
  if (holdsCoin(old)) return BY_BITCOIN();
  const coin = noBitcoin(data, [input.fromAccountId, input.toAccountId].filter(id => id !== undefined
    && id !== old.fromAccountId && id !== old.toAccountId));
  if (coin) return coin;
  const fields = pick(input, TRANSFER_FIELDS.filter(f => f !== 'enteredBy'), ['chargeCategoryId', 'limitYear']);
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
  const paycheck = paycheckOf(data, old);
  const reconciled = reconciledSides(old).length;
  if ((reconciled || paycheck) && !confirmed('delete', input, old)) {
    const why = [paycheck && `part of the paycheck of ${paycheck.date}`, reconciled && 'reconciled'].filter(Boolean);
    return ask('delete', input, old, `This is ${why.join(' and ')}. Confirm to delete it.`,
      paycheck && { paycheck: { id: paycheck.id, date: paycheck.date } });
  }
  const next = replaced(data, 'entries', deleteRecord(old, spec('entries'), now));
  return done(next, old.id, offNote(next, old));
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
  ?? noBitcoin(data, [input.otherAccountId])
  ?? (data.entries.some(r => r.id === input.id && balanceOnly(r))
    ? refused('invalid', 'This records a balance. Delete it and record the transfer instead.') : null)
  ?? converted(data, 'toTransfer', input, convertToTransfer(data, input.id, {
    otherAccountId: input.otherAccountId,
    chargeCents: input.chargeCents ?? 0,
    chargeCategoryId: input.chargeCategoryId || undefined,
  }, now));

export function toEntry(data, input, now) {
  const { old, problem } = target(data, input.id, 'transfer');
  if (problem) return problem;
  if (holdsCoin(old)) return BY_BITCOIN();
  const elsewhere = notHere(data, input.accountId);
  if (elsewhere) return elsewhere;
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

// ---------------------------------------------------------------- reconciliation

export const ADJUSTMENT_PAYEE = 'Reconciliation adjustment';

// The view Done or an adjustment acts on, or the refusal.
function statement(data, { accountId, statementDate, endingBalanceCents }) {
  if (!isDate(statementDate)) return { problem: refused('invalid', 'Give the statement date.') };
  if (!Number.isSafeInteger(endingBalanceCents)) return { problem: refused('invalid', 'Give the bank’s balance.') };
  const view = reconcileView(data, accountId, endingBalanceCents);
  if (!view) return { problem: refused('not-found', 'That account is not there.') };
  if (view.differenceCents === null) {
    return { problem: refused('balance-out-of-range', 'The balance cannot be worked out exactly.') };
  }
  return { view };
}

const MOVED = 'The ticked entries changed while you were looking. Check the difference again.';
const groupOf = row => row.side || 'status';

// Marks the ticked entries reconciled, on this account's side only, and records the statement line, in one change.
// `ticked` is `tickedShown` of what the user saw.
export function finishReconcile(data, input, now) {
  const { view, problem } = statement(data, input);
  if (problem) return problem;
  if (canonical(tickedShown(view)) !== canonical(input.ticked ?? null)) return refused('changed-elsewhere', MOVED);
  if (view.differenceCents !== 0) return refused('difference', 'The difference is not zero, so it is not done.');
  const marking = new Map(view.ticked.map(row => [row.id, groupOf(row)]));
  // The line's amount is never shown or checked; in Bitcoin there is none in cents to keep.
  const stored = view.unit === 'sats' ? 0 : input.endingBalanceCents;
  const next = {
    ...data,
    entries: data.entries.map(r => (marking.has(r.id)
      ? setMark(r, spec('entries'), marking.get(r.id), 'reconciled', now) : r)),
  };
  const id = freeId(data.statementCheckpoints,
    `stmt:${input.accountId}:${input.statementDate}:${stored}`);
  return made(next, 'statementCheckpoints', () => makeCheckpoint({
    accountId: input.accountId,
    statementDate: input.statementDate,
    endingBalanceCents: stored,
    reconciledAt: new Date(now).toISOString(),
    entryIds: [...marking.keys()].sort(),
  }, now, id));
}

const NO_LINE = 'That statement line is not there.';

export function setStatementDate(data, { id, statementDate }, now) {
  const old = liveRecord(data, 'statementCheckpoints', id);
  if (!old) return refused('not-found', NO_LINE);
  if (!isDate(statementDate)) return refused('invalid', 'Give the statement date.');
  return edited(data, 'statementCheckpoints', old, old.statementDate === statementDate ? {} : { statementDate }, now);
}

// The line only: what it reconciled stays reconciled.
export function deleteStatement(data, { id }, now) {
  if (!liveRecord(data, 'statementCheckpoints', id)) return refused('not-found', NO_LINE);
  return removed(data, 'statementCheckpoints', id, now);
}

// What "Tick all through" ticks: not yet ticked, and at the bank (posted, or else dated) by `through`.
export const throughDate = (view, through) => view.rows
  .filter(row => row.status === 'unreconciled' && (row.postedDate || row.date) <= through)
  .map(row => row.id);

// Ticks them, on this account's side only, in one change. `expected` is `throughDate` of what the user saw.
export function tickThrough(data, { accountId, through, expected }, now) {
  if (!isDate(through)) return refused('invalid', 'Give the statement date.');
  const view = reconcileView(data, accountId);
  if (!view) return refused('not-found', 'That account is not there.');
  const ids = throughDate(view, through);
  if (canonical([...ids].sort()) !== canonical([...expected ?? []].sort())) {
    return refused('changed-elsewhere', 'The entries changed while you were looking. Check them and tick again.');
  }
  if (!ids.length) return done(data);
  const wanted = new Set(ids);
  const marking = new Map(view.rows.filter(row => wanted.has(row.id)).map(row => [row.id, groupOf(row)]));
  return done({
    ...data,
    entries: data.entries.map(r => (marking.has(r.id)
      ? setMark(r, spec('entries'), marking.get(r.id), 'cleared', now) : r)),
  });
}

// An entry for the difference, dated the statement date and already ticked, with the reason as its memo. It finishes
// nothing. `differenceCents` is what the user was shown.
export function addAdjustment(data, input, now) {
  const { view, problem } = statement(data, input);
  if (problem) return problem;
  if (view.account.status === 'closed') return refused('closed', 'This account is closed. Reopen it first.');
  if (view.differenceCents !== input.differenceCents || view.differenceCents === 0) {
    return refused('changed-elsewhere', MOVED);
  }
  const reason = String(input.reason ?? '').trim();
  if (!reason) return refused('invalid', 'Say why the adjustment is needed.');
  const id = freeId(data.entries, `adj:${input.accountId}:${input.statementDate}:${view.differenceCents}`);
  const added = made(data, 'entries', () => makeEntry({
    accountId: input.accountId, date: input.statementDate, payee: ADJUSTMENT_PAYEE, memo: reason,
    ...(view.unit === 'sats' ? { amountCents: 0, sats: view.differenceCents } : { amountCents: view.differenceCents }),
    ...(INVESTMENT_TYPES.includes(view.account.type) && { flow: 'value' }),
  }, now, id));
  if (!added.ok) return added;
  return setStatus(added.data, { id: added.id, accountId: input.accountId, value: 'cleared' }, now);
}
