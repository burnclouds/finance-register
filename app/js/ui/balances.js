// What a retirement, investment or Bitcoin register shows above its rows, and the windows that record on it.

import { balanceThrough } from '../balance.js';
import { formatSats, readQuantity } from '../btc.js';
import { today } from '../draft.js';
import { badDate, plain } from '../forms.js';
import { BITCOIN_MOVES, addContribution, moveOf, saveBitcoin, setBitcoinPrice, updateValue } from '../investments.js';
import { parseCents } from '../money.js';
import * as commands from '../register.js';
import { MONEY_TYPES } from '../schema.js';
import { accountList, bitcoinFigures, investmentFigures } from '../view.js';
import { money } from '../wording.js';
import { amountInput, button, dialog, el, field, input, select } from './dom.js';
import { quantityParts } from './quantity.js';

const signed = cents => (!Number.isSafeInteger(cents) ? 'unknown' : `${cents > 0 ? '+' : ''}${money(cents)}`);
const fact = (name, ...value) => el('div', {}, el('dt', {}, name), el('dd', {}, value));
const dated = () => {
  const date = input('date', { type: 'date' });
  date.value = today();
  return date;
};

// Saves through the gateway, asking again where a reconciled record asks. True once written.
async function save(app, say, command, request, doing) {
  const result = await app.gateway.writeAsking(command, request, { doing, title: 'Reconciled entry', action: 'Change it' });
  if (result.ok) return true;
  if (result.code !== 'cancelled') say(app.gateway.refusal(result));
  if (result.code === 'balance-changed') await app.reload();
  return false;
}

export function investmentSummary(data, account, year) {
  const found = investmentFigures(data, account.id, year);
  const split = sums => [el('strong', {}, money(sums.contributedCents)), el('span', { class: 'note' },
    ` moved in less moved out ${money(sums.transferredCents)}, from your pay ${money(sums.employeeCents)}, `
    + `from the employer ${money(sums.matchCents)}`)];
  return [el('dl', { class: 'balance-facts' },
    fact('Value', money(found.valueCents)),
    fact('Started with', money(found.startCents)),
    fact(`Put in, ${year}`, split(found.year)),
    fact('Put in, in all', split(found.all)),
    fact(`Change in value, ${year}`, signed(found.year.changeCents)),
    fact('Change in value, in all', signed(found.all.changeCents))),
  el('p', { class: 'note' }, 'A record of balances, not tax or cost-basis tracking. None of this is income or spending, '
    + 'and it is not counted as emergency savings.')];
}

export function bitcoinSummary(data, account) {
  const found = bitcoinFigures(data, account.id);
  const { price } = found;
  return [el('dl', { class: 'balance-facts' },
    fact('Bitcoin held', formatSats(found.sats)),
    fact('Dollars put in (buys less sells)', money(found.costCents),
      el('span', { class: 'note' }, ` not a tax cost basis${found.costKnown ? ''
        : '; what the opening Bitcoin cost was not given'}`)),
    fact('Price per Bitcoin', price ? [money(price.cents), el('span', { class: 'note' },
      ` ${price.typed ? 'typed' : 'from a trade'}, ${price.date}`)] : 'none yet'),
    fact('Estimated value', found.valueCents === null ? 'unknown' : money(found.valueCents),
      el('span', { class: 'note' }, ' an estimate')),
    fact('Difference from dollars put in', signed(found.differenceCents))),
  el('p', { class: 'note' }, 'No price is looked up: it is the latest one typed or on an imported trade.')];
}

export function updateValueDialog(app, account) {
  const value = amountInput('value');
  const date = dated();
  const memo = input('memo');
  const shows = el('p', { class: 'note', role: 'status' });
  let delta;
  const say = () => {
    const was = badDate(date.value) ? null : balanceThrough(app.data(), account.id, date.value);
    const typed = parseCents(value.value);
    delta = was !== null && typed.ok ? typed.cents - was : undefined;
    shows.textContent = was === null ? '' : `The register shows ${money(was)} on ${date.value}.${
      delta === undefined ? '' : ` A value change of ${signed(delta)} will be recorded.`}`;
  };
  value.addEventListener('input', say);
  date.addEventListener('input', say);
  say();
  return dialog({
    title: `Update value: ${account.name}`, action: 'Update value',
    body: [field('Value the statement shows', value), field('Date of that value', date), shows, field('Memo (optional)', memo)],
    submit: async tell => {
      const wrong = badDate(date.value);
      const typed = parseCents(value.value);
      if (wrong || !typed.ok) {
        tell(wrong || typed.reason);
        return false;
      }
      const request = { accountId: account.id, valueCents: typed.cents, date: date.value, memo: memo.value, shownDeltaCents: delta };
      const done = await save(app, tell, updateValue, request, 'Recording the value…');
      if (!done) say();
      return done;
    },
  });
}

export function contributionDialog(app, account) {
  const amount = amountInput('amount');
  const date = dated();
  const source = select('source', [['employee', 'Mine, from pay'], ['match', 'Employer match or contribution']], 'employee');
  const memo = input('memo');
  const treatment = ['tsp', '401k'].includes(account.type) ? treatmentBox('') : null;
  return dialog({
    title: `Add contribution: ${account.name}`, action: 'Add contribution',
    body: [el('p', { class: 'note' }, 'For money that never passed through a bank account here. Money moved from one is '
      + 'a transfer: use New entry there.'),
    field('Amount', amount), field('Date', date), field('Whose', source),
    treatment && field('Traditional or Roth (your own money)', treatment), field('Memo (optional)', memo)],
    submit: async say => {
      const typed = parseCents(amount.value);
      const wrong = typed.ok ? badDate(date.value) : typed.reason;
      if (wrong) {
        say(wrong);
        return false;
      }
      const request = { accountId: account.id, cents: typed.cents, date: date.value, source: source.value, memo: memo.value,
        ...(treatment?.value && source.value === 'employee' && { taxTreatment: treatment.value }) };
      return save(app, say, addContribution, request, 'Recording the contribution…');
    },
  });
}

