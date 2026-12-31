// History: the years, one year, a month or a week, and the entries behind any figure. Each step remembers the control
// it was opened by, to go back to it.

import { monthlyCsv } from '../csv.js';
import { stepDate, today } from '../draft.js';
import {
  behind, byCategory, byPayee, cumulative, filled, historyRecords, monthAfter, monthRange, monthsBetween, monthsOfYear,
  narrowed, rolling, top, typicalYear, weeksOf, weeksStarting, within, yearRange, yearToDate, yearsOf,
} from '../history.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { readingTag } from './budgetchart.js';
import { barChart, lineChart, markLabel } from './charts.js';
import { button, el } from './dom.js';
import { table } from './print.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
const PAGE = 200;
const PAYEES = 10;
const MEASURES = { spending: 'Spending', income: 'Income', net: 'Net' };
const BLANK = '—';

const monthName = month => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
const weekName = week => `${week.from} to ${week.to}${week.part ? ' (part week)' : ''}`;
const shortMonth = month => `${MONTHS[Number(month.slice(5)) - 1].slice(0, 3)} ${month.slice(0, 4)}`;
const tickMonth = month => `${MONTHS[Number(month.slice(5)) - 1].slice(0, 3)} ${month.slice(2, 4)}`;
const initial = month => MONTHS[Number(month.slice(-2)) - 1][0];
// The period today falls in is not finished.
const unfinished = p => p.from <= today() && today() <= p.to;
const UNFINISHED = '* Not finished: it holds what is recorded so far.';
const entries = count => `${count} ${count === 1 ? 'entry' : 'entries'}`;

