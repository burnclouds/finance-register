// The Categories screen (#categories): the list, merging ticked ones, and one category's entries to split out.
// What each change does is worked out by running its command on the data on show, which writes nothing.

import { liveIds } from '../../kit/merge.js';
import { countedRecords } from '../budget.js';
import { isBudgetTransfer } from '../budgettransfer.js';
import { deletionPlan, mergeCategories, mergeSeen, recorded, revertChange, splitCategory, splitSeen }
  from '../categorymanage.js';
import { plain } from '../forms.js';
import { parseCents } from '../money.js';
import { namer } from '../payeenames.js';
import { manifest } from '../schema.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { budgetTransferDialog } from './budgettransfer.js';
import { newCategory } from './category.js';
import { editCategoryDialog } from './categoryedit.js';
import { amountInput, button, dialog, el, field, input, select } from './dom.js';
import { openEntryWindow } from './entrywindow.js';

const many = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

const liveCategories = data => {
  const live = liveIds(data, manifest).get('categories');
  return data.categories.filter(c => live.has(c.id));
};

// What each category holds itself: {count, cents} by ID.
function held(data) {
  const live = liveIds(data, manifest);
  const found = new Map();
  for (const { parts } of countedRecords(data, live)) {
    const seen = new Set();
    for (const { categoryId, cents } of parts) {
      if (!categoryId) continue;
      const one = found.get(categoryId) ?? { count: 0, cents: 0 };
      one.count += seen.has(categoryId) ? 0 : 1;
      one.cents += cents;
      seen.add(categoryId);
      found.set(categoryId, one);
    }
  }
  return found;
}

// "2 entries move; 1 budget amount…", of what merging `from` into the rest would touch.
function mergeWords(data, ids, keepId) {
  const labels = categoryLabels(data);
  const lines = ids.filter(id => id !== keepId).map(id => {
    const plan = deletionPlan(data, id);
    const parts = [`${many(plan.entries, 'entry', 'entries')} ${plan.entries === 1 ? 'moves' : 'move'}`,
      plan.reconciled && `${plan.reconciled} reconciled (the mark stays)`,
      plan.budgets && `${many(plan.budgets, 'budget amount')} added`, plan.covers && many(plan.covers, 'cover'),
      plan.rules && many(plan.rules, 'repeating item'), plan.groups && many(plan.groups, 'payee group'),
      plan.paychecks && many(plan.paychecks, 'paycheck'),
      plan.children && `${many(plan.children, 'subcategory', 'subcategories')} moved under the one kept`];
    return `${labels.get(id)}: ${parts.filter(Boolean).join(', ')}.`;
  });
  const roll = new Set(liveCategories(data).filter(c => ids.includes(c.id)).map(c => c.rollover === true)).size > 1;
  return [...lines, 'A cover between two of these is removed.',
    roll ? `Carry over is set as on ${labels.get(keepId)}.` : ''].filter(Boolean);
}

