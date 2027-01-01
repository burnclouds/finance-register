// The bar over a list with tick boxes: how many are ticked, and one category for all of them. It stays at the top
// of the screen while the list scrolls, clear of the "New entry" button at the bottom.

import { planCategory, setCategory } from '../bulkcategory.js';
import { resolveName } from '../forms.js';
import { suggester } from '../learned.js';
import { searchCategories } from '../suggest.js';
import { balanceOnly } from '../schema.js';
import { categoryLabels } from '../view.js';
import { categoryBox } from './category.js';
import { button, dialog, el } from './dom.js';
import { undoNotes } from './matching.js';
import { offer } from './suggestions.js';
import { transferWindow } from './transferto.js';

const many = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;
const entries = count => many(count, 'entry', 'entries');

// The one category suggested for every ticked entry with none, or null.
function shared(data, ids) {
  const wanted = new Set(ids);
  const open = data.entries.filter(r => wanted.has(r.id) && r.type === 'entry' && !balanceOnly(r) && !r.splits?.length);
  if (!open.length) return null;
  const suggest = suggester(data);
  const found = open.map(r => suggest({ payee: r.payee ?? '', bankCategory: r.bankCategory,
    direction: r.amountCents > 0 ? 'in' : 'out' }));
  return found.every(one => one && one.categoryId === found[0].categoryId) ? found[0] : null;
}

// The window that chooses the category. Resolves to what to say once written, or '' if nothing was.
export async function setCategoryDialog(app, ids, unseen = 0) {
  let typed = { id: '', text: '' };
  let plan = null;
  let said = '';
  const preview = el('div', { class: 'fields', 'aria-live': 'polite' });
  const labelOf = () => categoryLabels(app.data()).get(typed.id);
  const show = () => {
    plan = typed.id ? planCategory(app.data(), { ids, categoryId: typed.id }) : null;
    if (!plan?.ok) {
      preview.replaceChildren(el('p', { class: 'note' }, `${entries(ids.length)} ticked. Choose a category.`));
      return;
    }
    const lines = [
      `${entries(plan.set + plan.change)} will get “${labelOf()}”.`,
      plan.change > 0 && `${plan.change} of them already ${plan.change === 1 ? 'has' : 'have'} another category, `
        + 'which will be replaced.',
      plan.reconciled > 0 && `${plan.reconciled} of them ${plan.reconciled === 1 ? 'is' : 'are'} reconciled, and `
        + `${plan.reconciled === 1 ? 'stays' : 'stay'} reconciled.`,
      plan.unchanged > 0 && `${entries(plan.unchanged)} already in it.`,
      plan.split > 0 && `${many(plan.split, 'split entry', 'split entries')} left as ${plan.split === 1 ? 'it is' : 'they are'}.`,
      plan.transfer > 0 && `${many(plan.transfer, 'transfer')} left as ${plan.transfer === 1 ? 'it is' : 'they are'}.`,
      plan.other > 0 && `${many(plan.other, 'value or Bitcoin record')} left as ${plan.other === 1 ? 'it is' : 'they are'}.`,
      plan.gone > 0 && `${entries(plan.gone)} no longer there.`,
      unseen > 0 && `${unseen} of the ticked ${unseen === 1 ? 'entry is' : 'entries are'} not shown on the screen.`,
    ].filter(Boolean);
    preview.replaceChildren(...lines.map(text => el('p', { class: 'note' }, text)));
  };
  const box = categoryBox(app, {
    name: 'bulkCategory', charge: true,
    onChange: (id, text) => {
      typed = { id: id || resolveName(searchCategories(app.data(), '', { charge: true }), text), text };
      show();
    },
  });
  show();
  const suggestion = shared(app.data(), ids);
  const suggestions = suggestion && el('div', { class: 'budget-actions' }, offer(app, suggestion, () => {
    const id = suggestion.categoryId;
    typed = { id, text: categoryLabels(app.data()).get(id) };
    box.set(typed.text);
    show();
  }));
  const undoNote = undoNotes(app);
  await dialog({
    title: 'Set category', action: 'Apply',
    body: [suggestions, box.node, preview, undoNote('Each entry has its own line there and its own Undo. For an entry added or '
      + 'imported since the last save, that Undo takes out the entry (or the whole import), not only the category.')],
    submit: async say => {
      show();
      if (!plan?.ok) {
        say(plan?.message ?? 'Choose a category from the list.');
        return false;
      }
      if (!plan.set && !plan.change) {
        say('Nothing would change.');
        return false;
      }
      const { change, reconciled, set, split, transfer } = plan;
      const label = labelOf();
      if ((change || reconciled) && !await dialog({
        title: change ? `Replace the category of ${entries(change)}?` : 'Change reconciled entries?',
        action: change ? 'Replace' : 'Change them', danger: true,
        body: [el('p', {}, `${entries(set + change)} will get “${label}”.`),
          change > 0 && el('p', {}, `${change} will lose the category ${change === 1 ? 'it has' : 'they have'} now.`),
          reconciled > 0 && el('p', {}, `${reconciled} reconciled; the mark stays.`)],
      })) return false;
      const result = await app.gateway.write(setCategory,
        { ids, categoryId: typed.id, expectChange: change, expectReconciled: reconciled }, 'Categorising…');
      if (!result.ok) {
        await app.reload();
        show();
        say(app.gateway.refusal(result));
        return false;
      }
      const left = [split && many(split, 'split entry', 'split entries'), transfer && many(transfer, 'transfer')]
        .filter(Boolean);
      said = [`${entries(result.categorised)} given “${label}”.`, left.length && `Left as before: ${left.join(', ')}.`]
        .filter(Boolean).join(' ');
      return true;
    },
  });
  return said;
}

