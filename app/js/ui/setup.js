// The guided budget setup: year and import, transfers, categories, repeating payments, and the proposed budget. The
// work is in setup.js. The guide's place and what is chosen but not yet written are kept for the tab.

import { canonical } from '../../kit/records.js';
import { today } from '../draft.js';
import { plain, resolveName } from '../forms.js';
import {
  STARTER_CATEGORIES, addRecurringRules, addStarterCategories, applyCategory, applyPairs, payeeGroups, proposals,
  recurringPayments, transferPairs, writeProposals,
} from '../setup.js';
import { accountSpans, dominantMonth, lineAmount, offered, readAmount, sourceYears } from '../setupguide.js';
import { searchCategories } from '../suggest.js';
import { categoryLabels } from '../view.js';
import { TYPE_NAMES, droppedLines, money } from '../wording.js';
import { accountDialog } from './accounts.js';
import { categoryBox, newCategory } from './category.js';
import { button, dialog, el, field, input, amountInput, select } from './dom.js';

const PAGE = 30;
const STEPS = [['year', 'Import'], ['transfers', 'Transfers'], ['payees', 'Categories'], ['repeating', 'Repeating'],
  ['budget', 'Budget']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];
const monthName = month => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = list => {
  const total = list.reduce((so, cents) => so + BigInt(cents ?? 0), 0n);
  return Number.isSafeInteger(Number(total)) ? Number(total) : null;
};
const note = (...text) => el('p', { class: 'note' }, ...text);
const card = (...children) => el('li', { class: 'budget-row' }, ...children);
const cards = items => el('ul', { class: 'budget-rows' }, items);
const check = (name, checked, label, onChange) => {
  const box = el('input', { type: 'checkbox', name });
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  return el('label', { class: 'check' }, box, label);
};

// Every staged choice at once, so that it is one change. Groups with the same category go together.
export function applyChoices(data, { items }, now) {
  const byCategory = new Map();
  for (const { categoryId, ids } of items) byCategory.set(categoryId, [...(byCategory.get(categoryId) ?? []), ...ids]);
  let next = data;
  let categorised = 0;
  const skipped = { categorised: 0, reconciled: 0, gone: 0 };
  for (const [categoryId, ids] of byCategory) {
    const result = applyCategory(next, { categoryId, ids }, now);
    if (!result.ok) return result;
    next = result.data;
    categorised += result.categorised;
    for (const key of Object.keys(skipped)) skipped[key] += result.skipped[key];
  }
  return { ok: true, data: next, categorised, skipped };
}

const blank = () => ({
  active: true, step: 'year', year: null, mode: 'proposed', pairs: {}, payees: {}, rules: {}, lines: {}, written: null,
});

