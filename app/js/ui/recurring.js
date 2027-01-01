// The Recurring screen: what is due, what is coming, what was skipped, and the rules. Nothing posts by itself.

import { MONEY_TYPES } from '../schema.js';
import { amountFromInputs, splitAmountFromInput, today } from '../draft.js';
import { badDate, parseCharge, plain, resolveName } from '../forms.js';
import {
  addDays, AHEAD, DAY_NAMES, describePattern, FREQUENCIES, isReconciled, liveRules, MONTH_NAMES, patternProblem, preview,
  queue, referenceProblem, ruleProblem,
} from '../recurring.js';
import { acceptItem, answerItem, releaseItem, removeRule, ruleToken, saveRule, skipItem, skipOverdue, undoOverdue } from '../recurringcommands.js';
import { searchCategories } from '../suggest.js';
import { accountList, categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { categoryBox } from './category.js';
import { amountInput, button, dialog, el, field, input, select } from './dom.js';

const PAGE = 100;
const FREQUENCY_NAMES = {
  weekly: 'Weekly', monthlyDate: 'Monthly, by date', monthlyWeekday: 'Monthly, by weekday', yearly: 'Yearly',
  days: 'Every so many days',
};
const UNITS = { weekly: 'weeks', monthlyDate: 'months', monthlyWeekday: 'months', yearly: 'years', days: 'days' };

const accountName = (data, id) => data.accounts.find(a => a.id === id)?.name ?? 'a missing account';

// The amount as money leaves or arrives. `shape` is a rule's template or a record.
function amountText(shape) {
  if (!Number.isSafeInteger(shape?.amountCents)) return 'no amount';
  if (shape.type === 'transfer') return money(shape.amountCents);
  return shape.amountCents < 0 ? `Out ${money(0 - shape.amountCents)}` : `In ${money(shape.amountCents)}`;
}

function whatText(data, shape) {
  if (shape?.type === 'transfer') {
    return `Transfer ${accountName(data, shape.fromAccountId)} to ${accountName(data, shape.toAccountId)}`;
  }
  return `${shape?.payee || '(no payee)'} in ${accountName(data, shape?.accountId)}`;
}

// ---------------------------------------------------------------- splits

// A box for each split, typed in the entry's direction. `read(sign)` is {splits, total} or {reason}.
// With `pick`, each split's category can be changed: pick(split, i) gives {node, read() -> {id} or {reason}}.
function splitBoxes(data, splits, entryCents, pick) {
  const labels = categoryLabels(data);
  const sign = entryCents < 0 ? -1 : 1;
  const total = el('p', { class: 'note' });
  const boxes = splits.map((split, i) => {
    const box = amountInput(`split-${i}`);
    box.value = plain(split.amountCents * sign || 0);
    return box;
  });
  const picks = pick ? splits.map(pick) : [];
  function read() {
    const found = [];
    let sum = 0;
    for (const [i, box] of boxes.entries()) {
      const parsed = splitAmountFromInput(box.value, sign);
      if (!parsed.ok) return { reason: `${labels.get(splits[i].categoryId) ?? 'A split'}: ${parsed.reason}` };
      sum += parsed.cents;
      const where = picks[i]?.read() ?? { id: splits[i].categoryId };
      if (where.reason || !where.id) return { reason: where.reason ?? 'Each split needs a category.' };
      found.push({ ...splits[i], categoryId: where.id, amountCents: parsed.cents || 0 });
    }
    return Number.isSafeInteger(sum) ? { splits: found, total: sum } : { reason: 'The amounts are too large.' };
  }
  const say = () => {
    const found = read();
    total.textContent = found.reason ? '' : `Total: ${amountText({ amountCents: found.total })}`;
  };
  for (const box of boxes) box.addEventListener('input', say);
  say();
  const node = el('div', { class: 'fields' }, boxes.map((box, i) => [picks[i]?.node, field(
    `${picks[i] ? `Amount ${i + 1}` : labels.get(splits[i].categoryId) ?? 'Missing category'}${
      splits[i].memo ? ` (${splits[i].memo})` : ''}`, box,
  )]), total);
  return { node, read };
}

// The two boxes of an amount: {node, read() -> {cents} or {reason}}.
function outIn(cents) {
  const out = amountInput('outflow');
  const into = amountInput('inflow');
  if (Number.isSafeInteger(cents)) (cents < 0 ? out : into).value = plain(Math.abs(cents));
  return {
    node: el('div', { class: 'charge-fields' }, field('Out', out), field('In', into)),
    read() {
      const found = amountFromInputs(out.value, into.value);
      return found.ok ? { cents: found.cents } : { reason: found.reason };
    },
  };
}

function positive(box) {
  const found = amountFromInputs('', box.value);
  return found.ok ? (found.cents > 0 ? { cents: found.cents } : { reason: 'Enter an amount above zero.' })
    : { reason: found.reason };
}

// An entry already in the register, as it is offered for a repeating item.
const entryText = (data, record) => `${record.date} ${whatText(data, record)} · ${amountText(record)}${
  isReconciled(record) ? ' (reconciled)' : ''}`;

// A category chosen by typing: {node, read() -> {id} or {reason}}. An empty box reads as ''.
function categoryField(app, name, label, id, charge) {
  let chosen = { id: id ?? '', text: categoryLabels(app.data()).get(id) ?? '' };
  const box = categoryBox(app, { name, label, text: chosen.text, charge, onChange: (next, text) => { chosen = { id: next, text }; } });
  return {
    node: box.node,
    read: () => {
      if (!chosen.text) return { id: '' };
      const found = chosen.id || resolveName(searchCategories(app.data(), '', { charge }), chosen.text);
      return found ? { id: found } : { reason: 'Choose a category from the list, or clear the box.' };
    },
  };
}

// ---------------------------------------------------------------- accept and skip

// Accepts one waiting time, or with `record` brings back a skipped one.
async function acceptDialog(app, { rule, key, date: shownDate, record, match }) {
  const data = app.data();
  const source = record ?? rule.template;
  const transfer = source.type === 'transfer';
  const date = input('date', { type: 'date' });
  date.value = shownDate;
  const body = [el('p', {}, whatText(data, source)), match && el('p', { class: 'problem' },
    `This may already be in the register: ${entryText(data, match)}. Going on adds a second entry.`), field('Date', date)];
  let read;
  if (transfer) {
    const amount = amountInput('amount');
    amount.value = plain(source.amountCents);
    const charge = amountInput('charge');
    const charged = (source.chargeCents ?? 0) > 0;
    if (charged) charge.value = plain(source.chargeCents);
    // A payment into a loan may carry interest or a fee, typed from the statement, whether or not the rule has one.
    const loan = data.accounts.find(a => a.id === source.toAccountId)?.type === 'loan';
    const where = loan
      ? categoryField(app, 'chargeCategory', 'Interest or fee category', charged ? source.chargeCategoryId : '', true) : null;
    body.push(field('Amount', amount), loan ? [field('Interest or fee', charge), where.node,
      el('p', { class: 'note' }, 'From your statement; blank if none. The loan goes down by the amount less this.')]
      : charged && field('Transfer charge', charge));
    read = () => {
      const found = positive(amount);
      if (found.reason || !(loan || charged)) return found.reason ? found : { amountCents: found.cents };
      const parsed = parseCharge(charge.value);
      if (!parsed.ok) return { reason: parsed.reason };
      const out = { amountCents: found.cents, chargeCents: parsed.cents };
      if (!loan) return out;
      // With nothing charged, what is in the category box does not matter.
      const chosen = parsed.cents > 0 ? where.read() : { id: '' };
      return chosen.reason ? chosen : { ...out, chargeCategoryId: chosen.id };
    };
  } else if ((source.splits?.length ?? 0) > 1) {
    const splits = splitBoxes(data, source.splits, source.amountCents);
    body.push(splits.node);
    read = () => {
      const found = splits.read();
      return found.reason ? found : { amountCents: found.total, splits: found.splits };
    };
  } else {
    const amount = outIn(source.amountCents);
    body.push(amount.node);
    read = () => {
      const found = amount.read();
      return found.reason ? found : { amountCents: found.cents };
    };
  }
  const token = ruleToken(rule);
  await dialog({
    title: record ? 'Bring back' : 'Accept', action: record ? 'Bring back' : 'Accept', body,
    submit: async say => {
      const found = read();
      const problem = badDate(date.value) || found.reason;
      if (problem) {
        say(problem);
        return false;
      }
      const result = await app.gateway.write(acceptItem, {
        ruleId: rule.id, key, date: date.value, ...found, shown: token, bringBack: Boolean(record), today: today(),
        ...(match && { anyway: match.id }),
      }, 'Adding…');
      if (!result.ok) {
        await app.reload();
        say(app.gateway.refusal(result));
      }
      return result.ok;
    },
  });
  app.refresh();
}

async function skip(app, { rule, key, date }, say) {
  const token = ruleToken(rule);
  if (!await dialog({
    title: 'Skip this one?', action: 'Skip',
    body: [el('p', {}, `${date} ${whatText(app.data(), rule.template)} ${amountText(rule.template)}`),
      el('p', { class: 'note' }, 'Nothing is added. It can be brought back from the Skipped list.')],
  })) return;
  const result = await app.gateway.write(skipItem, { ruleId: rule.id, key, shown: token, today: today() }, 'Skipping…');
  if (!result.ok) {
    await app.reload();
    say(app.gateway.refusal(result));
  }
  app.refresh();
}

async function answer(app, { rule, key, match }, say) {
  const result = await app.gateway.write(answerItem,
    { ruleId: rule.id, key, entryId: match.id, shown: ruleToken(rule), today: today() }, 'Saving…');
  if (!result.ok) await app.reload();
  say(result.ok ? 'Done. Nothing was added. To take it back, use “Not this one” under “Already in the register”.'
    : app.gateway.refusal(result));
  app.refresh();
}

async function release(app, { record }, say) {
  const result = await app.gateway.write(releaseItem, { entryId: record.id, occurrence: record.answers }, 'Saving…');
  if (!result.ok) await app.reload();
  say(result.ok ? '' : app.gateway.refusal(result));
  app.refresh();
}

// ---------------------------------------------------------------- the rule window

const numbers = text => text.split(/[,;\s]+/).filter(Boolean);

function checks(name, options, held) {
  const boxes = options.map(([value, label]) => {
    const box = el('input', { type: 'checkbox', name, value: String(value) });
    box.checked = held.includes(value);
    return { value, box, node: el('label', { class: 'check' }, box, label) };
  });
  return {
    node: el('div', { class: 'check-grid' }, boxes.map(one => one.node)),
    boxes: boxes.map(one => one.box),
    read: () => boxes.filter(one => one.box.checked).map(one => one.value),
  };
}

// The fields of the schedule: {node, read()}. `read` gives a pattern as typed; patternProblem judges it.
function scheduleFields(held, editing, onChange) {
  const anchorDay = held.anchorDate;
  const [, month, day] = anchorDay.split('-').map(Number);
  const weekdayOf = new Date(`${anchorDay}T00:00:00Z`).getUTCDay();
  const frequency = select('frequency', FREQUENCIES.map(f => [f, FREQUENCY_NAMES[f]]), held.frequency);
  const interval = input('interval', { inputmode: 'numeric' });
  interval.value = String(held.interval);
  const unit = el('span', { class: 'note' });
  const weekdays = checks('weekday', DAY_NAMES.map((name, i) => [i, name]), held.weekdays ?? [weekdayOf]);
  const nths = checks('nth', [[1, 'First'], [2, 'Second'], [3, 'Third'], [4, 'Fourth'], ['last', 'Last']],
    held.nths ?? [Math.min(4, Math.ceil(day / 7))]);
  const days = input('days');
  days.value = (held.days ?? [day]).join(', ');
  const dates = input('dates');
  const two = n => String(n).padStart(2, '0');
  dates.value = (held.dates ?? [{ month, day }]).map(d => `${two(d.month)}-${two(d.day)}`).join(', ');
  const months = checks('month', MONTH_NAMES.map((name, i) => [i + 1, name]),
    held.months ?? MONTH_NAMES.map((_, i) => i + 1));
  const first = input('anchorDate', { type: 'date' });
  first.value = held.anchorDate;
  const weekend = select('weekend', [['keep', 'Keep the date'], ['before', 'Move to the Friday before'],
    ['after', 'Move to the Monday after']], held.weekend);
  const ends = select('ends', [['never', 'Never'], ['date', 'On a date'], ['count', 'After a number of times']],
    held.endRule.type);
  const endDate = input('endDate', { type: 'date' });
  endDate.value = held.endRule.date ?? '';
  const endCount = input('endCount', { inputmode: 'numeric' });
  endCount.value = String(held.endRule.count ?? '');
  const from = input('from', { type: 'date' });
  from.value = held.from ?? '';
  // Until typed in, the days follow the first date. An existing rule keeps its own.
  let ownDays = editing;
  let ownDates = editing;
  days.addEventListener('input', () => { ownDays = true; });
  dates.addEventListener('input', () => { ownDates = true; });
  first.addEventListener('change', () => {
    if (badDate(first.value)) return;
    if (!ownDays) days.value = String(Number(first.value.slice(8)));
    if (!ownDates) dates.value = first.value.slice(5);
  });
  const next = el('p', { class: 'note' });

  const group = (label, content) => el('div', { class: 'field', role: 'group', 'aria-label': label },
    el('span', {}, label), content);
  const parts = {
    weekly: group('On', weekdays.node),
    monthlyDate: field('Days of the month (such as 1, 15 or last)', days),
    monthlyWeekday: el('div', { class: 'fields' }, group('Which', nths.node), group('Weekday', el('div', {}))),
    yearly: field('Dates (month-day, such as 04-15)', dates),
  };
  // The weekday boxes are shared, and stand in whichever of the two parts is on show.
  const weekdaySlot = { weekly: parts.weekly, monthlyWeekday: parts.monthlyWeekday.children[1] };
  const endDateField = field('Last date', endDate);
  const endCountField = field('Number of times in all (skips count)', endCount);

  function read() {
    const type = frequency.value;
    const chosen = months.read();
    return {
      frequency: type, interval: /^\d+$/.test(interval.value.trim()) ? Number(interval.value) : 0,
      anchorDate: first.value,
      ...((type === 'weekly' || type === 'monthlyWeekday') && { weekdays: weekdays.read() }),
      ...(type === 'monthlyWeekday' && { nths: nths.read() }),
      ...(type === 'monthlyDate' && { days: numbers(days.value).map(d => (d.toLowerCase() === 'last' ? 'last' : Number(d))) }),
      ...(type === 'yearly' && { dates: numbers(dates.value).map(d => {
        const found = /^(\d{1,2})[-/](\d{1,2})$/.exec(d);
        return { month: Number(found?.[1]), day: Number(found?.[2]) };
      }) }),
      ...(chosen.length < 12 && { months: chosen }),
      weekend: weekend.value,
      endRule: ends.value === 'date' ? { type: 'date', date: endDate.value }
        : ends.value === 'count' ? { type: 'count', count: Number(endCount.value) } : { type: 'never' },
      // Emptying the box of a paused rule resumes it.
      ...(from.value ? { from: from.value } : held.from && { from: today() }),
    };
  }
  function draw() {
    const type = frequency.value;
    for (const [name, part] of Object.entries(parts)) part.hidden = name !== type;
    const slot = weekdaySlot[type];
    if (slot && !slot.contains(weekdays.node)) slot.append(weekdays.node);
    unit.textContent = `${UNITS[type]}`;
    endDateField.hidden = ends.value !== 'date';
    endCountField.hidden = ends.value !== 'count';
    const pattern = read();
    const coming = patternProblem(pattern) ? []
      : preview(pattern, pattern.from ?? (editing ? today() : pattern.anchorDate));
    next.textContent = coming.length ? `${editing ? 'Next' : 'First'} dates: ${coming.join(', ')}.` : '';
    onChange?.();
  }
  for (const control of [frequency, ends, weekend, first, from, endDate]) control.addEventListener('change', draw);
  for (const control of [interval, days, dates, endCount]) control.addEventListener('input', draw);
  for (const box of [...weekdays.boxes, ...nths.boxes, ...months.boxes]) box.addEventListener('change', draw);
  const node = el('div', { class: 'fields' },
    field('Repeats', frequency),
    el('div', { class: 'every' }, field('Every', interval), unit),
    parts.weekly, parts.monthlyDate, parts.monthlyWeekday, parts.yearly,
    el('details', {}, el('summary', {}, 'Only in some months'), months.node),
    field('First date', first), field('If a date falls on a weekend', weekend), field('Ends', ends),
    endDateField, endCountField,
    editing && field('A changed schedule applies from (empty: the earliest it can)', from),
    next);
  draw();
  return { node, read };
}

// A record as the template of a rule.
const fromRecord = record => (record.type === 'transfer' ? {
  type: 'transfer', fromAccountId: record.fromAccountId, toAccountId: record.toAccountId, amountCents: record.amountCents,
  chargeCents: record.chargeCents ?? 0, chargeCategoryId: record.chargeCategoryId ?? '', memo: record.memo ?? '',
} : {
  type: 'entry', accountId: record.accountId, payee: record.payee ?? '', memo: record.memo ?? '',
  amountCents: record.amountCents, splits: structuredClone(record.splits ?? []),
});

// The first monthly date after `date` that is not before `now`: the entry itself must not come up as due.
export function nextMonthly(date, now) {
  const [year, month, day] = date.split('-').map(Number);
  for (let i = 1; ; i += 1) {
    const last = new Date(Date.UTC(year, month - 1 + i + 1, 0)).getUTCDate();
    const found = new Date(Date.UTC(year, month - 1 + i, Math.min(day, last))).toISOString().slice(0, 10);
    if (found >= now) return { anchorDate: found, days: [day] };
  }
}

// A new rule, one edited (`rule`), or one started from an entry (`entry`).
export async function ruleDialog(app, { rule, entry } = {}) {
  const data = app.data();
  const template = rule?.template ?? (entry ? fromRecord(entry) : { type: 'entry', splits: [] });
  const readable = rule?.pattern && !patternProblem(rule.pattern);
  const start = entry ? nextMonthly(entry.date, today()) : { anchorDate: today() };
  // A start still to come is shown, as the rule is paused until then. One gone by is left out: it asks for nothing.
  const held = readable ? { ...rule.pattern, from: rule.pattern.from > today() ? rule.pattern.from : undefined } : {
    frequency: 'monthlyDate', interval: 1, weekend: 'keep', endRule: { type: 'never' }, ...start,
  };
  const type = select('type', [['entry', 'Entry'], ['transfer', 'Transfer']], template.type ?? 'entry');
  const open = accountList(data).filter(a => a.type !== 'bitcoin');
  const accountSelect = (name, id) => {
    const usable = name === 'accountId' ? open.filter(a => MONEY_TYPES.includes(a.type)) : open;
    const options = [['', 'Choose…'], ...usable.map(a => [a.id, a.name])];
    // One now closed is still shown, so that it is not changed without being seen.
    if (id && !open.some(a => a.id === id)) options.push([id, `${accountName(data, id)} (closed)`]);
    return select(name, options, id ?? '');
  };
  // ---- an entry
  const account = accountSelect('accountId', template.accountId);
  const payee = input('payee');
  payee.value = template.payee ?? '';
  const many = (template.splits?.length ?? 0) > 1 || Boolean(template.splits?.[0]?.memo);
  const amounts = many ? null : outIn(template.type === 'entry' ? template.amountCents : undefined);
  const spent = many ? null : categoryField(app, 'category', 'Category', template.splits?.[0]?.categoryId);
  const splits = many ? splitBoxes(data, template.splits, template.amountCents,
    (split, i) => categoryField(app, `split-category-${i}`, `Category ${i + 1}`, split.categoryId)) : null;
  const entryFields = el('div', { class: 'fields' }, field('Account', account), field('Payee', payee),
    many ? splits.node : [spent.node, amounts.node]);

  // ---- a transfer
  const fromAccount = accountSelect('fromAccountId', template.fromAccountId);
  const toAccount = accountSelect('toAccountId', template.toAccountId);
  const amount = amountInput('amount');
  if (template.type === 'transfer' && template.amountCents > 0) amount.value = plain(template.amountCents);
  const charge = amountInput('charge');
  if (template.chargeCents > 0) charge.value = plain(template.chargeCents);
  const charged = categoryField(app, 'chargeCategory', 'Charge category', template.chargeCategoryId, true);
  const transferFields = el('div', { class: 'fields' }, field('From', fromAccount), field('To', toAccount),
    field('Amount', amount), field('Transfer charge (optional)', charge), charged.node);

  const memo = input('memo');
  memo.value = template.memo ?? '';
  const show = () => {
    entryFields.hidden = type.value !== 'entry';
    transferFields.hidden = type.value !== 'transfer';
  };
  type.addEventListener('change', show);
  show();
  const schedule = scheduleFields(held, Boolean(readable));

  function readTemplate() {
    if (type.value === 'transfer') {
      const found = positive(amount);
      if (found.reason) return found;
      const parsed = parseCharge(charge.value);
      if (!parsed.ok) return { reason: parsed.reason };
      const where = charged.read();
      if (where.reason) return where;
      return { template: {
        type: 'transfer', fromAccountId: fromAccount.value, toAccountId: toAccount.value, amountCents: found.cents,
        chargeCents: parsed.cents, chargeCategoryId: parsed.cents > 0 ? where.id : '', memo: memo.value,
      } };
    }
    const base = { type: 'entry', accountId: account.value, payee: payee.value, memo: memo.value };
    if (many) {
      const found = splits.read();
      return found.reason ? found : { template: { ...base, amountCents: found.total, splits: found.splits } };
    }
    const found = amounts.read();
    if (found.reason) return found;
    const where = spent.read();
    if (where.reason) return where;
    return { template: {
      ...base, amountCents: found.cents,
      splits: where.id ? [{ categoryId: where.id, amountCents: found.cents, memo: '' }] : [],
    } };
  }

  await dialog({
    title: rule ? 'Edit rule' : 'New repeating entry', action: rule ? 'Update' : 'Add rule',
    body: [!rule && field('Kind', type), entryFields, transferFields, field('Memo', memo), schedule.node],
    submit: async say => {
      const found = readTemplate();
      const pattern = schedule.read();
      const problem = found.reason || patternProblem(pattern) || referenceProblem(app.data(), found.template);
      if (problem) {
        say(problem);
        return false;
      }
      const result = await app.gateway.writeAsking(saveRule, {
        ...(rule && { id: rule.id, shown: ruleToken(rule) }), template: found.template, pattern, today: today(),
      }, {
        doing: 'Saving the rule…', title: 'Change the schedule?', action: 'Change it',
        describe: asked => [`Not offered: ${asked.dates.slice(0, 12).join(', ')}${
          asked.dates.length > 12 ? ` and ${asked.dates.length - 12} more` : ''}.`],
      });
      if (!result.ok && result.code !== 'cancelled') say(app.gateway.refusal(result));
      return result.ok;
    },
  });
  app.refresh();
}

async function remove(app, rule, waiting, say) {
  if (!await dialog({
    title: 'Remove this rule?', action: 'Remove', danger: true,
    body: [el('p', {}, `${whatText(app.data(), rule.template)} ${amountText(rule.template)}`),
      el('p', {}, 'Entries already added are kept.'),
      waiting > 0 && el('p', {}, `${waiting} due and not yet accepted will leave the list.`)],
  })) return;
  const result = await app.gateway.write(removeRule, { id: rule.id }, 'Removing the rule…');
  if (!result.ok) say(app.gateway.refusal(result));
  app.refresh();
}

// ---------------------------------------------------------------- the screen

export function recurringScreen(app) {
  const notice = el('p', { class: 'notice', role: 'status' });
  const say = text => { notice.textContent = text; };
  const limits = { due: PAGE, upcoming: PAGE, skipped: PAGE, answered: PAGE };
  const slots = {
    due: el('div'), upcoming: el('div'), answered: el('details', {}), skipped: el('details', {}), rules: el('div'),
  };
  const node = el('section', { class: 'recurring' },
    el('a', { href: '#', class: 'back' }, '‹ Accounts'),
    el('div', { class: 'pane-head' }, el('h2', {}, 'Recurring'),
      button('Add rule', () => ruleDialog(app), { class: 'button primary' })),
    notice, slots.due, slots.upcoming, slots.rules, slots.skipped, slots.answered);

  const paged = (name, items, row) => [
    el('ul', { class: 'budget-rows' }, items.slice(0, limits[name]).map(row)),
    items.length > limits[name] && button(`Show more (${items.length - limits[name]} not shown)`, () => {
      limits[name] += PAGE;
      refresh();
    }),
  ];

  const actions = (...buttons) => el('div', { class: 'budget-actions' }, buttons);
  const itemRow = (data, first = new Set()) => one => {
    const { rule } = one;
    const label = `${one.date} ${whatText(data, rule.template)}`;
    return el('li', { class: 'budget-row', 'data-item': `${rule.id}:${one.key}` },
      el('div', { class: 'budget-name' }, el('strong', {}, one.date),
        one.date < today() && el('span', { class: 'badge warn' }, 'Overdue')),
      el('p', {}, whatText(data, rule.template), ' · ', amountText(rule.template),
        one.date !== one.key && el('span', { class: 'note' }, ` (scheduled ${one.key})`)),
      one.problem && el('p', { class: 'problem' }, one.problem),
      one.match && el('p', { class: 'problem' }, `Already in the register? ${entryText(data, one.match)}`),
      actions(
        one.match && button('It is this one', () => answer(app, one, say),
          { class: 'button small primary', 'data-action': 'answer', 'aria-label': `It is this one: ${label}` }),
        !one.problem && button(one.match ? 'Accept anyway' : 'Accept', () => acceptDialog(app, one), {
          class: `button small${one.match ? '' : ' primary'}`, 'data-action': 'accept',
          'aria-label': `${one.match ? 'Accept anyway' : 'Accept'} ${label}`,
        }),
        first.has(one) && skipButton(rule),
        first.has(one) && button('Delete rule', () => remove(app, rule,
          queue(data, today()).due.filter(item => item.rule.id === rule.id).length, say),
          { class: 'button small danger' }),
        button('Skip', () => skip(app, one, say),
          { class: 'button small', 'data-action': 'skip', 'aria-label': `Skip ${label}` })));
  };

  let overdue = [];
  let lastSkip;
  const undo = button('Undo overdue skips', async () => {
    const result = await app.gateway.write(undoOverdue, lastSkip, 'Undoing skips…');
    if (!result.ok) say(app.gateway.refusal(result));
    lastSkip = undefined;
    app.refresh();
  });
  function skipButton(rule) {
    const items = rule ? overdue.filter(one => one.rule.id === rule.id) : overdue;
    if (!items.length) return null;
    const shown = items.map(one => [one.rule.id, one.key, ruleToken(one.rule)]);
    const label = `Skip overdue for ${rule ? 'this rule' : 'all rules'} (${items.length})`;
    return button(label, async () => {
      if (!await dialog({
        title: label + '?', action: 'Skip',
        body: [el('p', {}, 'Only dates before today will be skipped. Undo this group here before leaving. Entries are kept.')],
      })) return;
      const result = await app.gateway.write(skipOverdue, { today: today(), ruleId: rule?.id, shown }, 'Skipping…');
      if (!result.ok) say(app.gateway.refusal(result));
      else lastSkip = result.undo;
      app.refresh();
    }, { class: 'button small' });
  }

  function refresh() {
    const data = app.data();
    const found = queue(data, today());
    overdue = found.due.filter(one => one.date < today());
    const first = new Set(new Map([...found.due].reverse().map(one => [one.rule.id, one])).values());
    slots.due.replaceChildren(el('h3', {}, `Due (${found.due.length})`),
      ...[lastSkip && undo, skipButton()].filter(Boolean),
      ...(found.due.length ? paged('due', found.due, itemRow(data, first)).filter(Boolean)
        : [el('p', { class: 'note' }, 'Nothing is due.')]));
    slots.upcoming.replaceChildren(el('h3', {}, `Upcoming, to ${addDays(today(), AHEAD)} (${found.upcoming.length})`),
      ...(found.upcoming.length ? paged('upcoming', found.upcoming, itemRow(data)).filter(Boolean)
        : [el('p', { class: 'note' }, `Nothing in the next ${AHEAD} days.`)]));

    const rules = liveRules(data);
    slots.rules.replaceChildren(el('h3', {}, `Rules (${rules.length})`), el('ul', { class: 'budget-rows' }, rules.map(rule => {
      const problem = ruleProblem(data, rule);
      const waiting = found.due.filter(one => one.rule.id === rule.id).length;
      const what = whatText(data, rule.template);
      return el('li', { class: 'budget-row', 'data-rule': rule.id },
        el('strong', {}, what), el('p', {}, amountText(rule.template)),
        el('p', { class: 'note' }, describePattern(rule.pattern)),
        problem && el('p', { class: 'problem' }, problem),
        actions(
          button('Edit', () => ruleDialog(app, { rule }),
            { class: 'button small', 'data-action': 'edit-rule', 'aria-label': `Edit ${what}` }),
          button('Delete rule', () => remove(app, rule, waiting, say),
            { class: 'button small danger', 'data-action': 'remove-rule', 'aria-label': `Delete rule for ${what}` })));
    })));

    slots.answered.hidden = !found.answered.length;
    const twice = found.answered.filter(one => one.twice).length;
    if (twice) slots.answered.open = true;
    slots.answered.replaceChildren(el('summary', {}, `Already in the register (${found.answered.length})${
      twice ? `: ${twice} may be counted twice` : ''}`),
    ...paged('answered', found.answered, one => el('li', { class: 'budget-row' },
      el('p', {}, el('strong', {}, one.key), ` is ${entryText(data, one.record)}`),
      one.twice && el('p', { class: 'problem' },
        'Another entry also stands for this one, so it may be counted twice. Delete one of them in the register.'),
      actions(button('Not this one', () => release(app, one, say),
        { class: 'button small', 'data-action': 'release', 'aria-label': `Not this one: ${one.key} ${whatText(data, one.record)}` }))))
      .filter(Boolean));

    slots.skipped.hidden = !found.skipped.length;
    slots.skipped.replaceChildren(el('summary', {}, `Skipped or deleted (${found.skipped.length})`),
      ...paged('skipped', found.skipped, one => el('li', { class: 'budget-row' },
        el('p', {}, el('strong', {}, one.date), ` ${whatText(data, one.record)} · ${amountText(one.record)}`),
        actions(button('Bring back', () => acceptDialog(app, one),
          { class: 'button small', 'data-action': 'bring-back', 'aria-label': `Bring back ${one.date} ${whatText(data, one.record)}` }))))
        .filter(Boolean));
    return true;
  }

  return { node, refresh, pending: () => false };
}
