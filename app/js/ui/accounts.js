import { openPayoff } from './calculators.js';
// The accounts list, and the windows that add, edit, close and reopen an account.

import { formatSats } from '../btc.js';
import { today } from '../draft.js';
import {
  BALANCE_KINDS, accountFieldsFor, accountValues, addAccountCommand, badDate, balanceLabels, balanceValues, blankAccount,
  editAccountCommand, plain, retypeAccount, startingWords,
} from '../forms.js';
import { parseCents } from '../money.js';
import { addAccountWithRule } from '../recurringcommands.js';
import * as commands from '../register.js';
import { defaultName, knownInstitutions } from '../importaccount.js';
import { IRA_KINDS, MONEY_TYPES } from '../schema.js';
import { accountGroups, accountList, warnings } from '../view.js';
import { TYPE_NAMES, balanceText, money } from '../wording.js';
import { button, dialog, el, field, input, amountInput, select } from './dom.js';
import { quantityParts } from './quantity.js';
import { warningBox, warningLines } from './records.js';
import { nameBox } from './namebox.js';
import { nextMonthly } from './recurring.js';

const LABELS = {
  creditLimit: 'Credit limit', aprPercent: 'Interest rate (% a year)', apyPercent: 'Yield (% a year)',
  termMonths: 'Term (months)', statementCloseDay: 'Statement closing day (1–31)', dueDay: 'Due day (1–31)',
  target: 'Target balance', spendByDate: 'Spend by (the FSA’s last date)',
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

// What of a new account's form goes to the import screen: {institution, account}. `account` is what that screen's own
// boxes hold, with `left` naming what was typed and has no box there. Untouched boxes are left for the file to settle.
function carriedToImport(opened, values, own) {
  const money = MONEY_TYPES.includes(values.type);
  const account = {};
  const left = [];
  const typed = key => String(values[key] ?? '').trim() !== String(opened[key] ?? '').trim();
  if (own.name?.trim()) account.name = own.name;
  if (!money) {
    account.byHand = TYPE_NAMES[values.type];
    left.push(`Type (${account.byHand})`);
  }
  else if (typed('type') || typed('amount')) account.type = values.type;
  if (typed('amount')) {
    if (money) {
      Object.assign(account, { amount: values.amount, debt: commands.DEBT_TYPES.includes(values.type),
        balanceKind: values.balanceKind, date: values.openingDate });
    } else left.push(balanceLabels(values).amount);
  } else if (money) {
    if (typed('balanceKind')) account.balanceKind = values.balanceKind;
    if (typed('openingDate')) account.date = values.openingDate;
  }
  if (!money && typed('openingDate')) left.push(balanceLabels(values).date);
  if (typed('cost')) left.push('Dollar cost');
  if (typed('iraKind')) left.push('Kind of IRA');
  left.push(...Object.keys(LABELS).filter(typed).map(key => LABELS[key]));
  if (left.length) account.left = left.join(', ');
  return { institution: (values.institution ?? '').trim(), account };
}

// `record` to edit it; without it a new account, which `prefill` ({values, notes, monthlyCents?, monthlyNote?}) may fill
// in part. With a monthly figure, and an open account to pay from, a payment rule is offered.
// A new account typed from nothing may be imported instead: `startImport(carried)` goes there, and 'import' is returned.
export async function accountDialog(app, record, prefill, startImport = carried => app.startImport('new', carried)) {
  const opened = record ? accountValues(record, app.data(), today()) : { ...blankAccount(today()), ...prefill?.values };
  let values = { ...opened };
  const fields = el('div', { class: 'fields' });
  const payers = !record && prefill?.monthlyCents > 0
    ? accountList(app.data()).filter(a => MONEY_TYPES.includes(a.type)) : [];
  const payment = payers.length ? paymentRule(prefill, payers) : null;

  // The balance box as the app filled it, for a current balance of an account that exists: while it is untouched it
  // follows the date.
  let filled = record ? opened.amount : null;
  // Whether the Bitcoin box still holds what the app put there, which is written again when the unit is chosen.
  let untouched = Boolean(record);
  const starting = el('p', { class: 'note starting', role: 'status' });
  let shownOpening;
  const sayStarting = () => {
    const said = startingWords(values, app.data(), record);
    shownOpening = said.openingCents;
    starting.textContent = said.words;
  };
  const bind = (control, name) => {
    control.value = values[name];
    control.addEventListener('input', () => {
      values[name] = control.value;
      sayStarting();
    });
    return control;
  };
  // The user's own name, where one stands. An account that exists starts with its name as that.
  const own = record ? { name: record.name } : (values.name ? { name: values.name } : {});
  // The default: "Institution - Type". For an account that exists the institution is what its name starts with.
  const fallback = () => defaultName(
    record ? { ...app.data(), accounts: app.data().accounts.filter(a => a.id !== record.id) } : app.data(),
    record ? (record.name.includes(' - ') ? record.name.split(' - ')[0] : '') : values.institution ?? '',
    values.type,
  );
  const institution = input('institution', { list: 'institutions' });
  const institutions = el('datalist', { id: 'institutions' },
    knownInstitutions(app.data()).map(name => el('option', { value: name })));
  const name = input('name');
  const named = nameBox(name, { held: () => own, fallback });
  institution.value = values.institution ?? '';
  institution.addEventListener('input', () => {
    values.institution = institution.value;
    named.draw();
  });

  function draw(focus) {
    const labels = balanceLabels(values);
    const kind = select('balanceKind', BALANCE_KINDS, values.balanceKind);
    kind.addEventListener('change', () => {
      values.balanceKind = kind.value;
      // What the account has, said the other way, so that choosing alone changes no balance.
      if (record) {
        Object.assign(values, balanceValues({ ...record, type: values.type }, app.data(), today(), kind.value, values.unit));
        filled = values.amount;
        untouched = true;
      }
      draw('balanceKind');
    });
    const amount = bind(input('amount'), 'amount');
    const date = bind(input('openingDate', { type: 'date' }), 'openingDate');
    const coin = values.type === 'bitcoin';
    amount.addEventListener('input', () => { untouched = false; });
    const quantity = !coin ? null : quantityParts(amount, {
      name: 'amountUnit', unit: values.unit ?? 'sats', filled: () => untouched,
      changed: unit => {
        values.unit = unit;
        if (untouched) values.amount = filled = amount.value;
        sayStarting();
      },
    });
    quantity?.draw(labels.amount);
    date.addEventListener('input', () => {
      // In Bitcoin the same digits can be the app's figure in one unit and a typed one in the other.
      const kept = quantity ? !untouched : values.amount !== filled;
      if (!record || values.balanceKind !== 'current' || kept || !date.value) return;
      const found = balanceValues({ ...record, type: values.type, balanceDate: date.value }, app.data(), today(), 'current',
        values.unit);
      values.amount = filled = amount.value = found.amount;
      untouched = true;
      quantity?.draw(labels.amount);
      sayStarting();
    });
    const type = select('type', Object.entries(TYPE_NAMES), values.type);
    const ira = select('iraKind', [['', 'Not said'], ...IRA_KINDS.map(one => [one, one === 'roth' ? 'Roth' : 'Traditional'])],
      values.iraKind ?? '');
    ira.addEventListener('change', () => { values.iraKind = ira.value; });
    type.addEventListener('change', () => {
      const untouched = values.amount === filled;
      values = retypeAccount(values, type.value, Boolean(record));
      if (untouched) filled = values.amount;
      draw('type');
    });
    fields.replaceChildren(...[
      !record && field('Institution (optional)', institution),
      !record && institutions,
      field('Type', type),
      values.type === 'ira' && field('Kind of IRA', ira),
      field('Name', name),
      field('Balance typed is', kind),
      // Signed for money held, so the keypad must have a minus; a debt is typed as what is owed.
      quantity ? quantity.nodes : field(labels.amount, amount),
      coin && field('Dollar cost of it (optional; blank if not known)', bind(amountInput('cost'), 'cost')),
      field(labels.date, date),
      starting,
      ['401k', 'tsp', 'ira', 'investment'].includes(values.type)
        && el('p', { class: 'note' }, 'A record of balances, not tax or cost-basis tracking.'),
      ...accountFieldsFor(values).map(one => field(LABELS[one],
        bind(one === 'spendByDate' ? input(one, { type: 'date' }) : amountInput(one), one))),
    ].flat().filter(Boolean));
    named.draw();
    sayStarting();
    payment?.show(values.type);
    if (focus) fields.querySelector(`[name=${focus}]`)?.focus();
  }
  draw();

  // Offered above the boxes, so that it is seen before they are filled in.
  let carried = null;
  const busy = el('p', { class: 'problem', role: 'alert' });
  const instead = !record && !prefill && [button('Import from a bank file instead', event => {
    const found = carriedToImport(opened, values, own);
    // An import under way keeps its own account; what is typed here stays here.
    if (app.imports.file() && (found.institution || Object.keys(found.account).length)) {
      busy.textContent = 'A bank file import is already under way, so what you typed cannot go to it. Cancel this '
        + 'window, then import or cancel that file first.';
      return;
    }
    carried = found;
    event.target.closest('dialog').close();
  }), busy];

  const refocus = focusReturn();
  let id = record?.id;
  const closing = dialog({
    title: record ? 'Edit account' : 'New account', action: record ? 'Update' : 'Add account',
    body: [instead || [], (prefill?.notes ?? []).map(note => el('p', { class: 'note' }, note)), fields, payment?.nodes ?? []],
    submit: async say => {
      // A blank name saves as the default.
      values.name = own.name?.trim() ? own.name : fallback();
      const command = record ? editAccountCommand(opened, values, record.id) : addAccountCommand(values);
      if (!command.ok) {
        say(command.message);
        fields.querySelector(`[name="${command.field}"]`)?.focus();
        return false;
      }
      if (command.unchanged) return true;
      // The starting figure shown goes with a current balance, so that another is not saved unseen.
      const shown = record && command.input.balanceDate && { shownOpeningCents: shownOpening };
      const paying = payment?.read();
      if (paying?.reason) {
        say(paying.reason);
        paying.control.focus();
        return false;
      }
      const result = await app.gateway.write(paying ? addAccountWithRule : commands[command.command],
        paying ? { account: command.input, rule: paying.rule, today: today() } : { ...command.input, ...shown },
        record ? 'Updating the account…' : 'Adding the account…');
      if (!result.ok) {
        if (result.code === 'balance-changed') {
          await app.reload();
          sayStarting();
          say('The entries changed while you were typing. Check the starting balance, then press Update again.');
          return false;
        }
        say(app.gateway.refusal(result));
        return false;
      }
      id = result.id;
      return true;
    },
  });
  // Add starts at the institution, which is first; Edit at the name.
  if (record) name.focus();
  const done = await closing;
  if (carried) {
    startImport(carried);
    document.querySelector('[name=bankFile]')?.focus();
    return 'import';
  }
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
      // `balanceCents` is a Bitcoin account's satoshi count.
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
  const coin = account.type === 'bitcoin';
  const others = accountList(app.data()).filter(a => a.id !== account.id && a.type !== 'bitcoin');
  const balance = el('p');
  const sayBalance = () => {
    balance.textContent = coin ? `It still holds ${formatSats(shown)}. To move it, cancel and record it as sent or sold.`
      : `Balance: ${balanceText(account.type, shown)}.`;
  };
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
      !coin && others.length > 0 && [choice('transfer', 'Move it by transfer to or from another account'),
        field('Other account', other)],
      !coin && choice('adjust', ['401k', 'tsp', 'ira', 'investment'].includes(account.type)
        ? 'Record a value change that brings it to zero' : 'Record an adjustment entry that brings it to zero'),
      choice('anyway', coin ? 'Close anyway and keep the Bitcoin' : 'Close anyway and keep the balance'),
      !coin && el('p', { class: 'note' }, 'A transfer or adjustment is dated the closing date.')],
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
  const list = el('ul', { class: 'account-groups' });
  const closedSlot = el('div');
  const warningSlot = el('div');
  // With no account yet, one can be made from the bank's file.
  const importBank = button('Import a bank file', () => app.startImport(''), { class: 'button import-first' });
  importBank.hidden = false;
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
    el('div', { class: 'actions' }, button('Budget', () => { location.hash = '#budget'; }),
      button('History', () => { location.hash = '#history'; }),
      button('Debt payoff', () => openPayoff(app)),
      button('Recurring', () => { location.hash = '#recurring'; }),
      button('Match transfers', () => { location.hash = '#match'; }),
      button('Paychecks', () => { location.hash = '#paychecks'; })),
    el('div', { class: 'pane-head' }, el('h2', {}, 'Accounts'),
      button('Add account', () => accountDialog(app), { class: 'button primary' })),
    el('div', { class: 'actions' }, importBank),
    el('div', { class: 'actions' },
      el('a', { href: '#payees', class: 'button small' }, 'Payees'),
      el('a', { href: '#categories', class: 'button small' }, 'Categories')),
    setup,
    list, closedSlot,
    el('label', { class: 'check' }, closed, 'Show closed'),
    warningSlot);

  let checked = { data: null, found: null };
  function refresh() {
    const data = app.data();
    closed.checked = app.filters.get().showClosed;
    setup.hidden = data.entries.some(r => !r.deletedAt);
    const accounts = accountList(data, { showClosed: closed.checked });
    const row = a => el('li', {},
      el('a', { href: `#a/${a.id}`, 'aria-current': app.accountId() === a.id ? 'page' : null },
        el('span', { class: 'account-name' }, a.name),
        el('span', { class: 'note' }, a.status === 'closed'
          ? [closedTag(), a.closedDate && [' ', el('span', { class: 'closed-date' }, a.closedDate), ' ·'], ` ${TYPE_NAMES[a.type]}`]
          : TYPE_NAMES[a.type], a.type === 'fsa' && a.spendByDate && ` · spend by ${a.spendByDate}`),
        el('span', { class: 'account-balance' }, a.type !== 'bitcoin' ? balanceText(a.type, a.balanceCents)
          : [el('span', {}, formatSats(a.sats)), el('span', { class: 'note' },
            a.balanceCents === null ? 'value unknown' : `est. ${money(a.balanceCents)}`)])));
    const group = ({ id: key, title, accounts: mine, totalCents, estimate, unknown }) => el('li', { class: 'account-group' },
      el('div', { class: 'group-head' }, el('h3', { id: `group-${key}` }, title),
        el('span', { class: 'group-total' }, totalCents === null ? 'total unknown'
          : `${estimate ? 'est. ' : ''}${key === 'debts' ? balanceText('credit', totalCents) : money(totalCents)}`)),
      estimate && el('p', { class: 'note' }, 'Includes the estimated value of Bitcoin.'),
      totalCents !== null && unknown.length > 0 && el('p', { class: 'note' },
        `Not counted, value unknown: ${unknown.join(', ')}.`),
      el('ul', { class: 'account-list', 'aria-labelledby': `group-${key}` }, mine.map(row)));
    const open = accounts.filter(a => a.status !== 'closed');
    const shut = accounts.filter(a => a.status === 'closed');
    list.replaceChildren(...open.length ? accountGroups(open).map(group)
      : [el('li', { class: 'note' }, data.accounts.length ? 'No open accounts.' : 'Add your first account.')]);
    closedSlot.replaceChildren(...shut.length ? [el('hr', { class: 'closed-rule' }),
      el('h3', { id: 'closed-accounts' }, 'Closed'),
      el('ul', { class: 'account-list', 'aria-labelledby': 'closed-accounts' }, shut.map(row))] : []);
    if (checked.data !== data) checked = { data, found: warnings(data) };
    warningSlot.replaceChildren(warningBox(warningLines(data, checked.found)));
    const { off, loose } = checked.found.paychecks;
    if (off.length || loose.length) {
      const count = off.length + loose.length;
      warningSlot.append(el('p', { class: 'warnings' }, el('a', { href: '#paychecks' },
        `${count} paycheck matter${count === 1 ? '' : 's'} to put right`)));
    }
  }

  return { node, refresh };
}
