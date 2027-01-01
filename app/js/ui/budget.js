// The budget: one month, its categories, and the windows that set amounts and change categories.

import {
  budgetOverrides, budgetView, categoryYear, coverSources, coversOf, readingOf, savedView, shiftMonth, yearReview,
} from '../budget.js';
import { NO_CATEGORY, accountList, filterRows, registerView } from '../view.js';
import { budgetYearCsv, monthlyCsv } from '../csv.js';
import { today } from '../draft.js';
import { plain } from '../forms.js';
import { parseCents, splitAnnualCents } from '../money.js';
import { hasBudget } from '../setupguide.js';
import { STARTER_CATEGORIES, addStarterCategories, depositCategories } from '../paycheckcommands.js';
import * as commands from '../register.js';
import { categoryLabels, nameKey } from '../view.js';
import { money } from '../wording.js';
import { MONTHS, chartNodes, chartTables, chartTitle, entryNodes, entryTables, monthName, readingTag } from './budgetchart.js';
import { newCategory } from './category.js';
import { deleteCategoryDialog, editCategoryDialog } from './categoryedit.js';
import { button, dialog, el, field, amountInput, select } from './dom.js';
import { table } from './print.js';

const NOT_SET = 'Not set';
const budgeted = cents => (cents === null ? NOT_SET : money(cents));

// {cents}: null for an empty box. {reason} where it is not an amount that can be budgeted.
function readBox(box) {
  if (!box.value.trim()) return { cents: null };
  const found = parseCents(box.value);
  if (!found.ok) return { reason: found.reason };
  return found.cents < 0 ? { reason: 'A budget amount cannot be below zero.' } : { cents: found.cents };
}
const timesTwelve = cents => (Number.isSafeInteger(cents * 12) ? cents * 12 : null);

