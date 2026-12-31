// The fields of an account made while importing, and the offer to hold Bitcoin in a second one. What is typed is kept in
// the import's state (`account` and `bitcoin`): a property there is something the user typed; without it the box follows
// the file.

import { actionOf } from '../importpreview.js';
import {
  accountName, balanceWith, bankFigure, bitcoinAccount, newBitcoinName, openingFrom, typeFromFile,
} from '../importaccount.js';
import { addAccountCommand, blankAccount, plain } from '../forms.js';
import { parseCents } from '../money.js';
import { DEBT_TYPES, addAccount } from '../register.js';
import { TYPE_NAMES, balanceText, money } from '../wording.js';
import { amountInput, el, field, input, select } from './dom.js';

const earliest = rows => rows.reduce((first, row) => (!first || row.date < first ? row.date : first), '');
const show = (control, value) => {
  if (control.value !== value) control.value = value;
};

// `changed(rows)` after the user touches anything; `rows` true if the rows of the preview need drawing again.
export function newAccountFields({ state, changed }) {
  const typed = (control, part, key) => control.addEventListener(control.tagName === 'SELECT' ? 'change' : 'input', () => {
    state()[part][key] = control.value;
    changed(false);
  });
  const name = input('newName');
  const type = select('newType', [['', 'Choose…'], ...Object.entries(TYPE_NAMES)], '');
  const amount = amountInput('newAmount');
  const date = input('newDate', { type: 'date' });
  for (const [control, key] of [[name, 'name'], [type, 'type'], [amount, 'amount'], [date, 'date']]) typed(control, 'account', key);
  const amountLabel = el('span', {});
  const from = el('div', { class: 'new-from' });
  const agrees = el('div', { class: 'new-agrees', role: 'status' });
  const node = el('fieldset', { class: 'new-account', hidden: true }, el('legend', {}, 'New account'),
    field('Name', name), field('Type', type), el('label', { class: 'field' }, amountLabel, amount), from,
    field('Opening date', date), agrees);

  const transfers = el('input', { type: 'checkbox', name: 'bitcoinTransfers' });
  transfers.addEventListener('change', () => {
    state().bitcoin.off = !transfers.checked;
    changed(true);
  });
  const transfersWords = el('span', {});
  const cost = amountInput('bitcoinAmount');
  typed(cost, 'bitcoin', 'amount');
  const costLabel = el('span', {});
  const costField = el('label', { class: 'field' }, costLabel, cost);
  const bitcoinNode = el('fieldset', { class: 'new-bitcoin', hidden: true }, el('legend', {}, 'Bitcoin'),
    el('label', { class: 'check' }, transfers, transfersWords), costField);

  // The command's input for the accounts, and the first thing still wanted: {account?, bitcoin?, transferTo?, why}.
  function bitcoinPart(ctx) {
    const rows = (ctx.plan?.items ?? []).filter(item => item.row.bitcoin);
    const held = state().bitcoin;
    const institution = state().institution.trim();
    bitcoinNode.hidden = !rows.length || !institution;
    if (bitcoinNode.hidden) return { why: '' };
    const existing = bitcoinAccount(ctx.data, institution, state().accountId);
    const other = existing ? ctx.data.accounts.find(a => a.id === existing).name : newBitcoinName(ctx.data, institution);
    transfers.checked = !held.off;
    transfersWords.textContent = `Record Bitcoin buys and sells as transfers with ${existing ? '' : 'a new account, '}“${other}”`
      + ' (savings, held at dollar cost: its market value is not tracked). They are not spending or income.';
    const adding = rows.filter(item => actionOf(item, state().choices[item.index]) === 'add').map(item => item.row);
    costField.hidden = held.off || Boolean(existing) || !adding.length;
    if (held.off || !adding.length) return { why: '' };
    if (existing) return { transferTo: existing, name: other, why: '' };
    const first = earliest(adding);
    costLabel.textContent = `Dollar cost of the Bitcoin held before ${first}`;
    show(cost, held.amount ?? '');
    const found = parseCents(held.amount ?? '');
    held.id ??= crypto.randomUUID();
    return {
      name: other,
      bitcoin: {
        id: held.id, name: other, type: 'savings', openingBalanceCents: found.ok ? found.cents : 0, openingDate: first,
      },
      why: !found.ok || found.cents < 0 ? 'Enter the dollar cost of the Bitcoin already held; 0 if none.' : '',
    };
  }

  function accountPart(ctx) {
    node.hidden = state().accountId !== 'new';
    if (node.hidden) return { why: '' };
    const held = state().account;
    held.id ??= crypto.randomUUID();
    const kind = held.type ?? typeFromFile(ctx.statement?.accountType);
    const debt = DEBT_TYPES.includes(kind);
    // A figure typed as owed means something else for an account that holds money, and the other way round.
    if (held.amount !== undefined && kind && held.debt !== undefined && held.debt !== debt) delete held.amount;
    if (held.amount !== undefined && kind) held.debt = debt;
    const rows = ctx.read?.ok ? ctx.read.rows : [];
    const action = item => actionOf(item, state().choices[item.index]);
    const items = ctx.plan?.items ?? [];
    const wanted = items.filter(item => action(item) !== 'skip').map(item => item.row);
    const first = earliest(wanted.length ? wanted : rows);
    const called = held.name ?? accountName(ctx.data, state().institution, kind);
    const opened = held.date ?? first;
    show(type, kind);
    show(name, called);
    show(date, opened);
    const label = debt ? 'Amount owed' : 'Opening balance';
    amountLabel.textContent = first ? `${label} before ${first}` : label;

    const figure = ctx.read?.ok ? bankFigure({ statement: ctx.statement, rows, held: ctx.read.held, type: kind }) : null;
    const known = figure && figure.balanceCents !== null;
    const before = known && first ? openingFrom(figure, rows, first) : null;
    const asTyped = cents => plain((debt ? 0 - cents : cents) || 0);
    show(amount, held.amount ?? (figure?.settled && kind && before !== null ? asTyped(before) : ''));
    const words = [];
    if (known) {
      words.push(`The file’s balance: ${money(figure.balanceCents)} on ${figure.date ?? 'an unsaid date'}.`);
      if (!figure.settled) {
        words.push(`${figure.why} Enter the ${label.toLowerCase()} yourself.`);
        if (before !== null && !figure.unsigned) words.push(`If nothing is missing, it would be ${asTyped(before)}.`);
      } else if (before !== null) {
        words.push(`Less what the file lists from ${first}, that is ${balanceText(kind, before)} before it. Check it.`);
      }
    } else if (figure) {
      words.push(`${figure.why} Enter the ${label.toLowerCase()} your statement shows just before ${first || 'the first row'}; `
        + 'type 0 if there was none.');
    }
    from.replaceChildren(...words.map(text => el('p', { class: 'note' }, text)));

    const command = addAccountCommand({
      ...blankAccount(opened), name: called, type: kind, openingDate: opened, amount: amount.value,
    });
    const opening = parseCents(amount.value);
    const added = items.filter(item => action(item) === 'add').map(item => item.row);
    const notes = [];
    if (known && figure.date && opening.ok && kind) {
      const shows = balanceWith(debt ? 0 - opening.cents : opening.cents, added, figure.date);
      // With the file's sign unclear, only the size of its figure can be compared.
      const agreed = shows === figure.balanceCents || (figure.unsigned && shows === -figure.balanceCents);
      if (!agreed) {
        const theirs = figure.unsigned ? `${money(figure.balanceCents)}, owed or in credit`
          : balanceText(kind, figure.balanceCents);
        notes.push(el('p', { class: 'problem' }, `With these choices the account will show ${balanceText(kind, shows)} on ${
          figure.date}, and the file says ${theirs}: a difference of ${
          money(Math.abs(figure.unsigned
          ? Math.abs(shows) - figure.balanceCents : shows - figure.balanceCents))}.`));
      }
    }
    const left = rows.length - added.length + (ctx.read?.ok ? ctx.read.held.length : 0);
    const pending = added.filter(row => row.pending).length;
    if (ctx.plan && left) {
      notes.push(el('p', { class: 'note' }, `${left} ${left === 1 ? 'row of this file is' : 'rows of this file are'
      } not ticked or held back. The new balance does not include ${left === 1 ? 'it' : 'them'}.`));
    }
    if (pending) {
      notes.push(el('p', { class: 'note' }, `${pending} pending ${pending === 1 ? 'row is' : 'rows are'
      } ticked: the balance includes money the bank has not posted.`));
    }
    const early = added.filter(row => row.date < opened).length;
    if (early) {
      notes.push(el('p', { class: 'problem' }, `${early} ${early === 1 ? 'row is' : 'rows are'
      } dated before the opening date. They still count in the balance.`));
    }
    agrees.replaceChildren(...notes);

    let why = '';
    if (!kind) why = 'Choose the new account’s type.';
    else if (!state().institution.trim()) why = 'Enter the institution.';
    else if (!command.ok) why = command.message;
    else {
      const tried = addAccount(ctx.data, command.input, new Date());
      if (!tried.ok) why = tried.message;
    }
    return { account: command.ok ? { id: held.id, ...command.input } : null, why };
  }

  function draw(ctx) {
    const main = accountPart(ctx);
    const coin = bitcoinPart(ctx);
    return { ...coin, ...main, why: main.why || coin.why };
  }

  return { node, bitcoinNode, draw };
}
