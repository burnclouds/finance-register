// The payee screen: every payee, a search of the bank's texts, and giving several one name and category.

import { payeeList, planGroup, removeFromGroup, removeGroup, saveGroup } from '../payeegroups.js';
import { normalizePayee } from '../schema.js';
import { searchCategories } from '../suggest.js';
import { money } from '../wording.js';
import { button, dialog, el, field, input, select } from './dom.js';

const many = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;
const total = cents => (cents === null ? 'total unknown' : money(cents));

// What the texts all start with, to offer as a rule.
function commonStart(texts) {
  let start = texts[0] ?? '';
  for (const text of texts) {
    while (start && !text.toLowerCase().startsWith(start.toLowerCase())) start = start.slice(0, -1);
  }
  return start.trim();
}

async function groupDialog(app, payees, entries) {
  const texts = payees.flatMap(p => p.texts);
  const single = entries.map(one => one.entry);
  const name = input('name');
  // Left empty for several ungrouped ones, so that a category alone does not put them together.
  name.value = payees.find(p => p.grouped)?.name ?? (payees.length === 1 ? payees[0].name : '');
  const category = select('categoryId', [['', 'Leave as it is'],
    ...searchCategories(app.data(), '').map(c => [c.id, c.label])],
  payees.find(p => p.categoryId)?.categoryId ?? '');
  const match = select('match', [['', 'No rule'], ['starts', 'Text that starts with'], ['contains', 'Text that contains']], '');
  const ruleText = input('ruleText');
  ruleText.value = commonStart(texts.length ? texts : single.map(e => e.payee));
  const ruleField = field('The rule’s words', ruleText);
  const recategorise = el('input', { type: 'checkbox', name: 'recategorise' });
  const changeLabel = el('span');
  const changeBox = el('label', { class: 'check' }, recategorise, changeLabel);
  const preview = el('div', { class: 'fields', 'aria-live': 'polite' });
  let plan;
  const asked = () => ({
    texts, entryIds: single.map(e => e.id), wholeNames: payees.map(p => p.name), name: name.value,
    categoryId: category.value, rules: match.value ? [{ match: match.value, text: ruleText.value }] : [],
  });
  const list = (heading, items) => items.length > 0 && el('div', {}, el('p', {}, heading),
    el('ul', { class: 'overrides' }, items.map(text => el('li', {}, text))));
  const show = () => {
    ruleField.hidden = !match.value;
    plan = planGroup(app.data(), asked());
    changeBox.hidden = !plan.ok || !plan.change;
    if (!plan.ok) {
      preview.replaceChildren(el('p', { class: 'note' }, plan.message));
      return;
    }
    changeLabel.textContent = `Also change ${many(plan.change, 'entry', 'entries')} already in another category`;
    const said = [
      category.value && `${many(plan.set, 'entry', 'entries')} with no category will get this one.`,
      plan.change > 0 && `${plan.change} already in another category stay there unless you tick the box.`,
      plan.multi > 0 && `${many(plan.multi, 'split entry', 'split entries')} left as they are.`,
      plan.reconciled > 0 && `${plan.reconciled} of these are reconciled; they stay reconciled.`,
      plan.sharedOthers > 0 && `${many(plan.sharedOthers, 'other entry', 'other entries')} with the same bank text as a `
        + 'ticked entry will be named too. Leave the name empty to change the ticked entries only.',
      plan.takenFrom.length > 0 && `Texts are taken from: ${plan.takenFrom.join(', ')}.`,
    ].filter(Boolean);
    preview.replaceChildren(...[...said.map(text => el('p', { class: 'note' }, text)),
      list(name.value.trim() ? 'Bank texts that will have this name:' : 'Bank texts:', plan.texts),
      list('The rule also matches these, which keep their own group:', plan.kept)].filter(Boolean));
  };
  for (const node of [name, ruleText]) node.addEventListener('input', show);
  for (const node of [category, match]) node.addEventListener('change', show);
  show();
  return dialog({
    title: 'Name and categorise', action: 'Save',
    body: [field('Name (the bank text is kept)', name), field('Category', category),
      field('Also name later payees by a rule', match), ruleField, preview, changeBox],
    submit: async say => {
      const result = await app.gateway.write(saveGroup, { ...asked(), recategorise: recategorise.checked,
        expectChange: plan.change }, 'Saving the payees…');
      if (result.ok) return true;
      await app.reload();
      show();
      say(app.gateway.refusal(result));
      return false;
    },
  });
}

