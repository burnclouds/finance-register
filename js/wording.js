// Words for people: amounts, refusals, and what a change would drop. No DOM.

import { formatCents } from './money.js';
import { DEBT_TYPES } from './register.js';
import { categoryLabels } from './view.js';

export const TYPE_NAMES = {
  checking: 'Checking', savings: 'Savings', hsa: 'HSA', fsa: 'FSA', credit: 'Credit card', cash: 'Cash', loan: 'Loan',
  wallet: 'Payment app or store balance', '401k': '401(k)', tsp: 'TSP', ira: 'IRA',
  investment: 'Investment or brokerage', bitcoin: 'Bitcoin',
};
// As default account names have them.
export const SHORT_TYPE_NAMES = { ...TYPE_NAMES, wallet: 'Payment app', investment: 'Investment' };

// Unknown is not zero.
export const money = cents => (Number.isSafeInteger(cents) ? formatCents(cents) : 'unknown');

export function balanceText(type, cents) {
  if (!DEBT_TYPES.includes(type) || !Number.isSafeInteger(cents)) return money(cents);
  return cents > 0 ? `In credit ${money(cents)}` : `Owed ${money(0 - cents || 0)}`;
}

export const FIELD_NAMES = {
  name: 'name', type: 'type', openingBalanceCents: 'opening balance', openingDate: 'opening date',
  balanceDate: 'date of the typed balance', openingSats: 'opening Bitcoin',
  openingCostUnknown: 'opening dollar cost not given', priceCents: 'price per Bitcoin', priceDate: 'date of the price',
  iraKind: 'kind of IRA', sats: 'quantity of Bitcoin', fromSats: 'quantity of Bitcoin sold',
  toSats: 'quantity of Bitcoin bought', flow: 'kind of balance record',
  csvReversed: 'bank’s CSV read with money in and out turned round',
  creditLimitCents: 'credit limit', targetCents: 'target', plannedSavingCents: 'planned saving', spendByDate: 'spend-by date',
  taxTreatment: 'traditional or Roth', aprBps: 'interest rate', apyBps: 'yield',
  termMonths: 'term', statementCloseDay: 'statement closing day', dueDay: 'due day', closedDate: 'closing date',
  date: 'date', amountCents: 'amount', chargeCents: 'charge', chargeCategoryId: 'charge category',
  accountId: 'account', fromAccountId: 'account', toAccountId: 'other account', payee: 'payee', memo: 'memo',
};
const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

// The reason a command or the store gave, as sentences.
export function refusal(result) {
  if (result.code !== 'invalid') return result.message;
  return result.message.replace(/^Not a valid record in \w+: /, '').split('; ').map(part => {
    const worded = part.replace(/^\w+/, word => FIELD_NAMES[word] ?? word);
    return `${capital(worded).replace(/\.$/, '')}.`;
  }).join(' ');
}

const SIDE = { from: ' in the "from" account', to: ' in the "to" account' };

function droppedLine({ field, value, why }, data) {
  const labels = categoryLabels(data);
  const account = id => data.accounts?.find(a => a.id === id)?.name ?? id;
  const side = /^(from|to)(?=[A-Z])/.exec(field)?.[1];
  const what = () => {
    if (field === 'payee') return `Payee "${value}"`;
    if (field === 'limitYear') return `Counts toward the year ${value}`;
    if (field === 'memo') return `Memo "${value}"`;
    if (field === 'splits') {
      return `Categories ${value.map(s => `${labels.get(s.categoryId) ?? s.categoryId} ${money(s.amountCents)}${
        s.memo ? ` (${s.memo})` : ''}`).join(', ')}`;
    }
    if (field === 'chargeCents') return `Transfer charge ${money(value)}`;
    if (field === 'chargeCategoryId') return `Charge category ${labels.get(value) ?? value}`;
    if (field === 'fromAccountId') return `From account ${account(value)}`;
    if (field === 'toAccountId') return `To account ${account(value)}`;
    if (/status$/i.test(field)) return `Mark${SIDE[side] ?? ''} ${value}`;
    if (/postedDate$/i.test(field)) return `Posted date${SIDE[side] ?? ''} ${value}`;
    return `${field} ${typeof value === 'object' ? JSON.stringify(value) : value}`;
  };
  return `${what()}: ${why}`;
}

export const droppedLines = (dropped, data) => dropped.map(one => droppedLine(one, data));

// The store's `markInvalidated` warnings.
export const markLines = warnings => warnings.filter(w => w.type === 'markInvalidated')
  .map(w => `A ${w.stored} mark no longer holds after this change; it now reads ${w.reads}.`);
