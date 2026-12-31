// The commands for repeating entries, of the same shape as those of register.js: (data, input, now) -> {ok: true,
// data, id?} or {ok: false, code, message}. `input.today` is the date on the user's clock.

import { deleteRecord, editRecord, liveIds, putRecord } from '../kit/merge.js';
import { canonical, fingerprint, groupsOf } from '../kit/records.js';
import {
  addDays, AHEAD, handledIds, mayBe, occurrences, openItems, patternProblem, queue, referenceProblem, templateProblem,
} from './recurring.js';
import { addAccount } from './register.js';
import {
  doubleCounted, isDate, makeEntry, makeRecurringRule, makeTransfer, manifest, recurringEntryId,
} from './schema.js';
import { isReservedCategoryName } from './view.js';

const refused = (code, message) => ({ ok: false, code, message });
const done = (data, id) => ({ ok: true, data, id });
const spec = name => manifest.collections[name];
// The time of a skip: any real accept, on any device, is later and wins the merge.
export const SKIPPED = '1970-01-01T00:00:00.001Z';

// What the user was looking at, to tell whether it is still so.
export const ruleToken = rule => fingerprint([rule.template ?? null, rule.pattern ?? null, rule.active ?? null]);
const MOVED = 'This rule changed while you were looking. Close this and look again.';

const liveRule = (data, id) => (liveIds(data, manifest).get('recurringRules').has(id)
  ? data.recurringRules.find(r => r.id === id) : undefined);
const withRecord = (data, collection, record) => ({
  ...data,
  [collection]: data[collection].some(r => r.id === record.id)
    ? data[collection].map(r => (r.id === record.id ? record : r)) : [...data[collection], record],
});

function chargeName(data, shape) {
  const id = shape.type === 'transfer' && shape.chargeCents > 0 ? shape.chargeCategoryId : undefined;
  return isReservedCategoryName(data.categories.find(c => c.id === id)?.name)
    ? 'A transfer charge cannot be put in “Transfer”.' : '';
}

// ---------------------------------------------------------------- rules

const scheduleOf = ({ from, used, ...rest } = {}) => canonical(rest);