export function setupScreen(app) {
  let state = { ...blank(), ...app.setup.get() };
  let kept = true;
  const keep = () => {
    kept = app.setup.set(state);
  };
  // While a write of this screen is under way, its own redraw waits.
  let busy = false;
  let drawnData = null;
  const limits = {};
  let search = '';
  let onlyOpen = false;
  // Worked out for the data on show, and only for the step that asks.
  let memo = { data: null, found: new Map() };
  const computed = (name, work) => {
    if (memo.data !== app.data()) memo = { data: app.data(), found: new Map() };
    if (!memo.found.has(name)) memo.found.set(name, work(app.data()));
    return memo.found.get(name);
  };

  const nav = el('nav', { class: 'setup-steps', 'aria-label': 'Steps' });
  const notice = el('p', { class: 'notice', role: 'status' });
  const problem = el('p', { class: 'problem', role: 'alert' });
  const body = el('div', { class: 'setup-body' });
  const node = el('section', { class: 'budget setup' },
    el('div', { class: 'register-head' }, el('a', { href: '#budget', class: 'back' }, '‹ Budget'),
      el('div', { class: 'title' }, el('h2', {}, 'Set up a budget'))),
    nav, notice, problem, body);

  const years = () => computed('years', sourceYears);
  const year = () => state.year ?? years()[0]?.year ?? null;

  function goTo(step) {
    // From here the year stays, whatever is imported or entered later.
    state.year = year();
    state.step = step;
    state.active = true;
    notice.textContent = '';
    problem.textContent = '';
    keep();
    draw();
    nav.querySelector(`[name=step-${step}]`)?.focus();
  }

  // ---- Undo, said before and after writing

  // Asked each time, as saving a file changes the answer without changing the data. Notes drawn together share it.
  let asking = null;
  function undoNote(granularity, after = false) {
    const line = el('p', { class: 'note undo-note' });
    asking ??= app.canUndo().catch(() => false).finally(() => { asking = null; });
    asking.then(can => {
      if (after && !can) {
        line.textContent = 'This cannot be undone from the list of unsaved changes, as there was no saved file to '
          + 'compare with. Change the amounts on the Budget screen.';
        return;
      }
      line.textContent = can
        ? `To take it back, open Unsaved changes (the count beside Save at the top) and press Undo. ${granularity} A Quick Save empties that list.`
        : 'There will be no Undo: this register has no saved file for Quick Save to compare with. To be able to take '
          + 'this back, save the register to a file first.';
    });
    return line;
  }

  // Runs a command of this screen. `after(result)` changes the guide before it is drawn again.
  async function write(command, inputValue, doing, after) {
    if (busy) return;
    busy = true;
    notice.textContent = '';
    problem.textContent = '';
    let result;
    let said = '';
    try {
      result = await app.gateway.write(command, inputValue, doing);
      if (result.ok) said = after(result) ?? '';
      else await app.reload();
    } finally {
      busy = false;
    }
    keep();
    draw();
    if (result.ok) notice.textContent = said;
    else problem.textContent = `Nothing was written. ${app.gateway.refusal(result)}`;
    notice.scrollIntoView?.({ block: 'nearest' });
  }

  const nextButton = step => button(step === 'budget' ? 'Next: the proposed budget' : `Next: ${STEPS.find(s => s[0] === step)[1].toLowerCase()}`,
    () => goTo(step), { class: 'button', 'data-action': 'next' });

  function paged(name, list, row) {
    const limit = limits[name] ?? PAGE;
    return [cards(list.slice(0, limit).map(row)), list.length > limit && button(`Show more (${list.length - limit} not shown)`, () => {
      limits[name] = limit + PAGE;
      draw();
    }, { class: 'button small', name: `more-${name}` })];
  }

  // ---- 1: the year and the files

  function yearStep() {
    const found = years();
    const source = year();
    const parts = [el('h3', {}, '1. Choose the year and import its files')];
    if (found.length) {
      const pick = select('sourceYear', found.map(one => [String(one.year), `${one.year} (${plural(one.count, 'entry', 'entries')})`]),
        String(source));
      pick.addEventListener('change', () => {
        const dropped = Object.keys(state.lines).length > 0;
        state.year = Number(pick.value);
        state.lines = {};
        state.written = null;
        keep();
        draw();
        body.querySelector('[name=sourceYear]')?.focus();
        if (dropped) notice.textContent = 'The year changed, so the amounts chosen for the other year were cleared.';
      });
      parts.push(field('Learn from', pick), el('p', {}, el('strong', {}, `This builds the ${source + 1} budget from ${source}.`)));
    } else {
      parts.push(el('p', {}, 'There are no entries yet. Import each account’s bank files for the year to learn from, for '
        + 'example 2026 to make a 2027 budget. The account can be made while importing.'));
    }
    const spans = accountSpans(app.data(), source);
    parts.push(spans.length ? cards(spans.map(one => card(
      el('div', { class: 'budget-name' }, el('h4', {}, one.name), el('span', { class: 'note' }, TYPE_NAMES[one.type])),
      found.length > 0 && note(one.count ? `${plural(one.count, 'entry', 'entries')} in ${source}, ${one.first} to ${one.last}.`
        : `Nothing in ${source} yet.`),
      one.closed ? note('Closed.') : el('div', { class: 'budget-actions' }, button('Import a file', () => {
        state.active = true;
        keep();
        app.startImport(one.id);
      }, { class: 'button small', 'aria-label': `Import a file into ${one.name}` }))))) : note('No accounts yet.'));
    parts.push(el('div', { class: 'actions' }, button('Import a bank file', () => {
      state.active = true;
      keep();
      app.startImport('');
    }, { class: spans.length ? 'button' : 'button primary' }), button('Add account', async () => {
      const chose = await accountDialog(app, undefined, undefined, carried => {
        state.active = true;
        keep();
        app.startImport('new', carried);
      });
      if (chose === 'import') return;
      // A new account opens its register; the guide is what was asked for.
      location.hash = '#setup';
      app.refresh();
    }, { class: 'button' })),
    note('Figures are worked out from all accounts together, so check that each one covers the months you expect. '
      + 'After importing, use “Back to budget setup” at the top.'),
    el('div', { class: 'actions' }, found.length > 0 && nextButton('transfers'), button('Start the guide over', async () => {
      if (!await dialog({
        title: 'Start the guide over?', action: 'Start over',
        body: [el('p', {}, 'Choices not yet written are dropped. What was already written stays.')],
      })) return;
      state = blank();
      keep();
      draw();
    }, { class: 'button small' })));
    return parts;
  }

  // ---- 2: transfers

  const accountName = id => app.data().accounts.find(a => a.id === id)?.name ?? 'a missing account';
  const pairKey = pair => `${pair.outId} ${pair.inId}`;
  const pairChosen = pair => state.pairs[pairKey(pair)] ?? pair.preselect;

  function transferStep() {
    const { pairs, reconciledLeftOut } = computed(`pairs${year()}`, data => transferPairs(data, { year: year() }));
    const chosen = () => pairs.filter(pairChosen);
    const go = button('', () => makeTransfers(chosen()), { class: 'button primary', 'data-action': 'pair' });
    const count = () => {
      const n = chosen().length;
      go.textContent = `Make ${plural(n, 'transfer')}`;
      go.disabled = !n;
    };
    const row = (pair, i) => card(
      check(`pair-${i}`, pairChosen(pair), `${money(pair.in.cents)}: ${accountName(pair.out.accountId)} → ${accountName(pair.in.accountId)}`,
        on => {
          state.pairs[pairKey(pair)] = on;
          keep();
          count();
        }),
      note(`Out ${pair.out.date}: ${pair.out.payee || '(no payee)'}`),
      note(`In ${pair.in.date}: ${pair.in.payee || '(no payee)'}`),
      pair.ambiguous && el('span', { class: 'badge warn' }, 'Another entry could be the other half'),
      pair.categorised && el('span', { class: 'badge warn' }, 'Has a category, which pairing takes off'));
    count();
    return [el('h3', {}, '2. Pair transfers'),
      note('Money moved between your own accounts shows as money out of one and into another. Pairing makes it one '
        + 'transfer, so that it is not counted as spending or income. Nothing is paired until you press the button. A '
        + 'transfer with a charge, such as a loan payment, is for the register.'),
      reconciledLeftOut > 0 && note(`${plural(reconciledLeftOut, 'reconciled entry', 'reconciled entries')} could be half of a transfer `
        + 'and will not be paired.'),
      ...(pairs.length ? [...paged('pairs', pairs, row), undoNote('One Undo takes back all the transfers made together; do '
        + 'that before undoing the import they came from.'), el('div', { class: 'actions' }, go)]
        : [el('p', {}, `No matching pairs found in ${year()}.`)]),
      el('div', { class: 'actions' }, nextButton('payees'))];
  }

  async function makeTransfers(chosen) {
    const pairs = chosen.map(({ outId, inId }) => ({ outId, inId }));
    // Tried first without writing, to say what a transfer cannot hold.
    const trial = applyPairs(app.data(), { pairs }, new Date());
    if (!trial.ok) {
      problem.textContent = trial.message;
      return;
    }
    const lost = trial.dropped.map(one => {
      const made = trial.data.entries.find(r => r.id === one.transferId);
      return `${made.date}, ${money(made.amountCents)}: ${droppedLines([one], app.data())[0]}`;
    });
    if (!await dialog({
      title: `Make ${plural(pairs.length, 'transfer')}?`, action: 'Make them',
      body: [el('p', {}, 'Each pair becomes one transfer, dated the day the money left.'),
        lost.length > 0 && el('p', {}, 'A transfer does not hold these, so they will be left behind:'),
        lost.length > 0 && el('ul', { class: 'overrides' }, lost.map(text => el('li', {}, text))),
        undoNote('One Undo takes back all of them.')],
    })) return;
    await write(applyPairs, { pairs }, 'Pairing…', result => {
      state.pairs = {};
      return `${plural(result.paired, 'transfer')} made.`;
    });
  }

  // ---- 3: categories

  const choosableIds = () => computed('choosable', data => new Set(searchCategories(data, '', { charge: true }).map(c => c.id)));

  function starterPart() {
    if (searchCategories(app.data(), '').length) return null;
    const picked = new Set(STARTER_CATEGORIES.map(one => one.name));
    return el('div', { class: 'budget-total' }, el('h3', {}, 'Start with some categories'),
      note('This register has no categories. Untick any you do not want; you can rename or add more later.'),
      el('div', { class: 'check-grid' }, STARTER_CATEGORIES.map((one, i) => check(`starter-${i}`, true, one.name,
        on => picked[on ? 'add' : 'delete'](one.name)))),
      undoNote('Categories are undone one at a time.'),
      el('div', { class: 'actions' }, button('Add these categories', () => write(addStarterCategories,
        { names: [...picked] }, 'Adding categories…',
        result => `${plural(result.added.length, 'category', 'categories')} added.${
          result.skipped.length ? ` Already there: ${result.skipped.join(', ')}.` : ''}`), { class: 'button primary' })));
  }

  const staged = group => state.payees[group.key];

  function payeeStep() {
    const { groups, reconciledLeftOut } = computed(`payees${year()}`, data => payeeGroups(data, { year: year() }));
    // A category staged and since removed or archived is not kept.
    let gone = 0;
    for (const group of groups) {
      const held = staged(group);
      if (held?.id && !choosableIds().has(held.id)) {
        delete state.payees[group.key];
        gone += 1;
      }
    }
    if (gone) notice.textContent = `${plural(gone, 'choice')} named a category that is no longer offered, and was cleared.`;

    const list = el('div');
    const bars = [el('div'), el('div')];
    const ready = () => groups.filter(group => staged(group)?.id);
    function drawBars() {
      const chosen = ready();
      const typed = groups.filter(group => staged(group)?.text !== undefined).length;
      const entries = chosen.reduce((so, group) => so + group.count, 0);
      for (const bar of bars) {
        const go = button(`Categorise ${plural(entries, 'entry', 'entries')} (${plural(chosen.length, 'payee')})`, () => write(
          applyChoices, { items: ready().map(group => ({ categoryId: staged(group).id, ids: group.ids })) }, 'Categorising…',
          result => {
            for (const group of chosen) delete state.payees[group.key];
            const { skipped } = result;
            return [`${plural(result.categorised, 'entry', 'entries')} categorised.`,
              skipped.categorised ? `${skipped.categorised} already had a category.` : '',
              skipped.reconciled ? `${skipped.reconciled} reconciled, left as they are.` : '',
              skipped.gone ? `${skipped.gone} no longer there.` : ''].filter(Boolean).join(' ');
          }), { class: 'button primary', 'data-action': 'categorise' });
        go.disabled = !chosen.length;
        bar.replaceChildren(...[typed > 0 && el('p', { class: 'problem' },
          `${plural(typed, 'box has', 'boxes have')} text that names no category, and will not be applied.`),
        el('div', { class: 'actions' }, go)].filter(Boolean));
      }
    }

    function row(group, i) {
      const li = card();
      const name = `category-${i}`;
      const set = held => {
        if (held) state.payees[group.key] = held;
        else delete state.payees[group.key];
        keep();
        drawBars();
      };
      const choose = id => {
        set({ id });
        fill();
        li.querySelector('.category-open')?.focus();
      };
      function fill() {
        const held = staged(group);
        const labels = categoryLabels(app.data());
        const slot = el('div', { class: 'import-category' });
        const open = () => {
          const box = categoryBox(app, {
            name, charge: true, text: held?.text ?? (held?.id ? labels.get(held.id) : ''),
            onChange: (categoryId, typedText) => {
              const id = categoryId || resolveName(searchCategories(app.data(), '', { charge: true }), typedText);
              set(id ? { id } : typedText.trim() ? { text: typedText } : null);
              // Adding a category redraws the list, and this box with it.
              if (!box.node.isConnected) draw();
            },
          });
          slot.replaceChildren(box.node);
          return box;
        };
        if (held?.text !== undefined) open();
        else {
          slot.replaceChildren(button(`Category: ${held?.id ? labels.get(held.id) : 'choose'}`, () => open().text.focus(),
            { class: 'button small category-open', name, 'aria-label': `Category for ${group.label || 'entries with no payee'}` }));
        }
        const bank = group.bankCategory;
        const suggestions = held ? [button('Clear', () => {
          set(null);
          fill();
          li.querySelector('.category-open')?.focus();
        }, { class: 'button small' })] : [
          bank?.categoryId && choosableIds().has(bank.categoryId)
            && button(`Use ${labels.get(bank.categoryId)} (bank)`, () => choose(bank.categoryId), { class: 'chip' }),
          group.lastCategoryId && group.lastCategoryId !== bank?.categoryId
            && button(`Use ${labels.get(group.lastCategoryId)} (last time)`, () => choose(group.lastCategoryId), { class: 'chip' }),
          bank && !bank.categoryId && button(`New category “${bank.name}”`, async () => {
            const made = await newCategory(app, bank.name, group.direction === 'in' ? 'income' : 'expense');
            if (!made) return;
            state.payees[group.key] = { id: made.id };
            keep();
            draw();
          }, { class: 'chip' }),
        ];
        li.replaceChildren(...[
          el('div', { class: 'budget-name' }, el('h4', {}, group.label || '(no payee)'),
            el('strong', {}, `${group.direction === 'in' ? 'In' : 'Out'} ${money(group.totalCents === null ? null : Math.abs(group.totalCents))}`),
            el('span', { class: 'note' }, plural(group.count, 'entry', 'entries'))),
          group.payees.length > 1 && el('details', {}, el('summary', {}, `${group.payees.length} names grouped`),
            el('ul', { class: 'overrides' }, group.payees.map(text => el('li', {}, text || '(no payee)')))),
          bank && note(`The bank calls it “${bank.name}”.`),
          slot,
          el('div', { class: 'budget-actions' }, suggestions),
        ].filter(Boolean));
      }
      fill();
      return li;
    }

    function drawList() {
      const wanted = search.trim().toLowerCase();
      const shown = groups.filter(group => (!wanted || group.payees.some(p => p.toLowerCase().includes(wanted))
        || group.label.toLowerCase().includes(wanted)) && (!onlyOpen || !staged(group)?.id));
      list.replaceChildren(...paged('payees', shown, row).filter(Boolean),
        ...(shown.length ? [] : [note('No payee matches.')]));
    }

    const searchBox = input('search');
    searchBox.value = search;
    searchBox.addEventListener('input', () => {
      search = searchBox.value;
      limits.payees = PAGE;
      drawList();
    });
    drawList();
    drawBars();
    return [el('h3', {}, '3. Categorise by payee'),
      starterPart(),
      note('Entries with no category, grouped by payee, the largest amounts first. One choice covers the group. Nothing '
        + 'is written until you press Categorise.'),
      reconciledLeftOut > 0 && note(`${plural(reconciledLeftOut, 'reconciled entry', 'reconciled entries')} without a category `
        + `${reconciledLeftOut === 1 ? 'is' : 'are'} left as ${reconciledLeftOut === 1 ? 'it is' : 'they are'}.`),
      ...(groups.length ? [
        el('p', {}, `${plural(groups.length, 'payee group')} without a category.`),
        field('Find a payee', searchBox),
        check('onlyOpen', onlyOpen, 'Show only those without a choice', on => {
          onlyOpen = on;
          limits.payees = PAGE;
          drawList();
        }),
        bars[0], list, undoNote('Categories are undone one entry at a time.'), bars[1],
      ] : [el('p', {}, `Every entry in ${year()} has a category.`)]),
      el('div', { class: 'actions' }, nextButton('repeating'))];
  }

  // ---- 4: repeating payments

  const ruleOn = one => state.rules[one.key]?.on ?? one.preselect;
  const ruleText = one => state.rules[one.key]?.amount ?? plain(one.amount.cents);

  function amountWords(one) {
    const { kind, cents, lastCents, minCents, maxCents } = one.amount;
    if (kind === 'steady') return `${money(cents)} each time`;
    if (kind === 'price-changed') return `Price changed: now ${money(lastCents)}, was from ${money(minCents)} to ${money(maxCents)}`;
    return `Varies: ${money(minCents)} to ${money(maxCents)}, about ${money(cents)}`;
  }

  function repeatingStep() {
    const all = computed('repeating', recurringPayments);
    const offeredRules = all.filter(one => !one.coveredBy && !one.unavailable);
    const chosen = () => offeredRules.filter(ruleOn);
    const total = el('p', {});
    const go = button('', setUpRules, { class: 'button primary', 'data-action': 'rules' });
    // A year at the amount in the box: the number of times a year is that of the amount as found.
    const yearlyAt = one => {
      const read = readAmount(ruleText(one));
      return read.reason || one.yearlyCents === null ? null : read.cents * (one.yearlyCents / one.amount.cents);
    };
    function count() {
      const list = chosen();
      const by = direction => {
        const amounts = list.filter(one => one.direction === direction).map(yearlyAt);
        return amounts.includes(null) ? 'check the amounts' : money(sum(amounts));
      };
      total.textContent = list.length ? `Chosen: ${plural(list.length, 'item')}. A year: ${by('out')} out, ${by('in')} in.` : '';
      go.textContent = `Set up ${plural(list.length, 'repeating item')}`;
      go.disabled = !list.length;
    }
    async function setUpRules() {
      const items = [];
      const wrong = [];
      for (const one of chosen()) {
        const read = readAmount(ruleText(one));
        if (read.reason || !read.cents) wrong.push(`${one.payee}: ${read.reason ?? 'Enter an amount above zero.'}`);
        else items.push({ key: one.key, nextDate: one.nextDate, ...(read.cents !== one.amount.cents && { amountCents: read.cents }) });
      }
      if (wrong.length) {
        problem.textContent = `Nothing was written. ${wrong.join(' ')}`;
        return;
      }
      await write(addRecurringRules, { items, today: today() }, 'Setting up repeating items…', result => {
        for (const { key } of items) delete state.rules[key];
        return `${plural(result.added.length, 'repeating item')} set up. They are listed on the Recurring screen.${
          result.covered.length ? ` ${result.covered.length} already covered.` : ''}`;
      });
    }
    function row(one, i) {
      const amount = amountInput(`amount-${i}`);
      amount.value = ruleText(one);
      const held = () => (state.rules[one.key] ??= {});
      amount.addEventListener('input', () => {
        held().amount = amount.value;
        keep();
        count();
      });
      return card(
        check(`rule-${i}`, ruleOn(one), `${one.payee} (${one.direction === 'in' ? 'money in' : 'money out'})`, on => {
          held().on = on;
          keep();
          count();
        }),
        el('p', {}, `${one.frequency[0].toUpperCase()}${one.frequency.slice(1)}. ${amountWords(one)}. ${money(one.yearlyCents)} a year.`),
        note(`${accountName(one.accountId)}. Seen ${one.count} times, ${one.firstDate} to ${one.lastDate}. Next: ${one.nextDate}.`),
        one.stopped && el('span', { class: 'badge warn' }, 'Seems to have stopped'),
        !one.certain && el('span', { class: 'badge warn' }, 'Seen only twice: not certain'),
        one.maybeTransfer && el('span', { class: 'badge warn' }, 'May be half of a transfer'),
        one.template.splits.length > 1 ? note('Split, so its amount is kept as it was.') : field('Amount of each', amount));
    }
    const covered = all.filter(one => one.coveredBy).length;
    const gone = all.filter(one => !one.coveredBy && one.unavailable).length;
    count();
    return [el('h3', {}, '4. Repeating payments'),
      note('Subscriptions, bills and regular income found in all your history. Choose the ones to set up: each will be '
        + 'listed as due on the Recurring screen, and nothing is entered by itself. One year of history shows a yearly '
        + 'charge only once, so those cannot be found here.'),
      covered > 0 && note(`${covered} found already ${covered === 1 ? 'has' : 'have'} a repeating item.`),
      gone > 0 && note(`${gone} found ${gone === 1 ? 'is' : 'are'} on a closed or removed account, and not offered.`),
      ...(offeredRules.length ? [...paged('rules', offeredRules, row), total,
        note('Where the history ends before today, the new items are due from the end of the history.'),
        undoNote('Each repeating item is undone on its own.'), el('div', { class: 'actions' }, go)]
        : [el('p', {}, 'No repeating payments to set up.')]),
      el('div', { class: 'actions' }, nextButton('budget'))];
  }

  // ---- 5: the proposed budget

  const lineHeld = id => (state.lines[id] ??= {});
  const hasExisting = line => line.existing.annualCents !== null || line.existing.months.length > 0;
  // A tick to replace holds only for the amounts it was made against.
  const replacing = line => hasExisting(line) && state.lines[line.categoryId]?.replaceOf === canonical(line.existing);
  const leftOut = line => state.lines[line.categoryId]?.leave === true;
  const written = line => !leftOut(line) && (!hasExisting(line) || replacing(line));

  function existingWords(line, target) {
    const { annualCents, months } = line.existing;
    return [annualCents === null ? '' : `${money(annualCents)} a year`,
      ...months.map(one => `${money(one.cents)} in ${MONTHS[Number(one.month.slice(5)) - 1]}`)].filter(Boolean).join(', ')
      || `nothing for ${target}`;
  }

  function budgetStep() {
    const source = year();
    const target = source + 1;
    const found = computed(`proposals${source}`, data => proposals(data, target, source));
    const parts = [el('h3', {}, `5. The proposed ${target} budget`)];
    if (!found.coveredMonths) return [...parts, el('p', {}, `There are no entries in ${source} to propose from.`)];
    const covered = found.coveredMonths;
    parts.push(el('p', {}, `From ${monthName(found.firstMonth)} to ${monthName(found.lastMonth)}: ${plural(covered, 'month')} of ${source}. `
      + 'Nothing is written until you press Write.'));
    if (covered < 12) {
      const modes = [['proposed', 'As proposed: monthly amounts scaled to twelve months, yearly ones as they were'],
        ['scaled', 'Scale every line to twelve months (yearly charges found are counted once)'],
        ['asis', 'Use what was there, not scaled']];
      parts.push(el('fieldset', { class: 'setup-mode' }, el('legend', {}, 'Less than a full year'), modes.map(([value, label]) => {
        const radio = el('input', { type: 'radio', name: 'mode', value });
        radio.checked = state.mode === value;
        radio.addEventListener('change', () => {
          state.mode = value;
          keep();
          draw();
          body.querySelector(`input[value=${value}]`)?.focus();
        });
        return el('label', { class: 'check' }, radio, label);
      }), note('Amounts you typed stay as typed.')));
    }
    const mode = covered < 12 ? state.mode : 'proposed';
    const total = el('p', { class: 'setup-total' });
    function drawTotal() {
      const by = kind => {
        const list = found.lines.filter(line => line.kind === kind && written(line))
          .map(line => lineAmount(line, mode, state.lines[line.categoryId]));
        return list.some(one => one.reason) ? 'check the amounts' : money(sum(list.map(one => one.yearlyCents)));
      };
      total.textContent = `To be written, a year: expenses ${by('expense')}, income ${by('income')}.`;
    }
    // A monthly amount worked out from a yearly figure that does not divide by twelve says so.
    function rounding(line, one) {
      if (one.how !== 'month') return '';
      const { typed } = state.lines[line.categoryId] ?? {};
      const from = !typed ? offered(line, mode, 'year') : typed.how === 'year' ? readAmount(typed.text).cents : undefined;
      return from === undefined || from === one.yearlyCents ? '' : ` Rounded to the cent from ${money(from)} a year.`;
    }
    function row(line, i) {
      const amount = amountInput(`line-${i}`);
      const how = select(`how-${i}`, [['month', 'A month'], ['year', 'A year']], line.how);
      const says = el('p', { class: 'note' });
      const show = () => {
        const one = lineAmount(line, mode, state.lines[line.categoryId]);
        how.value = one.how;
        amount.value = one.text;
        say(one);
      };
      const say = one => {
        says.textContent = one.reason ?? (one.how === 'month' ? `${money(one.cents)} a month is ${money(one.yearlyCents)} a year.${rounding(line, one)}` : '');
        says.setAttribute('class', one.reason ? 'problem' : 'note');
      };
      how.addEventListener('change', () => {
        lineHeld(line.categoryId).how = how.value;
        keep();
        show();
        drawTotal();
      });
      amount.addEventListener('input', () => {
        const held = lineHeld(line.categoryId);
        held.how = how.value;
        held.typed = { how: how.value, text: amount.value };
        keep();
        say(lineAmount(line, mode, held));
        drawTotal();
      });
      show();
      const dominant = dominantMonth(line, covered);
      const set = (key, value) => {
        lineHeld(line.categoryId)[key] = value;
        keep();
        drawTotal();
      };
      return card(
        el('div', { class: 'budget-name' }, el('h4', {}, line.label), el('span', { class: 'badge' }, line.kind === 'income' ? 'Income' : 'Expense'),
          line.archived && el('span', { class: 'badge' }, 'Archived')),
        el('p', {}, `${line.kind === 'income' ? 'Received' : 'Spent'} ${money(line.actualCents)} in ${source}, in ${plural(line.paidMonths, 'month')}.`),
        el('details', {}, el('summary', {}, 'Month by month'),
          el('dl', { class: 'month-grid' }, line.months.map(one => el('div', {},
            el('dt', {}, MONTHS[Number(one.month.slice(5)) - 1].slice(0, 3)), el('dd', {}, money(one.cents)))))),
        dominant && el('p', { class: 'problem' }, `Most of it was in ${monthName(dominant)}. If that is a once-a-year bill, check the amount.`),
        line.recurring.length > 0 && el('ul', { class: 'overrides' }, line.recurring.map(one => el('li', {},
          `${one.payee}: ${money(one.cents)} ${one.frequency}, ${money(one.yearlyCents)} a year${one.stopped ? ' (seems to have stopped)'
            : one.certain ? '' : ' (not certain)'}`))),
        line.recurringYearlyCents > 0 && note(`Repeating payments here: ${money(line.recurringYearlyCents)} a year.`),
        line.yearlyCharge && el('p', { class: 'problem' }, 'Has a once-a-year charge. It was not multiplied up; a monthly amount '
          + 'spreads it, so the month it is paid in will run short.'),
        el('div', { class: 'charge-fields' }, field('Budget as', how), field(`Amount for ${line.label}`, amount)),
        says,
        hasExisting(line) && el('div', {},
          el('p', { class: 'problem' }, `${target} already has ${existingWords(line, target)}. It is kept unless you replace it.`),
          check(`replace-${i}`, replacing(line), `Replace it (removes the ${target} month amounts too)`,
            on => set('replaceOf', on ? canonical(line.existing) : undefined))),
        check(`leave-${i}`, leftOut(line), 'Leave this out', on => set('leave', on)));
    }
    drawTotal();
    const uncategorised = found.uncategorised;
    parts.push(
      ...(found.lines.length ? paged('lines', found.lines, row) : [el('p', {}, 'No categorised money to propose from. Categorise first.')]),
      (uncategorised.outCents !== 0 || uncategorised.inCents !== 0) && el('p', { class: 'problem' },
        `Not in this budget, having no category: ${money(uncategorised.outCents)} out and ${money(uncategorised.inCents)} in.`),
      found.leftOut.length > 0 && el('div', {}, el('p', {}, 'Not proposed:'), el('ul', { class: 'overrides' },
        found.leftOut.map(one => el('li', {}, `${one.label}: ${one.why}${one.actualCents === null ? '' : ` (${money(one.actualCents)})`}.`)))),
      ...(found.lines.length ? [total, undoNote('Each amount is undone on its own.'),
        el('div', { class: 'actions' }, button(`Write the ${target} budget`, () => writeBudget(found, mode, target),
          { class: 'button primary', 'data-action': 'write' }))] : []));
    return parts;
  }

  async function writeBudget(found, mode, target) {
    const labels = [];
    const items = [];
    const replaced = [];
    for (const line of found.lines.filter(written)) {
      const one = lineAmount(line, mode, state.lines[line.categoryId]);
      if (one.reason) labels.push(`${line.label}: ${one.reason}`);
      else {
        const replace = replacing(line);
        items.push({ categoryId: line.categoryId, how: one.how, cents: one.cents, existing: line.existing, replace });
        if (replace) replaced.push(`${line.label}: ${existingWords(line, target)} → ${money(one.yearlyCents)} a year`);
      }
    }
    if (labels.length) {
      problem.textContent = `Nothing was written. ${labels.join(' ')}`;
      problem.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const keptLines = found.lines.filter(line => !leftOut(line) && hasExisting(line) && !replacing(line)).map(line => line.label);
    const left = found.lines.filter(leftOut).length;
    if (!items.length) {
      problem.textContent = 'There is nothing to write: every line is left out or keeps what it has.';
      return;
    }
    if (!await dialog({
      title: `Write the ${target} budget?`, action: 'Write it',
      body: [el('p', {}, `${plural(items.length, 'category', 'categories')} will be given a ${target} amount.`),
        replaced.length > 0 && el('p', {}, 'Replaced:'),
        replaced.length > 0 && el('ul', { class: 'overrides' }, replaced.map(text => el('li', {}, text))),
        keptLines.length > 0 && el('p', {}, `Kept as they are: ${keptLines.join(', ')}.`),
        left > 0 && el('p', {}, `Left out: ${left}.`),
        undoNote('Each amount is undone on its own.')],
    })) return;
    const names = categoryLabels(app.data());
    await write(writeProposals, { year: target, items }, 'Writing the budget…', result => {
      state.written = {
        year: target,
        set: items.filter(one => result.set.includes(one.categoryId))
          .map(({ categoryId, how, cents }) => ({ label: names.get(categoryId), how, cents })),
        kept: [...keptLines, ...result.kept.map(id => categoryLabels(app.data()).get(id))],
      };
      state.lines = {};
      state.step = 'done';
      state.active = false;
    });
  }

  // ---- written

  function doneStep() {
    const { year: target, set, kept: keptLines } = state.written;
    return [el('h3', {}, `The ${target} budget is written`),
      el('p', {}, `${plural(set.length, 'category was', 'categories were')} given an amount.${
        keptLines.length ? ` Kept as they were: ${keptLines.join(', ')}.` : ''}`),
      el('ul', { class: 'overrides setup-written' }, set.map(one => el('li', {}, one.how === 'month'
        ? `${one.label}: ${money(one.cents)} a month (${money(one.cents * 12)} a year)`
        : `${one.label}: ${money(one.cents)} a year`))),
      undoNote('Each amount is undone on its own.', true),
      el('div', { class: 'actions' }, button(`See the ${target} budget`, () => {
        app.budgetAsked = `${target}-01`;
        location.hash = '#budget';
        app.refresh();
      }, { class: 'button primary' }), button('Review the proposal again', () => goTo('budget')),
      button('Back to the start', () => goTo('year')))];
  }

  const DRAW = { year: yearStep, transfers: transferStep, payees: payeeStep, repeating: repeatingStep, budget: budgetStep };

  function draw() {
    drawnData = app.data();
    const focused = body.contains(document.activeElement) ? document.activeElement.getAttribute('name') : null;
    let step = state.step;
    if (step === 'done' && !state.written) step = 'budget';
    // The later steps need a year to work on.
    if (year() === null && step !== 'year') step = 'year';
    nav.replaceChildren(...STEPS.map(([key, label], i) => {
      const one = button(`${i + 1}. ${label}`, () => goTo(key),
        { class: `button small${key === step ? ' primary' : ''}`, name: `step-${key}`, ...(key === step && { 'aria-current': 'step' }) });
      one.disabled = key !== 'year' && year() === null;
      return one;
    }));
    body.replaceChildren(...(step === 'done' ? doneStep() : DRAW[step]()).filter(Boolean));
    if (focused) body.querySelector(`[name=${focused}]`)?.focus({ preventScroll: true });
  }

  function refresh() {
    if (busy) return true;
    // Cleared or closed elsewhere on the page.
    if (app.data() !== drawnData) {
      draw();
      keep();
    } else if (app.setup.get()?.active === false) {
      // Closed from the bar on another screen.
      keep();
    }
    // Shown again after being closed: the way back is offered again.
    if (state.active !== (state.step !== 'done')) {
      state.active = state.step !== 'done';
      keep();
    }
    return true;
  }

  const unwritten = () => [state.pairs, state.payees, state.rules, state.lines].some(one => Object.keys(one).length);
  return { node, refresh, noteAdded: () => {}, pending: () => !kept && unwritten() };
}