async function editGroupDialog(app, payee) {
  // Its own texts and those only a rule caught. The name itself, and a rule's own words, are not texts to take out.
  const skip = new Set([payee.name, ...payee.rules.map(rule => rule.text)].map(normalizePayee));
  const texts = new Map([...payee.members, ...payee.texts].map(text => [normalizePayee(text), text]));
  const boxes = [...[...texts].filter(([key]) => !skip.has(key)).map(([, text]) => ({ text })),
    ...payee.rules.map(rule => ({ rule }))].map(one => {
    const node = el('input', { type: 'checkbox', name: 'member' });
    const words = one.rule ? `Rule: ${one.rule.match === 'starts' ? 'starts with' : 'contains'} ${one.rule.text}` : one.text;
    return { ...one, node, label: el('label', { class: 'check' }, node, words) };
  });
  const write = async (say, command, extra, label) => {
    const result = await app.gateway.write(command, { name: payee.name, ...extra }, label);
    if (!result.ok) say(app.gateway.refusal(result));
    return result.ok;
  };
  let remove = false;
  await dialog({
    title: `Group ${payee.name}`, action: 'Take out ticked',
    body: [el('p', { class: 'note' }, 'To rename it, add to it or change its category, tick it in the list.'),
      boxes.map(one => one.label),
      el('div', { class: 'actions' }, button('Remove the group', () => {
        remove = true;
        document.querySelector('dialog').close();
      }, { class: 'button small danger' }))],
    submit: async say => {
      const ticked = boxes.filter(one => one.node.checked);
      if (!ticked.length) {
        say('Tick what to take out.');
        return false;
      }
      return write(say, removeFromGroup, { texts: ticked.filter(o => !o.rule).map(o => o.text),
        rules: ticked.filter(o => o.rule).map(o => o.rule) }, 'Changing the group…');
    },
  });
  if (remove) {
    await dialog({
      title: `Remove the group ${payee.name}?`, action: 'Remove', danger: true,
      body: [el('p', {}, 'Its texts go back to their own names. Entries and their categories stay as they are.')],
      submit: say => write(say, removeGroup, {}, 'Removing the group…'),
    });
  }
}

export function payeesScreen(app) {
  const ticked = new Set();
  const tickedEntries = new Set();
  const open = new Set();
  const search = input('search', { type: 'search' });
  const summary = el('p', { class: 'note', 'aria-live': 'polite' });
  const body = el('ul', { class: 'budget-rows' });
  const act = button('Name and categorise', async () => {
    await app.reload();
    const { payees } = payeeList(app.data());
    const whole = payees.filter(p => ticked.has(p.name));
    const single = payees.filter(p => !ticked.has(p.name))
      .flatMap(p => p.entries.filter(e => tickedEntries.has(e.id)).map(entry => ({ entry })));
    if (await groupDialog(app, whole, single)) {
      ticked.clear();
      tickedEntries.clear();
    }
    refresh();
  }, { class: 'button primary' });
  const node = el('section', { class: 'budget payees' },
    el('div', { class: 'register-head' }, el('a', { href: '#budget', class: 'back' }, '‹ Budget'),
      el('div', { class: 'title' }, el('h2', {}, 'Payees'))),
    field('Search names and bank text', search), summary, el('div', { class: 'payee-act' }, act), body);
  search.addEventListener('input', () => refresh());

  const count = () => {
    const picked = ticked.size + tickedEntries.size;
    act.textContent = picked ? `Name and categorise (${picked} ticked)` : 'Name and categorise';
    act.disabled = !picked;
  };
  const check = (set, key, label, attrs) => {
    const box = el('input', { type: 'checkbox', ...attrs });
    box.checked = set.has(key);
    box.addEventListener('change', () => {
      set[box.checked ? 'add' : 'delete'](key);
      count();
    });
    return el('label', { class: 'check' }, box, label);
  };

  function row(payee) {
    const shown = open.has(payee.name);
    const others = payee.texts.filter(text => text !== payee.name);
    return el('li', { class: 'budget-row', 'data-name': payee.name },
      check(ticked, payee.name, el('strong', {}, payee.name), { name: 'payee' }),
      el('p', {}, `${many(payee.count, 'entry', 'entries')}, ${total(payee.totalCents)}`),
      el('p', { class: 'note' }, [payee.categories.join(', '),
        payee.uncategorised && `${payee.uncategorised} with no category`].filter(Boolean).join(' · ')),
      others.length > 0 && el('p', { class: 'note' }, `Bank text: ${others.join(' · ')}`),
      el('div', { class: 'budget-actions' },
        button(shown ? 'Hide entries' : 'Show entries', () => {
          open[shown ? 'delete' : 'add'](payee.name);
          refresh();
        }, { class: 'button small', 'aria-label': `${shown ? 'Hide' : 'Show'} entries of ${payee.name}` }),
        payee.grouped && button('Edit group', async () => {
          await editGroupDialog(app, payee);
          refresh();
        }, { class: 'button small', 'aria-label': `Edit group ${payee.name}` })),
      shown && el('ul', { class: 'overrides' }, payee.entries.map(e => el('li', { 'data-id': e.id },
        check(tickedEntries, e.id, `${e.date} ${money(e.cents)} ${e.payee} · ${e.account} · ${e.category || 'No category'}`,
          { name: 'entry' })))));
  }

  function refresh() {
    const { payees, blank } = payeeList(app.data(), { search: search.value });
    summary.textContent = [many(payees.length, 'payee'),
      blank && `${many(blank, 'entry', 'entries')} with no payee not listed`].filter(Boolean).join('. ');
    body.replaceChildren(...payees.map(row));
    count();
    return true;
  }

  return { node, refresh, pending: () => false, noteAdded: () => {} };
}
