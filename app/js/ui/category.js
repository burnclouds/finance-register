// Choosing a category by typing, with "New…" in place.

import { addCategory } from '../register.js';
import { resolveName } from '../forms.js';
import { searchCategories } from '../suggest.js';
import { combo } from './combo.js';
import { dialog, el, field, input, select } from './dom.js';

export async function newCategory(app, typed, kindFirst = 'expense', parentFirst = '') {
  const parents = searchCategories(app.data(), '');
  const name = input('name');
  name.value = typed.trim();
  const parent = select('parentId', [['', 'None'], ...parents.map(c => [c.id, c.label])], parentFirst);
  const kind = select('kind', [['expense', 'Expense'], ['income', 'Income']], kindFirst);
  const kindField = field('Kind', kind);
  kindField.hidden = parentFirst !== '';
  parent.addEventListener('change', () => { kindField.hidden = parent.value !== ''; });
  let made = null;
  await dialog({
    title: 'New category', action: 'Add category',
    body: [field('Name', name), field('Inside', parent), kindField],
    submit: async say => {
      if (!name.value.trim()) {
        say('Enter a name.');
        return false;
      }
      const result = await app.gateway.write(addCategory,
        { name: name.value.trim(), ...(parent.value ? { parentId: parent.value } : { kind: kind.value }) },
        'Adding the category…');
      if (!result.ok) {
        say(app.gateway.refusal(result));
        return false;
      }
      made = { id: result.id, label: searchCategories(result.data, '').find(c => c.id === result.id).label };
      return true;
    },
  });
  return made;
}

// `onChange(id, text)`: id is '' while the text names no one category. `filter` leaves out "New…".
export function categoryBox(app, { name, label = 'Category', text = '', onChange, filter = false, charge = false }) {
  const found = typed => searchCategories(app.data(), typed, { charge });
  const box = combo({
    name, label, value: text,
    options: typed => [
      ...found(typed).map(c => ({ label: c.label, id: c.id })),
      ...(filter ? [] : [{ label: 'New…', action: true }]),
    ],
    onType: typed => onChange(resolveName(found(''), typed), typed),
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
