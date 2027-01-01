import { yearReview } from '../budget.js';
import { splitAnnualCents } from '../money.js';
import { setYearBudgets } from '../register.js';
import { readAmount } from '../setupguide.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { MONTHS, monthName } from './budgetchart.js';
import { amountInput, button, dialog, el, field, select } from './dom.js';

const NOT_SET = 'Not set';

// "Food: $1.00 → $2.00, …" for a yearly amount.
function yearlyText(label, was, wasRemainder, cents, remainderMonth) {
  const shares = splitAnnualCents(cents, remainderMonth);
  const usual = shares[remainderMonth % 12];
  return `${label}: ${was === null ? NOT_SET : money(was)} → ${money(cents)}${
    was === cents && wasRemainder === remainderMonth ? ' (no change)' : ''}, ${money(usual)} a month${shares[remainderMonth - 1] === usual ? ''
    : `, ${money(shares[remainderMonth - 1])} in ${MONTHS[remainderMonth - 1]}`}`;
}

// The lines of one item, as it would be written with `clear`.
function itemLines(label, year, item, clear) {
  const { cents, remainderMonth, months, annualCents, annualRemainder, overrides } = item;
  const lines = [];
  if (cents !== null) lines.push(yearlyText(label, annualCents, annualRemainder, cents, remainderMonth));
  else if (annualCents !== null) {
    lines.push(`${label}: the yearly ${money(annualCents)} ${clear ? 'is removed'
      : 'stays, and applies to the months with no amount of their own'}`);
  }
  const there = new Map(overrides.map(one => [one.month, one.cents]));
  const copied = new Map(months.map(one => [`${year}-${one.mm}`, one.cents]));
  for (const month of [...new Set([...there.keys(), ...copied.keys()])].sort()) {
    const was = there.get(month);
    const to = copied.get(month);
    const name = `${label}, ${monthName(month)}`;
    if (was === undefined) lines.push(`${name}: ${NOT_SET} → ${money(to)}`);
    else if (!clear && !(item.typed && to !== undefined)) lines.push(`${name}: ${money(was)} stays${to === undefined ? '' : ` (last year’s is ${money(to)})`}`);
    else if (to === undefined) lines.push(`${name}: ${money(was)} is removed`);
    else lines.push(`${name}: ${money(was)} → ${money(to)}${was === to ? ' (no change)' : ''}`);
  }
  if (cents === null && months.length < 12) lines.push(`${label}: months not listed are not given an amount.`);
  return lines;
}