export function historyScreen(app) {
  const title = el('h2', { tabindex: '-1' });
  const body = el('div');
  const backSlot = el('div');
  const actions = el('div', { class: 'actions' });
  const node = el('section', { class: 'history' },
    el('div', { class: 'register-head' }, el('a', { href: '#', class: 'back' }, '‹ Accounts'),
      el('div', { class: 'title' }, title), backSlot, actions),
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
  // The Edit button a register was opened by, to focus it on coming back.
  let left = null;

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

  // ---- charts. Each draws the same periods as the figures beside it, or lists them in words.
  const opens = (key, range, label, measure, what = {}) => () => open(entriesOf(range, label, { measure, ...what }), key);

  // Spending and income of each period, as bars.
  function sides(id, title, periods, tickOf, nameOf, note) {
    const flagged = periods.map(p => ({ ...p, running: unfinished(p) }));
    const when = p => `${nameOf(p)}${p.running ? ' (so far)' : p.part ? ' (part week)' : ''}`;
    const notes = [
      flagged.some(p => p.running) && UNFINISHED,
      flagged.some(p => p.part && !p.running) && '† Part week.',
      periods.some(p => !p.count) && 'A gap means nothing is recorded.',
      note,
    ].filter(Boolean).join(' ');
    return barChart({
      title, series: [MEASURES.spending, MEASURES.income], note: notes,
      groups: flagged.map(p => ({
        tick: `${tickOf(p)}${p.running ? '*' : p.part ? '†' : ''}`,
        marks: ['spending', 'income'].map(measure => {
          const cents = p[`${measure}Cents`];
          const key = `chart:${id}:${measure}:${p.from}`;
          return p.count ? {
            cents, key, label: markLabel(when(p), measure, cents),
            open: opens(key, { from: p.from, to: p.to }, nameOf(p), measure),
          } : null;
        }),
      })),
    });
  }

  // The figures of a chart in words, for one with no cards beside it.
  function listed(at, id, rows) {
    const box = el('details', {}, el('summary', { 'data-key': `list:${id}` }, 'Figures as a list'),
      el('ul', { class: 'chart-list' }, rows.map(row => el('li', {}, row))));
    at.listsOpen ??= new Set();
    box.open = at.listsOpen.has(id);
    box.addEventListener('toggle', () => { at.listsOpen[box.open ? 'add' : 'delete'](id); });
    return box;
  }

  // The words and mark of one figure, or what stands for it where there is none.
  function point(id, series, p, when, measure, what, cents = p[`${measure}Cents`]) {
    if (!p.count) return { mark: null, row: `${when}, ${what}: no entries` };
    const key = `${id}:${series}:${p.to}`;
    const label = markLabel(when, what, cents);
    const go = k => opens(k, { from: p.from, to: p.to }, when, measure);
    return {
      mark: { cents, key: `chart:${key}`, label, open: go(`chart:${key}`) },
      row: button(label, go(`list:${key}`), { class: 'tap', 'data-key': `list:${key}` }),
    };
  }

  function againstLast(at, records) {
    const day = today();
    const year = day.slice(0, 4);
    const series = [String(Number(year)), String(Number(year) - 1)];
    const points = cumulative(records, day).flatMap(one => {
      const current = one.month === day.slice(0, 7);
      return [one.now, one.before].map((p, i) => {
        const when = `${p.from} to ${p.to}${current && i === 0 ? ' (so far)' : ''}`;
        return point('ytd', i, p, when, 'spending', 'spending');
      });
    });
    const months = monthsOfYear(year).filter(month => month <= day.slice(0, 7));
    return [
      lineChart({
        title: 'Spending since 1 January', series,
        ticks: months.map(month => `${initial(month)}${month === day.slice(0, 7) ? '*' : ''}`),
        points: [0, 1].map(i => points.filter((_, n) => n % 2 === i).map(p => p.mark)),
        note: `Each point is the total from 1 January to the end of that month. ${UNFINISHED}`,
      }),
      listed(at, 'ytd', points.map(p => p.row)),
    ];
  }

  function trends(at, records) {
    const day = today();
    const all = rolling(records, day);
    // From the first window that has figures.
    const found = all.slice(Math.max(0, all.findIndex(p => p.count)));
    const windows = found.flatMap(p => ['spending', 'income'].map((measure, i) => point(
      'rolling', i, p, `12 months to ${shortMonth(p.month)}`, measure, measure)));
    const some = found.some(p => p.count);
    const typical = typicalYear(records, day);
    const left = typical.first === typical.current ? `${typical.current}, the first and current year, is left out.`
      : `${typical.first} (the first year of records) and ${typical.current} (not finished) are left out.`;
    const averaged = typical.months.map(m => {
      const name = MONTHS[Number(m.month) - 1];
      if (!m.years.length) return { mark: null, row: `${name}: no entries` };
      const label = markLabel(`${name}, average of ${m.years.length} ${m.years.length === 1 ? 'year' : 'years'}`,
        'spending', m.averageCents);
      const go = key => () => open({ level: 'typical', month: m.month, title: `Typical ${name}` }, key);
      return {
        mark: { cents: m.averageCents, key: `chart:typical:${m.month}`, label, open: go(`chart:typical:${m.month}`) },
        row: button(label, go(`list:typical:${m.month}`), { class: 'tap', 'data-key': `list:typical:${m.month}` }),
      };
    });
    return [
      el('h3', {}, 'Trends'),
      some ? [
        lineChart({
          title: 'Rolling 12 months', series: [MEASURES.spending, MEASURES.income],
          ticks: found.map(p => tickMonth(p.month)),
          points: [0, 1].map(i => windows.filter((_, n) => n % 2 === i).map(p => p.mark)),
          note: 'Each point totals the 12 complete months ending then. A break means one of them has no entries.',
        }),
        listed(at, 'rolling', windows.map(p => p.row)),
      ] : [el('h4', {}, 'Rolling 12 months'), el('p', { class: 'note' },
        'Not enough yet: this needs 12 complete months in a row, each with entries.')],
      typical.years.length ? [
        barChart({
          title: 'Typical year: average spending by month', series: [MEASURES.spending],
          groups: typical.months.map((m, i) => ({ tick: initial(m.month), marks: [averaged[i].mark] })),
          note: `Averaged over ${typical.years.join(', ')}. ${left} A month is averaged over the years that have entries in it.`,
        }),
        listed(at, 'typical', averaged.map(p => p.row)),
      ] : [el('h4', {}, 'Typical year'), el('p', { class: 'note' },
        `No complete year yet to average. ${left}`)],
    ];
  }

  // A category or a payee by month: the months of the range, or of its year where the range is a month or less. A
  // week across New Year gets the twelve months ending with its last.
  function overMonths(at, records, name) {
    const short = at.to <= stepDate(at.from, 30);
    const last = at.to.slice(0, 7);
    const range = !short ? at : at.from.slice(0, 4) === at.to.slice(0, 4) ? yearRange(at.from.slice(0, 4))
      : { from: monthRange(monthAfter(last, -11)).from, to: monthRange(last).to };
    const what = { categoryId: at.categoryId, payeeKey: at.payeeKey };
    const measure = at.measure ?? 'net';
    const months = filled(narrowed(records, { ...what, measure }), monthsBetween(range.from, range.to).map(monthRange));
    const span = range.from.slice(0, 4) === range.to.slice(0, 4) ? range.from.slice(0, 4)
      : `${shortMonth(range.from.slice(0, 7))} to ${shortMonth(range.to.slice(0, 7))}`;
    const found = months.map(m => {
      const month = m.from.slice(0, 7);
      const when = `${monthName(month)}${unfinished(m) ? ' (so far)' : ''}`;
      if (!m.count) return { mark: null, row: `${when}: no entries` };
      const cents = m[`${measure}Cents`];
      const label = markLabel(when, name, cents);
      const go = key => opens(key, { from: m.from, to: m.to }, monthName(month), measure, { ...what, name: at.name });
      return {
        mark: { cents, key: `chart:month:${month}`, label, open: go(`chart:month:${month}`) },
        row: button(label, go(`list:month:${month}`), { class: 'tap', 'data-key': `list:month:${month}` }),
      };
    });
    const running = months.some(unfinished);
    return [
      barChart({
        title: `${name} by month, ${span}`, series: [name],
        groups: months.map((m, i) => ({
          tick: `${initial(m.from.slice(0, 7))}${unfinished(m) ? '*' : ''}`, marks: [found[i].mark],
        })),
        note: [running && UNFINISHED, 'A gap means nothing is recorded.'].filter(Boolean).join(' '),
      }),
      listed(at, 'month', found.map(p => p.row)),
    ];
  }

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

  // This year against last: the figures, then how they built up.
  const soFar = (at, records) => [compared(records),
    (yearToDate(records, today()).now.count || yearToDate(records, today()).before.count)
      ? againstLast(at, records) : null];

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
    years(at) {
      const { records } = read();
      if (!records.length) {
        return [el('p', { class: 'note' },
          'Nothing to show yet. Spending and income appear here once there are entries; transfers count only by their charges.')];
      }
      const years = filled(records, yearsOf(records).reverse().map(yearRange)).reverse();
      const largest = most(years);
      // Every year from the first, so a year with nothing in it shows as a gap.
      const all = [];
      for (let y = Number(years.at(-1).from.slice(0, 4)); y <= Number(years[0].from.slice(0, 4)); y += 1) {
        all.push(yearRange(String(y).padStart(4, '0')));
      }
      return [soFar(at, records), el('h3', {}, 'Years'),
        sides('years', 'Spending and income by year', filled(records, all), p => p.from.slice(0, 4),
          p => p.from.slice(0, 4)),
        list(years.map(y => periodCard(y, y.from.slice(0, 4), yearView(y.from.slice(0, 4)), `year:${y.from}`, largest))),
        el('p', { class: 'note' }, 'Money moved between your accounts is not counted, only its charges.'),
        trends(at, records)];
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
        at.year === today().slice(0, 4) && soFar(at, records),
        totals(at, mine),
        sides('months', 'Spending and income by month', months, p => initial(p.from.slice(0, 7)), monthOf),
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
        sides('weeks', 'Spending and income by week', weeks, p => String(Number(p.from.slice(8))),
          p => `${p.from} to ${p.to}`, 'Each week is marked with the day it starts on.'),
        list(weeks.map(w => periodCard(w, weekName(w), weekView(w), `week:${w.from}`, largest))),
        ...breakdowns(at, mine)];
    },
    week(at) {
      const mine = within(read().records, at);
      return [totals(at, mine), ...breakdowns(at, mine)];
    },
    typical(at) {
      const { years, months } = typicalYear(read().records, today());
      const month = months[Number(at.month) - 1];
      const name = MONTHS[Number(at.month) - 1];
      return [
        el('p', { class: 'note' }, month.years.length
          ? `Average spending ${money(month.averageCents)} over ${month.years.length} of ${years.length} complete years.`
          : 'No entries.'),
        list(month.years.map(y => card(el('h4', {}, `${name} ${y.year}`),
          figures(y, `${name} ${y.year}`, `typical:${y.year}`)))),
      ];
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
        (at.categoryId !== undefined || at.payeeKey !== undefined)
          && overMonths(at, records, at.name.slice(at.name.indexOf(': ') + 2)),
        list(found.slice(0, at.limit).map(({ record, cents }) => {
          // The record's own amount, signed as this list signs.
          const whole = at.measure === 'spending' ? 0 - record.amountCents : record.amountCents;
          return card(
          el('div', { class: 'history-line' }, el('strong', {}, record.payee), el('strong', {}, money(cents))),
          el('p', { class: 'note' }, [record.date,
            record.paycheckId ? 'Paycheck' : accounts.get(record.accountId) ?? 'missing account',
            [...new Set(record.parts.map(p => (p.categoryId === null ? 'Uncategorised'
              : labels.get(p.categoryId) ?? 'Missing category')))].join(', ')].join(' · ')),
          record.memo && el('p', { class: 'note' }, record.memo),
          cents !== whole && el('p', { class: 'note' }, `Part of an entry of ${money(whole)}`),
          (record.accountId || record.paycheckId) && button('Edit', () => {
            left = `edit:${record.id}`;
            if (record.paycheckId) app.openPaycheck(record.paycheckId);
            else app.openEntry(record.accountId, record.id);
          },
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
    body.replaceChildren(...draw[at.level](at).flat(Infinity).filter(Boolean));
    actions.replaceChildren(...[
      at.level === 'year' && button('Export CSV', () => app.download(monthlyCsv(app.data(), at.year),
        `category-by-month-${at.year}${readingTag(app.data()).file}.csv`, 'text/csv;charset=utf-8'), { class: 'button small' }),
      button('Print', () => app.print(), { class: 'button small' }),
    ].filter(Boolean));
    if (focused) keyed(focused)?.focus({ preventScroll: true });
    return true;
  }

  // Now on the page again. Coming back by the browser leaves the focus nowhere.
  function shown() {
    const key = left;
    left = null;
    if (!key || (document.activeElement && document.activeElement !== document.body)) return;
    (keyed(key) ?? title).focus({ preventScroll: true });
  }

  // ---- printing: the report's figures as tables, every line of them.
  const FIGURES = Object.values(MEASURES).map(name => [name, 'num']);
  const amounts = period => Object.keys(MEASURES).map(m => (period.count ? money(period[`${m}Cents`]) : BLANK));
  const periodTable = (heading, first, periods, name) => table(heading, [first, ...FIGURES, ['Entries', 'num']],
    periods.map(p => [name(p), ...amounts(p), String(p.count)]));

  function breakdownTables(records) {
    const { labels } = read();
    const payees = new Map(records.map(r => [r.payeeKey, r.payee]).reverse());
    const categories = byCategory(records);
    const byName = byPayee(records);
    const one = (heading, lines, name) => table(heading, ['Name', ['Amount', 'num'], ['Entries', 'num']],
      lines.map(line => [name(line.key), money(line.cents), String(line.count)]));
    const category = key => (key === null ? 'Uncategorised' : labels.get(key) ?? 'Missing category');
    return ['spending', 'income'].map(side => one(`${MEASURES[side]} by category`, categories[side], category))
      .concat(['spending', 'income'].map(side => one(`${MEASURES[side]} by payee`, byName[side], key => payees.get(key))));
  }

  const printed = {
    years() {
      const { records } = read();
      const day = today();
      const { now, before } = yearToDate(records, day);
      const years = filled(records, yearsOf(records).reverse().map(yearRange)).reverse();
      const typical = typicalYear(records, day);
      return [
        periodTable('This year to date', 'Stretch', [now, before], p => `${p.from} to ${p.to}`),
        periodTable('Years', 'Year', years, p => p.from.slice(0, 4)),
        periodTable('Rolling 12 months', '12 months to', rolling(records, day), p => shortMonth(p.month)),
        typical.years.length && table(`Typical year, averaged over ${typical.years.join(', ')}`,
          ['Month', ['Average spending', 'num']], typical.months.map(m => [MONTHS[Number(m.month) - 1],
            m.years.length ? money(m.averageCents) : BLANK])),
      ];
    },
    year(at) {
      const { data, records } = read();
      const mine = within(records, at);
      return [
        periodTable('Total', 'Year', filled(mine, [{ from: at.from, to: at.to }]), () => at.year),
        periodTable('Months', 'Month', filled(mine, monthsOfYear(at.year).map(monthRange)),
          p => monthName(p.from.slice(0, 7))),
        periodTable('Weeks with entries (by the year they start in)', 'Week',
          filled(records, weeksStarting(at, data)).filter(w => w.count), weekName),
        ...breakdownTables(mine),
      ];
    },
    month(at) {
      const { data, records } = read();
      const mine = within(records, at);
      return [periodTable('Total', 'Month', filled(mine, [{ from: at.from, to: at.to }]), () => at.title),
        periodTable('Weeks', 'Week', filled(mine, weeksOf(at, data)), weekName), ...breakdownTables(mine)];
    },
    week(at) {
      const mine = within(read().records, at);
      return [periodTable('Total', 'Week', filled(mine, [{ from: at.from, to: at.to }]), () => at.title),
        ...breakdownTables(mine)];
    },
    typical(at) {
      const month = typicalYear(read().records, today()).months[Number(at.month) - 1];
      return [periodTable('', 'Year', month.years, y => y.year)];
    },
    entries(at) {
      const { records, labels, data } = read();
      const accounts = new Map(data.accounts.map(a => [a.id, a.name]));
      const found = behind(within(records, at), at);
      const sum = found.reduce((all, one) => all + BigInt(one.cents ?? 0), 0n);
      return [el('p', {}, `${entries(found.length)}, ${MEASURES[at.measure ?? 'net'].toLowerCase()} ${
        found.every(one => one.cents !== null) && Number.isSafeInteger(Number(sum)) ? money(Number(sum)) : 'unknown'}`),
      table('', [['Date', 'date'], 'Payee', 'Account', 'Category', 'Memo', ['Amount', 'num']],
        found.map(({ record, cents }) => [record.date, record.payee,
          record.paycheckId ? 'Paycheck' : accounts.get(record.accountId) ?? 'missing account',
          [...new Set(record.parts.map(p => (p.categoryId === null ? 'Uncategorised'
            : labels.get(p.categoryId) ?? 'Missing category')))].join(', '), record.memo, money(cents)]))];
    },
  };

  function printView() {
    const at = view();
    return {
      title: at.level === 'years' ? 'History: all years' : `History: ${at.title}`,
      notes: [at.from && `From ${at.from} to ${at.to}.`,
        'Money moved between your accounts is not counted, only its charges.', readingTag(app.data()).words,
        `Printed ${today()}.`],
      tables: printed[at.level](at).filter(Boolean),
    };
  }

  return { node, refresh, shown, printView, pending: () => false, noteAdded: () => {} };
}
