// The accounts list, and the windows that add, edit, close and reopen an account.

import { today } from '../draft.js';
import {
  accountFieldsFor, accountValues, addAccountCommand, badDate, blankAccount, editAccountCommand, plain, retypeAccount,
} from '../forms.js';
import { parseCents } from '../money.js';
import { addAccountWithRule } from '../recurringcommands.js';
import * as commands from '../register.js';
import { accountList, warnings } from '../view.js';
import { TYPE_NAMES, balanceText } from '../wording.js';
import { button, dialog, el, field, input, amountInput, select } from './dom.js';
import { warningBox, warningLines } from './records.js';
import { nextMonthly } from './recurring.js';

const LABELS = {
  creditLimit: 'Credit limit', aprPercent: 'Interest rate (% a year)', apyPercent: 'Yield (% a year)',
  termMonths: 'Term (months)', statementCloseDay: 'Statement closing day (1–31)', dueDay: 'Due day (1–31)',
  target: 'Target balance',
};

const NO_INTEREST = 'No interest is worked out: the whole payment comes off the amount owed, so the balance will show '
  + 'less than you owe until you record the interest. ';
const INTEREST_HELP = {
  loan: `${NO_INTEREST}When you accept a payment under Recurring, type the figure from your statement under Interest or `
    + 'fee and choose a category.',
  credit: `${NO_INTEREST}The Accept window has no box for it. After accepting, edit that entry in the register of the `
    + 'account you pay from, open Transfer charge, and enter the interest from your statement with a category.',
};

// The offer of a monthly transfer into a new account: {nodes, show(type), read()}. `read` is null when not ticked,
// {rule} or {reason, control}.
function paymentRule({ monthlyCents, monthlyNote }, payers) {
  const box = el('input', { type: 'checkbox', name: 'addRule' });
  const from = select('fromAccountId', [['', 'Choose…'], ...payers.map(a => [a.id, a.name])], '');
  const amount = amountInput('ruleAmount');
  amount.value = plain(monthlyCents);
  const date = input('ruleDate', { type: 'date' });
  const next = nextMonthly(today(), today());
  date.value = next.anchorDate;
  // Left as offered, the rule keeps today's day of the month, though a shorter month moves the first date.
  let typed = false;
  date.addEventListener('input', () => { typed = true; });
  const interest = el('p', { class: 'note' });
  const part = el('div', { class: 'fields', hidden: true },
    field('Pay from', from), field('Monthly amount', amount), field('First date', date),
    monthlyNote && el('p', { class: 'note' }, monthlyNote),
    el('p', { class: 'note' }, 'A monthly transfer into this account. Nothing is recorded until you accept it under '
      + 'Recurring, and it keeps coming due until you remove it there.'),
    interest);
  box.addEventListener('change', () => { part.hidden = !box.checked; });
  return {
    nodes: [el('label', { class: 'check' }, box, 'Add a monthly payment'), part],
    show: type => {
      interest.hidden = !commands.DEBT_TYPES.includes(type);
      interest.textContent = INTEREST_HELP[type] ?? '';
    },
    read() {
      if (!box.checked) return null;
      if (!from.value) return { reason: 'Choose the account to pay from.', control: from };
      const found = parseCents(amount.value);
      if (!found.ok || found.cents <= 0) return { reason: 'Enter a monthly amount above zero.', control: amount };
      const wrong = badDate(date.value);
      if (wrong) return { reason: wrong, control: date };
      return { rule: {
        fromAccountId: from.value, amountCents: found.cents, date: date.value, ...(!typed && { days: next.days }),
      } };
    },
  };
}

// Call before a window opens; call the result once it is shut and the page redrawn. The focus goes back to the button
// that opened it, or to the one now in its place in the register's header.
function focusReturn() {
  const was = document.activeElement;
  return () => {
    if (was?.tagName !== 'BUTTON') return;
    const found = was.isConnected ? was
      : [...document.querySelectorAll('.register-head button')].find(b => b.textContent === was.textContent);
    found?.focus();
  };
}