// A new rule, or with `id` the rule changed. `shown` is `ruleToken` of the rule as opened. On a change of schedule,
// `pattern.from` is the date the new one applies from.
export function saveRule(data, { id, template, pattern, shown, today, confirm }, now) {
  const problem = patternProblem(pattern) || templateProblem(template);
  if (problem) return refused('invalid', problem);
  const gone = referenceProblem(data, template) || chargeName(data, template);
  if (gone) return refused('unavailable', gone);
  if (id === undefined) {
    const { from, used, ...plain } = pattern;
    const record = makeRecurringRule({
      frequency: plain.frequency, interval: plain.interval, anchorDate: plain.anchorDate,
      // The file's check asks for it on an active rule. It is never moved on: see recurring.js.
      nextDueDate: plain.anchorDate, template, pattern: plain,
    }, now);
    return done(withRecord(data, 'recurringRules', record), record.id);
  }
  const old = liveRule(data, id);
  if (!old) return refused('not-found', 'That rule is not there.');
  if (ruleToken(old) !== shown) return refused('changed-elsewhere', MOVED);
  if (old.template.type !== undefined && old.template.type !== template.type) {
    return refused('invalid', 'A rule stays an entry or a transfer. Remove it and add another.');
  }
  let next = pattern;
  const readable = old.pattern && !patternProblem(old.pattern);
  // A later "applies from" is a change on its own. A blank one is not: the window blanks what is stored.
  if (readable && scheduleOf(old.pattern) === scheduleOf(pattern)
    && (pattern.from === undefined || pattern.from === old.pattern.from)) {
    next = old.pattern;
  } else if (readable) {
    const records = handledIds(data);
    const waiting = openItems(old, records, addDays(today, AHEAD))
      .filter(one => one.date <= today || one.key < today);
    if (waiting.length) {
      return refused('overdue', `Accept or skip what is due first (${waiting.length}, from ${waiting[0].date}), then `
        + 'change the schedule.');
    }
    const prefix = `rec:${id}:`;
    let latest = [...records].filter(one => one.startsWith(prefix)).map(one => one.slice(prefix.length)).sort().at(-1);
    // Dates that a weekend rule had made one item are dealt with together.
    if (latest !== undefined) {
      const item = occurrences(old.pattern, addDays(latest, 7)).find(one => one.keys.includes(latest));
      latest = item?.keys.at(-1) ?? latest;
    }
    const earliest = latest !== undefined && latest >= today ? addDays(latest, 1) : today;
    const from = pattern.from ?? earliest;
    if (!isDate(from) || from < earliest) {
      return refused('past', `The new schedule can apply from ${earliest} at the earliest, so that nothing already past `
        + 'or dealt with comes back.');
    }
    // What the old schedule had from today to the new start is named, and goes only if the user says so: that
    // includes dates before the last one dealt with.
    const handled = one => one.keys.some(key => records.has(recurringEntryId(id, key)));
    const start = from > pattern.anchorDate ? from : pattern.anchorDate;
    const dropped = occurrences(old.pattern, addDays(start, -1))
      .filter(one => one.key >= today && !handled(one))
      .map(one => one.date);
    if (dropped.length && confirm !== fingerprint(dropped)) {
      return {
        ...refused('needs-confirmation', `The new schedule starts on ${start}. ${dropped.length} of the old schedule `
          + 'before then will not be offered.'),
        confirm: fingerprint(dropped), dates: dropped, reconciled: [],
      };
    }
    // Times already gone by or dealt with still count towards "after so many times". Only those the old schedule
    // really had.
    const used = (old.pattern.used ?? 0) + occurrences(old.pattern, addDays(earliest, -1))
      .filter(one => one.key < today || handled(one)).length;
    next = { ...pattern, from, used };
  }
  const record = putRecord(old, { template, pattern: next }, spec('recurringRules'), now);
  const errors = spec('recurringRules').validate(record);
  return errors.length ? refused('invalid', errors.join('; ')) : done(withRecord(data, 'recurringRules', record), id);
}

// A new account and a monthly transfer into it, as one change: `account` as `addAccount` takes it, `rule` as
// {fromAccountId, amountCents, date, days?}, `days` being the day of the month where it is not that of `date`. Both records get the same `createdAt`, which unsaved.js goes by to undo them
// together. The ID given back is the account's.
export function addAccountWithRule(data, { account, rule, today }, now) {
  const added = addAccount(data, account, now);
  if (!added.ok) return added;
  const { fromAccountId, amountCents, date, days } = rule;
  if (!isDate(date)) return refused('invalid', 'Enter the first date of the payment.');
  const saved = saveRule(added.data, {
    today,
    template: {
      type: 'transfer', fromAccountId, toAccountId: added.id, amountCents, chargeCents: 0, chargeCategoryId: '', memo: '',
    },
    pattern: {
      frequency: 'monthlyDate', interval: 1, anchorDate: date, days: days ?? [Number(date.slice(8))], weekend: 'keep',
      endRule: { type: 'never' },
    },
  }, now);
  return saved.ok ? done(saved.data, added.id) : saved;
}

// Its entries are kept.
export function removeRule(data, { id }, now) {
  const old = liveRule(data, id);
  if (!old) return refused('not-found', 'That rule is not there.');
  return done(withRecord(data, 'recurringRules', deleteRecord(old, spec('recurringRules'), now)), id);
}

// ---------------------------------------------------------------- one time of a rule

const ENTRY = ['accountId', 'payee', 'memo', 'amountCents', 'splits'];
const TRANSFER = ['fromAccountId', 'toAccountId', 'amountCents', 'memo', 'chargeCents', 'chargeCategoryId'];
const only = (source, fields) => Object.fromEntries(fields.filter(f => source[f] !== undefined && source[f] !== '')
  .map(f => [f, structuredClone(source[f])]));

