import { accountList, GROUPS } from '../view.js';
import { formatCents, parseCents } from '../money.js';
import { lostMatch, payoff, payoffSeries, starterFund } from '../payoff.js';
import { button, el, field, input } from './dom.js';

function amount(value) {
  const parsed = parseCents(value);
  if (!parsed.ok) throw Error(parsed.reason);
  if (parsed.cents < 0) throw Error('Use positive amounts.');
  return parsed.cents;
}

function debtValues(row) {
  const balance = amount(row.balance);
  const minimum = amount(row.minimum);
  if (!balance || !minimum) throw Error('Balance and minimum must be positive.');
  if (Number(row.rate) > 1000) throw Error('APR must be at most 1000%.');
  if (!/^\d+(\.\d{1,5})?$/.test(row.rate)) throw Error('Enter APR with up to five decimal places.');
  return { balance, minimum, bps: Math.round(Number(row.rate) * 100000) / 1000 };
}

export function payoffPage(app, tableNodes, emergency) {
  const state = app.calculators;
  const saved = state.get('payoff');
  const debts = [];
  const data = app.data();
  const accounts = accountList(data);
  const rates = new Map(data.accounts.map(a => [a.id, a.aprBps]));
  const cash = GROUPS.find(group => group.id === 'cash');
  const funds = accounts.filter(a => cash.types.includes(a.type))
    .reduce((sum, a) => sum + BigInt(a.balanceCents), 0n);
  const total = Number(funds);
  for (const a of accounts) {
    if (!['credit', 'loan'].includes(a.type) || a.balanceCents >= 0) continue;
    const prior = saved.debts?.find(row => row.id === a.id);
    const apr = rates.get(a.id);
    const rate = prior?.rate ?? (apr == null ? '' : String(apr / 100));
    debts.push({ id: a.id, name: a.name, balance: formatCents(-a.balanceCents), ...prior, rate });
  }
  debts.push(...(saved.debts ?? []).filter(row => !row.id));
  const plan = { debts, bonuses: saved.bonuses ?? [], extra: saved.extra ?? '',
    target: saved.target ?? '1000.00', contribution: saved.contribution ?? '', match: saved.match ?? '' };
  const editor = el('div');
  const results = el('div', { class: 'calc-results', role: 'status' });
  const save = () => state.set('payoff', { ...plan, debts: debts.map(row => {
    if (!row.id) return row;
    return { id: row.id, rate: row.rate, minimum: row.minimum, omit: row.omit };
  }) });
  function edit(row, key, label, mode = 'decimal') {
    const control = input(key, { inputmode: mode });
    control.value = row[key] ?? '';
    control.addEventListener('input', () => {
      row[key] = control.value;
      save();
      results.replaceChildren();
    });
    return field(label, control);
  }
  function remove(list, row) {
    return button('Remove', () => {
      list.splice(list.indexOf(row), 1);
      save();
      draw();
    });
  }
  function draw() {
    results.replaceChildren();
    editor.replaceChildren(el('h3', {}, 'Step 1 · Starter fund'),
      edit(plan, 'target', 'Starter fund target'),
      el('p', {}, 'Already saved in open cash accounts: ', Number.isSafeInteger(total) ? formatCents(total) : 'Total too large'),
      el('h3', {}, 'Step 2 · Debt payoff'),
      el('p', {}, 'Clear the check mark beside your mortgage to leave it out.'),
      ...debts.map(row => {
      const include = el('input', { type: 'checkbox' });
      include.checked = !row.omit;
      include.addEventListener('change', () => {
        row.omit = !include.checked;
        save();
        draw();
      });
      return el('section', {}, el('label', { class: 'check' }, include, row.id ? row.name : 'Include debt'),
        !row.omit && el('div', { class: 'pay-fields' },
          row.id ? el('p', {}, 'Balance owed ', row.balance)
            : [edit(row, 'name', 'Name', 'text'), edit(row, 'balance', 'Balance owed')],
          edit(row, 'rate', 'APR (%)'), edit(row, 'minimum', 'Monthly minimum')),
        !row.id && remove(debts, row));
    }), button('Add debt', () => {
      debts.push({});
      draw();
    }), el('h3', {}, 'Extra payments'), edit(plan, 'extra', 'Every month (optional)'),
    ...plan.bonuses.map(row => el('div', { class: 'pay-fields' },
      edit(row, 'month', 'Payment month (1–1200)', 'numeric'), edit(row, 'amount', 'One-time amount'),
      remove(plan.bonuses, row))),
    button('Add one-time payment', () => {
      plan.bonuses.push({});
      draw();
    }), el('h3', {}, 'Retirement pause'),
    el('p', {}, 'Enter monthly amounts from your pay record to see how a pause would affect your employer match.'),
    el('div', { class: 'pay-fields' }, edit(plan, 'contribution', 'Your monthly retirement contribution'),
      edit(plan, 'match', 'Monthly employer match')));
  }
  function compare() {
    const now = new Date();
    const calendar = month => new Date(now.getFullYear(), now.getMonth() + month, 1)
      .toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const when = month => calendar(month) + ' (month ' + month + ')';
    results.replaceChildren();
    try {
      const selected = debts.filter(row => !row.omit);
      if (!selected.length) throw Error('Include at least one debt.');
      const names = selected.map(row => row.name?.trim() || '');
      const values = selected.map((row, i) => {
        try {
          if (!names[i]) throw Error('Enter a name.');
          return debtValues(row);
        } catch (error) {
          throw Error((names[i] || 'Debt ' + (i + 1)) + ': ' + error.message);
        }
      });
      const bonuses = plan.bonuses.map(row => {
        const month = Number(row.month);
        if (!Number.isInteger(month) || month < 1 || month > 1200) throw Error('Use a month from 1 to 1200.');
        return { month, amount: amount(row.amount) };
      });
      const extra = amount(plan.extra || '0');
      if (!Number.isSafeInteger(total)) throw Error('Cash balances are too large to total safely.');
      const { shortfall, delay } = starterFund(total, amount(plan.target), extra);
      const contribution = amount(plan.contribution.trim() || '0');
      const match = amount(plan.match.trim() || '0');
      const base = payoff(values, 'minimum');
      function card(title, result, planned = true) {
        const node = el('section', {}, el('h3', {}, title));
        if (planned && delay !== null) {
          node.append(el('p', {}, 'Starter fund delay: ' + delay + ' months. Debt plan starts in ' + when(delay + 1) + '.'));
        }
        if (result.reason) {
          node.append(el('p', {}, [names[result.index], result.reason].filter(Boolean).join(': ')));
          return node;
        }
        const { rows, interest } = result;
        const schedule = el('details', {}, el('summary', {}, 'Monthly schedule'));
        schedule.addEventListener('toggle', () => {
          if (schedule.open && !schedule.querySelector('table')) schedule.append(...tableNodes({
            title: 'Payments', columns: ['Month', 'Paid', 'Interest', 'Still owed'], count: rows.length,
            cells: i => {
              const row = rows[i];
              return [when(row.month), ...[row.paid, row.charges, row.balance].map(formatCents)];
            },
          }));
        });
        node.append(el('strong', {}, 'Debt-free in ' + when(rows.at(-1).month)),
          ...planned ? [el('p', {}, 'If you pause your monthly contribution of ', formatCents(contribution),
            ' for the ' + rows.length + ' months of debt payments, you lose ', formatCents(lostMatch(match, rows.length)),
            ' in employer match.')] : [],
          el('p', {}, 'Interest ', formatCents(interest)),
          el('p', {}, 'Interest saved vs minimums ', base.reason ? 'unavailable' : formatCents(base.interest - interest)),
          el('ol', {}, rows.map(row => row.finished.map(i => el('li', {}, names[i], ' · ' + when(row.month))))),
          schedule);
        return node;
      }
      const snow = payoff(values, 'snowball', extra, bonuses, delay);
      const avalanche = payoff(values, 'avalanche', extra, bonuses, delay);
      results.append(el('p', {}, shortfall ? 'Starter fund shortfall: ' + formatCents(shortfall)
        + (delay === null ? '.' : '. Fund full in ' + when(delay) + '.') : 'Starter fund: met'));
      if (!snow.reason && !avalanche.reason) {
        const opening = values.reduce((sum, debt) => sum + debt.balance, 0);
        if (!Number.isSafeInteger(opening)) throw Error('Opening debt total is too large to chart safely.');
        results.append(balanceChart(payoffSeries(snow.rows, avalanche.rows, opening), when));
      }
      results.append(
      el('div', { class: 'pay-pair' },
        card('Snowball (smallest balance first)', snow),
        card('Avalanche (highest rate first)', avalanche)),
      card('Minimum payments only', base, false));
    } catch (error) {
      results.textContent = error.message;
    }
  }
  draw();
  return el('div', {},
    el('p', {}, 'Entries stay on this device. Comparing plans makes no register entries. Real card minimums usually change with the balance. Here they stay fixed.'),
    editor, el('p', {}, 'The monthly extra fills the starter fund first. Debt payments and interest start the following month. Count one-time payments from the first debt payment. Compare two plans: smallest balance first and highest rate first. Both reuse freed payments immediately. Minimums only excludes extras and rollover.'),
    el('p', { class: 'note' }, 'Changing a value clears the results. Press Compare plans again.'),
    button('Compare plans', compare, { class: 'button primary' }), results,
    el('h3', {}, 'Steps some people follow'),
    el('ol', {}, el('li', {}, 'Set aside a starter emergency fund. ', button('Emergency savings calculator', emergency)),
      ['Clear debts except your home.', 'Save 3 to 6 months of expenses.',
        'Save for retirement.', 'Plan for children’s education.', 'Pay off your home.', 'Build wealth and give.']
        .map(step => el('li', {}, step))));
}

