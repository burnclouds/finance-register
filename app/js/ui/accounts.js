// The accounts list, and the windows that add, edit, close and reopen an account.

import { today } from '../draft.js';
import {
  accountFieldsFor, accountValues, addAccountCommand, badDate, blankAccount, editAccountCommand, retypeAccount,
} from '../forms.js';
import * as commands from '../register.js';
import { accountList, warnings } from '../view.js';
import { TYPE_NAMES, balanceText } from '../wording.js';
import { button, dialog, el, field, input, amountInput, select } from './dom.js';
import { warningBox, warningLines } from './records.js';

const LABELS = {
  creditLimit: 'Credit limit', aprPercent: 'Interest rate (% a year)', apyPercent: 'Yield (% a year)',
  termMonths: 'Term (months)', statementCloseDay: 'Statement closing day (1–31)', dueDay: 'Due day (1–31)',
  target: 'Target balance',
};

// `record` to edit it; without it a new account.
export async function accountDialog(app, record) {
  const opened = record ? accountValues(record) : blankAccount(today());
  let values = { ...opened };
  const fields = el('div', { class: 'fields' });

  const bind = (control, name) => {
    control.value = values[name];
    control.addEventListener('input', () => { values[name] = control.value; });
    return control;
  };
  function draw(focus) {
    const debt = commands.DEBT_TYPES.includes(values.type);
    const type = select('type', Object.entries(TYPE_NAMES), values.type);
    type.addEventListener('change', () => {
      values = retypeAccount(values, type.value, Boolean(record));
      draw(true);
    });
    fields.replaceChildren(
      field('Name', bind(input('name'), 'name')),
      field('Type', type),
      // Signed for money held, so the keypad must have a minus; a debt is typed as what is owed.
      field(debt ? 'Amount owed' : 'Opening balance', bind(input('amount'), 'amount')),
      field('Opening date', bind(input('openingDate', { type: 'date' }), 'openingDate')),
      ...accountFieldsFor(values).map(name => field(LABELS[name], bind(amountInput(name), name))),
    );
    if (focus) type.focus();
  }
  draw();

  let id = record?.id;
  const done = await dialog({
    title: record ? 'Edit account' : 'New account', action: record ? 'Update' : 'Add account',
    body: [fields],
    submit: async say => {
      const command = record ? editAccountCommand(opened, values, record.id) : addAccountCommand(values);
      if (!command.ok) {
        say(command.message);
        fields.querySelector(`[name="${command.field}"]`)?.focus();
        return false;
      }
      if (command.unchanged) return true;
      const result = await app.gateway.write(commands[command.command], command.input,
        record ? 'Updating the account…' : 'Adding the account…');
      if (!result.ok) {
        say(app.gateway.refusal(result));
        return false;
      }
      id = result.id;
      return true;
    },
  });
  if (done && !record) location.hash = `#a/${id}`;
  app.refresh();
}

export async function closeDialog(app, account) {
  const date = input('closedDate', { type: 'date' });
  date.value = today();
  const reason = input('closedReason');
  await dialog({
    title: `Close ${account.name}?`, action: 'Close account',
    body: [
      el('p', {}, 'It is hidden from the list and keeps its history. It can be reopened.'),
      field('Closing date', date), field('Reason (optional)', reason),
    ],
    submit: async say => {
      const wrong = badDate(date.value);
      if (wrong) {
        say(wrong);
        return false;
      }
      const request = { id: account.id, closedDate: date.value, closedReason: reason.value };
      const result = await app.gateway.write(commands.closeAccount, request, 'Closing the account…');
      if (result.code === 'nonzero-balance') return settleDialog(app, account, request, result.balanceCents);
      if (!result.ok) say(app.gateway.refusal(result));
      return result.ok;
    },
  });
  app.refresh();
}

// What to do with a balance. True once the account is closed; nothing is written otherwise.
function settleDialog(app, account, request, balanceCents) {
  let shown = balanceCents;
  const others = accountList(app.data()).filter(a => a.id !== account.id);
  const balance = el('p');
  const sayBalance = () => { balance.textContent = `Balance: ${balanceText(account.type, shown)}.`; };
  sayBalance();
  const other = select('otherAccountId', [['', 'Choose…'], ...others.map(a => [a.id, a.name])], '');
  let how = '';
  const choice = (value, label) => {
    const radio = el('input', { type: 'radio', name: 'how', value });
    radio.addEventListener('change', () => { how = value; });
    return el('label', { class: 'check' }, radio, label);
  };
  return dialog({
    title: 'The account still has a balance', action: 'Close account', danger: true,
    body: [balance,
      others.length > 0 && [choice('transfer', 'Move it by transfer to or from another account'),
        field('Other account', other)],
      choice('adjust', 'Record an adjustment entry that brings it to zero'),
      choice('anyway', 'Close anyway and keep the balance'),
      el('p', { class: 'note' }, 'A transfer or adjustment is dated the closing date.')],
    submit: async say => {
      // A balance that has since come to zero needs no choice.
      if (shown !== 0) {
        if (!how) {
          say('Choose what to do with the balance.');
          return false;
        }
        if (how === 'transfer' && !other.value) {
          say('Choose the other account.');
          return false;
        }
      }
      const way = shown === 0 ? {} : how === 'anyway' ? { override: true, balanceCents: shown }
        : { settle: how, balanceCents: shown, ...(how === 'transfer' && { otherAccountId: other.value }) };
      const result = await app.gateway.write(commands.closeAccount, { ...request, ...way }, 'Closing the account…');
      // `nonzero-balance` here: a balance that was shown as zero no longer is.
      if (result.code === 'balance-changed' || result.code === 'nonzero-balance') {
        shown = result.balanceCents;
        sayBalance();
        await app.reload();
        say('The balance changed while you were choosing. Check it, then press Close account again.');
        return false;
      }
      if (!result.ok) say(app.gateway.refusal(result));
      return result.ok;
    },
  });
}

export function accountsPane(app) {
  const list = el('ul', { class: 'account-list' });
  const warningSlot = el('div');
  const closed = el('input', { type: 'checkbox', name: 'showClosed' });
  closed.addEventListener('change', () => {
    app.filters.set({ showClosed: closed.checked });
    refresh();
  });
  const node = el('nav', { class: 'accounts', 'aria-label': 'Accounts' },
    el('div', { class: 'pane-head' }, el('h2', {}, 'Accounts'),
      button('Add account', () => accountDialog(app), { class: 'button primary' })),
    list,
    el('label', { class: 'check' }, closed, 'Show closed'),
    warningSlot);

  let checked = { data: null, found: null };
  function refresh() {
    const data = app.data();
    closed.checked = app.filters.get().showClosed;
    const accounts = accountList(data, { showClosed: closed.checked });
    list.replaceChildren(...accounts.length ? accounts.map(a => el('li', {},
      el('a', { href: `#a/${a.id}`, 'aria-current': app.accountId() === a.id ? 'page' : null },
        el('span', { class: 'account-name' }, a.name),
        el('span', { class: 'note' }, `${TYPE_NAMES[a.type]}${a.status === 'closed' ? ' · closed' : ''}`),
        el('span', { class: 'account-balance' }, balanceText(a.type, a.balanceCents)))))
      : [el('li', { class: 'note' }, data.accounts.length ? 'No open accounts.' : 'Add your first account.')]);
    if (checked.data !== data) checked = { data, found: warnings(data) };
    warningSlot.replaceChildren(warningBox(warningLines(data, checked.found)));
  }

  return { node, refresh };
}