export function categoriesScreen(app) {
  const ticked = new Set();
  const tickedEntries = new Set();
  const unfolded = new Set();
  let openId = '';
  // The last merge or split made here: {change, said}.
  let last = null;
  const notice = el('p', { class: 'notice', role: 'status' });
  const undoSlot = el('div', { class: 'budget-actions' });
  const body = el('div');
  const node = el('section', { class: 'budget categories' },
    el('div', { class: 'register-head' }, el('a', { href: '#budget', class: 'back' }, '‹ Budget'),
      el('div', { class: 'title' }, el('h2', {}, 'Categories'))),
    notice, undoSlot, body);

  // One write, kept so that it can be undone as a whole.
  async function change(command, input, doing, said) {
    const result = await app.gateway.write(recorded(command), input, doing);
    if (!result.ok) return result;
    last = { change: result.change };
    notice.textContent = said;
    ticked.clear();
    tickedEntries.clear();
    return result;
  }

  async function undo() {
    const result = await app.gateway.write(revertChange, { change: last.change }, 'Undoing…');
    notice.textContent = result.ok ? 'Undone.' : app.gateway.refusal(result);
    if (result.ok) last = null;
    refresh();
  }

  async function merge() {
    await app.reload();
    const data = app.data();
    const ids = [...ticked].filter(id => liveCategories(data).some(c => c.id === id));
    const labels = categoryLabels(data);
    const seen = mergeSeen(data, ids);
    const keep = select('keepId', ids.map(id => [id, labels.get(id)]), ids[0]);
    const name = input('name');
    const effect = el('div', { class: 'note', 'aria-live': 'polite' });
    const request = () => ({ ids, keepId: keep.value, name: name.value, seen });
    const show = () => {
      const tried = mergeCategories(data, request(), new Date());
      effect.replaceChildren(...(tried.ok ? mergeWords(data, ids, keep.value) : [tried.message])
        .map(line => el('p', {}, line)));
    };
    const named = () => { name.value = data.categories.find(c => c.id === keep.value).name; };
    keep.addEventListener('change', () => { named(); show(); });
    named();
    show();
    await dialog({
      title: `Merge ${ids.length} categories`, action: 'Merge',
      body: [field('Keep', keep), field('Name it', name), effect],
      submit: async say => {
        if (!name.value.trim()) {
          say('Enter a name.');
          return false;
        }
        const result = await change(mergeCategories, request(), 'Merging…', `Merged ${ids.length} categories.`);
        if (!result.ok) say(app.gateway.refusal(result));
        return result.ok;
      },
    });
    refresh();
  }

  // The amounts the category has, each with a box for how much of it to move.
  function amountBoxes(data, id) {
    const live = liveIds(data, manifest);
    const mine = (name, pattern) => (data[name] ?? []).filter(r => live.get(name).has(r.id) && pattern.exec(r.id)?.[2] === id);
    const found = [
      ...mine('annualBudgets', /^ab:(\d{4}):(.+)$/s).map(r => ({ year: r.id.slice(3, 7), has: r.annualCents })),
      ...mine('budgetMonths', /^bm:(\d{4}-\d\d):(.+)$/s).map(r => ({ month: r.id.slice(3, 10), has: r.budgetedCents })),
    ].filter(one => one.has > 0).sort((a, b) => (a.year ?? a.month).localeCompare(b.year ?? b.month));
    return found.map((one, i) => {
      const box = amountInput(`move-${i}`);
      const label = one.year ? `${one.year}, a year: of ${money(one.has)}` : `${one.month}: of ${money(one.has)}`;
      return { ...one, box, node: field(label, box) };
    });
  }

  async function move() {
    await app.reload();
    const data = app.data();
    const source = data.categories.find(c => c.id === openId);
    const labels = categoryLabels(data);
    const entryIds = [...tickedEntries];
    // An archived one is filled in for no import, so it is not offered.
    const others = liveCategories(data).filter(c => c.id !== openId && c.kind === source.kind && !c.archived)
      .map(c => [c.id, labels.get(c.id)]).sort((a, b) => a[1].localeCompare(b[1]));
    const target = select('targetId', [['', 'A new category…'], ...others], '');
    const newName = input('newName');
    const parent = select('newParent', [['', 'None (top level)'], ...liveCategories(data).filter(c => c.kind === source.kind)
      .map(c => [c.id, labels.get(c.id)]).sort((a, b) => a[1].localeCompare(b[1]))], source.parentId ?? '');
    const fresh = el('div', {}, field('Name of the new category', newName), field('Inside', parent));
    const follow = el('input', { type: 'checkbox', name: 'follow' });
    const boxes = amountBoxes(data, openId);
    const effect = el('p', { class: 'note', 'aria-live': 'polite' });
    const stale = () => splitSeen(data, { sourceId: openId, targetId: target.value, entryIds });
    const read = () => {
      const budgets = [];
      for (const one of boxes) {
        if (!one.box.value.trim()) continue;
        const parsed = parseCents(one.box.value);
        if (!parsed.ok || parsed.cents < 0) return { why: 'Each amount is a number, zero or more.' };
        budgets.push(one.year ? { year: one.year, cents: parsed.cents } : { month: one.month, cents: parsed.cents });
      }
      if (!target.value && !newName.value.trim()) return { why: 'Name the new category.' };
      return { input: { sourceId: openId, entryIds, budgets, follow: follow.checked, seen: stale(),
        ...(target.value ? { targetId: target.value } : { create: { name: newName.value, parentId: parent.value } }) } };
    };
    const to = () => (target.value ? labels.get(target.value) : newName.value.trim());
    // The command is run afresh only when what is counted changes, not at each letter of a name.
    let cache = { key: '', tried: null };
    const attempt = input => {
      const { create, seen, ...rest } = input;
      const key = JSON.stringify([rest, create?.parentId ?? null]);
      if (cache.key !== key) {
        cache = { key, tried: splitCategory(data,
          create ? { ...rest, create: { ...create, name: '\u0001new' } } : rest, new Date()) };
      }
      return cache.tried;
    };
    const show = () => {
      fresh.hidden = Boolean(target.value);
      const asked = read();
      const tried = asked.input && attempt(asked.input);
      if (!tried?.ok) {
        effect.textContent = asked.why ?? tried.message;
        return;
      }
      const moved = asked.input.budgets.reduce((sum, b) => sum + b.cents, 0);
      effect.textContent = `${many(tried.moved, 'entry', 'entries')} ${tried.moved === 1 ? 'moves' : 'move'} from `
        + `${labels.get(openId)} to ${to()}. ${moved ? `The amounts typed (${money(moved)}) move with them.`
          : 'No budget amounts move.'} Covers, repeating items and paychecks stay with ${labels.get(openId)}. `
        + (follow.checked ? `Later imports of these payees go to ${to()}.` : [
          tried.pinned ? `${many(tried.pinned, 'payee')} will be set to stay with ${labels.get(openId)} on later imports.`
            : '',
          tried.shifting.length ? `Later imports of ${tried.shifting.join(', ')} follow the latest entry, which is split, `
            + 'so this changes what is filled in.' : 'Later imports go where they do now.',
        ].filter(Boolean).join(' '));
    };
    for (const control of [target, parent, follow]) control.addEventListener('change', show);
    newName.addEventListener('input', show);
    for (const one of boxes) one.box.addEventListener('change', show);
    show();
    await dialog({
      title: `Move from ${labels.get(openId)}`, action: 'Move',
      body: [field('To', target), fresh,
        el('label', { class: 'check' }, follow, 'Later imports of these payees go there too'),
        boxes.length > 0 && el('p', { class: 'note' },
          'Budget amounts to move. Type how much of each; a box left empty stays where it is.'),
        ...boxes.map(b => b.node), effect],
      submit: async say => {
        const asked = read();
        if (!asked.input) {
          say(asked.why);
          return false;
        }
        const result = await change(splitCategory, asked.input, 'Moving…', `Moved to ${to()}.`);
        if (!result.ok) say(app.gateway.refusal(result));
        return result.ok;
      },
    });
    refresh();
  }

  async function open(record) {
    if (isBudgetTransfer(record)) notice.textContent = await budgetTransferDialog(app, { record });
    else notice.textContent = await openEntryWindow(app, record.id);
    refresh();
  }

  const tick = (name, set, ids, label, after) => {
    const box = el('input', { type: 'checkbox', name, 'aria-label': label });
    box.checked = ids.length > 0 && ids.every(id => set.has(id));
    box.addEventListener('change', () => {
      for (const id of ids) if (box.checked) set.add(id); else set.delete(id);
      after();
    });
    return box;
  };

  // The list, parents before their subcategories.
  function list(data) {
    const all = liveCategories(data);
    const own = held(data);
    const under = id => all.filter(c => (c.parentId ?? '') === id).sort((a, b) => a.name.localeCompare(b.name));
    const total = c => under(c.id).reduce((sum, child) => {
      const more = total(child);
      return { count: sum.count + more.count, cents: sum.cents + more.cents };
    }, own.get(c.id) ?? { count: 0, cents: 0 });
    const words = ({ count, cents }) => `${many(count, 'entry', 'entries')}, ${money(cents)}`;
    const item = c => {
      const mine = own.get(c.id) ?? { count: 0, cents: 0 };
      const children = under(c.id);
      return el('li', {},
        el('div', { class: 'category-row' },
          tick(`merge-${c.id}`, ticked, [c.id], `Tick ${c.name} to merge`, refresh),
          el('div', { class: 'category-what' }, button(c.name, () => {
            openId = c.id;
            tickedEntries.clear();
            refresh();
          }, { class: 'link' }),
          el('span', { class: 'note' }, words(mine),
            children.length > 0 && `; with subcategories ${words(total(c))}`, c.archived && ' (archived)')),
          button('Edit', async () => {
            await editCategoryDialog(app, c.id);
            refresh();
          }, { class: 'button small', 'aria-label': `Edit ${c.name}` })),
        children.length > 0 && el('ul', { class: 'category-list' }, ...children.map(item)));
    };
    const kinds = [['expense', 'Spending'], ['income', 'Income']].map(([kind, title]) => [title,
      all.filter(c => c.kind === kind && !all.some(p => p.id === c.parentId))
        .sort((a, b) => a.name.localeCompare(b.name))]);
    return [
      el('div', { class: 'budget-actions' },
        button('Add category', async () => {
          await newCategory(app, '', 'expense', '', { reuse: false });
          refresh();
        }, { class: 'button small' }),
        ticked.size > 1 && button('Merge…', merge, { class: 'button small primary' }),
        el('span', { class: 'note' }, 'Tick two or more to merge them. Press a name to see its entries.')),
      ...kinds.filter(([, tops]) => tops.length).flatMap(([title, tops]) => [el('h3', {}, title),
        el('ul', { class: 'category-list' }, ...tops.map(item))]),
    ];
  }

  // One category's entries by payee, as in budget setup step 3.
  function entries(data) {
    const live = liveIds(data, manifest).get('entries');
    const name = namer(data);
    const accounts = new Map(data.accounts.map(a => [a.id, a.name]));
    const groups = new Map();
    for (const record of data.entries) {
      if (!live.has(record.id)) continue;
      const parts = (record.splits ?? []).filter(s => s.categoryId === openId);
      const charged = record.chargeCategoryId === openId && record.chargeCents > 0;
      if (!parts.length && !charged) continue;
      const said = record.payee?.trim() ? name(record.payee)
        : isBudgetTransfer(record) ? 'Budget transfer' : record.type === 'transfer' ? 'Transfer charges' : '(no payee)';
      const cents = charged ? -record.chargeCents : parts.reduce((sum, s) => sum + s.amountCents, 0);
      if (!groups.has(said)) groups.set(said, []);
      groups.get(said).push({ record, cents });
    }
    for (const id of [...tickedEntries]) {
      if (![...groups.values()].some(list => list.some(one => one.record.id === id))) tickedEntries.delete(id);
    }
    const sum = list => list.reduce((total, one) => total + one.cents, 0);
    const cards = [...groups].sort((a, b) => Math.abs(sum(b[1])) - Math.abs(sum(a[1]))).map(([said, list_]) => {
      list_.sort((a, b) => b.record.date.localeCompare(a.record.date));
      const details = el('details', {}, el('summary', {}, 'Show entries'),
        el('ul', {}, ...list_.map(({ record, cents }) => {
          const words = `${record.date} ${money(cents)} · ${accounts.get(record.accountId ?? record.fromAccountId) ?? ''}`;
          return el('li', { class: 'category-entry' },
            el('label', { class: 'check' }, tick(`entry-${record.id}`, tickedEntries, [record.id], words, refresh), words),
            record.type === 'entry' && button('Open', () => open(record), { class: 'button small' }));
        })));
      details.open = unfolded.has(said);
      details.addEventListener('toggle', () => {
        if (details.open) unfolded.add(said);
        else unfolded.delete(said);
      });
      return el('li', {},
        el('label', { class: 'check' },
          tick(`group-${said}`, tickedEntries, list_.map(one => one.record.id), `Select this group: ${said}`, refresh),
          `${said}: ${many(list_.length, 'entry', 'entries')}, ${money(sum(list_))}`),
        details);
    });
    return [
      el('div', { class: 'budget-actions' }, button('‹ All categories', () => {
        openId = '';
        tickedEntries.clear();
        refresh();
      }, { class: 'button small' })),
      el('h3', {}, categoryLabels(data).get(openId)),
      el('p', { class: 'note' }, 'Tick payees or single entries, then move them to another category or a new one.'),
      el('div', { class: 'budget-actions' }, button('Move ticked…', move, { class: 'button small primary' }),
        el('span', { class: 'note' }, `${tickedEntries.size} ticked`)),
      el('ul', { class: 'category-list' }, ...cards),
      !cards.length && el('p', { class: 'note' }, 'No entries are in this category itself.'),
    ];
  }

  function refresh() {
    const data = app.data();
    if (openId && !liveCategories(data).some(c => c.id === openId)) openId = '';
    undoSlot.replaceChildren(...(last ? [button('Undo this change', undo, { class: 'button small' })] : []));
    body.replaceChildren(...(openId ? entries(data) : list(data)).filter(Boolean));
    return true;
  }

  return { node, refresh };
}
