// The window that renames, moves, archives or deletes a budget line.

import { liveIds } from '../../kit/merge.js';
import { budgetOverrides } from '../budget.js';
import { changeCategory, deleteCategory, deletionPlan } from '../categorymanage.js';
import { manifest, annualBudgetId } from '../schema.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { newCategory } from './category.js';
import { button, dialog, el, field, input, select } from './dom.js';

// The line and all under it.
function under(categories, id) {
  const found = new Set([id]);
  for (let size = 0; size !== found.size;) {
    size = found.size;
    for (const c of categories) if (found.has(c.parentId)) found.add(c.id);
  }
  return found;
}

// Other categories it could go under or into: [[id, label]].
function others(data, category, without) {
  const live = liveIds(data, manifest).get('categories');
  const labels = categoryLabels(data);
  return data.categories.filter(c => live.has(c.id) && c.kind === category.kind && !without.has(c.id))
    .map(c => [c.id, labels.get(c.id)]).sort((a, b) => a[1].localeCompare(b[1]));
}

export async function editCategoryDialog(app, id) {
  const data = app.data();
  const record = data.categories.find(c => c.id === id);
  const name = input('name');
  name.value = record.name;
  const parent = select('parentId', [['', 'None (top level)'],
    ...others(data, record, under(data.categories, id))], record.parentId ?? '');
  const archived = el('input', { type: 'checkbox', name: 'archived' });
  archived.checked = record.archived === true;
  const onlyIn = select('onlyIn', [['', 'Both readings'], ['gross', 'Gross only'], ['takeHome', 'Take-home only']],
    record.onlyIn ?? '');
  const was = { name: record.name, archived: archived.checked, parent: parent.value, onlyIn: onlyIn.value };
  let then = null;
  const leave = next => () => {
    then = next;
    document.querySelector('dialog').close();
  };
  await dialog({
    title: 'Edit category', action: 'Update',
    body: [field('Name', name), field('Inside', parent), field('Budget counts in', onlyIn), el('label', { class: 'check' }, archived, 'Archived'),
      el('p', { class: 'note' }, 'An archived category is not offered for new entries. Its money and history stay.'),
      el('div', { class: 'actions' },
        button('Add subcategory', leave(() => newCategory(app, '', record.kind, id, { reuse: false })), { class: 'button small' }),
        button('Delete…', leave(() => deleteCategoryDialog(app, id)), { class: 'button small danger' }))],
    submit: async say => {
      if (!name.value.trim()) {
        say('Enter a name.');
        return false;
      }
      // Only what was changed here.
      const changes = {
        ...(name.value !== was.name && { name: name.value }),
        ...(archived.checked !== was.archived && { archived: archived.checked }),
        ...(parent.value !== was.parent && { parentId: parent.value }),
        ...(onlyIn.value !== was.onlyIn && { onlyIn: onlyIn.value }),
      };
      const result = await app.gateway.write(changeCategory, { id, ...changes }, 'Updating the category…');
      if (!result.ok) say(app.gateway.refusal(result));
      return result.ok;
    },
  });
  await then?.();
}

// "2026: $1,200.00 a year; 2026-03: $5.00", or "no amounts".
function amountsText(data, id) {
  const live = liveIds(data, manifest);
  const years = new Set([...data.annualBudgets.map(r => r.id.slice(3, 7)), ...data.budgetMonths.map(r => r.id.slice(3, 7))]);
  const said = [...years].sort().flatMap(year => {
    const annual = data.annualBudgets.find(r => r.id === annualBudgetId(year, id) && live.get('annualBudgets').has(r.id));
    return [...(annual ? [`${year}: ${money(annual.annualCents)} a year`] : []),
      ...budgetOverrides(data, id, Number(year)).map(o => `${o.month}: ${money(o.cents)}`)];
  });
  return said.join('; ') || 'no amounts';
}

const many = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

export async function deleteCategoryDialog(app, id) {
  await app.reload();
  const data = app.data();
  const record = data.categories.find(c => c.id === id);
  const labels = categoryLabels(data);
  const plan = deletionPlan(data, id);
  const moving = plan.entries || plan.rules || plan.budgets || plan.covers || plan.groups || plan.paychecks;
  const to = select('to', [['?', 'Choose…'], ['', 'Uncategorised'], ...others(data, record, new Set([id]))], '?');
  const childrenTo = select('childrenTo', [['', 'Top level'], ...others(data, record, under(data.categories, id))],
    record.parentId ?? '');
  const amounts = select('amounts', [['add', 'Add them to the new line'], ['drop', 'Throw them away']], 'add');
  const amountsField = field('Its budget amounts', amounts);
  const both = el('p', { class: 'note' });
  const show = () => {
    const into = to.value && to.value !== '?' ? to.value : '';
    amountsField.hidden = !into;
    both.textContent = plan.budgets || plan.covers ? [`${record.name}: ${amountsText(data, id)}.`,
      into ? `${labels.get(into)}: ${amountsText(data, into)}.` : 'With no new line, its amounts and covers are removed.',
      into && plan.covers ? 'Covers move with the amounts; one that would be from a line to itself, or any where the amounts '
        + 'are thrown away, is removed.' : ''].filter(Boolean).join(' ') : '';
  };
  to.addEventListener('change', show);
  show();
  const uses = [plan.entries && many(plan.entries, 'entry', 'entries'), plan.multi && `${plan.multi} of them split`,
    plan.reconciled && `${plan.reconciled} reconciled (the mark stays)`, plan.rules && many(plan.rules, 'repeating item'),
    plan.groups && many(plan.groups, 'payee group'),
    plan.paychecks && many(plan.paychecks, 'paycheck'), plan.covers && many(plan.covers, 'cover'),
    plan.budgets && many(plan.budgets, 'budget amount'), plan.children && many(plan.children, 'subcategory', 'subcategories')]
    .filter(Boolean);
  await dialog({
    title: `Delete ${labels.get(id)}?`, action: 'Delete', danger: true,
    body: [el('p', {}, uses.length ? `It has ${uses.join(', ')}.` : 'Nothing uses it.'),
      moving && field('Move these to', to), moving && (plan.budgets > 0 || plan.covers > 0) && amountsField, moving && both,
      plan.children > 0 && field('Move its subcategories to', childrenTo)],
    submit: async say => {
      if (moving && to.value === '?') {
        say('Choose where these go.');
        return false;
      }
      const result = await app.gateway.write(deleteCategory, { id, to: moving ? to.value : '',
        childrenTo: childrenTo.value, amounts: amounts.value, seen: plan.seen }, 'Deleting the category…');
      if (!result.ok) say(app.gateway.refusal(result));
      return result.ok;
    },
  });
}