function record(shape, date, id, now) {
  const fields = { ...only(shape, shape.type === 'transfer' ? TRANSFER : ENTRY), date };
  return shape.type === 'transfer' ? makeTransfer(fields, now, id) : makeEntry(fields, now, id);
}

// `source` with what was typed in the window. Splits are never dropped or made up: more than one must be given.
function typed(source, { amountCents, splits, chargeCents, chargeCategoryId }) {
  const shape = { ...source, amountCents: amountCents ?? source.amountCents };
  if (shape.type === 'transfer') {
    if (chargeCents !== undefined) shape.chargeCents = chargeCents;
    if (chargeCategoryId !== undefined) shape.chargeCategoryId = chargeCategoryId;
    return { shape };
  }
  const held = source.splits ?? [];
  if (splits !== undefined) shape.splits = splits;
  else if (shape.amountCents !== source.amountCents && held.length === 1) {
    shape.splits = [{ ...held[0], amountCents: shape.amountCents }];
  }
  return { shape };
}

// The waiting time named `key`, or undefined.
const waitingItem = (data, rule, key, today) => {
  const through = addDays(today, AHEAD);
  return openItems(rule, handledIds(data), through).find(one => one.key === key);
};

// The entry offered for a time of a rule, waiting or skipped, or undefined.
function offered(data, ruleId, key, today) {
  const found = queue(data, today);
  return [...found.due, ...found.upcoming, ...found.skipped].find(one => one.rule.id === ruleId && one.key === key)?.match;
}

// Posts one time. With `bringBack`, it puts back one that was skipped, or accepted and then deleted, from its record.
// Where an entry is offered for it, `anyway` must name that entry: nothing is added beside one unseen.
export function acceptItem(data, input, now) {
  const { ruleId, key, date, shown, bringBack, today } = input;
  const rule = liveRule(data, ruleId);
  if (!rule) return refused('not-found', 'That rule is not there.');
  if (!isDate(date) || date < '1900-01-01') return refused('invalid', 'Enter a date.');
  const id = recurringEntryId(ruleId, key);
  const old = data.entries.find(r => r.id === id);
  let source;
  if (bringBack) {
    if (!old || liveIds(data, manifest).get('entries').has(id) || old.convertedTo !== undefined) {
      return refused('changed-elsewhere', 'That was already brought back or changed. Close this and look again.');
    }
    source = old;
  } else {
    if (ruleToken(rule) !== shown) return refused('changed-elsewhere', MOVED);
    if (!waitingItem(data, rule, key, today)) {
      return refused('changed-elsewhere', 'That one was already accepted or skipped. Close this and look again.');
    }
    source = rule.template;
  }
  const match = offered(data, ruleId, key, today);
  if (match && input.anyway !== match.id) {
    return refused('may-be-there', 'An entry already in the register may be this one. Close this and look again.');
  }
  const { shape } = typed(source, input);
  const problem = templateProblem(shape);
  if (problem) return refused('invalid', problem);
  const gone = referenceProblem(data, shape) || chargeName(data, shape);
  if (gone) return refused('unavailable', gone);

  let made;
  if (old) {
    // The deleted record is used again, with what was typed. Its other fields are kept.
    made = putRecord(old, {
      date, amountCents: shape.amountCents,
      ...(old.type === 'transfer' ? {
        ...(shape.chargeCents !== undefined && { chargeCents: shape.chargeCents }),
        ...(shape.chargeCategoryId !== undefined && { chargeCategoryId: shape.chargeCategoryId }),
      } : { splits: shape.splits ?? [] }),
    }, spec('entries'), now);
    const errors = spec('entries').validate(made);
    if (errors.length) return refused('invalid', errors.join('; '));
  } else {
    made = record(shape, date, id, now);
  }
  const next = withRecord(data, 'entries', made);
  if (doubleCounted(next).length > doubleCounted(data).length) {
    return refused('double-counted', 'This would count the same money twice.');
  }
  return done(next, id);
}

