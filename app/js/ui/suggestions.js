// The offer of a learned category: the reason and one chip, and one window that applies a suggestion to every payee
// that has it, after naming them. It writes only when Apply is pressed.

import { batches, labelsOf, reasonText } from '../learned.js';
import { applyCategory } from '../setup.js';
import { button, dialog, el } from './dom.js';

const many = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

export function offer(app, suggestion, use, words = label => `Use ${label}`) {
  const labels = labelsOf(app.data());
  return [el('p', { class: 'note' }, reasonText(suggestion, labels)),
    button(words(labels.get(suggestion.categoryId)), use, { class: 'chip' })];
}

// `find()` gives the items now, [{key, name, ids, suggestion}]; those suggested `categoryId` are listed, all ticked.
// Resolves to what to say once written, or ''.
export async function applySuggestion(app, categoryId, find) {
  const label = labelsOf(app.data()).get(categoryId);
  const off = new Set();
  const list = el('div', { class: 'fields' });
  const count = el('p', { class: 'note', 'aria-live': 'polite' });
  let items = [];
  let said = '';
  const picked = () => items.filter(item => !off.has(item.key));
  const tally = () => {
    const chosen = picked();
    count.textContent = `${many(chosen.reduce((so, one) => so + one.ids.length, 0), 'entry', 'entries')} of ${
      many(chosen.length, 'payee')} will get “${label}”.`;
  };
  const stamp = () => JSON.stringify(items.map(item => [item.key, item.ids]));
  const draw = () => {
    items = find().filter(item => item.suggestion?.categoryId === categoryId);
    const labels = labelsOf(app.data());
    // A reason they all share is said once.
    const reasons = items.map(item => reasonText(item.suggestion, labels));
    const same = new Set(reasons).size === 1;
    list.replaceChildren(...(same ? [el('p', { class: 'note' }, reasons[0])] : []), ...items.map((item, i) => {
      const box = el('input', { type: 'checkbox', name: 'suggested' });
      box.checked = !off.has(item.key);
      box.addEventListener('change', () => {
        off[box.checked ? 'delete' : 'add'](item.key);
        tally();
      });
      return el('label', { class: 'check' }, box, el('span', {}, `${item.name} (${many(item.ids.length, 'entry', 'entries')})`,
        !same && el('span', { class: 'note' }, ` ${reasons[i]}`)));
    }));
    tally();
  };
  draw();
  await dialog({
    title: `Put these in ${label}?`, action: 'Apply',
    body: [count, list, el('p', { class: 'note' }, 'Only entries with no category change. Reconciled ones are left.')],
    submit: async say => {
      const shown = stamp();
      draw();
      if (stamp() !== shown) {
        say('The entries changed while you were looking. Check the list again.');
        return false;
      }
      const ids = picked().flatMap(item => item.ids);
      if (!ids.length) {
        say('Tick at least one payee.');
        return false;
      }
      const result = await app.gateway.write(applyCategory, { categoryId, ids }, 'Categorising…');
      if (!result.ok) {
        await app.reload();
        draw();
        say(app.gateway.refusal(result));
        return false;
      }
      said = `${many(result.categorised, 'entry', 'entries')} given “${label}”.`;
      return true;
    },
  });
  return said;
}

// One button for each category suggested to two payees or more. Null where there is none.
export function batchButtons(app, items, open) {
  const found = batches(items).filter(one => one.items.length > 1);
  if (!found.length) return null;
  const labels = labelsOf(app.data());
  return el('div', { class: 'budget-total' }, el('p', { class: 'note' }, 'Apply a suggestion to every payee that has it:'),
    el('div', { class: 'budget-actions' }, found.map(({ categoryId, items: list }) => button(
      `${labels.get(categoryId)}: ${list.length} payees…`, () => open(categoryId), { class: 'chip' }))));
}
