// The entry form: a new entry, in its window, and the edit of a row in place. What it holds is a `forms.js` form.

import { amountFromInputs, stepDate } from '../draft.js';
import {
  addCommand, applyFill, assignSplitRemainder, blankForm, blankSplit, editCommand, editFromForm, formHasContent,
  namedAccount, payeeProblem, resolveName, splitRemaining,
} from '../forms.js';
import { payeeBank, suggester } from '../learned.js';
import {
  accountSuggestions, autofill, isPastPayee, payeeSuggestions, transferSuggestions, transferText,
} from '../suggest.js';
import { TRANSFER_CATEGORY, accountList, categoryLabels } from '../view.js';
import { beforeOpening, MONEY_TYPES } from '../schema.js';
import { money } from '../wording.js';
import { categoryBox } from './category.js';
import { combo } from './combo.js';
import { amountInput, button, el, field, input, select } from './dom.js';
import { offer } from './suggestions.js';

let count = 0;

const choiceName = a => (a.status === 'closed' ? `${a.name} (closed)` : a.name);

const transferCategory = () => el('div', { class: 'field transfer-category' },
  el('span', {}, 'Category'), el('p', { class: 'chip-line' }, TRANSFER_CATEGORY));

// `row` for an edit; without it the form adds. `onSubmit(command, form)` is async and returns a problem text or ''. A
// new entry's form is emptied as soon as it is submitted, so that the next can be typed while it is written.
export function entryForm(app, {
  form: initial, row, latestRow, onSubmit, onInput, onCancel, onConvert, onDelete, onNever,
}) {
  const editing = Boolean(row);
  const transferRow = row?.type === 'transfer';
  let form = structuredClone(initial);
  // Whether the user has chosen a category or splits; autofill then leaves them alone.
  // A draft says which it was, so that what autofill put there is still replaced after a reload.
  let touched = form.chosen ?? Boolean(form.categoryId || form.categoryText || form.splits.length);
  let other = null;
  const id = `entry-${count += 1}`;

  const node = el('form', { class: `entry ${editing ? 'editing' : 'quick'}`, novalidate: true, 'aria-label': editing ? 'Edit' : 'Add an entry' });
  const problem = el('p', { class: 'problem', role: 'alert', id: `${id}-problem` });
  const parts = el('div', { class: 'entry-fields' });
  const splitsBox = el('div', { class: 'splits' });
  const pill = el('div', { class: 'other' });
  const remaining = el('p', { class: 'remaining', 'aria-live': 'polite' });
  // Entries submitted and not yet written, and how often the user has changed the row.
  let waiting = 0;
  let edits = 0;
  node.append(parts, problem);
  // A warning only: the entry can still be added, and counts in the balance.
  const openingNote = el('p', { class: 'note opening-note', role: 'status' });
  function showOpening() {
    const record = form.otherAccountId
      ? { type: 'transfer', fromAccountId: form.accountId, toAccountId: form.otherAccountId, date: form.date }
      : { type: 'entry', accountId: form.accountId, date: form.date };
    openingNote.textContent = (form.date ? beforeOpening(app.data(), record) : []).map(one => {
      const name = app.data().accounts.find(a => a.id === one.accountId).name;
      return `This date is before ${name} was opened (${one.openingDate}). It still counts in the balance.`;
    }).join(' ');
  }

  const changed = () => {
    edits += 1;
    problem.textContent = '';
    accountProblem.textContent = '';
    payeeNote.textContent = '';
    for (const marked of node.querySelectorAll('[aria-invalid]')) marked.removeAttribute('aria-invalid');
    showOpening();
    drawSuggestion();
    keep();
  };
  const keep = () => onInput?.(structuredClone({ ...form, chosen: touched }));
  const bind = (control, key) => {
    control.value = form[key];
    control.addEventListener('input', () => {
      form[key] = control.value;
      changed();
    });
    return control;
  };

  // ---- date
  const date = bind(input('date', { type: 'date', required: true }), 'date');
  const step = days => () => {
    form.date = stepDate(form.date, days);
    date.value = form.date;
    changed();
  };
  const dateField = el('div', { class: 'field date' }, el('label', { for: `${id}-date` }, 'Date'),
    el('div', { class: 'stepper' },
      button('−', step(-1), { 'aria-label': 'One day earlier' }), date,
      button('+', step(1), { 'aria-label': 'One day later' })));
  date.id = `${id}-date`;

  // ---- amounts
  const outflow = bind(amountInput('outflow'), 'outflow');
  const inflow = bind(amountInput('inflow'), 'inflow');
  const memo = bind(input('memo'), 'memo');

  // ---- payee, or the other account of a transfer
  const payeeSlot = el('div', { class: 'payee-slot' });
  let payeeBox = null;
  // A payee picked from the list stays a payee, though it reads like "Transfer: name".
  let picked = '';
  const payeeNote = el('p', { class: 'field-problem', role: 'alert', id: `${id}-payee-problem` });

  // The account that the typed payee stands for, or ''.
  const accountNamed = () => {
    const accounts = accountSuggestions(app.data(), '', { excludeId: form.accountId });
    if (form.payee === picked) return '';
    const exact = resolveName(accounts, form.payee);
    if (exact) return exact;
    const asked = transferText(form.payee);
    if (!asked || (!asked.colon && isPastPayee(app.data(), form.payee))) return '';
    return namedAccount(accounts, form.payee);
  };

  // Transfers come first once something is typed. An empty box lists payees, then accounts.
  const payeeOptions = text => {
    // Reopened on a "Transfer: …" left in the box, the list is of accounts.
    const typed = !editing && !text && transferText(form.payee)?.colon ? 'Transfer:' : text;
    const asked = transferText(typed);
    const payees = payeeSuggestions(app.data(), !editing && asked && !asked.rest ? 'transfer' : typed)
      .map(p => ({ label: p.payee }));
    if (editing) return payees;
    const first = Boolean(typed.trim());
    const transfers = transferSuggestions(app.data(), typed, { excludeId: form.accountId })
      .map(a => ({ label: `Transfer: ${a.name}`, transfer: a.id, always: first }));
    return first ? [...transfers, ...payees] : [...payees, ...transfers];
  };

  const accountName = accountId => app.data().accounts.find(a => a.id === accountId)?.name ?? '';
  const amountCents = () => {
    const found = amountFromInputs(form.outflow, form.inflow);
    return found.ok ? found.cents : undefined;
  };

  function refill() {
    if (editing || form.otherAccountId) return;
    const found = autofill(app.data(), {
      payee: form.payee, amountCents: amountCents(), typed: touched
        ? { categoryId: form.categoryId || form.categoryText, splits: form.splits } : {},
    });
    other = found.other;
    if (!touched) {
      const next = applyFill(form, found.fill, categoryLabels(app.data()));
      // Taken only with the redraw: the split boxes write to the objects they were drawn from.
      if (JSON.stringify(next) !== JSON.stringify(form)) {
        form = next;
        drawCategory();
      }
    }
    drawPill();
  }

  const payeeChanged = () => {
    if (!form.categoryText && !form.splits.length) touched = false;
    refill();
  };

  function toTransferMode(accountId) {
    delete form.lostOther;
    form.otherAccountId = accountId;
    form.payee = '';
    if (!touched) form = applyFill(form, {}, new Map());
    other = null;
    drawAll();
    changed();
  }

  function drawPayee() {
    const data = app.data();
    payeeBox = null;
    if (transferRow) {
      const accounts = accountList(data, { showClosed: true })
        .filter(a => a.id !== form.accountId && a.type !== 'bitcoin'
          && (a.status !== 'closed' || a.id === form.otherAccountId));
      const control = select('otherAccountId', accounts.map(a => [a.id, choiceName(a)]), form.otherAccountId);
      control.addEventListener('change', () => {
        form.otherAccountId = control.value;
        changed();
      });
      payeeSlot.replaceChildren(field('Payee (the other account)', control));
    } else if (form.otherAccountId) {
      payeeSlot.replaceChildren(el('div', { class: 'field transfer' },
        el('span', {}, 'Payee'),
        el('p', { class: 'chip-line' }, el('strong', {}, accountName(form.otherAccountId)),
          button('Not a transfer', () => {
            form.otherAccountId = '';
            drawAll();
            changed();
            payeeBox?.text.focus();
          }, { class: 'button small' })),
        el('p', { class: 'note' }, 'Outflow goes to it; inflow comes from it.')));
    } else {
      // An exact account name, or "Transfer: name", means a transfer; shown at once, with a way back.
      const takeAccount = () => {
        if (editing || !form.payee) return false;
        const match = accountNamed();
        if (match) toTransferMode(match);
        return Boolean(match);
      };
      payeeBox = combo({
        name: 'payee', label: editing ? 'Payee' : 'Payee or transfer', value: form.payee,
        options: payeeOptions,
        onType: typed => {
          form.payee = typed;
          delete form.lostOther;
          picked = '';
          // Filled while the payee box still has the focus, so that no box is redrawn as it is moved to.
          payeeChanged();
          changed();
        },
        onPick: item => {
          if (item.transfer) {
            toTransferMode(item.transfer);
            outflow.focus();
            return;
          }
          form.payee = item.label;
          delete form.lostOther;
          picked = item.label;
          payeeBox.set(item.label);
          payeeChanged();
          changed();
        },
        onLeave: () => {
          // Only while the box is still on the page: redrawing it also takes its focus away.
          if (!payeeBox?.text.isConnected || takeAccount()) return;
          refill();
          keep();
        },
      });
      payeeBox.text.addEventListener('keydown', event => {
        // On Tab too: the box it would land on goes away with the switch.
        const leaving = event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey);
        if (leaving && !event.defaultPrevented && takeAccount()) {
          event.preventDefault();
          outflow.focus();
        }
      });
      if (!editing) {
        payeeBox.text.setAttribute('aria-describedby', payeeNote.id);
        payeeBox.node.append(payeeNote);
      }
      payeeSlot.replaceChildren(payeeBox.node);
    }
  }

  // ---- category and splits
  const categorySlot = el('div', { class: 'category-slot' });
  const chargeSlot = el('div', { class: 'charge-slot' });

  const touch = () => {
    touched = true;
    changed();
  };

  function showRemaining() {
    const left = splitRemaining(form);
    remaining.textContent = `Remaining: ${left === null ? 'unknown until the amounts are filled in' : money(left)}`;
    remaining.classList.toggle('off', left !== 0);
  }

  function drawSplits(focusIndex) {
    if (!form.splits.length) {
      splitsBox.replaceChildren();
      return;
    }
    const rows = form.splits.map((split, index) => {
      const box = categoryBox(app, {
        name: 'split-category', label: `Split ${index + 1} category`, text: split.categoryText,
        onChange: (categoryId, text) => {
          Object.assign(split, { categoryId, categoryText: text });
          touch();
        },
      });
      const splitMemo = input('split-memo');
      splitMemo.value = split.memo;
      splitMemo.addEventListener('input', () => {
        split.memo = splitMemo.value;
        touch();
      });
      const amount = amountInput('split-amount');
      amount.value = split.amountText;
      amount.addEventListener('input', () => {
        split.amountText = amount.value;
        touch();
        showRemaining();
      });
      return el('div', { class: 'split' }, box.node, field('Split memo', splitMemo), field('Split amount', amount),
        button('Remove', () => removeSplit(index), { class: 'button small', 'aria-label': `Remove split ${index + 1}` }));
    });
    splitsBox.replaceChildren(...rows, el('div', { class: 'split-foot' }, remaining,
      button('Assign remainder', () => {
        form = assignSplitRemainder(form);
        drawSplits();
        touch();
      }, { class: 'button small' }),
      button('Add split', () => {
        form.splits.push(blankSplit());
        drawSplits(form.splits.length - 1);
        touch();
      }, { class: 'button small' })));
    showRemaining();
    if (focusIndex !== undefined) splitsBox.querySelectorAll('[name=split-category]')[focusIndex]?.focus();
  }

  function removeSplit(index) {
    form.splits.splice(index, 1);
    if (form.splits.length === 1 && !form.splits[0].memo) {
      const [last] = form.splits;
      Object.assign(form, { categoryId: last.categoryId, categoryText: last.categoryText, splits: [] });
    }
    drawCategory();
    touch();
  }

  // The one category box, kept while it shows, so that filling it in does not take the focus from it.
  let single = null;

  function drawCategory() {
    if (!form.otherAccountId && !form.splits.length && single?.box.text.isConnected) {
      single.box.set(form.categoryText);
      drawSplits();
      return;
    }
    single = null;
    if (form.otherAccountId) {
      categorySlot.replaceChildren(transferCategory());
      splitsBox.replaceChildren();
      return;
    }
    if (form.splits.length) {
      categorySlot.replaceChildren(el('div', { class: 'field' }, el('span', {}, 'Category'), el('p', { class: 'chip-line' }, 'Split')));
    } else {
      const box = categoryBox(app, {
        name: 'category', text: form.categoryText,
        onChange: (categoryId, text) => {
          Object.assign(form, { categoryId, categoryText: text });
          touched = true;
          changed();
        },
      });
      single = { box };
      const hint = !categoryLabels(app.data()).size
        && el('p', { class: 'note' }, 'Pick or add a category. Choose New… to add one.');
      categorySlot.replaceChildren(box.node, ...(hint ? [hint] : []), button('Split', () => {
        form.splits = [
          { ...blankSplit(), categoryId: form.categoryId, categoryText: form.categoryText }, blankSplit(),
        ];
        Object.assign(form, { categoryId: '', categoryText: '' });
        drawCategory();
        touch();
        splitsBox.querySelector('[name=split-amount]')?.focus();
      }, { class: 'button small' }));
    }
    drawSplits();
  }

  function drawCharge() {
    if (!form.otherAccountId) {
      chargeSlot.replaceChildren();
      return;
    }
    const charge = amountInput('charge');
    bind(charge, 'chargeText');
    const box = categoryBox(app, {
      name: 'chargeCategory', label: 'Charge category', charge: true, text: form.chargeCategoryText,
      onChange: (categoryId, text) => {
        Object.assign(form, { chargeCategoryId: categoryId, chargeCategoryText: text });
        changed();
      },
    });
    chargeSlot.replaceChildren(el('details', { open: Boolean(form.chargeText || form.chargeCategoryText) },
      el('summary', {}, 'Transfer charge'),
      el('div', { class: 'charge-fields' }, field('Charge', charge), box.node)));
  }

  // What the chip shows. It is replaced only when that changes: the payee box losing the focus to a press on the
  // chip must not take the chip from under the press.
  let shown = '';
  function drawPill() {
    drawSuggestion();
    const wanted = !other || form.otherAccountId ? '' : JSON.stringify(other);
    if (wanted === shown) return;
    shown = wanted;
    if (!wanted) {
      pill.replaceChildren();
      return;
    }
    const offered = other;
    const labels = categoryLabels(app.data());
    const names = (offered.splits ? offered.splits.map(s => labels.get(s.categoryId)) : [labels.get(offered.categoryId)]).join(' + ');
    pill.replaceChildren(button(`Or: ${names} (${offered.count}×)`, () => {
      form = applyFill(form, offered, categoryLabels(app.data()));
      touched = true;
      drawCategory();
      changed();
    }, { class: 'chip' }));
  }

  // With no category yet, the one suggested for this payee. It fills the box only when pressed.
  const suggestSlot = el('div', { class: 'budget-actions suggest-slot' });
  let offering = '';
  function drawSuggestion() {
    const data = app.data();
    const empty = !form.otherAccountId && !transferRow && !form.splits.length && !form.categoryId && !form.categoryText
      && form.payee?.trim();
    const bankCategory = empty && ((editing && data.entries.find(r => r.id === row.id)?.bankCategory)
      || payeeBank(data, form.payee));
    const suggestion = empty ? suggester(data)({ payee: form.payee, bankCategory,
      direction: amountCents() > 0 ? 'in' : 'out' }) : null;
    const wanted = suggestion ? JSON.stringify(suggestion) : '';
    if (wanted === offering) return;
    offering = wanted;
    suggestSlot.replaceChildren(...(suggestion ? offer(app, suggestion, () => {
      Object.assign(form, { categoryId: suggestion.categoryId,
        categoryText: categoryLabels(app.data()).get(suggestion.categoryId) });
      touched = true;
      drawCategory();
      changed();
      single?.box.text.focus();
    }) : []));
  }

  function drawAll() {
    drawPayee();
    drawCategory();
    drawCharge();
    drawPill();
    showOpening();
  }

  // ---- account and actions
  // For an edit, any open account and the one it is in. For a new entry, the open ones, and none until one is chosen.
  const accountChoices = () => {
    const open = accountList(app.data(), { showClosed: true })
      // Bitcoin, retirement and investment accounts have their own windows; one already being edited stays.
      .filter(a => (editing && a.id === form.accountId) || (a.status !== 'closed' && MONEY_TYPES.includes(a.type)))
      .map(a => [a.id, choiceName(a)]);
    return editing ? open : [['', 'Choose…'], ...open];
  };
  const accountControl = select('accountId', accountChoices(), form.accountId);
  const accountProblem = el('p', { class: 'field-problem', role: 'alert', id: `${id}-account-problem` });
  const accountField = el('div', { class: 'field account' }, field('Account', accountControl), accountProblem);
  accountControl.setAttribute('aria-describedby', accountProblem.id);
  accountControl.addEventListener('change', () => {
    form.accountId = accountControl.value;
    delete form.lostAccount;
    accountProblem.textContent = '';
    drawPayee();
    changed();
    // A name typed as payee that now means another account is a transfer.
    if (!editing && !form.otherAccountId && form.payee) {
      const match = accountNamed();
      if (match && form.accountId) toTransferMode(match);
    }
  });

  // Why a new entry cannot go to the account as chosen, or ''.
  const wrongAccount = () => {
    // What was said when an account was taken off stays.
    if (!form.accountId) return form.lostAccount || 'Choose the account.';
    if (!accountChoices().some(([one]) => one === form.accountId)) return 'That account is closed or gone. Choose another.';
    return form.otherAccountId === form.accountId
      ? 'A transfer needs two different accounts. Choose another account, or press Not a transfer.' : '';
  };
  const showAccountProblem = message => {
    accountProblem.textContent = message;
    accountControl.setAttribute('aria-invalid', 'true');
  };

  // An account was taken off what is typed. It is kept in the form, so that it is still said, and nothing put in its
  // place unasked, after a reload or a stay in the list of entries not added.
  const gone = accountId => {
    const record = app.data().accounts.find(a => a.id === accountId);
    return record?.status === 'closed' && !record.deletedAt ? `${record.name} is closed.` : 'That account is gone.';
  };
  const showLosses = () => {
    if (form.lostAccount && !form.accountId) showAccountProblem(form.lostAccount);
    if (form.lostOther && !form.otherAccountId) payeeNote.textContent = form.lostOther;
  };
  // The other account of a new transfer that can no longer take it is taken off: true if it was. What is left is not
  // added until a payee or account is chosen, or it would be recorded as spending.
  const dropOther = () => {
    const accountId = form.otherAccountId;
    if (editing || !accountId || accountChoices().some(([one]) => one === accountId)) return false;
    form.otherAccountId = '';
    form.lostOther = `${gone(accountId)} Choose a payee or another account.`
      + `${form.chargeText ? ' The charge is added only with a transfer.' : ''}`;
    drawAll();
    if (formHasContent(form)) keep();
    return true;
  };

  outflow.addEventListener('change', refill);
  inflow.addEventListener('change', refill);
  for (const control of [outflow, inflow]) {
    control.addEventListener('input', () => {
      if (form.splits.length) showRemaining();
    });
  }

  const actions = el('div', { class: 'actions' },
    el('button', { type: 'submit', class: 'button primary' }, editing ? 'Update' : 'Add entry'),
    editing && button('Cancel', () => onCancel()),
    editing && onConvert && button(transferRow ? 'Make it an ordinary entry…' : 'Make it a transfer…', () => {
      const pending = editCommand(initial, form, row);
      if (pending.ok && pending.unchanged) onConvert();
      else problem.textContent = 'Update or cancel your other changes first.';
    }),
    editing && onNever && button('Never a transfer', () => onNever(), { class: 'button' }),
    editing && onDelete && button('Delete', () => onDelete(), { class: 'button danger' }));

  parts.append(...[accountField, dateField, openingNote, payeeSlot, categorySlot, suggestSlot, field('Memo', memo, 'memo'),
    field('Outflow', outflow, 'amount'), field('Inflow', inflow, 'amount'), pill, splitsBox, chargeSlot, actions].filter(Boolean));
  drawAll();

  const show = (found) => {
    // A new entry's payee is told off beside its box.
    (found.field === 'payee' && !editing && payeeBox ? payeeNote : problem).textContent = found.message;
    const names = { 'split-category': '[name=split-category]', 'split-amount': '[name=split-amount]' };
    const all = node.querySelectorAll(names[found.field] ?? `[name="${found.field}"]`);
    const control = all[found.index ?? 0] ?? all[0];
    if (control) {
      control.closest('details')?.setAttribute('open', '');
      control.setAttribute('aria-invalid', 'true');
      control.focus();
    }
  };

  // A held key or a key still being composed must not add. Nor, in an edit, one pressed while a write was running;
  // in a new entry such a key counts, unless the row is empty: a second Enter is not a second entry.
  node.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.target.tagName === 'BUTTON') return;
    const late = event.timeStamp < app.gateway.finishedAt();
    if (event.repeat || event.isComposing
      || (editing ? late : (late || app.gateway.busy()) && !formHasContent(form))) {
      event.preventDefault();
    }
  }, true);

  // When the last click or key in the row happened, which may be long before it is delivered.
  let pressed = 0;
  for (const type of ['click', 'keydown']) {
    node.addEventListener(type, event => { pressed = event.timeStamp; }, true);
  }
  // The second click of a double click is not a second entry.
  node.addEventListener('click', event => {
    if (!editing && event.detail > 1 && event.target.getAttribute('type') === 'submit') {
      event.preventDefault();
      date.focus();
    }
  });
  function load(next) {
    form = structuredClone(next);
    touched = form.chosen ?? false;
    other = null;
    picked = '';
    payeeNote.textContent = '';
    accountControl.value = form.accountId;
    accountProblem.textContent = '';
    accountControl.removeAttribute('aria-invalid');
    for (const [control, key] of [[date, 'date'], [memo, 'memo'], [outflow, 'outflow'], [inflow, 'inflow']]) {
      control.value = form[key];
    }
    drawAll();
    problem.textContent = '';
  }

  async function add(command) {
    const sent = structuredClone({ ...form, chosen: touched });
    // Before anything is awaited: keys already on their way must find the empty row. The draft still holds `sent`
    // until the user types on.
    date.focus();
    load(blankForm({ accountId: sent.accountId, date: sent.date }));
    const mark = edits;
    waiting += 1;
    let message;
    try {
      message = await onSubmit(command, sent);
    } catch (error) {
      message = `The entry was not added: ${error?.message ?? error}`;
    }
    waiting -= 1;
    if (message) {
      // Kept by the app, not by this form, which may be closed, or go on to another entry.
      app.failed.add(sent.accountId, sent, message);
      if (edits === mark) problem.textContent = `${message} The entry is listed at the top of the page.`;
    }
    // With another still to be written, the draft is left to hold what it holds.
    if (!waiting) keep();
  }

  node.addEventListener('submit', async event => {
    event.preventDefault();
    if (editing && app.gateway.busy()) return;
    // The row just emptied, submitted again by a press from before it was ready.
    if (!editing && !formHasContent(form) && (app.gateway.busy() || pressed < app.gateway.finishedAt())) {
      date.focus();
      return;
    }
    if (!editing && wrongAccount()) {
      showAccountProblem(wrongAccount());
      accountControl.focus();
      return;
    }
    if (!editing && (dropOther() || (!form.otherAccountId && form.lostOther))) {
      showLosses();
      payeeBox?.text.focus();
      return;
    }
    // "Transfer: …" left in the payee box, as a restored draft can be: never added as a payee without a word.
    if (!editing && !form.otherAccountId && transferText(form.payee)) {
      const match = accountNamed();
      if (match) {
        toTransferMode(match);
        problem.textContent = `Now a transfer with ${accountName(match)}. Check it, then press Add entry.`;
        outflow.focus();
        return;
      }
      const refused = payeeProblem(form.payee, form.payee === picked || isPastPayee(app.data(), form.payee));
      if (refused) {
        show(refused);
        return;
      }
    }
    const command = editing ? editCommand(initial, form, row, latestRow()) : addCommand(form);
    if (!command.ok) {
      show(command);
      return;
    }
    if (!editing) {
      await add(command);
      return;
    }
    // An edit is worked out again against what is stored when it is written.
    const message = await onSubmit(command, editFromForm(initial, structuredClone(form), row));
    if (message) problem.textContent = message;
  });

  return {
    node,
    accountControl,
    value: () => structuredClone({ ...form, chosen: touched }),
    focusDate: () => date.focus(),
    // The account a new entry is for, set by the app and not by the user.
    setAccount(accountId) {
      form.accountId = accountId;
      delete form.lostAccount;
      accountControl.value = accountId;
      accountProblem.textContent = '';
      accountControl.removeAttribute('aria-invalid');
      drawPayee();
    },
    // After accounts have changed, here or in another tab. Nothing typed is touched, and no box loses the focus, but
    // for the charge boxes, which go with a transfer whose other account is taken off. A
    // chosen account, on either side, that can no longer take entries is taken off, saying so.
    syncAccounts() {
      const choices = accountChoices();
      const shownNow = [...accountControl.querySelectorAll('option')].map(o => [o.getAttribute('value'), o.textContent]);
      if (JSON.stringify(choices) !== JSON.stringify(shownNow)) {
        accountControl.replaceChildren(...choices.map(([value, label]) => el('option', { value }, label)));
      }
      const lost = Boolean(form.accountId) && !choices.some(([one]) => one === form.accountId);
      if (lost) {
        form.lostAccount = `${gone(form.accountId)} Choose another account.`;
        form.accountId = '';
        if (formHasContent(form)) keep();
      }
      accountControl.value = form.accountId;
      dropOther();
      showLosses();
    },
    say: text => { problem.textContent = text; },
    // After the accounts or categories have changed elsewhere on the page.
    redraw: drawAll,
    focus: () => date.focus(),
    // Puts a form in place of this one and returns what was there.
    putBack(next) {
      const before = structuredClone({ ...form, chosen: touched });
      load(next);
      changed();
      // After `changed`, which takes notices away.
      showLosses();
      date.focus();
      return before;
    },
  };
}
