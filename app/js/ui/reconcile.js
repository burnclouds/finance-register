// Reconciling one account: the statement's date, the bank's balance, the entries to tick and the difference. Each tick
// is written at once. What is typed is kept for the tab.

import { formatSats, readQuantity } from '../btc.js';
import { today } from '../draft.js';
import { badDate } from '../forms.js';
import { parseCents } from '../money.js';
import { reconcileView, tickedShown } from '../reconcile.js';
import * as commands from '../register.js';
import { openingFromOwed } from '../schema.js';
import { balanceText, money } from '../wording.js';
import { button, dialog, el, field, input, amountInput } from './dom.js';
import { quantityParts } from './quantity.js';

export function reconcileScreen(app, accountId) {
  const head = el('div', { class: 'register-head' });
  const date = input('statementDate', { type: 'date' });
  const amount = amountInput('statementBalance');
  const amountProblem = el('p', { class: 'field-problem', role: 'alert' });
  const held = app.statements.get(accountId);
  // A figure kept with no unit was typed when the box was in BTC.
  const parts = quantityParts(amount, {
    name: 'statementUnit', unit: held?.unit ?? (held?.amount ? 'btc' : 'sats'), changed: () => { keep(); draw(); },
  });
  const form = el('div', { class: 'statement-form' }, field('Statement date', date), parts.nodes, amountProblem);
  const totals = el('dl', { class: 'statement-totals', 'aria-live': 'polite' });
  const notice = el('p', { class: 'notice', role: 'status' });
  const actions = el('div', { class: 'actions' });
  const list = el('ul', { class: 'rows statement-rows' });
  const counted = el('p', { class: 'note' });
  const node = el('section', { class: 'register reconcile' }, head, form, totals, notice, actions, counted, list);

  let view = null;
  let kept = true;

  date.value = held?.date ?? '';
  amount.value = held?.amount ?? '';
  const keep = () => {
    kept = app.statements.set(accountId, date.value || amount.value
      ? { date: date.value, amount: amount.value, unit: parts.choice.value } : null);
  };

  const owed = () => commands.DEBT_TYPES.includes(view.account.type);
  // The statement's balance as stored: null if not typed, or not an amount.
  const coin = () => view.unit === 'sats';
  const figures = cents => (coin() ? formatSats(cents) : balanceText(view.account.type, cents));
  function ending() {
    if (!amount.value.trim()) return { cents: null, problem: '' };
    // A Bitcoin account is reconciled in Bitcoin: `cents` is then satoshis.
    if (coin()) {
      const found = readQuantity(amount.value, parts.choice.value);
      return found.ok ? { cents: found.sats, problem: '' } : { cents: null, problem: found.reason };
    }
    const parsed = parseCents(amount.value);
    if (!parsed.ok) return { cents: null, problem: parsed.reason };
    return { cents: owed() ? openingFromOwed(parsed.cents) : parsed.cents, problem: '' };
  }
  const request = () => ({ accountId, statementDate: date.value, endingBalanceCents: ending().cents });

  async function tick(row, box) {
    notice.textContent = '';
    const result = await app.gateway.writeAsking(commands.setStatus,
      { id: row.id, accountId, value: box.checked ? 'cleared' : 'unreconciled' },
      { doing: 'Marking…', title: 'Reconciled entry', action: 'Change the mark' });
    if (!result.ok) {
      draw();
      if (result.code !== 'cancelled') notice.textContent = app.gateway.refusal(result);
    }
  }

  async function finish() {
    const asked = { ...request(), ticked: tickedShown(reconcileView(app.data(), accountId)) };
    const count = asked.ticked.length;
    const result = await app.gateway.write(commands.finishReconcile, asked, 'Reconciling…');
    if (!result.ok) {
      draw();
      notice.textContent = app.gateway.refusal(result);
      return;
    }
    date.value = '';
    amount.value = '';
    keep();
    draw();
    notice.textContent = `Reconciled ${count} ${count === 1 ? 'entry' : 'entries'}.`;
  }

  async function tickAll() {
    const through = date.value;
    const expected = commands.throughDate(reconcileView(app.data(), accountId), through);
    const result = await app.gateway.write(commands.tickThrough, { accountId, through, expected }, 'Marking…');
    draw();
    notice.textContent = result.ok
      ? `Ticked ${expected.length} ${expected.length === 1 ? 'entry' : 'entries'} through ${through}.`
      : app.gateway.refusal(result);
  }

  async function adjust(differenceCents) {
    const asked = { ...request(), differenceCents };
    const reason = input('reason');
    await dialog({
      title: 'Add an adjustment entry?', action: 'Add adjustment',
      body: [
        el('p', {}, `An entry of ${coin() ? formatSats(Math.abs(differenceCents)) : money(Math.abs(differenceCents))} ${
          differenceCents < 0 ? 'out of' : 'into'} ${
          view.account.name}, dated ${asked.statementDate}, already ticked and in no category.`),
        el('p', { class: 'note' }, 'Look for a missing or mistyped entry first. This does not mark anything reconciled; press Done after.'),
        field('Reason', reason),
      ],
      submit: async say => {
        const result = await app.gateway.write(commands.addAdjustment, { ...asked, reason: reason.value }, 'Adding…');
        if (!result.ok) say(app.gateway.refusal(result));
        return result.ok;
      },
    });
  }

  function rowNode(row) {
    const box = el('input', { type: 'checkbox', 'data-id': row.id });
    box.checked = row.status === 'cleared';
    box.addEventListener('change', () => tick(row, box));
    const out = row.amountCents < 0;
    return el('li', { class: 'row', 'data-id': row.id }, el('label', { class: 'statement-row' }, box,
      el('span', { class: 'r-what' },
        el('strong', {}, row.payee || '(no payee)'),
        el('span', { class: 'note' }, [row.date, row.postedDate && `posted ${row.postedDate}`, row.category, row.memo]
          .filter(Boolean).join(' · '))),
      el('span', { class: `r-amount ${out ? 'out' : 'in'}` },
        el('span', { class: 'r-label' }, out ? 'Out ' : 'In '),
        (coin() ? formatSats : money)(out ? 0 - row.amountCents : row.amountCents))));
  }

  function draw() {
    const data = app.data();
    const first = reconcileView(data, accountId);
    if (!first) return false;
    view = first;
    // Not while it is being typed: a date box reads empty until it is whole.
    if (!date.value && document.activeElement !== date) date.value = today();
    const { cents, problem } = ending();
    view = reconcileView(data, accountId, cents);
    const { account } = view;
    head.replaceChildren(el('a', { href: `#a/${accountId}`, class: 'back' }, '‹ Register'),
      el('div', { class: 'title' }, el('h2', {}, `Reconcile ${account.name}`)));
    const wrongDate = badDate(date.value);
    const suffix = wrongDate ? '' : ' on ' + date.value;
    parts.draw(coin() ? 'Bitcoin the statement shows' : owed() ? 'Amount owed the bank shows' : 'Balance the bank shows' + suffix,
      { coin: coin() });
    amountProblem.textContent = problem;
    const difference = view.differenceCents;
    const figure = (name, text) => el('div', { class: 'figure' }, el('dt', {}, name), el('dd', {}, text));
    totals.replaceChildren(
      figure('Bank balance', cents === null ? 'Not given' : figures(cents)),
      figure('Reconciled and ticked', figures(view.countedCents)),
      figure('Difference', cents === null ? 'Not known' : coin() ? formatSats(difference) : money(difference)));
    const blocked = wrongDate || cents === null || difference === null;
    const done = button('Done', finish, { class: 'button primary', 'data-action': 'finish' });
    done.disabled = blocked || difference !== 0;
    // The date box names what is ticked, so there is no button without a whole date.
    const through = !wrongDate && button(`Tick all through ${date.value}`, tickAll,
      { class: 'button', 'data-action': 'tick-through' });
    if (through) through.disabled = !commands.throughDate(view, date.value).length;
    const reason = problem || (cents === null ? 'Type the balance the bank shows.'
      : wrongDate || (difference === null ? 'Difference unavailable.' : 'The difference is not zero.'));
    actions.replaceChildren(...[done, done.disabled && el('span', { class: 'note' }, reason), through,
      !blocked && difference !== 0 && account.status !== 'closed'
        && button('Add adjustment…', () => adjust(difference), { class: 'button', 'data-action': 'adjust' }),
    ].filter(Boolean));
    counted.textContent = [wrongDate, `${view.reconciled.length} already reconciled. Tick what has appeared at the bank.`]
      .filter(Boolean).join(' ');
    const focused = node.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null;
    list.replaceChildren(...view.rows.map(rowNode));
    if (focused) {
      [...node.querySelectorAll('input[data-id]')].find(box => box.getAttribute('data-id') === focused)
        ?.focus({ preventScroll: true });
    }
    return true;
  }

  for (const control of [date, amount]) {
    control.addEventListener('input', () => {
      notice.textContent = '';
      keep();
      draw();
    });
  }

  // `pending`: what is typed and would not outlast a reload.
  return { node, refresh: draw, noteAdded: () => {}, pending: () => !kept && Boolean(amount.value) };
}
