// The Paychecks screen: what needs putting right, the paychecks, the year's totals, the yearly limits and FSA dates.

import { liveIds } from '../../kit/merge.js';
import { payYearCsv } from '../csv.js';
import { employerSettings, fsaStatus, limitProgress, matchWarnings } from '../limits.js';
import { parseCents } from '../money.js';
import { setYearLimit, unlinkEntry } from '../paycheckcommands.js';
import { payYear, paycheckFigures, paycheckIndex, paycheckProblems } from '../paychecks.js';
import { plain } from '../forms.js';
import { manifest } from '../schema.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { amountInput, button, el, field, select } from './dom.js';
import { table } from './print.js';
import { describeRecord } from './records.js';

const PART_TITLES = {
  earning: 'Earnings', tax: 'Taxes', pretax: 'Before-tax deductions', posttax: 'After-tax deductions',
  contribution: 'TSP and 401(k)', deposit: 'Deposits', unallocated: 'Unallocated', match: 'Employer money (apart)',
};
const LIMIT_NAMES = { retirement: 'TSP and 401(k)', ira: 'IRA', hsa: 'HSA' };
const PAGE = 12;
const amount = cents => (cents === null ? 'unknown' : money(cents));

export const offWords = cents => (cents === null ? 'cannot be added up'
  : cents > 0 ? `${money(cents)} not accounted for` : `${money(-cents)} more listed than gross`);

function reportName(data, row) {
  if (row.categoryId) return categoryLabels(data).get(row.categoryId) ?? 'Missing category';
  if (row.accountId) return data.accounts.find(a => a.id === row.accountId)?.name ?? 'Missing account';
  return row.label || PART_TITLES[row.part];
}

