import { payoffPage } from './payoff.js';
// The "Calculators" button, the list it opens, and one window for each calculator.

import { CALCULATORS, comparedLoans, MAX_COMPARED, predictorHistory } from '../calculators.js';
import { today } from '../draft.js';
import { accountDialog } from './accounts.js';
import { amountInput, button, el, field, select, openDialog } from './dom.js';

// Rows of a long table drawn at a time.
const PAGE = 120;

// A window that is gone once closed.
function window_(title, ...body) {
  const box = el('dialog', { class: 'calc-dialog', 'aria-labelledby': 'calc-title' });
  box.append(el('div', { class: 'entry-head' }, el('h2', { id: 'calc-title' }, title),
    button('Close', () => box.close())), ...body);
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  openDialog(box);
  return box;
}

function tableNodes({ title, note, columns, count, cells }) {
  const body = el('tbody');
  let shown = 0;
  const said = el('p', { class: 'note', role: 'status', tabindex: '-1' });
  const more = button('Show more', () => {
    draw();
    // The button goes with the last rows, and would take the focus with it.
    if (more.hidden) said.focus();
  });
  function draw() {
    const to = Math.min(count, shown + PAGE);
    for (let i = shown; i < to; i += 1) {
      body.append(el('tr', {}, cells(i).map((text, at) => el('td', { 'data-label': columns[at] }, text))));
    }
    shown = to;
    said.textContent = count > PAGE ? `Showing ${shown} of ${count} rows.` : '';
    more.hidden = shown >= count;
  }
  draw();
  return [el('h3', {}, title), note && el('p', { class: 'note' }, note),
    el('table', { class: 'calc-table' },
      el('thead', {}, el('tr', {}, columns.map(name => el('th', { scope: 'col' }, name)))), body),
    said, more];
}

function calculator(app, spec) {
  const state = app.calculators;
  let values = { ...spec.defaults, ...state.get(spec.id) };
  const fields = el('div', { class: 'fields' });
  const results = el('div', { class: 'calc-results', role: 'status' });
  const tableSlot = el('div', { class: 'calc-table-slot' });
  // Worked out once for the window, and again if the data changes under it.
  let read = { data: null };
  const context = () => {
    const data = app.data();
    const day = today();
    if (read.data !== data || read.today !== day) read = { data, today: day, history: predictorHistory(data, day) };
    return read;
  };

  function show() {
    const found = spec.work(values, spec.id === 'predictor' ? context() : {});
    results.replaceChildren(...found.message ? [el('p', { class: 'calc-message' }, found.message)]
      : found.groups.map(group => el('section', { class: 'calc-group' },
        group.title && el('h3', {}, group.title),
        group.figures.length > 0 && el('dl', { class: 'figures' }, group.figures.map(([name, text]) =>
          el('div', { class: 'figure' }, el('dt', {}, name), el('dd', {}, text)))),
        (group.notes ?? []).map(note => el('p', { class: 'note' }, note)),
        group.account && button('Create Account', () => {
          box.close();
          accountDialog(app, undefined, group.account);
        }, { 'aria-label': group.title ? `Create Account for ${group.title}` : 'Create Account' }))));
    tableSlot.replaceChildren(...found.table ? tableNodes(found.table).filter(Boolean) : []);
  }

  function keep() {
    state.set(spec.id, values);
    show();
  }

  function control(one) {
    if (one.kind === 'choice') {
      const node = select(one.name, one.options, values[one.name]);
      node.addEventListener('change', () => {
        values[one.name] = node.value;
        draw(one.name);
        keep();
      });
      return node;
    }
    const attrs = one.kind === 'months' ? { inputmode: 'numeric' } : {};
    const node = amountInput(one.name, attrs);
    node.value = values[one.name] ?? '';
    node.addEventListener('input', () => {
      values[one.name] = node.value;
      keep();
    });
    return node;
  }

  function draw(focus) {
    const nodes = [];
    let group = '';
    for (const one of spec.fields(values)) {
      if (one.group && one.group !== group) nodes.push(el('h3', {}, one.group));
      group = one.group;
      const node = field(one.label, control(one));
      // For a screen reader, which of the loans a box belongs to.
      if (one.group) node.querySelector('input').setAttribute('aria-label', `${one.group}: ${one.label}`);
      nodes.push(node);
    }
    if (spec.id === 'compare') {
      const count = comparedLoans(values);
      const change = by => {
        values.count = String(count + by);
        // What was typed for a loan taken off goes with it.
        if (by < 0) for (const name of ['amount', 'apr', 'term', 'fee']) delete values[`${name}${count - 1}`];
        draw();
        keep();
      };
      nodes.push(el('div', { class: 'actions' },
        count < MAX_COMPARED && button('Add a loan', () => change(1)),
        count > 2 && button(`Remove loan ${count}`, () => change(-1))));
    }
    fields.replaceChildren(...nodes);
    if (focus) fields.querySelector(`[name="${focus}"]`)?.focus();
  }

  const form = el('form', { novalidate: true }, fields);
  form.addEventListener('submit', event => event.preventDefault());
  const clear = button('Clear entries', () => {
    state.clear(spec.id);
    values = { ...spec.defaults };
    draw();
    show();
  });
  draw();
  show();
  const box = window_(spec.title, form,
    el('p', { class: 'note' }, 'What you type is kept on this device until you clear it. It is not in your saved file.'),
    el('div', { class: 'actions' }, clear), results, tableSlot);
  fields.querySelector('input, select')?.focus();
}

function chooser(app) {
  const box = window_('Calculators', el('div', { class: 'calc-list' }, [...CALCULATORS, { id: 'payoff', title: 'Debt payoff' }].map(spec => button(spec.title, async () => {
    box.close();
    await app.calculators.ready;
    if (spec.id === 'payoff') openPayoff(app);
    else calculator(app, spec);
  }))));
}

export const calculatorsButton = app => button('Calculators', () => chooser(app), { 'aria-haspopup': 'dialog' });

export async function openPayoff(app) {
  await app.calculators.ready;
  const box = window_('Debt payoff');
  box.classList.toggle('payoff', true);
  box.append(payoffPage(app, tableNodes, () => {
    box.close();
    calculator(app, CALCULATORS.find(spec => spec.id === 'predictor'));
  }));
}