// Lists what would change, and writes it only when told to. True once written.
async function writeYear(app, year, categoryId, label, choice) {
  const review = yearReview(app.data(), year - 1);
  const row = [...review.expense.rows, ...review.income.rows].find(one => one.id === categoryId
    && !one.deleted && !one.missing && !one.otherReading);
  if (!row) {
    await dialog({ title: 'Category unavailable', action: 'Done', body: ['Close and reopen budget setup.'] });
    return false;
  }
  const { annualCents, months: overrides } = row.next;
  const annualRemainder = row.next.remainderMonth ?? 1;
  const item = { categoryId, label, annualCents, annualRemainder, overrides, months: [],
    cents: null, remainderMonth: Number(choice.rest.value) };
  const unclear = [];
  const wrong = [];
  if (choice.how === 'copy') {
    const { copy } = row;
    if (copy.shape === null) wrong.push(`${label}: there is no budget to copy.`);
    else {
      Object.assign(item, {
        cents: copy.annualCents, remainderMonth: copy.remainderMonth, months: copy.months,
      });
      for (const one of copy.unclear) unclear.push({ ...one, item, label, how: '' });
    }
  } else if (choice.how === 'year') {
    const read = readAmount(choice.amount.value);
    if (read.reason) wrong.push(`${label}: ${read.reason}`);
    else item.cents = read.cents;
  } else {
    choice.boxes.forEach((box, i) => {
      if (!box.value.trim()) return;
      const read = readAmount(box.value);
      if (read.reason) wrong.push(`${label}, ${MONTHS[i]}: ${read.reason}`);
      else item.months.push({ mm: String(i + 1).padStart(2, '0'), cents: read.cents });
    });
    if (!item.months.length && !wrong.length) wrong.push(`${label}: there is no amount to use.`);
  }
  item.typed = choice.how === 'months';
  const items = [item];
  if (wrong.length) {
    await dialog({
      title: 'Nothing to write yet', action: 'Done',
      body: wrong.map(text => el('p', {}, text)),
    });
    return false;
  }

  let clear = false;
  // Each item with the unclear months as chosen.
  const settled = () => items.map(({ label, ...item }) => ({
    ...item,
    months: [...item.months, ...unclear.filter(one => one.item.categoryId === item.categoryId && one.how)
      .filter(one => one.how !== 'none').map(one => ({ mm: one.mm, cents: one[one.how] }))],
  }));
  const list = el('ul', { class: 'overrides' });
  const draw = () => list.replaceChildren(...settled().flatMap((item, i) => (item.cents === null && !item.months.length
    ? [`${items[i].label}: nothing to write.`]
    : itemLines(items[i].label, year, item, clear))).map(text => el('li', {}, text)));
  const questions = unclear.map((one, i) => {
    const name = `${one.label}, ${monthName(`${year - 1}-${one.mm}`)}`;
    const pick = select(`unclear-${i}`, [['', 'Choose…'], ['standing', `As it stands: ${money(one.standing)}`],
      ...(one.before === null ? [] : [['before', `With the cover taken out: ${money(one.before)}`]]),
      ['none', one.item.cents === null ? 'No amount for this month' : 'Use the yearly share']], '');
    pick.addEventListener('change', () => {
      one.how = pick.value;
      draw();
    });
    return el('div', { class: 'fields' }, el('p', {}, `${name}: ${one.why}.`), field(`Copy for ${name}`, pick));
  });
  const radioChoice = (value, text) => {
    const radio = el('input', { type: 'radio', name: 'overrides', value });
    radio.checked = value === 'keep';
    radio.addEventListener('change', () => {
      clear = value === 'clear';
      draw();
    });
    return el('label', { class: 'check' }, radio, text);
  };
  draw();
  const present = items.some(item => item.overrides.length || (item.cents === null && item.annualCents !== null));
  return dialog({
    title: `Budget for ${year}`, action: 'Write these',
    body: [questions, list,
      present && [el('p', {}, `${year} already has amounts, listed above.`),
        radioChoice('keep', item.typed ? 'Keep amounts for months left blank. Typed amounts replace existing amounts.' : 'Keep the month amounts (a yearly amount chosen here still replaces the old one)'),
        radioChoice('clear', 'Replace them with what is chosen here')]],
    submit: async say => {
      if (unclear.some(one => !one.how)) {
        say('Choose what to copy for each month asked about.');
        return false;
      }
      const writing = settled().filter(item => item.cents !== null || item.months.length);
      if (!writing.length) return true;
      const result = await app.gateway.write(setYearBudgets,
        { year, items: writing.map(item => ({ ...item, clear })) }, 'Setting the budget…');
      if (!result.ok) {
        await app.reload();
        say(app.gateway.refusal(result));
      }
      return result.ok;
    },
  });
}

function copyLabel({ shape, annualCents, months, unclear }) {
  const count = months.length + unclear.length;
  const listed = `${count} month amount${count === 1 ? '' : 's'}`;
  if (shape === 'month') return `Copy budget: ${listed}, month by month`;
  return `Copy budget: ${money(annualCents)} a year${count ? ` and ${listed}` : ''}`;
}


export function nextBudget(app, source) {
  const year = source + 1;
  const review = yearReview(app.data(), source);
  const labels = categoryLabels(app.data());
  const rows = [...review.expense.rows, ...review.income.rows].filter(row =>
    !row.deleted && !row.missing && !row.otherReading);
  return el('details', {}, el('summary', {}, `Set individual amounts for ${year}`),
    rows.map(row => {
      const label = labels.get(row.id);
      return button(`Set ${year} amount for ${label}`, async () => {
        const how = select('next-method', [['copy', row.copy.shape === null ? 'Copy budget' : copyLabel(row.copy)],
          ['year', 'A year'], ['months', 'By month']], 'copy');
        const amount = amountInput('next-annual');
        const rest = select('next-remainder', MONTHS.map((name, i) => [String(i + 1), name]),
          String(row.next.remainderMonth ?? row.remainderMonth));
        const boxes = MONTHS.map((_, i) => amountInput(`next-month-${i + 1}`));
        const annual = el('div', {}, field('Yearly amount', amount), field('Remainder month', rest));
        const monthly = el('div', {}, boxes.map((box, i) => field(MONTHS[i], box)));
        const show = () => {
          annual.hidden = how.value !== 'year';
          monthly.hidden = how.value !== 'months';
        };
        how.addEventListener('change', show);
        show();
        if (await dialog({
          title: `${label} in ${year}`, action: 'Review amount',
          body: [field('Set from', how), annual, monthly],
          submit: () => writeYear(app, year, row.id, label, { how: how.value, amount, rest, boxes }),
        })) app.refresh();
      });
    }));
}
