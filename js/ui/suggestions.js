// The offer of a learned category: the reason and one chip, and one window that applies a suggestion to every payee
// that has it, after naming them. There another category can be chosen for any of them, and an entry opened. Its
// categories are written only when Apply is pressed.

import { batches, labelsOf, reasonText } from '../learned.js';
import { applyChoices, reconciled as isReconciled } from '../setup.js';
import { searchCategories } from '../suggest.js';
import { money } from '../wording.js';
import { categoryBox, categoryFlag, typedMatch } from './category.js';
import { button, dialog, el } from './dom.js';
import { openEntryWindow } from './entrywindow.js';

const many = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

export function offer(app, suggestion, use, words = label => `Use ${label}`) {
  const labels = labelsOf(app.data());
  return [el('p', { class: 'note' }, reasonText(suggestion, labels)),
    button(words(labels.get(suggestion.categoryId)), use, { class: 'chip' })];
}

// `find()` gives the items now, [{key, name, ids, suggestion}]; those suggested `categoryId` are listed, all ticked.
// Each may be given another category, and each entry opened and changed. Resolves to what to say once written, or ''.
export async function applySuggestion(app, categoryId, find) {
  const label = labelsOf(app.data()).get(categoryId);
  const off = new Set();
  // Payees whose entries are listed, and those whose category box is open, kept when the list is drawn again.
  const opened = new Set();
  const boxes = new Set();
  // What was chosen instead, by payee: {id, text}. The id is '' where the text names no category.
  const chosen = new Map();
  // The payees listed, with the reason first given. They stay listed when what is learned changes under them.
  let listed = null;
  const list = el('div', { class: 'fields' });
  const count = el('p', { class: 'note suggested-count', 'aria-live': 'polite' });
  const after = el('p', { class: 'notice', role: 'status' });
  const title = el('span', {}, `Put these in ${label}?`);
  let items = [];
  let flags = [];
  let said = '';
  const picked = () => items.filter(item => !off.has(item.key));

  // The category a payee will get, or '' while it has none that exists.
  const categoryOf = item => {
    const held = chosen.get(item.key);
    const known = searchCategories(app.data(), '', { charge: true });
    const id = held ? held.id : categoryId;
    if (known.some(c => c.id === id)) return id;
    return typedMatch(app.data(), held ? held.text : label);
  };
  // The entries of a payee that Apply would change, and how many it leaves as reconciled.
  const changes = item => {
    const wanted = new Set(item.ids);
    const found = app.data().entries.filter(r => wanted.has(r.id));
    const left = found.filter(isReconciled).length;
    return { entries: found.length - left, left };
  };
  // {byCategory: Map(id → {entries, payees}), unready, left} for the ticked payees.
  const planned = () => {
    const plan = { byCategory: new Map(), unready: 0, left: 0 };
    for (const item of picked()) {
      const id = categoryOf(item);
      if (!id) {
        plan.unready += 1;
        continue;
      }
      const { entries, left } = changes(item);
      plan.left += left;
      const sum = plan.byCategory.get(id) ?? { entries: 0, payees: 0 };
      if (entries) plan.byCategory.set(id, { entries: sum.entries + entries, payees: sum.payees + 1 });
    }
    return plan;
  };
  const tally = () => {
    const { byCategory, unready, left } = planned();
    const labels = labelsOf(app.data());
    const lines = [...byCategory].map(([id, sum]) => `${many(sum.entries, 'entry', 'entries')} of ${
      many(sum.payees, 'payee')} will get “${labels.get(id)}”.`);
    if (!lines.length && !unready) lines.push(`0 entries of 0 payees will get “${label}”.`);
    if (unready) lines.push(`${many(unready, 'ticked payee still needs', 'ticked payees still need')} a category.`);
    if (left) lines.push(`${left} reconciled, left as ${left === 1 ? 'it is' : 'they are'}.`);
    count.textContent = lines.join(' ');
    const ids = [...byCategory.keys()];
    title.textContent = ids.length > 1 || unready ? 'Set these categories?'
      : `Put these in ${ids.length ? labels.get(ids[0]) : label}?`;
  };
  const update = () => {
    for (const drawFlag of flags) drawFlag();
    tally();
  };
  const stamp = () => JSON.stringify(items.map(item => [item.key, item.ids]));

  function row(item, i, reason, accounts, byId) {
    const tick = el('input', { type: 'checkbox', name: 'suggested' });
    tick.checked = !off.has(item.key);
    tick.addEventListener('change', () => {
      off[tick.checked ? 'delete' : 'add'](item.key);
      tally();
    });
    const tickIt = () => {
      off.delete(item.key);
      tick.checked = true;
    };
    const control = el('div', { class: 'import-category' });
    const flag = el('div');
    // Back to the category suggested.
    const reset = () => {
      chosen.delete(item.key);
      boxes.delete(item.key);
      drawControl();
      update();
      control.querySelector('.category-open')?.focus();
    };
    const choose = id => {
      if (id === categoryId) chosen.delete(item.key);
      else {
        chosen.set(item.key, { id, text: labelsOf(app.data()).get(id) });
        tickIt();
      }
      boxes.delete(item.key);
      // A new category may be the one other rows typed.
      draw();
      list.querySelector(`[data-row="${i}"]`)?.focus();
    };
    const drawFlag = () => {
      const held = chosen.get(item.key);
      if (!held || categoryOf(item)) flag.replaceChildren();
      else if (!held.text.trim()) {
        flag.replaceChildren(el('p', { class: 'problem' }, '⚑ No category is chosen.'),
          button(`Back to ${label}`, reset, { class: 'button small' }));
      } else {
        flag.replaceChildren(categoryFlag(app, { name: `instead-${i}`, text: held.text, kind: undefined,
          outcome: 'it can’t be applied', onChoose: choose, onClear: reset }));
      }
    };
    function openBox() {
      boxes.add(item.key);
      const held = chosen.get(item.key);
      const box = categoryBox(app, {
        name: `suggested-category-${i}`, label: `Category for ${item.name}`, charge: true,
        text: held ? held.text : label,
        onChange: (id, typed) => {
          const match = id || typedMatch(app.data(), typed);
          if (match === categoryId) chosen.delete(item.key);
          else {
            chosen.set(item.key, { id: match, text: typed });
            if (typed.trim()) tickIt();
          }
          update();
        },
      });
      // A phone's Go key would otherwise press Apply.
      box.text.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
      control.replaceChildren(box.node);
      return box;
    }
    function drawControl() {
      if (boxes.has(item.key)) {
        openBox();
        return;
      }
      const id = categoryOf(item);
      const now = id ? labelsOf(app.data()).get(id) : 'choose';
      control.replaceChildren(button(`Category: ${now}`, () => {
        const box = openBox();
        box.text.focus();
        box.text.select();
      }, { class: 'button small category-open', 'data-row': i,
        'aria-label': `Category for ${item.name}: ${now}. Change` }));
    }
    drawControl();
    drawFlag();
    flags.push(drawFlag);

    const found = item.ids.map(id => byId.get(id)).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date));
    const total = Number(found.reduce((so, r) => so + BigInt(r.amountCents), 0n));
    const details = el('details', { open: opened.has(item.key) },
      el('summary', { 'aria-label': `Show entries of ${item.name}` }, `Show ${many(found.length, 'entry', 'entries')}`),
      el('ul', { class: 'overrides' }, found.map(r => {
        const what = `${r.date} ${money(r.amountCents)} ${r.payee || r.memo || '(no payee)'}`;
        return el('li', {}, el('span', {}, `${what} · ${accounts.get(r.accountId) ?? 'a missing account'}`),
          accounts.has(r.accountId) && !r.flow && button('Open', () => look(r.id),
            { class: 'button small entry-open', 'data-id': r.id, 'aria-label': `Open ${what}` }));
      })));
    details.addEventListener('toggle', () => opened[details.hasAttribute('open') ? 'add' : 'delete'](item.key));
    return el('div', { class: 'suggested-item' }, el('label', { class: 'check' }, tick, el('span', {},
      `${item.name} (${many(item.ids.length, 'entry', 'entries')}, ${
        Number.isSafeInteger(total) ? money(total) : 'total unknown'})`,
      reason && el('span', { class: 'note' }, ` ${reason}`))), control, flag, details);
  }

  function draw() {
    const all = find();
    const labels = labelsOf(app.data());
    const first = !listed;
    listed ??= new Map();
    for (const item of all) {
      if (listed.has(item.key) || item.suggestion?.categoryId !== categoryId) continue;
      listed.set(item.key, reasonText(item.suggestion, labels));
      // One that turns up later is not ticked for the user.
      if (!first) off.add(item.key);
    }
    items = all.filter(item => listed.has(item.key));
    // A reason they all share is said once.
    const reasons = items.map(item => listed.get(item.key));
    const same = new Set(reasons).size === 1;
    const byId = new Map(app.data().entries.map(r => [r.id, r]));
    const accounts = new Map(app.data().accounts.map(a => [a.id, a.name]));
    flags = [];
    list.replaceChildren(...[same && el('p', { class: 'note' }, reasons[0]),
      ...items.map((item, i) => row(item, i, same ? '' : reasons[i], accounts, byId)),
      !items.length && el('p', { class: 'note' }, 'No entries without a category are left here.')].filter(Boolean));
    tally();
  }

  // The entry over this window, which is as it was left once that closes.
  let looking = false;
  async function look(id) {
    // A second tap before the window is up.
    if (looking) return;
    looking = true;
    const window = list.closest('dialog');
    const at = window.scrollTop;
    const note = await openEntryWindow(app, id);
    looking = false;
    // A settled category is shown as such; typed text still to be settled keeps its box.
    for (const item of items) if (categoryOf(item)) boxes.delete(item.key);
    draw();
    const back = list.querySelector(`[data-id="${id}"]`);
    after.textContent = [note, !back && 'That entry is no longer listed here.'].filter(Boolean).join(' ');
    back?.focus({ preventScroll: true });
    window.scrollTop = at;
  }

  draw();
  await dialog({
    title, action: 'Apply',
    body: [count, after, list, el('p', { class: 'note' }, 'Only entries with no category change. Reconciled ones are left.')],
    submit: async say => {
      const shown = stamp();
      draw();
      if (stamp() !== shown) {
        say('The entries changed while you were looking. Check the list again.');
        return false;
      }
      const plan = planned();
      if (plan.unready) {
        say('A ticked payee still needs a category. Choose one, or untick it.');
        return false;
      }
      const choices = picked().map(item => ({ categoryId: categoryOf(item), ids: item.ids }));
      if (!choices.some(one => one.ids.length)) {
        say('Tick at least one payee.');
        return false;
      }
      const labels = labelsOf(app.data());
      const result = await app.gateway.write(applyChoices, { items: choices }, 'Categorising…');
      if (!result.ok) {
        await app.reload();
        draw();
        say(app.gateway.refusal(result));
        return false;
      }
      const parts = [...plan.byCategory];
      const exact = parts.reduce((so, [, sum]) => so + sum.entries, 0) === result.categorised;
      const { skipped } = result;
      said = [parts.length && exact
        ? `${parts.map(([id, sum]) => `${many(sum.entries, 'entry', 'entries')} given “${labels.get(id)}”`).join(', ')}.`
        : `${many(result.categorised, 'entry', 'entries')} categorised.`,
      skipped.categorised && `${skipped.categorised} already had a category.`,
      skipped.reconciled && `${skipped.reconciled} reconciled, left as ${skipped.reconciled === 1 ? 'it is' : 'they are'}.`,
      skipped.gone && `${skipped.gone} no longer there.`].filter(Boolean).join(' ');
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
      `${labels.get(categoryId)}: ${list.length} payees · Show me`, () => open(categoryId), { class: 'chip' }))));
}