// Sets the amount of one month, or the yearly amount of its year.
async function setDialog(app, categoryId, month) {
  const data = app.data();
  const year = month.slice(0, 4);
  const index = Number(month.slice(5)) - 1;
  const label = categoryLabels(data).get(categoryId) ?? 'Missing category';
  const row = () => {
    const view = budgetView(app.data(), month, { showArchived: true });
    return [...view.expense.rows, ...view.income.rows].find(r => r.id === categoryId);
  };
  const opened = row();
  const annual = opened?.annualCents ?? null;
  // The amount before covers: saving what is shown with them would count them twice.
  const own = opened?.source === 'month' ? opened.ownCents : null;
  const record = data.annualBudgets.find(r => r.id === `ab:${year}:${categoryId}`);

  const scope = select('scope', [['month', `${monthName(month)} only`], ['year', `Every month of ${year}`]],
    opened?.source === 'year' ? 'year' : 'month');

  // ---- one month
  const monthBox = amountInput('monthCents');
  if (own !== null) monthBox.value = plain(own);
  const monthNote = el('p', { class: 'note' });
  const sayMonth = () => {
    const read = readBox(monthBox);
    const times = read.cents === null || read.reason ? null : timesTwelve(read.cents);
    monthNote.textContent = [
      times === null ? '' : `× 12 = ${money(times)} a year.`,
      own === null ? '' : annual === null ? 'Leave empty to remove this amount.'
        : `Leave empty to go back to the yearly share, ${money(splitAnnualCents(annual, record?.remainderMonth ?? 1)[index])}.`,
      own === null && annual !== null ? 'An amount here takes the place of the yearly share for this month.' : '',
    ].filter(Boolean).join(' ');
  };
  monthBox.addEventListener('input', sayMonth);
  // Each cover of the month. Shown whatever the window is setting, as a cover belongs to the month either way.
  const covers = el('div', { class: 'fields' });
  const coverProblem = el('p', { class: 'problem', role: 'alert' });
  function drawCovers() {
    const list = coversOf(app.data(), categoryId, month);
    const labels = categoryLabels(app.data());
    covers.replaceChildren(...list.length ? [
      el('p', {}, `Covers in ${monthName(month)}, counted on top of the amount:`),
      el('ul', { class: 'overrides' }, list.map(one => {
        const text = `${one.cents < 0 ? '' : '+'}${money(one.cents)} ${one.cents < 0 ? 'to' : 'from'} ${
          labels.get(one.otherId) ?? 'Missing category'}`;
        return el('li', {}, text, one.inAmounts ? ' (already in this amount)' : [' · ',
          button('Take back', () => takeBack(one.id), { class: 'button small', 'aria-label': `Take back ${text}` })]);
      })),
      coverProblem,
    ] : []);
  }
  // Written at once. What is typed in the boxes is left as it is.
  async function takeBack(id) {
    const result = await app.gateway.write(commands.removeCover, { id }, 'Taking the cover back…');
    coverProblem.textContent = result.ok ? '' : app.gateway.refusal(result);
    if (!result.ok) await app.reload();
    drawCovers();
    // The button pressed is gone: on to the next one, or the box in use.
    (covers.querySelector('button') ?? (scope.value === 'year' ? perYear : monthBox)).focus();
  }
  drawCovers();
  const monthFields = el('div', { class: 'fields' }, field(`Amount for ${monthName(month)}`, monthBox), monthNote);

  // ---- the year: the box typed in last is the one that counts
  const perMonth = amountInput('perMonth');
  const perYear = amountInput('perYear');
  const rest = select('remainderMonth', MONTHS.map((name, i) => [String(i + 1), name]), String(record?.remainderMonth ?? 1));
  const yearNote = el('p', { class: 'note' });
  let typed = perYear;
  let touched = false;
  if (annual !== null) {
    perYear.value = plain(annual);
    perMonth.value = plain(Math.floor(annual / 12));
  }
  // {cents} of the year, null for empty, or {reason}.
  const readYear = () => {
    const read = readBox(typed);
    if (read.reason || read.cents === null || typed === perYear) return read;
    const times = timesTwelve(read.cents);
    return times === null ? { reason: 'This amount is too large.' } : { cents: times };
  };
  const sayYear = () => {
    const read = readYear();
    if (read.reason || read.cents === null) {
      yearNote.textContent = annual === null ? '' : 'Leave empty to remove the yearly amount.';
      return;
    }
    const shares = splitAnnualCents(read.cents, Number(rest.value));
    const other = shares[Number(rest.value) - 1];
    const usual = shares[Number(rest.value) % 12];
    yearNote.textContent = `${money(read.cents)} a year: ${money(usual)} a month${
      other === usual ? '.' : `, ${money(other)} in ${MONTHS[Number(rest.value) - 1]}.`}`;
  };
  perMonth.addEventListener('input', () => {
    typed = perMonth;
    touched = true;
    const read = readBox(perMonth);
    const times = read.cents === null || read.reason ? null : timesTwelve(read.cents);
    perYear.value = times === null ? '' : plain(times);
    sayYear();
  });
  perYear.addEventListener('input', () => {
    typed = perYear;
    touched = true;
    const read = readBox(perYear);
    perMonth.value = read.cents === null || read.reason ? '' : plain(Math.floor(read.cents / 12));
    sayYear();
  });
  rest.addEventListener('change', sayYear);

  // Month amounts of this year, which stand in place of the yearly one. Listed as they are now.
  let shown = [];
  let clear = false;
  const overrides = el('div', { class: 'fields' });
  function drawOverrides() {
    shown = budgetOverrides(app.data(), categoryId, Number(year));
    clear = false;
    const choice = (value, text) => {
      const radio = el('input', { type: 'radio', name: 'overrides', value });
      radio.checked = value === 'keep';
      radio.addEventListener('change', () => { clear = value === 'clear'; });
      return el('label', { class: 'check' }, radio, text);
    };
    overrides.replaceChildren(...shown.length ? [
      el('p', {}, `These months of ${year} have amounts of their own, which take the place of the yearly share:`),
      el('ul', { class: 'overrides' }, shown.map(o => el('li', {}, `${monthName(o.month)}: ${money(o.cents)}`))),
      choice('keep', 'Keep them'),
      choice('clear', 'Clear them, so that the yearly amount applies'),
    ] : []);
  }
  drawOverrides();
  const yearFields = el('div', { class: 'fields' },
    el('div', { class: 'charge-fields' }, field('A month', perMonth), field('A year', perYear)),
    field('Cents that do not divide go in', rest), yearNote, overrides);

  const show = () => {
    monthFields.hidden = scope.value !== 'month';
    yearFields.hidden = scope.value !== 'year';
  };
  scope.addEventListener('change', show);
  show();
  const openedMonth = monthBox.value;
  const openedRest = rest.value;
  sayMonth();
  sayYear();

  await dialog({
    title: `Budget for ${label}`, action: 'Set amount',
    body: [field('For', scope), monthFields, yearFields, covers],
    submit: async say => {
      const yearly = scope.value === 'year';
      const read = yearly ? readYear() : readBox(monthBox);
      if (read.reason) {
        say(read.reason);
        return false;
      }
      if (read.cents === null && (yearly ? annual : own) === null) {
        say('Enter an amount.');
        return false;
      }
      // Left as it was: nothing is written over what another tab may have set since.
      if (yearly ? annual !== null && !touched && rest.value === openedRest && !clear
        : own !== null && monthBox.value === openedMonth) return true;
      const result = await (yearly
        ? app.gateway.write(commands.setYearBudget, {
          categoryId, year: Number(year), cents: read.cents, remainderMonth: Number(rest.value),
          ...(shown.length && { clear, overrides: shown }),
        }, 'Setting the budget…')
        : app.gateway.write(commands.setMonthBudget, { categoryId, month, cents: read.cents }, 'Setting the budget…'));
      if (!result.ok) {
        if (result.overrides) {
          await app.reload();
          drawOverrides();
        }
        say(app.gateway.refusal(result));
        return false;
      }
      return true;
    },
  });
}

