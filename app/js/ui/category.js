// Choosing a category by typing, with "New…" in place.

import { NO_CATEGORY } from '../view.js';
import { addCategory } from '../register.js';
import { resolveName } from '../forms.js';
import { searchCategories } from '../suggest.js';
import { categoryLabels, isReservedCategoryName, placeCategory } from '../view.js';
import { combo } from './combo.js';
import { button, dialog, el, field, input, select } from './dom.js';

// {id, label} of the category made, or with `reuse` of the one already there, or null. `line` makes it the window for
// a budget line: {fields, build(category) → {command, input} or {reason}}.
export async function newCategory(app, typed, kindFirst = 'expense', parentFirst = '', { reuse = true, line } = {}) {
  const parents = searchCategories(app.data(), '');
  // "Parent: Child" is shown as where it will go.
  const place = !parentFirst && typed.trim()
    ? placeCategory(searchCategories(app.data(), ''), { name: typed }) : null;
  const under = place && !place.repeats && parents.some(c => c.id === place.parentId) ? place : null;
  const name = input('name');
  name.value = under ? under.name : typed.trim();
  const parent = select('parentId', [['', 'None'], ...parents.map(c => [c.id, c.label])],
    under?.parentId ?? parentFirst);
  const kind = select('kind', [['expense', 'Expense'], ['income', 'Income']], kindFirst);
  const kindField = field('Kind', kind);
  kindField.hidden = Boolean(under?.parentId ?? parentFirst);
  parent.addEventListener('change', () => { kindField.hidden = parent.value !== ''; });
  const labelOf = (data, id) => ({ id, label: categoryLabels(data).get(id) });
  let made = null;
  await dialog({
    title: line ? 'New budget line' : 'New category', action: line ? 'Add budget line' : 'Add category',
    body: [field('Name', name), field('Inside', parent), kindField, ...(line?.fields ?? [])],
    submit: async say => {
      if (!name.value.trim()) {
        say('Enter a name.');
        return false;
      }
      const category = { name: name.value.trim(),
        ...(parent.value ? { parentId: parent.value } : { kind: kind.value }) };
      const asked = line ? line.build(category) : { command: addCategory, input: category };
      if (asked.reason) {
        say(asked.reason);
        return false;
      }
      const result = await app.gateway.write(asked.command, asked.input, 'Adding the category…');
      if (result.ok) {
        made = labelOf(result.data, result.id);
        return true;
      }
      if (reuse && result.code === 'duplicate-name') {
        await app.reload();
        const there = app.data().categories.find(c => c.id === result.targetId);
        if (there && !there.archived) {
          made = labelOf(app.data(), there.id);
          return true;
        }
        say(`${app.gateway.refusal(result)} It is archived: bring it back with Edit on the Budget screen.`);
        return false;
      }
      say(app.gateway.refusal(result));
      return false;
    },
  });
  return made;
}

// The category the typed text names now, or ''.
export const typedMatch = (data, text) => resolveName(searchCategories(data, '', { charge: true }), text);

// The red flag under text that matches no category, with the ways out. `outcome` ends the sentence.
export function categoryFlag(app, { name, text, kind, outcome, onChoose, onClear }) {
  const known = searchCategories(app.data(), '', { charge: true });
  const typed = text.trim();
  const twins = known.filter(c => c.name.trim().toLowerCase() === typed.toLowerCase()).length > 1;
  const pick = select(name, [['', 'Choose…'], ...known.map(c => [c.id, c.label])], '');
  pick.addEventListener('change', () => { if (pick.value) onChoose(pick.value); });
  return el('div', { class: 'category-flag', tabindex: '-1' },
    el('p', { class: 'problem' }, twins ? `⚑ More than one category is called “${typed}”, so ${outcome}.`
      : `⚑ “${typed}” doesn’t match any of your categories, so ${outcome}.`),
    field('Choose a category', pick),
    el('div', { class: 'budget-actions' },
      !twins && !isReservedCategoryName(typed) && button(`Create “${typed}”`, async () => {
        const made = await newCategory(app, typed, kind);
        if (made) onChoose(made.id);
      }, { class: 'button small' }),
      button('Clear the box', onClear, { class: 'button small' })));
}

// `onChange(id, text)`: id is '' while the text names no one category. `filter` leaves out "New…".
export function categoryBox(app, { name, label = 'Category', text = '', onChange, filter = false, charge = false }) {
  const found = typed => searchCategories(app.data(), typed, { charge });
  const box = combo({
    name, label, value: text,
    options: typed => [
      ...(filter && 'no category'.includes(typed.trim().toLowerCase()) ? [{ label: 'No category', id: NO_CATEGORY }] : []),
      ...found(typed).map(c => ({ label: c.label, id: c.id })),
      ...(filter ? [] : [{ label: 'New…', action: true }]),
    ],
    onType: typed => onChange(filter && typed.trim().toLowerCase() === 'no category'
      ? NO_CATEGORY : resolveName(found(''), typed), typed),
    onPick: async item => {
      if (!item.action) {
        box.set(item.label);
        onChange(item.id, item.label);
        return;
      }
      const made = await newCategory(app, box.text.value);
      if (made) {
        box.set(made.label);
        onChange(made.id, made.label);
      }
      box.text.focus();
    },
  });
  return box;
}