// `picked()` gives the ticked entry IDs, shown or not, and `shown()` those on the screen. `selectShown()` and
// `clear()` change the ticks and redraw them; `done(text)` follows a write, after the ticks are cleared. `extra` are
// the screen's own buttons. Returns {node, update, reset}.
export function bulkBar(app, { picked, shown, selectShown, clear, done = () => {} }, extra = []) {
  const count = el('p', { class: 'note', role: 'status' });
  const said = el('p', { class: 'notice', role: 'status' });
  const all = button('Select all shown', () => {
    said.textContent = '';
    selectShown();
    update();
  }, { class: 'button small' });
  const none = button('Clear', () => {
    clear();
    update();
    all.focus();
  }, { class: 'button small' });
  const set = button('Set category…', async () => {
    said.textContent = '';
    const on = new Set(shown());
    const ids = picked();
    const text = await setCategoryDialog(app, ids, ids.filter(id => !on.has(id)).length);
    if (!text) return;
    clear();
    update();
    said.textContent = text;
    // A screen that draws the bar away says it itself.
    done(text);
    all.focus();
  }, { class: 'button small primary' });
  const move = button('Transfer…', async () => {
    said.textContent = '';
    const text = await transferWindow(app, picked());
    if (!text) return;
    clear();
    update();
    said.textContent = text;
    done(text);
    all.focus();
  }, { class: 'button small', name: 'bulk-transfer' });
  const node = el('div', { class: 'bulk-bar', role: 'group', 'aria-label': 'Ticked entries' },
    count, el('div', { class: 'actions' }, all, set, move, none, ...extra), said);

  function update() {
    const ids = picked();
    const on = new Set(shown());
    const unseen = ids.filter(id => !on.has(id)).length;
    count.textContent = ids.length ? `${entries(ids.length)} ticked${unseen ? `, ${unseen} not shown` : ''}` : '';
    count.hidden = none.hidden = set.hidden = move.hidden = !ids.length;
    all.disabled = !on.size;
  }
  update();
  return { node, update, reset: () => { said.textContent = ''; } };
}

// Ticking rows of a register, off until asked for. `redraw()` draws the rows again. `mark(row, label)` is the date
// cell of a row; `drawn(all, shown, allowed)` follows each drawing, with the rows there are and those on screen.
export function rowPicker(app, redraw) {
  const ticked = new Set();
  let on = false;
  let shownIds = [];
  let anchor = null;
  let range = false;
  const boxes = new Map();
  function clearRange() {
    if (!range) return;
    range = false;
    anchor = null;
    ticked.clear();
    for (const box of boxes.values()) box.checked = false;
    bar.update();
  }
  const bar = bulkBar(app, {
    picked: () => [...ticked],
    shown: () => shownIds,
    selectShown: () => {
      anchor = null;
      range = false;
      for (const id of shownIds) ticked.add(id);
      redraw();
    },
    clear: () => {
      ticked.clear();
      anchor = null;
      range = false;
      redraw();
    },
  });
  const toggle = button('Select entries', () => {
    anchor = null;
    range = false;
    on = !on;
    if (!on) ticked.clear();
    bar.reset();
    redraw();
    toggle.focus();
  }, { class: 'button small select-toggle', 'aria-pressed': 'false' });
  bar.node.hidden = true;

  return {
    clearRange,
    toggle,
    bar: bar.node,
    mark(row, label) {
      if (!on) return el('span', { class: 'r-date' }, row.date);
      const box = el('input', { type: 'checkbox', name: 'pick', 'aria-label': `Select ${row.date} ${label}` });
      box.checked = ticked.has(row.id);
      boxes.set(row.id, box);
      box.addEventListener('click', event => {
        const start = shownIds.indexOf(anchor);
        const end = shownIds.indexOf(row.id);
        if (event.shiftKey && start >= 0 && end >= 0) {
          ticked.clear();
          for (const id of shownIds.slice(Math.min(start, end), Math.max(start, end) + 1)) ticked.add(id);
          range = true;
          for (const [id, input] of boxes) input.checked = ticked.has(id);
          bar.update();
        } else if (range) {
          clearRange();
          box.checked = true;
          ticked.add(row.id);
          bar.update();
        }
        anchor = row.id;
      });
      box.addEventListener('change', () => {
        ticked[box.checked ? 'add' : 'delete'](row.id);
        bar.update();
      });
      return el('label', { class: 'r-date check' }, box, row.date);
    },
    drawn(rows, shown, allowed) {
      if (!allowed) on = false;
      const there = new Set(rows.map(r => r.id));
      for (const id of ticked) if (!there.has(id)) ticked.delete(id);
      boxes.clear();
      shownIds = shown.map(r => r.id);
      toggle.hidden = !allowed || !rows.length;
      toggle.textContent = on ? 'Done selecting' : 'Select entries';
      toggle.setAttribute('aria-pressed', String(on));
      bar.node.hidden = !on;
      bar.update();
    },
  };
}