// A deletion mark under the occurrence's ID. Works with the account closed or the category gone.
export function skipItem(data, { ruleId, key, shown, today }, now) {
  const rule = liveRule(data, ruleId);
  if (!rule) return refused('not-found', 'That rule is not there.');
  if (ruleToken(rule) !== shown) return refused('changed-elsewhere', MOVED);
  const item = waitingItem(data, rule, key, today);
  if (!item) return refused('changed-elsewhere', 'That one was already accepted or skipped.');
  const problem = templateProblem(rule.template);
  if (problem) return refused('invalid', `${problem} Edit the rule first.`);
  const id = recurringEntryId(ruleId, key);
  const made = record(rule.template, item.date, id, now);
  // Times of long ago: an accept made anywhere, before or after this, beats it.
  made.updatedAt = SKIPPED;
  for (const group of groupsOf(spec('entries'))) if (made[group.time] !== undefined) made[group.time] = SKIPPED;
  made.deletedAt = SKIPPED;
  return done(withRecord(data, 'entries', made), id);
}

// Says that an entry already there is this time of the rule. Nothing is added; only the link is written.
export function answerItem(data, { ruleId, key, entryId, shown, today }, now) {
  const rule = liveRule(data, ruleId);
  if (!rule) return refused('not-found', 'That rule is not there.');
  if (ruleToken(rule) !== shown) return refused('changed-elsewhere', MOVED);
  const item = waitingItem(data, rule, key, today);
  if (!item) return refused('changed-elsewhere', 'That one was already accepted or skipped. Close this and look again.');
  if (!mayBe(data, { ...item, rule }, entryId)) {
    return refused('changed-elsewhere', 'That entry has changed since you looked. Look again.');
  }
  const old = data.entries.find(r => r.id === entryId);
  const made = editRecord(old, { answers: recurringEntryId(ruleId, key) }, spec('entries'), now);
  return done(withRecord(data, 'entries', made), entryId);
}

// Takes that back: the time waits again.
export function releaseItem(data, { entryId, occurrence }, now) {
  const old = data.entries.find(r => r.id === entryId);
  if (!old || !liveIds(data, manifest).get('entries').has(entryId) || old.answers !== occurrence) {
    return refused('changed-elsewhere', 'That has changed since you looked. Look again.');
  }
  return done(withRecord(data, 'entries', editRecord(old, { answers: undefined }, spec('entries'), now)), entryId);
}

export function skipOverdue(data, { today, ruleId, shown }, now) {
  const items = queue(data, today).due.filter(one => one.date < today && (!ruleId || one.rule.id === ruleId));
  const current = items.map(one => [one.rule.id, one.key, ruleToken(one.rule)]);
  if (!items.length || canonical(current) !== canonical(shown)) return refused('changed-elsewhere', MOVED);
  // Move the lower bound, preserving the anchor, weekend shifts and finite occurrence count.
  const changes = new Map();
  for (const { rule, keys } of items) changes.set(rule.id, keys.at(-1));
  const before = [];
  const recurringRules = data.recurringRules.map(rule => {
    const last = changes.get(rule.id);
    if (!last) return rule;
    const used = (rule.pattern.used ?? 0) + occurrences(rule.pattern, last).length;
    const pattern = { ...rule.pattern, from: addDays(last, 1), used };
    const updated = putRecord(rule, { pattern }, spec('recurringRules'), now);
    before.push({ id: rule.id, pattern: rule.pattern, shown: ruleToken(updated) });
    return updated;
  });
  return { ok: true, data: { ...data, recurringRules }, undo: { before } };
}

export function undoOverdue(data, { before }, now) {
  const wanted = new Map(before.map(one => [one.id, one]));
  for (const { id, shown } of before) {
    const rule = liveRule(data, id);
    if (!rule || ruleToken(rule) !== shown) return refused('changed-elsewhere', MOVED);
  }
  const recurringRules = data.recurringRules.map(rule => wanted.has(rule.id)
    ? putRecord(rule, { pattern: wanted.get(rule.id).pattern }, spec('recurringRules'), now) : rule);
  return { ok: true, data: { ...data, recurringRules } };
}
