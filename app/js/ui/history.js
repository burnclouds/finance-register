// History: the years, one year, a month or a week, and the entries behind any figure. Each step remembers the control
// it was opened by, to go back to it.

import { today } from '../draft.js';
import {
  behind, byCategory, byPayee, filled, historyRecords, monthRange, monthsOfYear, top, weeksOf, weeksStarting,
  within, yearRange, yearToDate, yearsOf,
} from '../history.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { button, el } from './dom.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
const PAGE = 200;
const PAYEES = 10;
const MEASURES = { spending: 'Spending', income: 'Income', net: 'Net' };
const BLANK = '—';

const monthName = month => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
const weekName = week => `${week.from} to ${week.to}${week.part ? ' (part week)' : ''}`;
const entries = count => `${count} ${count === 1 ? 'entry' : 'entries'}`;

export function historyScreen(app) {
  const title = el('h2', { tabindex: '-1' });
  const body = el('div');
  const backSlot = el('div');
  const node = el('section', { class: 'history' },
    el('div', { class: 'register-head' }, el('a', { href: '#', class: 'back' }, '‹ Accounts'),
      el('div', { class: 'title' }, title), backSlot),
    body);

  const stack = [{ level: 'years', title: 'History' }];
  // Worked out once for each state of the data.
  let held = { data: null };
  const read = () => {
    const data = app.data();
    if (held.data !== data) held = { data, records: historyRecords(data), labels: categoryLabels(data) };
    return held;
  };
  const view = () => stack[stack.length - 1];

  const keyed = key => [...node.querySelectorAll('[data-key]')].find(n => n.getAttribute('data-key') === key);

  function open(next, key) {
    stack.push({ ...next, from_: key });
    refresh();
    title.focus();
  }
  function back() {
    const { from_: key } = stack.pop();
    refresh();
    keyed(key)?.focus();
  }

  const tap = (key, label, next, attrs = {}) => button(label, () => open(next, key),
    { class: 'tap', 'data-key': key, ...attrs });

  // ---- places to go
  const entriesOf = (range, label, what = {}) => ({
    level: 'entries', ...range, ...what,
    title: `${what.name ?? MEASURES[what.measure ?? 'net']}, ${label}`, limit: PAGE,
  });
  const yearView = year => ({ level: 'year', year, ...yearRange(year), title: year });
  const monthView = month => ({ level: 'month', ...monthRange(month), title: monthName(month) });
  const weekView = week => ({ level: 'week', from: week.from, to: week.to, title: weekName(week) });

  // Spending, income and net of one period. Each opens what makes it up; with no entries each is blank.
  function figures(period, label, keyBase) {
    return el('dl', { class: 'figures' }, Object.entries(MEASURES).map(([measure, name]) => {
      const cents = period[`${measure}Cents`];
      const range = { from: period.from, to: period.to };
      return el('div', { class: 'figure' }, el('dt', {}, name), el('dd', {}, period.count
        ? tap(`${keyBase}:${measure}`, money(cents), entriesOf(range, label, { measure }),
          { 'aria-label': `${name}, ${label}: ${money(cents)}` })
        : BLANK));
    }));
  }

  const card = (...children) => el('li', { class: 'budget-row' }, ...children);
  const list = (...children) => el('ul', { class: 'budget-rows' }, ...children);

  // One card for a month or a week, with a bar of its spending against the largest of them.
  function periodCard(period, label, next, key, most) {
    return card(
      el('h4', {}, tap(key, label, next)),
      !period.count && el('p', { class: 'note' }, 'No entries'),
      period.count > 0 && el('p', { class: 'note' }, entries(period.count)),
      figures(period, label, key),
      period.count > 0 && most > 0 && period.spendingCents > 0
        && el('progress', { max: most, value: period.spendingCents, 'aria-hidden': 'true' }));
  }
  const most = periods => Math.max(0, ...periods.map(p => p.spendingCents ?? 0));

  function compared(records) {
    const day = today();
    const { now, before, startsLate } = yearToDate(records, day);
    const side = (period, label, key) => el('div', {}, el('h4', {}, label), figures(period, label, key));
    const change = Object.entries(MEASURES).map(([measure, name]) => {
      const [a, b] = [now[`${measure}Cents`], before[`${measure}Cents`]];
      const difference = a === null || b === null ? null : a - b;
      return el('div', { class: 'figure' }, el('dt', {}, `${name} change`),
        el('dd', {}, difference === null ? BLANK : `${difference > 0 ? '+' : ''}${money(difference)}`));
    });
    return el('div', { class: 'budget-total compared' }, el('h3', {}, 'This year to date'),
      side(now, `${now.from} to ${now.to}`, 'ytd:now'),
      side(before, `${before.from} to ${before.to}`, 'ytd:before'),
      !before.count && el('p', { class: 'note' }, 'Nothing is recorded for that stretch of last year.'),
      startsLate && el('p', { class: 'note' },
        `Records start on ${startsLate}, so last year’s figures do not cover the whole stretch.`),
      el('dl', { class: 'figures' }, change));
  }

  function ranking(heading, key, periods, by, name, viewOf) {
    const found = top(periods, by);
    return el('div', {}, el('h4', {}, heading), found.length
      ? el('ol', { class: 'ranking' }, found.map(p => el('li', {},
        tap(`${key}:${p.from}`, `${name(p)}: ${by === 'costliest' ? money(p.spendingCents) : entries(p.count)}`,
          viewOf(p)))))
      : el('p', { class: 'note' }, 'None.'));
  }

  // By category or payee. Lines of one side add up to that side's figure.
  function breakdown(heading, lines, range, label, side, kind, shown = lines.length) {
    const { labels, records } = read();
    const names = new Map(kind === 'payee' ? within(records, range).map(r => [r.payeeKey, r.payee]).reverse() : []);
    const nameOf = key => (kind === 'payee' ? names.get(key)
      : key === null ? 'Uncategorised' : labels.get(key) ?? 'Missing category');
    return [el('h3', {}, heading), lines.length ? list(lines.slice(0, shown).map(line => {
      const name = nameOf(line.key);
      const what = kind === 'payee' ? { payeeKey: line.key } : { categoryId: line.key };
      return card(tap(`${kind}:${side}:${line.key}`, el('span', { class: 'history-line' },
        el('span', {}, name), el('span', {}, money(line.cents))),
      entriesOf(range, label, { measure: side, name: `${MEASURES[side]}: ${name}`, ...what }),
      { class: 'tap history-line' }));
    })) : el('p', { class: 'note' }, 'None.')];
  }

  function breakdowns(at, records) {
    const range = { from: at.from, to: at.to };
    const categories = byCategory(records);
    const payees = byPayee(records);
    const payeeLines = side => {
      const all = at[`all_${side}`] === true;
      const lines = payees[side];
      const heading = `${MEASURES[side]} by payee`;
      return [...breakdown(heading, lines, range, at.title, side, 'payee', all ? lines.length : PAYEES),
        !all && lines.length > PAYEES && button(`Show all ${lines.length} payees`, () => {
          at[`all_${side}`] = true;
          refresh();
          keyed(`payee:${side}:${lines[PAYEES].key}`)?.focus();
        }, { class: 'button small', 'aria-label': `Show all ${lines.length}, ${heading.toLowerCase()}` })];
    };
    return [
      ...breakdown('Spending by category', categories.spending, range, at.title, 'spending', 'category'),
      ...breakdown('Income by category', categories.income, range, at.title, 'income', 'category'),
      ...payeeLines('spending'), ...payeeLines('income'),
    ];
  }

  const totals = (at, records) => {
    const [whole] = filled(records, [{ from: at.from, to: at.to }]);
    return el('div', { class: 'budget-total' }, el('h3', {}, 'Total'),
      el('p', { class: 'note' }, whole.count ? entries(whole.count) : 'No entries'),
      figures(whole, at.title, 'total'));
  };

  const draw = {
    years() {
      const { records } = read();
      if (!records.length) {
        return [el('p', { class: 'note' },
          'Nothing to show yet. Spending and income appear here once there are entries; transfers count only by their charges.')];
      }
      const years = filled(records, yearsOf(records).reverse().map(yearRange)).reverse();
      const largest = most(years);
      return [compared(records), el('h3', {}, 'Years'),
        list(years.map(y => periodCard(y, y.from.slice(0, 4), yearView(y.from.slice(0, 4)), `year:${y.from}`, largest))),
        el('p', { class: 'note' }, 'Money moved between your accounts is not counted, only its charges.')];
    },
    year(at) {
      const { data, records } = read();
      const mine = within(records, at);
      const months = filled(mine, monthsOfYear(at.year).map(monthRange));
      // Whole weeks, so from all the records: the last may run into January.
      const weeks = filled(records, weeksStarting(at, data)).filter(w => w.count);
      const largest = most(months);
      const largestWeek = most(weeks);
      const monthOf = p => monthName(p.from.slice(0, 7));
      const weeksBox = el('details', {},
        el('summary', { 'data-key': 'weeks' }, `Weeks (${weeks.length} with entries)`),
        el('p', { class: 'note' }, `A week belongs to the year it starts in, so the weeks may not add up to ${at.year}. `
          + 'Weeks with no entries are left out.'),
        list(weeks.map(w => periodCard(w, weekName(w), weekView(w), `week:${w.from}`, largestWeek))));
      weeksBox.open = at.weeksOpen === true;
      weeksBox.addEventListener('toggle', () => { at.weeksOpen = weeksBox.open; });
      return [
        at.year === today().slice(0, 4) && compared(records),
        totals(at, mine),
        el('h3', {}, 'Costliest and busiest'),
        ranking('Costliest months', 'costly-month', months, 'costliest', monthOf, p => monthView(p.from.slice(0, 7))),
        ranking('Busiest months', 'busy-month', months, 'busiest', monthOf, p => monthView(p.from.slice(0, 7))),
        ranking('Costliest weeks', 'costly-week', weeks, 'costliest', weekName, weekView),
        ranking('Busiest weeks', 'busy-week', weeks, 'busiest', weekName, weekView),
        el('h3', {}, 'Months'),
        list(months.map(m => periodCard(m, monthOf(m), monthView(m.from.slice(0, 7)), `month:${m.from}`, largest))),
        weeksBox,
        ...breakdowns(at, mine),
      ];
    },
    month(at) {
      const { data, records } = read();
      const mine = within(records, at);
      const weeks = filled(mine, weeksOf(at, data));
      const largest = most(weeks);
      return [totals(at, mine), el('h3', {}, 'Weeks'),
        list(weeks.map(w => periodCard(w, weekName(w), weekView(w), `week:${w.from}`, largest))),
        ...breakdowns(at, mine)];
    },
    week(at) {
      const mine = within(read().records, at);
      return [totals(at, mine), ...breakdowns(at, mine)];
    },
    entries(at) {
      const { records, labels, data } = read();
      const found = behind(within(records, at), at);
      const accounts = new Map(data.accounts.map(a => [a.id, a.name]));
      const sum = found.reduce((all, one) => all + BigInt(one.cents ?? 0), 0n);
      const known = found.every(one => one.cents !== null) && Number.isSafeInteger(Number(sum));
      const measure = MEASURES[at.measure ?? 'net'];
      return [
        el('p', { class: 'note' }, found.length
          ? `${entries(found.length)}, ${measure.toLowerCase()} ${known ? money(Number(sum)) : 'unknown'}` : 'No entries.'),
        list(found.slice(0, at.limit).map(({ record, cents }) => {
          // The record's own amount, signed as this list signs.
          const whole = at.measure === 'spending' ? 0 - record.amountCents : record.amountCents;
          return card(
          el('div', { class: 'history-line' }, el('strong', {}, record.payee), el('strong', {}, money(cents))),
          el('p', { class: 'note' }, [record.date, accounts.get(record.accountId) ?? 'missing account',
            [...new Set(record.parts.map(p => (p.categoryId === null ? 'Uncategorised'
              : labels.get(p.categoryId) ?? 'Missing category')))].join(', ')].join(' · ')),
          record.memo && el('p', { class: 'note' }, record.memo),
          cents !== whole && el('p', { class: 'note' }, `Part of an entry of ${money(whole)}`),
          record.accountId && button('Edit', () => app.openEntry(record.accountId, record.id),
            { class: 'button small', 'data-key': `edit:${record.id}`,
              'aria-label': `Edit ${record.date} ${record.payee}` }));
        })),
        found.length > at.limit && button('Show more', () => {
          const next = found[at.limit].record.id;
          at.limit += PAGE;
          refresh();
          keyed(`edit:${next}`)?.focus();
        }),
      ];
    },
  };

  function refresh() {
    const at = view();
    const focused = body.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
    title.textContent = at.title;
    backSlot.replaceChildren(...stack.length > 1
      ? [button(`‹ ${stack[stack.length - 2].title}`, back, { class: 'button small', 'data-action': 'back' })] : []);
    body.replaceChildren(...draw[at.level](at).flat().filter(Boolean));
    if (focused) keyed(focused)?.focus({ preventScroll: true });
    return true;
  }

  return { node, refresh, pending: () => false, noteAdded: () => {} };
}