export function paychecksScreen(app) {
  let year = null;
  let shown = PAGE;
  // Limits typed and not yet set, by year and kind: setting one must not lose the others.
  const limitsTyped = new Map();
  const notice = el('p', { class: 'problem', role: 'alert' });
  const body = el('div', { class: 'paychecks-body' });
  const node = el('section', { class: 'budget paychecks' },
    el('div', { class: 'register-head' }, el('a', { href: '#', class: 'back' }, '‹ Accounts'),
      el('div', { class: 'title' }, el('h2', {}, 'Paychecks'))),
    el('div', { class: 'actions' }, button('+ Add paycheck', () => app.openPaycheck(), { class: 'button primary' })),
    notice, body);

  const open = id => () => app.openPaycheck(id);

  async function write(command, input, doing) {
    notice.textContent = '';
    const result = await app.gateway.write(command, input, doing);
    if (!result.ok) notice.textContent = app.gateway.refusal(result);
    return result.ok;
  }

  function problems(data, index) {
    const found = paycheckProblems(data);
    const byId = new Map(index.paychecks.map(p => [p.id, p]));
    const short = matchWarnings(data);
    if (!found.off.length && !found.loose.length && !short.length) return [];
    return [el('h3', {}, 'To put right'), el('ul', { class: 'budget-rows' },
      found.off.map(one => {
        const p = byId.get(one.paycheckId);
        return el('li', { class: 'budget-row' },
          el('p', {}, `${p.employer}, ${p.date}: ${offWords(one.cents)}.`),
          button('Open', open(p.id), { class: 'button small', 'aria-label': `Open ${p.date} ${p.employer}` }));
      }),
      found.loose.map(one => el('li', { class: 'budget-row' },
        el('p', {}, `Its paycheck was deleted: ${describeRecord(data, one.entryId)}.`),
        button('Take it off the paycheck', () => write(unlinkEntry, { entryId: one.entryId }, 'Saving…'),
          { class: 'button small' }))),
      short.map(one => {
        const p = byId.get(one.paycheckId);
        return el('li', { class: 'budget-row' },
          el('p', {}, `${p.employer}, ${p.date}: your contribution is ${money(one.shortCents)} under the ${
            one.matchBps / 100}% that is matched.`),
          button('Open', open(p.id), { class: 'button small', 'aria-label': `Open ${p.date} ${p.employer}` }));
      }))];
  }

  function list(data, index) {
    const newest = [...index.paychecks].reverse();
    if (!newest.length) {
      return [el('p', { class: 'note' }, 'No paychecks yet. Add one from your pay statement; the next one starts '
        + 'filled in from it.')];
    }
    return [el('ul', { class: 'budget-rows' }, newest.slice(0, shown).map(p => {
      const found = paycheckFigures(data, p, index);
      const noBase = employerSettings(data, p.employer).matchBps && !p.lines.some(l => l.base)
        && (p.lines.some(l => l.kind === 'retirement') || found.contributions.length);
      return el('li', { class: 'budget-row' },
        el('div', { class: 'month-entry' }, el('strong', {}, p.employer), el('strong', {}, p.date)),
        el('p', { class: 'note' }, `Gross ${amount(found.grossCents)} · deposited ${amount(found.depositedCents)}`),
        found.unallocatedCents !== 0 && el('p', { class: 'problem' }, `Unallocated: ${offWords(found.unallocatedCents)}`),
        noBase && el('p', { class: 'note' }, 'Mark base pay to check the employer match.'),
        button('Open', open(p.id), { class: 'button small', 'aria-label': `Open ${p.date} ${p.employer}` }));
    })), newest.length > shown && button('Show more', () => { shown += PAGE; refresh(); }, { class: 'button small' })];
  }

  function report(data, years) {
    const pick = select('payYear', years.map(y => [y, y]), year);
    pick.addEventListener('change', () => {
      year = pick.value;
      refresh();
      body.querySelector('[name=payYear]')?.focus();
    });
    const found = payYear(data, Number(year));
    const parts = [...new Set(found.rows.map(r => r.part))];
    return [el('h3', {}, 'Year report'), el('div', { class: 'fields' }, field('Year (by pay date)', pick)),
      ...parts.map(part => el('div', { class: 'budget-total' }, el('h4', {}, PART_TITLES[part]),
        el('dl', { class: 'pay-sums' }, found.rows.filter(r => r.part === part).map(row => el('div', {},
          el('dt', {}, reportName(data, row)), el('dd', {}, amount(row.totalCents))))))),
      el('div', { class: 'actions' },
        button('Export CSV', () => app.download(payYearCsv(app.data(), Number(year)), `paychecks-${year}.csv`,
          'text/csv;charset=utf-8'), { class: 'button small' }),
        button('Print', () => app.print(), { class: 'button small' }))];
  }

  function limits(data) {
    return [el('h3', {}, `Yearly limits, ${year}`),
      el('p', { class: 'note' }, 'Type each year’s limit yourself, with any catch-up you may use.'),
      ...limitProgress(data, Number(year), app.today()).map(one => {
        const box = amountInput(`limit-${one.kind}`);
        const held = `${year}:${one.kind}`;
        box.value = limitsTyped.get(held) ?? (one.limitCents === null ? '' : plain(one.limitCents));
        box.addEventListener('input', () => limitsTyped.set(held, box.value));
        const save = async () => {
          const typed = box.value.trim() ? parseCents(box.value) : null;
          if (typed && !typed.ok) {
            notice.textContent = typed.reason;
            return;
          }
          const request = { year: Number(year), kind: one.kind, limitCents: typed ? typed.cents : null };
          limitsTyped.delete(held);
          if (!await write(setYearLimit, request, 'Saving the limit…')) limitsTyped.set(held, box.value);
        };
        const { pace } = one;
        return el('div', { class: 'budget-total' },
          el('h4', {}, LIMIT_NAMES[one.kind]),
          el('p', {}, one.limitCents === null ? `Put in: ${amount(one.countedCents)}. No limit typed.`
            : `${amount(one.countedCents)} of ${money(one.limitCents)}${
              one.state === 'over' ? `: over by ${money(-one.leftCents)}` : one.state === 'reached' ? ': reached'
                : `: ${amount(one.leftCents)} left`}`),
          one.kind === 'retirement' && el('p', { class: 'note' }, `Traditional ${amount(one.traditionalCents)} · Roth ${
            amount(one.rothCents)}`),
          one.kind === 'hsa' && el('p', { class: 'note' }, `Yours ${amount(one.ownCents)} · employer ${
            amount(one.employerCents)}`),
          pace?.early && el('p', { class: 'problem' }, `At this pace the limit is reached on ${pace.reachedOn}, before `
            + `the last pay date, ${pace.lastPayDate}.`),
          one.unmarked?.count > 0 && el('p', { class: 'note' }, `${one.unmarked.count} deposit${
            one.unmarked.count === 1 ? '' : 's'} into an HSA, ${amount(one.unmarked.cents)}, not counted: interest, a `
            + 'refund or employer money. In the HSA register, press Employer money on the employer’s.'),
          el('div', { class: 'pay-line' }, field('Limit', box),
            button('Set', save, { class: 'button small', 'aria-label': `Set the ${LIMIT_NAMES[one.kind]} limit` })));
      })];
  }

  function fsa(data) {
    const found = fsaStatus(data, app.today());
    if (!found.length) return [];
    return [el('h3', {}, 'FSA'), el('ul', { class: 'budget-rows' }, found.map(one => el('li', { class: 'budget-row' },
      el('a', { href: `#a/${one.accountId}` }, one.name),
      el('p', {}, `${amount(one.balanceCents)} left`),
      el('p', { class: ['passed', 'soon'].includes(one.state) ? 'problem' : 'note' }, {
        spent: 'Spent.', 'no-date': 'No spend-by date: add it with Edit account.',
        passed: `The spend-by date, ${one.spendByDate}, has passed.`,
        soon: `Spend by ${one.spendByDate}: ${one.daysLeft} days.`, ok: `Spend by ${one.spendByDate}.`,
      }[one.state]))))];
  }

  function refresh() {
    const data = app.data();
    const index = paycheckIndex(data, liveIds(data, manifest));
    // This year is always there, for its limits, before its first paycheck.
    const now = app.today().slice(0, 4);
    const years = [...new Set([now, ...index.paychecks.map(p => p.date.slice(0, 4))])].sort().reverse();
    if (!years.includes(year)) year = now;
    const focused = body.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
    body.replaceChildren(...[problems(data, index), list(data, index), report(data, years), limits(data), fsa(data)]
      .flat(Infinity).filter(Boolean));
    if (focused) [...body.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === focused)?.focus();
    return true;
  }

  // The yearly totals, then each paycheck.
  function printView() {
    const data = app.data();
    const index = paycheckIndex(data);
    const found = payYear(data, Number(year));
    return {
      title: `Paychecks ${year}`,
      notes: ['By pay date.'],
      tables: [
        table('Totals', ['Part', 'Name', ['Amount', 'num']],
          found.rows.map(row => [PART_TITLES[row.part], reportName(data, row), amount(row.totalCents)])),
        table('Paychecks', [['Pay date', 'date'], 'Employer', ['Gross', 'num'], ['Deposited', 'num'],
          ['Unallocated', 'num']],
        index.paychecks.filter(p => p.date.startsWith(year)).map(p => {
          const one = paycheckFigures(data, p, index);
          return [p.date, p.employer, amount(one.grossCents), amount(one.depositedCents), amount(one.unallocatedCents)];
        })),
      ],
    };
  }

  return { node, refresh, printView, pending: () => false, noteAdded: () => {} };
}