// Moves this month's budget to an overspent line.
async function coverDialog(app, targetId, month) {
  const view = budgetView(app.data(), month, { showArchived: true });
  const labels = categoryLabels(app.data());
  const short = 0 - view.expense.rows.find(r => r.id === targetId).line.remainingCents;
  const sources = coverSources(view, targetId);
  const open = sources.filter(one => !one.why);
  const from = select('source', [['', 'Choose…'], ...open.map(one => [one.id,
    `${labels.get(one.id)} (up to ${money(one.maxCents)})`])], '');
  const amount = amountInput('coverCents');
  amount.value = plain(short);
  await dialog({
    title: `Cover ${labels.get(targetId)}`, action: 'Cover',
    body: [el('p', {}, `Short by ${money(short)} in ${monthName(month)}. This moves this month’s budget only.`),
      field('Take it from', from), field('Amount', amount),
      sources.length > open.length && el('details', {},
        el('summary', {}, `Cannot be used (${sources.length - open.length})`),
        sources.filter(one => one.why).map(one => el('p', { class: 'note' }, `${labels.get(one.id)}: ${one.why}.`)))],
    submit: async say => {
      if (!from.value) {
        say(open.length ? 'Choose where to take it from.' : 'Nothing here can give any budget this month.');
        return false;
      }
      const read = readBox(amount);
      if (read.reason || !read.cents) {
        say(read.reason ?? 'Enter an amount above zero.');
        return false;
      }
      const result = await app.gateway.write(commands.coverOverspend,
        { month, targetId, sourceId: from.value, cents: read.cents, shortfallCents: short }, 'Moving the budget…');
      if (!result.ok) {
        await app.reload();
        say(app.gateway.refusal(result));
      }
      return result.ok;
    },
  });
}

// The amount planned to be saved into an account each month.
async function plannedDialog(app, row) {
  const box = amountInput('planned');
  if (row.plannedCents !== null) box.value = plain(row.plannedCents);
  await dialog({
    title: `Planned saving: ${row.name}`, action: 'Set',
    body: [el('p', { class: 'note' }, 'The same amount every month. Leave empty for none.'), field('Each month', box)],
    submit: async say => {
      const read = readBox(box);
      if (read.reason) {
        say(read.reason);
        return false;
      }
      const result = await app.gateway.write(commands.editAccount, { id: row.accountId, plannedSavingCents: read.cents },
        'Saving…');
      if (!result.ok) say(app.gateway.refusal(result));
      return result.ok;
    },
  });
}

// On first going over to Gross: what is worth doing, each its own choice.
async function grossOffer(app) {
  const data = app.data();
  const live = data.categories.filter(c => !c.deletedAt);
  const labels = categoryLabels(data);
  const takeHome = depositCategories(data).filter(id => !live.find(c => c.id === id)?.onlyIn);
  const have = new Set(live.map(c => nameKey(c.name)));
  // Once any category is for one reading only, the starter set has been seen.
  const missing = live.some(c => c.onlyIn) ? [] : STARTER_CATEGORIES.filter(([name]) => !have.has(nameKey(name)));
  if (!takeHome.length && !missing.length) return;
  const choice = (name, text) => {
    const box = el('input', { type: 'checkbox', name });
    box.checked = true;
    return [box, el('label', { class: 'check' }, box, text)];
  };
  const [mark, markLabel] = takeHome.length ? choice('markTakeHome',
    `Budget ${takeHome.map(id => labels.get(id)).join(', ')} in Take-home only (its expected amount is net pay)`) : [];
  const [add, addLabel] = missing.length ? choice('addStarter',
    `Add categories: ${missing.map(([name]) => name).join(', ')}`) : [];
  await dialog({
    title: 'Budgeting from gross pay', action: 'Do these', cancel: 'Not now',
    body: [markLabel, addLabel],
    submit: async say => {
      for (const [wanted, command, input] of [[mark, commands.setOnlyIn, { ids: takeHome, onlyIn: 'takeHome' }],
        [add, addStarterCategories, {}]]) {
        if (!wanted?.checked) continue;
        const result = await app.gateway.write(command, input, 'Saving…');
        if (!result.ok) {
          say(app.gateway.refusal(result));
          return false;
        }
      }
      return true;
    },
  });
}