function svgNode(tag, attributes, label) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (label !== undefined) node.textContent = label;
  return node;
}

function balanceChart(series, when) {
  const [snow] = series;
  const ends = series.map(points => points.at(-1).month);
  const months = Math.max(...ends);
  const summary = `Total owed by month. Snowball is debt-free in ${when(ends[0])}. Avalanche in ${when(ends[1])}.`;
  const svg = svgNode('svg', { role: 'img', 'aria-label': summary, width: '100%',
    style: 'font-size: 12px' });
  // Four equal steps in whole dollars, using the next 1, 2 or 5 times a power of ten.
  const opening = BigInt(snow[0].owed);
  let unit = 100n;
  while (unit * 40n < opening) unit *= 10n;
  const step = [1n, 2n, 5n, 10n].find(n => n * unit * 4n >= opening) * unit;
  const left = 12 + String(step * 4n / 100n).length * 8;
  const right = 176;
  const x = month => left + (right - left) * month / months;
  const y = owed => 140 - 128 * owed / Number(step * 4n);
  function label(px, py, content, anchor, fill = 'var(--ink-soft)') {
    svg.append(svgNode('text', { x: px, y: py, 'text-anchor': anchor, fill }, content));
  }
  for (let i = 0; i <= 4; i++) {
    const py = 140 - i * 32;
    svg.append(svgNode('line', { x1: left, x2: right, y1: py, y2: py, stroke: 'var(--rule)' }));
    label(left - 4, py + 4, '$' + String(BigInt(i) * step / 100n), 'end');
  }
  // Stagger annual ticks across rows on long schedules.
  const lanes = Math.ceil(36 / (x(12) - left));
  svg.setAttribute('viewBox', `0 0 440 ${150 + 14 * lanes}`);
  for (let month = 12; month <= months; month += 12) {
    label(x(month), 155 + 14 * ((month / 12) % lanes), String(month), 'end');
  }
  series.forEach((points, index) => {
    const d = points.map(({ month, owed }) => (month ? 'L' : 'M') + x(month) + ' ' + y(owed)).join(' ');
    svg.append(svgNode('path', { d, fill: 'none', stroke: index ? 'var(--series-b)' : 'var(--series-a)',
      'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', ...(index ? { 'stroke-dasharray': '6 4' } : {}) }));
    const end = ends[index];
    const name = index ? 'Avalanche' : 'Snowball';
    label(right + 6, y(points.at(-1).owed) + (index ? 9 : -9), name + ' · ' + when(end),
      'start', 'var(--ink)');
  });
  // Both plans share a month target. A finished plan has no further balance points.
  for (let month = 0; month <= months; month++) {
    const rect = svgNode('rect', { x: x(month) - 12, y: 0, width: 24, height: 141, fill: 'transparent' });
    const amounts = series.map(points => points[month] ? formatCents(points[month].owed) : 'paid off');
    rect.append(svgNode('title', {}, `${when(month)}: Snowball ${amounts[0]}, Avalanche ${amounts[1]}`));
    svg.append(rect);
  }
  return el('figure', { style: 'margin: 0; max-width: min(36rem, 576px)' }, svg, el('figcaption', {}, summary));
}