// `record` to edit it; without it a new account, which `prefill` ({values, notes, monthlyCents?, monthlyNote?}) may fill
// in part. With a monthly figure, and an open account to pay from, a payment rule is offered.
export async function accountDialog(app, record, prefill) {
  const opened = record ? accountValues(record) : { ...blankAccount(today()), ...prefill?.values };
  let values = { ...opened };
  const fields = el('div', { class: 'fields' });
  const payers = !record && prefill?.monthlyCents > 0 ? accountList(app.data()) : [];
  const payment = payers.length ? paymentRule(prefill, payers) : null;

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
    payment?.show(values.type);
    if (focus) type.focus();
  }
  draw();

  const refocus = focusReturn();
  let id = record?.id;
  const done = await dialog({
    title: record ? 'Edit account' : 'New account', action: record ? 'Update' : 'Add account',
    body: [(prefill?.notes ?? []).map(note => el('p', { class: 'note' }, note)), fields, payment?.nodes ?? []],
    submit: async say => {
      const command = record ? editAccountCommand(opened, values, record.id) : addAccountCommand(values);
      if (!command.ok) {
        say(command.message);
        fields.querySelector(`[name="${command.field}"]`)?.focus();
        return false;
      }
      if (command.unchanged) return true;
      const paying = payment?.read();
      if (paying?.reason) {
        say(paying.reason);
        paying.control.focus();
        return false;
      }
      const result = await app.gateway.write(paying ? addAccountWithRule : commands[command.command],
        paying ? { account: command.input, rule: paying.rule, today: today() } : command.input,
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
  refocus();
}

export async function closeDialog(app, account) {
  const date = input('closedDate', { type: 'date' });
  date.value = today();
  const reason = input('closedReason');
  const refocus = focusReturn();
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
  refocus();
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

// Said in words and set in a filled box, so that neither colour nor small print is all that tells a closed account.
export const closedTag = () => el('span', { class: 'closed-tag' }, 'Closed');

export function accountsPane(app) {
  const list = el('ul', { class: 'account-list' });
  const closedSlot = el('div');
  const warningSlot = el('div');
  // With no account yet, one can be made from the bank's file.
  const importFirst = button('Import a bank file', () => app.startImport(''), { class: 'button import-first' });
  // For a register with nothing in it yet.
  const setup = button('Set up a budget from bank files', () => {
    location.hash = '#setup';
    app.refresh();
  }, { class: 'button setup-empty' });
  const closed = el('input', { type: 'checkbox', name: 'showClosed' });
  closed.addEventListener('change', () => {
    app.filters.set({ showClosed: closed.checked });
    refresh();
  });
  const node = el('nav', { class: 'accounts', 'aria-label': 'Accounts' },
    el('div', { class: 'pane-head' }, el('h2', {}, 'Accounts'),
      button('Add account', () => accountDialog(app), { class: 'button primary' })),
    el('div', { class: 'actions' }, button('Budget', () => { location.hash = '#budget'; }),
      button('History', () => { location.hash = '#history'; }),
      button('Recurring', () => { location.hash = '#recurring'; })),
    importFirst, setup,
    list, closedSlot,
    el('label', { class: 'check' }, closed, 'Show closed'),
    warningSlot);

  let checked = { data: null, found: null };
  function refresh() {
    const data = app.data();
    closed.checked = app.filters.get().showClosed;
    setup.hidden = data.entries.some(r => !r.deletedAt);
    importFirst.hidden = data.accounts.some(a => !a.deletedAt);
    const accounts = accountList(data, { showClosed: closed.checked });
    const row = a => el('li', {},
      el('a', { href: `#a/${a.id}`, 'aria-current': app.accountId() === a.id ? 'page' : null },
        el('span', { class: 'account-name' }, a.name),
        el('span', { class: 'note' }, a.status === 'closed'
          ? [closedTag(), a.closedDate && [' ', el('span', { class: 'closed-date' }, a.closedDate), ' ·'], ` ${TYPE_NAMES[a.type]}`]
          : TYPE_NAMES[a.type]),
        el('span', { class: 'account-balance' }, balanceText(a.type, a.balanceCents))));
    const open = accounts.filter(a => a.status !== 'closed');
    const shut = accounts.filter(a => a.status === 'closed');
    list.replaceChildren(...open.length ? open.map(row)
      : [el('li', { class: 'note' }, data.accounts.length ? 'No open accounts.' : 'Add your first account.')]);
    closedSlot.replaceChildren(...shut.length ? [el('hr', { class: 'closed-rule' }),
      el('h3', { id: 'closed-accounts' }, 'Closed'),
      el('ul', { class: 'account-list', 'aria-labelledby': 'closed-accounts' }, shut.map(row))] : []);
    if (checked.data !== data) checked = { data, found: warnings(data) };
    warningSlot.replaceChildren(warningBox(warningLines(data, checked.found)));
  }

  return { node, refresh };
}