const treatmentBox = value => select('taxTreatment', [['', 'Not said'], ['traditional', 'Traditional'], ['roth', 'Roth']],
  value);

// A value change or contribution that is there: its amount, date and memo.
export function flowDialog(app, record) {
  const amount = amountInput('amount');
  amount.value = plain(record.amountCents);
  const date = input('date', { type: 'date' });
  date.value = record.date;
  const memo = input('memo');
  memo.value = record.memo ?? '';
  const type = app.data().accounts.find(a => a.id === record.accountId)?.type;
  const treatment = record.flow === 'employee' && (['tsp', '401k'].includes(type) || record.taxTreatment)
    ? treatmentBox(record.taxTreatment ?? '') : null;
  return dialog({
    title: `Edit ${record.payee || 'record'}`, action: 'Update',
    body: [field(record.flow === 'value' ? 'Change in value (a loss has a minus)' : 'Amount', amount), field('Date', date),
      treatment && field('Traditional or Roth', treatment), field('Memo (optional)', memo)],
    submit: async say => {
      const typed = parseCents(amount.value);
      const wrong = typed.ok ? badDate(date.value) : typed.reason;
      if (wrong) {
        say(wrong);
        return false;
      }
      const request = { ...(treatment && treatment.value !== (record.taxTreatment ?? '')
        && { taxTreatment: treatment.value }), id: record.id, amountCents: typed.cents, date: date.value, memo: memo.value };
      return save(app, say, commands.editEntry, request, 'Updating…');
    },
  });
}

// A new movement on a Bitcoin account, or `record` changed.
export function bitcoinDialog(app, account, record) {
  const held = record ? moveOf(record, account.id) : 'buy';
  const move = select('move', BITCOIN_MOVES, held);
  const date = dated();
  const quantity = amountInput('quantity');
  const stored = record ? Math.abs(record.type === 'transfer' ? record.toSats ?? record.fromSats : record.sats) : undefined;
  let untouched = Boolean(record);
  quantity.addEventListener('input', () => { untouched = false; });
  const parts = quantityParts(quantity, { name: 'quantityUnit', filled: () => untouched });
  const dollars = amountInput('dollars');
  const price = amountInput('price');
  const memo = input('memo');
  const others = accountList(app.data()).filter(a => MONEY_TYPES.includes(a.type) || a.id === record?.fromAccountId
    || a.id === record?.toAccountId).filter(a => a.id !== account.id);
  const otherId = record?.type === 'transfer' ? (held === 'buy' ? record.fromAccountId : record.toAccountId) : '';
  const other = select('otherAccountId', [['', 'Choose…'], ...others.map(a => [a.id, a.name])], otherId);
  if (record) {
    date.value = record.date;
    quantity.value = String(stored);
    if (record.type === 'transfer') dollars.value = plain(record.amountCents);
    if (record.priceCents) price.value = plain(record.priceCents);
    memo.value = record.memo ?? '';
  }
  const trade = el('div', { class: 'fields' }, field('Dollars paid or received', dollars),
    field('Account the dollars came from or went to', other));
  const show = () => { trade.hidden = !['buy', 'sell'].includes(move.value); };
  move.addEventListener('change', show);
  show();
  parts.draw('Quantity');
  return dialog({
    title: record ? 'Edit Bitcoin record' : `Record Bitcoin: ${account.name}`, action: record ? 'Update' : 'Record',
    body: [field('What happened', move), field('Date', date), parts.nodes, trade,
      field('Price per Bitcoin, in dollars (optional)', price), field('Memo (optional)', memo)],
    submit: async say => {
      const sats = readQuantity(quantity.value, parts.choice.value, stored);
      const cash = ['buy', 'sell'].includes(move.value) ? parseCents(dollars.value) : null;
      const rate = price.value.trim() ? parseCents(price.value) : null;
      const wrong = badDate(date.value) || (!sats.ok && sats.reason) || (cash && !cash.ok && cash.reason)
        || (rate && (!rate.ok || rate.cents <= 0) && 'Enter a price above zero, or leave it blank.');
      if (wrong) {
        say(wrong);
        return false;
      }
      return save(app, say, saveBitcoin, {
        id: record?.id, accountId: account.id, move: move.value, date: date.value, sats: sats.sats, memo: memo.value,
        ...(cash && { cents: cash.cents, otherAccountId: other.value }), ...(rate && { priceCents: rate.cents }),
      }, 'Recording…');
    },
  });
}

export function priceDialog(app, account) {
  const price = amountInput('price');
  const date = dated();
  return dialog({
    title: `Price per Bitcoin: ${account.name}`, action: 'Set price',
    body: [field('Price of one Bitcoin, in dollars', price), field('Date of that price', date),
      el('p', { class: 'note' }, 'Used for the estimated value until a later one is typed or imported.')],
    submit: async say => {
      const typed = parseCents(price.value);
      const wrong = typed.ok ? badDate(date.value) : typed.reason;
      if (wrong) {
        say(wrong);
        return false;
      }
      return save(app, say, setBitcoinPrice, { accountId: account.id, priceCents: typed.cents, priceDate: date.value },
        'Saving the price…');
    },
  });
}

export const actionButton = (label, open) => button(label, open, { class: 'button small' });
