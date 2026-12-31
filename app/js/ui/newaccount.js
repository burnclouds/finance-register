// The fields of an account made while importing, and the offer to hold Bitcoin in a second one. What is typed is kept in
// the import's state (`account` and `bitcoin`): a property there is something the user typed; without it the box follows
// the file.

import { actionOf } from '../importpreview.js';
import {
  accountName, balanceWith, bankFigure, bitcoinAccount, newBitcoinName, openingFrom, typeFromFile,
} from '../importaccount.js';
import { fromCurrent } from '../balance.js';
import { isPaymentApp } from '../bankfile.js';
import { formatSats, readQuantity } from '../btc.js';
import { today } from '../draft.js';
import { MONEY_TYPES, isDate } from '../schema.js';
import { BALANCE_KINDS, addAccountCommand, balanceLabels, blankAccount, plain } from '../forms.js';
import { parseCents } from '../money.js';
import { DEBT_TYPES, addAccount } from '../register.js';
import { TYPE_NAMES, balanceText, money } from '../wording.js';
import { amountInput, el, field, input, select } from './dom.js';
import { nameBox } from './namebox.js';
import { quantityParts } from './quantity.js';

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
  // A bank file's money is never in a Bitcoin, retirement or investment account.
  const type = select('newType', [['', 'Choose…'], ...MONEY_TYPES.map(one => [one, TYPE_NAMES[one]])], '');
  const amount = amountInput('newAmount');
  const date = input('newDate', { type: 'date' });
  for (const [control, key] of [[type, 'type'], [amount, 'amount'], [date, 'date']]) typed(control, 'account', key);
  let standard = '';
  const named = nameBox(name, { held: () => state().account, fallback: () => standard, changed: () => changed(false) });
  // What the boxes hold means something else under the other kind, so they are filled again.
  const kindBox = (boxName, part) => {
    const control = select(boxName, BALANCE_KINDS, 'opening');
    control.addEventListener('change', () => {
      const held = state()[part];
      held.balanceKind = control.value;
      delete held.amount;
      delete held.sats;
      delete held.date;
      changed(false);
    });
    return control;
  };
  const balanceKind = kindBox('newBalanceKind', 'account');
  const dateLabel = el('span', {});
  const amountLabel = el('span', {});
  const from = el('div', { class: 'new-from' });
  const agrees = el('div', { class: 'new-agrees', role: 'status' });
  // What was typed in the Add account window and has no box here.
  const notCarried = el('p', { class: 'note' });
  const node = el('fieldset', { class: 'new-account fields', hidden: true }, el('legend', {}, 'New account'), notCarried,
    field('Type', type), field('Name', name), field('Balance typed is', balanceKind),
    el('label', { class: 'field' }, amountLabel, amount),
    el('label', { class: 'field' }, dateLabel, date), from, agrees);

  const transfers = el('input', { type: 'checkbox', name: 'bitcoinTransfers' });
  transfers.addEventListener('change', () => {
    state().bitcoin.off = !transfers.checked;
    changed(true);
  });
  const transfersWords = el('span', {});
  const coins = amountInput('bitcoinQuantity');
  typed(coins, 'bitcoin', 'sats');
  const parts = quantityParts(coins, {
    name: 'bitcoinUnit',
    changed: unit => {
      state().bitcoin.unit = unit;
      changed(false);
    },
  });
  const cost = amountInput('bitcoinAmount');
  typed(cost, 'bitcoin', 'amount');
  const costLabel = el('span', {});
  const costField = el('label', { class: 'field' }, costLabel, cost);
  const coinKind = kindBox('bitcoinBalanceKind', 'bitcoin');
  const coinKindField = field('Balance typed is', coinKind);
  const coinDate = input('bitcoinDate', { type: 'date' });
  typed(coinDate, 'bitcoin', 'date');
  const coinDateField = field('Balance date', coinDate);
  const coinStarting = el('p', { class: 'note' });
  const bitcoinNode = el('fieldset', { class: 'new-bitcoin', hidden: true }, el('legend', {}, 'Bitcoin'),
    el('label', { class: 'check' }, transfers, transfersWords), coinKindField, parts.nodes, costField, coinDateField,
    coinStarting);

  // A row that moves the Bitcoin account's balance alone: none of this file's account's money.
  const offBalance = row => row.coinOnly || (row.bitcoin && row.elsewhere && !state().bitcoin.off);

  // The command's input for the accounts, and the first thing still wanted: {account?, bitcoin?, transferTo?, why,
  // control?}. `control` is the box `why` is about.
  function bitcoinPart(ctx) {
    const rows = (ctx.plan?.items ?? []).filter(item => item.row.bitcoin);
    const held = state().bitcoin;
    const institution = state().institution.trim();
    bitcoinNode.hidden = !rows.length || !institution;
    if (bitcoinNode.hidden) return { why: '' };
    const existing = bitcoinAccount(ctx.data, institution, state().accountId);
    const other = existing ? ctx.data.accounts.find(a => a.id === existing).name : newBitcoinName(ctx.data, institution);
    transfers.checked = !held.off;
    transfersWords.textContent = `Record Bitcoin, by quantity, on ${existing ? '' : 'a new Bitcoin account, '}“${other}”. `
      + 'Buys and sells paid from this balance are transfers with it. None of it is spending or income.';
    const adding = rows.filter(item => actionOf(item, state().choices[item.index]) === 'add').map(item => item.row);
    costField.hidden = held.off || Boolean(existing) || !adding.length;
    // A quantity kept with no unit was typed when the box was in BTC.
    held.unit ??= held.sats ? 'btc' : 'sats';
    parts.choice.value = held.unit;
    parts.draw('Bitcoin held', { hidden: costField.hidden });
    const current = held.balanceKind === 'current';
    coinKindField.hidden = costField.hidden;
    coinDateField.hidden = coinStarting.hidden = costField.hidden || !current;
    if (held.off || !adding.length) return { why: '' };
    if (existing) return { transferTo: existing, name: other, why: '' };
    const first = earliest(adding);
    const on = held.date ?? today();
        costLabel.textContent = 'What that Bitcoin cost, in dollars (optional)';
    show(coinKind, current ? 'current' : 'opening');
    show(coinDate, on);
    show(coins, held.sats ?? '');
    parts.draw(current ? 'Bitcoin held on the date below' : `Bitcoin held before ${first}`);
    show(cost, held.amount ?? '');
    const quantity = readQuantity(held.sats ?? '', held.unit);
    const paid = (held.amount ?? '').trim() ? parseCents(held.amount) : null;
    held.id ??= crypto.randomUUID();
    const worked = current && quantity.ok && isDate(on)
      ? fromCurrent(quantity.sats, on, adding.map(row => ({ date: row.date, cents: row.sats }))) : null;
    coinStarting.textContent = worked ? `Starting quantity worked out: ${formatSats(worked.openingBalanceCents)} on ${
      worked.openingDate}.` : '';
    let why = '';
    let control = coins;
    if (!quantity.ok || quantity.sats < 0) why = !quantity.ok && held.sats?.trim() ? quantity.reason : 'Enter the Bitcoin already held; 0 if none.';
    else if (paid && (!paid.ok || paid.cents < 0)) {
      why = 'Enter what the Bitcoin cost in dollars, or leave it blank.';
      control = cost;
    } else if (current && !isDate(on)) {
      why = 'Enter the date of the Bitcoin balance.';
      control = coinDate;
    }
    const unknown = !paid && !(quantity.ok && quantity.sats === 0);
    return {
      name: other,
      // The quantity held before the rows, or null while it is not known.
      openingSats: why && control === coins ? null
        : current ? worked?.openingBalanceCents ?? null : quantity.ok && quantity.sats >= 0 ? quantity.sats : null,
      bitcoin: {
        id: held.id, name: other, type: 'bitcoin', openingSats: quantity.ok ? quantity.sats : 0,
        openingBalanceCents: paid?.ok ? paid.cents : 0, openingCostUnknown: unknown,
        ...(current ? { balanceDate: on } : { openingDate: first }),
      },
      why,
      ...(why && { control }),
    };
  }

  function accountPart(ctx) {
    node.hidden = state().accountId !== 'new';
    if (node.hidden) return { why: '' };
    const held = state().account;
    held.id ??= crypto.randomUUID();
    notCarried.hidden = !held.left;
    notCarried.textContent = held.left ? `Not carried over: ${held.left}. ${held.byHand
      ? `A bank file cannot make this type (${held.byHand}). To add one, use Add account and enter it by hand.`
      : 'Add with Edit account after the import.'}` : '';
    // A payment app's export is known by its header; that is a suggestion, and the box can be changed.
    const kind = held.type ?? (typeFromFile(ctx.statement?.accountType)
      || (ctx.header && isPaymentApp(ctx.header) ? 'wallet' : ''));
    const current = held.balanceKind === 'current';
    const debt = DEBT_TYPES.includes(kind);
    // A figure typed as owed means something else for an account that holds money, and the other way round.
    if (held.amount !== undefined && kind && held.debt !== undefined && held.debt !== debt) delete held.amount;
    // With the figure gone, so is what it was typed as: else the next one typed would be taken off too.
    if (held.amount === undefined) delete held.debt;
    if (held.amount !== undefined && kind) held.debt = debt;
    const rows = ctx.read?.ok ? ctx.read.rows : [];
    const action = item => actionOf(item, state().choices[item.index]);
    // Only what moves this account's money.
    const items = (ctx.plan?.items ?? []).filter(item => !offBalance(item.row));
    const wanted = items.filter(item => action(item) !== 'skip').map(item => item.row);
    const first = earliest(wanted.length ? wanted : rows);
    standard = accountName(ctx.data, state().institution, kind);
    const figure = ctx.read?.ok ? bankFigure({ statement: ctx.statement, rows, held: ctx.read.held, type: kind }) : null;
    const known = figure && figure.balanceCents !== null;
    // Opening: the day of the first row. Current: the day the file's balance is of, else today.
    const dated = held.date ?? (current ? (figure?.settled && figure.date) || today() : first);
    const labels = balanceLabels({ type: kind, balanceKind: current ? 'current' : 'opening' });
    show(balanceKind, current ? 'current' : 'opening');
    show(type, kind);
    const called = named.draw();
    show(date, dated);
    dateLabel.textContent = current ? 'Balance date' : labels.date;
    amountLabel.textContent = current || !first ? labels.amount : `${labels.amount} before ${first}`;

    const asTyped = cents => plain((debt ? 0 - cents : cents) || 0);
    const before = known && first ? openingFrom(figure, rows, first) : null;
    // The file's figure is filled in only where the file settles it, and for a current balance only on its own day.
    const offered = !figure?.settled || !kind ? ''
      : current ? (dated === figure.date ? asTyped(figure.balanceCents) : '') : before !== null ? asTyped(before) : '';
    show(amount, held.amount ?? offered);
    const typedCents = parseCents(amount.value);
    const signed = typedCents.ok ? (debt ? 0 - typedCents.cents : typedCents.cents) || 0 : null;
    const added = items.filter(item => action(item) === 'add').map(item => item.row);
    const worked = current && signed !== null && isDate(dated) ? fromCurrent(signed, dated, added) : null;
    const openedOn = current ? worked?.openingDate ?? dated : dated;
    const openingCents = current ? worked?.openingBalanceCents ?? null : signed;
    const words = [];
    if (known) {
      words.push(`The file’s balance: ${money(figure.balanceCents)} on ${figure.date ?? 'an unsaid date'}.`);
      if (!figure.settled) {
        words.push(`${figure.why} Enter the ${labels.amount.toLowerCase()} yourself.`);
        if (!current && before !== null && !figure.unsigned) words.push(`If nothing is missing, it would be ${asTyped(before)}.`);
      } else if (!current && before !== null) {
        words.push(`Less what the file lists from ${first}, that is ${balanceText(kind, before)} before it. Check it.`);
      }
    } else if (figure && !current) {
      words.push(`${figure.why} Enter the ${labels.amount.toLowerCase()} your statement shows just before ${first || 'the first row'}; `
        + 'type 0 if there was none.');
    }
    if (worked) {
      const later = added.filter(row => row.date > dated).length;
      words.push(`Starting balance worked out: ${balanceText(kind, worked.openingBalanceCents)} on ${worked.openingDate}.${
        later ? ` ${later} ${later === 1 ? 'row is' : 'rows are'} dated after ${dated} and not in the figure.` : ''}`);
    }
    from.replaceChildren(...words.map(text => el('p', { class: 'note' }, text)));

    const command = addAccountCommand({
      ...blankAccount(dated), name: called, type: kind, balanceKind: current ? 'current' : 'opening', openingDate: dated,
      amount: amount.value,
    });
    const notes = [];
    if (known && figure.date && openingCents !== null && kind) {
      const shows = balanceWith(openingCents, added, figure.date);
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
    const early = added.filter(row => row.date < openedOn).length;
    if (early) {
      notes.push(el('p', { class: 'problem' }, `${early} ${early === 1 ? 'row is' : 'rows are'
      } dated before the opening date. They still count in the balance.`));
    }
    agrees.replaceChildren(...notes);

    let why = '';
    let control = amount;
    if (!kind) [why, control] = ['Choose the new account’s type.', type];
    else if (!state().institution.trim()) [why, control] = ['Enter the institution.', null];
    else if (!command.ok) [why, control] = [command.message, { name, openingDate: date }[command.field] ?? amount];
    else {
      const tried = addAccount(ctx.data, command.input, new Date());
      if (!tried.ok) [why, control] = [tried.message, name];
    }
    return {
      account: command.ok ? { id: held.id, ...command.input } : null, why, ...(why && control && { control }),
      // For the balance after each row: null while the starting figure is not known.
      kind, openingCents: kind ? openingCents : null,
    };
  }

  const bitcoinSlot = el('div', { class: 'bitcoin-slot' });
  const inside = el('div');
  node.append(inside);

  function draw(ctx) {
    const main = accountPart(ctx);
    const slot = node.hidden ? bitcoinSlot : inside;
    if (!slot.contains(bitcoinNode)) slot.append(bitcoinNode);
    const coin = bitcoinPart(ctx);
    return { ...coin, ...main, why: main.why || coin.why, control: main.why ? main.control : coin.control };
  }

  return { node, bitcoinSlot, draw };
}