export function budgetScreen(app) {
  let month = today().slice(0, 7);
  let showArchived = false;
  const title = el('h2', { tabindex: '-1' });
  // One line's year, or a month of its entries: {id, total, year, month}; null for the budget itself.
  let charting = null;
  const notice = el('p', { class: 'problem', role: 'alert' });
  const body = el('div');
  // Take-home or Gross: shown once there is a paycheck to make the difference.
  const readingBox = el('div', { class: 'reading' });
  function drawReading() {
    const data = app.data();
    const reading = readingOf(data);
    const wanted = reading === 'gross' || (data.paychecks ?? []).some(p => !p.deletedAt);
    readingBox.hidden = !wanted || Boolean(charting);
    const pick = (value, label) => button(label, async () => {
      if (readingOf(app.data()) === value) return;
      const result = await app.gateway.write(commands.setBudgetReading, { reading: value }, 'Changing the reading…');
      if (!result.ok) notice.textContent = app.gateway.refusal(result);
      else if (value === 'gross') await grossOffer(app);
      refocus(`reading:${value}`);
    }, { class: `button small ${reading === value ? 'primary' : ''}`, 'aria-pressed': String(reading === value),
      'data-key': `reading:${value}` });
    readingBox.replaceChildren(el('div', { class: 'actions' }, pick('takeHome', 'Take-home'), pick('gross', 'Gross')),
      el('p', { class: 'note' }, reading === 'gross'
        ? 'Gross: income is gross pay, and taxes and deductions are spending.'
        : 'Take-home: income is what reaches your accounts.'));
  }

  const archivedBox = el('input', { type: 'checkbox', name: 'showArchived' });
  archivedBox.addEventListener('change', () => {
    showArchived = archivedBox.checked;
    refresh();
  });
  const go = by => () => {
    month = shiftMonth(month, by);
    refresh();
  };
  // The year under review, or null for the months; and what is chosen for the year after, by category.
  let reviewing = null;
  const archivedLabel = el('label', { class: 'check' }, archivedBox, 'Show archived');
  const reviewButton = button('Year review', async () => {
    if (reviewing === null) {
      await app.reload();
      // The year on show, or early in a year, the one before.
      reviewing = Number(month.slice(0, 4)) - (month.slice(5) <= '06' ? 1 : 0);
    } else {
      reviewing = null;
    }
    refresh();
  }, { class: 'button small' });
  const previous = button('‹ Previous', () => step(-1), { class: 'button small' });
  const next = button('Next ›', () => step(1), { class: 'button small' });
  async function step(by) {
    if (charting) {
      if (charting.month) {
        charting.month = shiftMonth(charting.month, by);
        charting.year = Number(charting.month.slice(0, 4));
      } else {
        charting.year = Math.min(9998, Math.max(1900, charting.year + by));
      }
      refresh();
      return;
    }
    if (reviewing === null) {
      go(by)();
      return;
    }
    reviewing = Math.min(9998, Math.max(1900, reviewing + by));
    refresh();
  }
  const openSetup = () => {
    location.hash = '#setup';
    app.refresh();
  };
  const setupButton = button('Set up a budget', openSetup, { class: 'button small' });
  // Shown in place of the small button while there is no budget at all.
  const setupLead = el('div', { class: 'budget-total setup-lead' },
    el('p', {}, 'No budget yet. The guide builds one from a year of your bank files.'));
  const setupLeadButton = button('Set up a budget', openSetup, { class: 'button primary' });
  setupLead.append(setupLeadButton);
  // The floating button, in place of "New entry": a category, with an amount if one is typed, for what is on show.
  async function addLine() {
    const seen = charting ? charting.month : reviewing === null ? month : null;
    const year = Number(seen?.slice(0, 4) ?? charting?.year ?? reviewing);
    const amount = amountInput('amount');
    const scope = select('scope', [...(seen ? [['month', `${monthName(seen)} only`]] : []),
      ['monthly', `Each month of ${year}`], ['yearly', `All of ${year}`]], 'monthly');
    await newCategory(app, '', 'expense', '', { reuse: false, line: {
      fields: [field('Amount (optional)', amount), field('The amount is for', scope)],
      build: category => {
        const read = readBox(amount);
        if (read.reason) return { reason: read.reason };
        if (read.cents !== null && scope.value === 'monthly' && timesTwelve(read.cents) === null) {
          return { reason: 'This amount is too large.' };
        }
        return { command: commands.addBudgetLine,
          input: { category, cents: read.cents, scope: scope.value, month: seen, year } };
      },
    } });
    refresh();
  }
  // Out of a month's entries to the chart, and out of the chart to the budget.
  const backButton = button('‹ Budget', () => {
    if (charting.month) {
      const { month: seen } = charting;
      charting.month = null;
      refocus(`month:${seen}`);
      return;
    }
    const key = `${charting.total ? 'chart-total' : 'chart'}:${charting.id}`;
    charting = null;
    refocus(key);
  }, { class: 'button small', hidden: true });
  const printButton = button('Print', () => app.print(), { class: 'button small' });
  const node = el('section', { class: 'budget budget-page' },
    el('div', { class: 'register-head' }, el('a', { href: '#', class: 'back' }, '‹ Accounts'),
      el('div', { class: 'title' }, el('h2', {}, 'Budget')),
      backButton,
      reviewButton,
      setupButton,
      el('a', { href: '#categories', class: 'button small' }, 'Categories'),
      el('a', { href: '#payees', class: 'button small' }, 'Payees'),
      printButton),
    el('div', { class: 'month-nav' }, previous, title, next),
    readingBox, setupLead, archivedLabel, notice, body);
  title.setAttribute('aria-live', 'polite');

  // Back to the control that was used, which has been drawn again since.
  function refocus(key) {
    refresh();
    [...body.querySelectorAll('[data-key]')].find(n => n.getAttribute('data-key') === key)?.focus({ preventScroll: true });
  }

  function openChart(id, total) {
    charting = { id, total, year: Number(month.slice(0, 4)), month: null };
    refresh();
    title.focus();
  }
  const chartButton = (row, total) => button(total ? 'By month, with subcategories' : 'By month',
    () => openChart(row.id, total), {
      class: 'button small', 'data-key': `${total ? 'chart-total' : 'chart'}:${row.id}`,
      'aria-label': `${row.name}${total ? ' with subcategories' : ''}, by month`,
    });

  const chartFound = () => categoryYear(app.data(), charting.id, charting.year, { total: charting.total })
    ?? { id: charting.id, name: 'Missing category', kind: 'expense', categoryIds: [charting.id],
      months: Array.from({ length: 12 }, (_, i) => ({
        month: `${charting.year}-${String(i + 1).padStart(2, '0')}`, budgetedCents: null, spentCents: 0,
      })) };

  function drawChart() {
    const found = chartFound();
    if (charting.month) {
      body.replaceChildren(el('h3', {}, chartTitle(found)),
        ...entryNodes(app.data(), found, charting.month, (accountId, id) => app.openEntry(accountId, id),
          async id => { await app.openPaycheck(id); refresh(); }));
    } else {
      body.replaceChildren(...chartNodes(found, seen => {
        charting.month = seen;
        refresh();
        title.focus();
      }));
    }
  }

  const figure = (label, value, cls = '') => el('div', { class: `figure ${cls}` }, el('dt', {}, label), el('dd', {}, value));
  const figures = (kind, one) => el('dl', { class: 'figures' },
    ...(kind === 'income'
      ? [figure('Expected', budgeted(one.budgetedCents)), figure('Received', money(one.spentCents))]
      : [figure('Budgeted', budgeted(one.budgetedCents)), figure('Carried in', money(one.carriedCents)),
        figure('Spent', money(one.spentCents)),
        one.budgetedCents === null ? figure('Remaining', 'No amount set')
          : figure('Remaining', money(one.remainingCents), one.remainingCents < 0 ? 'over' : '')]));

  function sourceNote(row) {
    if (row.source === 'year') return `${money(row.annualCents)} a year`;
    if (row.source !== 'month') return '';
    const times = timesTwelve(row.ownCents);
    return `This month’s own amount (× 12 = ${times === null ? 'unknown' : money(times)})${
      row.annualCents === null ? '' : `, not the yearly ${money(row.annualCents)}`}`;
  }

  // Whether there is anywhere to cover an overspent line from.
  const coverable = (view, row) => row.kind === 'expense' && !row.missing && row.line.remainingCents < 0
    && coverSources(view, row.id).length > 0;

  function rowNode(row, view) {
    const rollover = el('input', { type: 'checkbox', name: 'rollover', 'data-key': `roll:${row.id}` });
    rollover.checked = row.rollover;
    rollover.addEventListener('change', async () => {
      const result = await app.gateway.write(commands.editCategory,
        { id: row.id, rollover: rollover.checked }, 'Updating the category…');
      notice.textContent = result.ok ? '' : app.gateway.refusal(result);
      refocus(`roll:${row.id}`);
    });
    const open = (key, run) => async () => {
      await run();
      refocus(key);
    };
    // Beside the name, on every line there is a category to change.
    const label = categoryLabels(app.data()).get(row.id) ?? row.name;
    const tools = !row.missing && !row.deleted && el('div', { class: 'line-tools' },
      button('Edit', open(`edit:${row.id}`, () => editCategoryDialog(app, row.id)),
        { class: 'button small', 'data-key': `edit:${row.id}`, 'aria-label': `Edit ${label}` }),
      button('Delete', open(`edit:${row.id}`, () => deleteCategoryDialog(app, row.id)),
        { class: 'button small danger', 'aria-label': `Delete ${label}` }));
    const source = sourceNote(row);
    if (row.otherReading) {
      return el('li', { class: `budget-row depth-${Math.min(row.depth, 3)}`, 'data-id': row.id },
        el('div', { class: 'budget-name' }, el('h4', {}, row.name), otherBadge(), tools),
        figures(row.kind, row.line));
    }
    return el('li', { class: `budget-row depth-${Math.min(row.depth, 3)}`, 'data-id': row.id },
      el('div', { class: 'budget-name' }, el('h4', {}, row.name),
        row.archived && el('span', { class: 'badge' }, 'Archived'),
        row.deleted && el('span', { class: 'badge warn' }, 'Deleted'), tools),
      source && el('p', { class: 'note' }, source),
      figures(row.kind, row.line),
      row.total && el('div', { class: 'subtotal' }, el('p', {}, `${row.name} with subcategories`),
        figures(row.kind, row.total), chartButton(row, true)),
      !row.missing && el('div', { class: 'budget-actions' },
        chartButton(row, false),
        coverable(view, row) && button('Cover', open(`set:${row.id}`, () => coverDialog(app, row.id, month)),
          { class: 'button small primary', 'aria-label': `Cover ${row.name}` }),
        button(row.source ? 'Change amount' : 'Set amount',
          open(`set:${row.id}`, () => setDialog(app, row.id, month)),
          { class: 'button small', 'data-key': `set:${row.id}`, 'aria-label': `Amount for ${row.name}` }),
        row.kind === 'expense' && el('label', { class: 'check' }, rollover, 'Carry over')));
  }

  const otherBadge = () => el('span', { class: 'badge' },
    `Budgeted in ${readingOf(app.data()) === 'gross' ? 'Take-home' : 'Gross'} only`);

  // Money put away, which is spending in neither reading.
  function savedNodes() {
    const found = savedView(app.data(), month);
    if (!found.rows.length) return [];
    const some = one => one.plannedCents || one.contributedCents || one.takenOutCents || one.employerCents;
    const lines = one => el('dl', { class: 'figures' },
      figure('Planned', budgeted(one.plannedCents)), figure('Put in', money(one.contributedCents)),
      one.takenOutCents !== 0 && figure('Taken out', money(one.takenOutCents)),
      one.employerCents !== 0 && figure('Employer', money(one.employerCents)));
    return [el('h3', {}, 'Saved'),
      el('p', { class: 'note' }, 'Money into savings, HSA and retirement accounts. It is not spending.'),
      el('ul', { class: 'budget-rows' }, found.rows.map(row => el('li', { class: 'budget-row saved-row' },
        el('div', { class: 'budget-name' }, el('h4', {}, row.name)), lines(row),
        row.accountId && el('div', { class: 'budget-actions' }, button('Set planned', async () => {
          await plannedDialog(app, row);
          refocus(`planned:${row.accountId}`);
        }, { class: 'button small', 'data-key': `planned:${row.accountId}`, 'aria-label': `Planned for ${row.name}` }))))),
      found.rows.some(some) && el('div', { class: 'budget-total' }, el('h3', {}, 'Total saved'), lines(found.totals))];
  }

  const totalsNode = (title, kind, totals) => el('div', { class: `budget-total ${kind}` },
    el('h3', {}, title), figures(kind, totals));

  const yearFigures = (kind, one) => el('dl', { class: 'figures' },
    figure(kind === 'income' ? 'Expected' : 'Budgeted', budgeted(one.budgetedCents)),
    figure(kind === 'income' ? 'Received' : 'Spent', money(one.spentCents)),
    figure('Difference', money(one.differenceCents), one.differenceCents < 0 ? 'over' : ''),
    ...(kind === 'income' ? [] : [figure('Covered by others', money(one.coveredByCents)),
      figure('Covered for others', money(one.coveredForCents))]));

  function yearRow(row) {
    const { annualCents, months } = row.next;
    return el('li', { class: `budget-row depth-${Math.min(row.depth, 3)}`, 'data-id': row.id },
      el('div', { class: 'budget-name' }, el('h4', {}, row.name),
        row.archived && el('span', { class: 'badge' }, 'Archived'),
        row.deleted && el('span', { class: 'badge warn' }, 'Deleted')),
      yearFigures(row.kind, row.line),
      row.total && el('div', { class: 'subtotal' }, el('p', {}, `${row.name} with subcategories`),
        yearFigures(row.kind, row.total)),
      row.otherReading && el('p', {}, otherBadge()),
      !row.missing && !row.otherReading && el('div', { class: 'year-next' },
        el('p', { class: 'note' }, `For ${reviewing + 1}, now ${annualCents === null ? 'not set' : `${money(annualCents)} a year`}${
          months.length ? `; ${months.length === 1 ? '1 month has its' : `${months.length} months have their`} own amount` : ''}.`)));
  }

  function showUncategorised() {
    const data = app.data();
    const [year, number] = month.split('-').map(Number);
    const dateTo = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
    const filters = { ...app.filters.get(), categoryId: NO_CATEGORY, dateFrom: `${month}-01`, dateTo };
    const accounts = accountList(data, { showClosed: true });
    const account = accounts.find(a => filterRows(data, registerView(data, a.id).rows, filters).shown) ?? accounts[0];
    app.filters.set(filters);
    app.uncategorisedAsked = account.id;
    location.hash = `#a/${account.id}`;
  }

  function drawYear() {
    const review = yearReview(app.data(), reviewing);
    const part = (heading, { rows, totals }, kind) => [el('h3', {}, heading),
      el('ul', { class: 'budget-rows' }, rows.map(yearRow)),
      el('div', { class: 'budget-total' }, el('h3', {}, `Total ${heading.toLowerCase()}`), yearFigures(kind, totals))];
    body.replaceChildren(
      el('p', { class: 'note' }, `How ${reviewing} went. Carry over is not counted.`),
      ...part('Expenses', review.expense, 'expense'),
      el('div', { class: 'uncategorised' }, el('h3', {}, 'Uncategorised'),
        el('dl', { class: 'figures' }, figure('Money out', money(review.uncategorised.outCents)),
          figure('Money in', money(review.uncategorised.inCents))),
        el('p', { class: 'note' }, 'Not in the totals here.')),
      ...part('Income', review.income, 'income'),
      review.notCopied && el('p', { class: 'note' }, `Not copied, being budgeted only in the other reading: ${
        review.notCopied.map(id => categoryLabels(app.data()).get(id) ?? 'a deleted category').join(', ')}.`) || '',
      el('div', { class: 'actions' },
        button('Export year (CSV)', () => app.download(budgetYearCsv(app.data(), reviewing),
          `budget-year-${reviewing}${readingTag(app.data()).file}.csv`, 'text/csv;charset=utf-8'), { class: 'button' }),
        button('Export by month (CSV)', () => app.download(monthlyCsv(app.data(), String(reviewing)),
          `category-by-month-${reviewing}${readingTag(app.data()).file}.csv`, 'text/csv;charset=utf-8'), { class: 'button' })),
      el('a', { href: `#setup/${reviewing}/budget`, class: 'button primary' }, 'Set amounts in budget setup'));
  }

  function refresh() {
    drawReading();
    if (app.budgetAsked) {
      month = app.budgetAsked;
      app.budgetAsked = null;
      reviewing = null;
      charting = null;
    }
    const some = hasBudget(app.data());
    const label = app.setup.get()?.active ? 'Continue budget setup' : 'Set up a budget';
    setupButton.textContent = label;
    setupLeadButton.textContent = label;
    setupButton.hidden = !some || Boolean(charting);
    setupLead.hidden = some || Boolean(charting);
    backButton.hidden = !charting;
    reviewButton.hidden = Boolean(charting);
    reviewButton.textContent = reviewing === null ? 'Year review' : 'Back to months';
    archivedLabel.hidden = reviewing !== null || Boolean(charting);
    const yearly = charting ? !charting.month : reviewing !== null;
    previous.setAttribute('aria-label', yearly ? 'Previous year' : 'Previous month');
    next.setAttribute('aria-label', yearly ? 'Next year' : 'Next month');
    if (charting) {
      backButton.textContent = charting.month ? '‹ Year chart' : '‹ Budget';
      title.textContent = charting.month ? monthName(charting.month) : String(charting.year);
      drawChart();
      return true;
    }
    if (reviewing !== null) {
      title.textContent = String(reviewing);
      drawYear();
      return true;
    }
    const view = budgetView(app.data(), month, { showArchived });
    title.textContent = monthName(month);
    archivedBox.checked = showArchived;
    const { outCents, inCents } = view.uncategorised;
    const part = (heading, rows, none) => [el('h3', {}, heading),
      rows.length ? el('ul', { class: 'budget-rows' }, rows.map(row => rowNode(row, view))) : el('p', { class: 'note' }, none)];
    body.replaceChildren(
      ...part('Expenses', view.expense.rows, 'No expense categories yet. Choose New budget line in New entry.'),
      el('div', { class: 'uncategorised' }, el('h3', {}, 'Uncategorised'),
        accountList(app.data(), { showClosed: true }).length > 0 && button('Show them', showUncategorised, { class: 'button small' }),
        el('dl', { class: 'figures' }, figure('Money out', money(outCents)), figure('Money in', money(inCents))),
        el('p', { class: 'note' }, 'Money out is in total spending; money in is in total income.')),
      totalsNode('Total expenses', 'expense', view.expense.totals),
      ...part('Income', view.income.rows, 'No income categories yet.'),
      totalsNode('Total income', 'income', view.income.totals),
      ...savedNodes().filter(Boolean));
    return true;
  }

  // What is on show, as tables.
  function printView() {
    if (charting) {
      const found = chartFound();
      return charting.month
        ? { title: `${chartTitle(found)}, ${monthName(charting.month)}`, notes: ['Entries of the month.'],
          tables: entryTables(app.data(), found, charting.month) }
        : { title: `${chartTitle(found)}, ${charting.year}`, notes: ['By month.'], tables: chartTables(found) };
    }
    return reviewing === null ? printMonth() : printYear();
  }

  const num = label => [label, 'num'];
  function printMonth() {
    const view = budgetView(app.data(), month, { showArchived });
    const labels = categoryLabels(app.data());
    const lines = (rows, cells) => rows.flatMap(row => [
      [labels.get(row.id) ?? row.name, ...cells(row.line)],
      ...(row.total ? [[`${labels.get(row.id) ?? row.name} with subcategories`, ...cells(row.total)]] : []),
    ]);
    const spending = one => [budgeted(one.budgetedCents), money(one.carriedCents), money(one.spentCents),
      money(one.remainingCents)];
    const income = one => [budgeted(one.budgetedCents), money(one.spentCents)];
    const { outCents, inCents } = view.uncategorised;
    return {
      title: `Budget, ${monthName(month)}`,
      notes: [readingTag(app.data()).words, showArchived ? 'Archived categories included.' : 'Archived categories with no money are left out.',
        'Money in no category is in the totals.'],
      tables: [
        table('Expenses', ['Category', num('Budgeted'), num('Carried in'), num('Spent'), num('Remaining')], [
          ...lines(view.expense.rows, spending),
          ['Uncategorised', '', '', money(outCents), ''],
          ['Total expenses', ...spending(view.expense.totals)],
        ]),
        table('Income', ['Category', num('Expected'), num('Received')], [
          ...lines(view.income.rows, income),
          ['Uncategorised', '', money(inCents)],
          ['Total income', ...income(view.income.totals)],
        ]),
      ],
    };
  }

  function printYear() {
    const review = yearReview(app.data(), reviewing);
    const labels = categoryLabels(app.data());
    const covers = ['Covered by others', 'Covered for others'];
    const part = (heading, { rows, totals }, loose, expense) => {
      const cells = one => [budgeted(one.budgetedCents), money(one.spentCents), money(one.differenceCents),
        ...(expense ? [money(one.coveredByCents), money(one.coveredForCents)] : [])];
      return table(heading, ['Category', ...[expense ? 'Budgeted' : 'Expected', expense ? 'Spent' : 'Received',
        'Difference', ...(expense ? covers : [])].map(num)], [
        ...rows.flatMap(row => [
          [labels.get(row.id) ?? row.name, ...cells(row.line)],
          ...(row.total ? [[`${labels.get(row.id) ?? row.name} with subcategories`, ...cells(row.total)]] : []),
        ]),
        [`Total ${heading.toLowerCase()}`, ...cells(totals)],
        ['Uncategorised (not in the totals)', '', money(loose), '', ...(expense ? ['', ''] : [])],
      ]);
    };
    return {
      title: `Budget year ${reviewing}`,
      notes: [readingTag(app.data()).words, 'Carry over is not counted.'],
      tables: [part('Expenses', review.expense, review.uncategorised.outCents, true),
        part('Income', review.income, review.uncategorised.inCents, false)],
    };
  }

  return { node, refresh, printView, addLine, pending: () => false, noteAdded: () => {} };
}
