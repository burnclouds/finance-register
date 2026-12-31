// Which uncategorised money out is a card payment: a transfer, so no category is offered for it. A guess from the
// bank's category or words, which the user can turn down. Interest, fees and purchases are lines on the card itself
// and are never taken. Pure.

import { effectiveMark, liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { neverTransfer } from './nottransfers.js';
import { manifest, normalizePayee } from './schema.js';
import { ends, merchantPayment, possiblePair, reward } from './setup.js';

const spec = manifest.collections.entries;
const words = text => normalizePayee(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const PAY = new Set(['payment', 'payments', 'paymt', 'pymt', 'pmt', 'pay', 'epay', 'epayment', 'epmt', 'autopay',
  'transfer', 'xfer']);
// A purchase made with a card, or another kind of bill.
const NOT_CARD = new Set(['debit', 'purchase', 'pos', 'mortgage', 'loan', 'insurance']);
// Words of a card's name that do not tell one card or bank from another.
const PLAIN = new Set(['card', 'credit', 'bank', 'visa', 'mastercard', 'account', 'rewards', 'cash', 'platinum', 'gold']);

function bankSays(category) {
  const said = words(category ?? '');
  return said.includes('card') && !said.includes('debit') && said.some(w => PAY.has(w));
}

function textSays(text, cards) {
  // "Apple Pay" and the like are ways of buying.
  const said = words(text).join(' ').replace(/\b(apple|google|samsung|amazon) (pay|payments?)\b/g, '$1').split(' ');
  if (said.some(w => NOT_CARD.has(w)) || !said.some(w => PAY.has(w))) return false;
  const joined = ` ${said.join(' ')} `;
  if (/ (credit (card|crd)|creditcard|crcard) /.test(joined)) return true;
  const cardWord = said.includes('card') || said.includes('crd');
  return cards.some(name => {
    const core = words(name).filter(w => w !== 'card' && w !== 'credit');
    const whole = core.join(' ');
    // "Visa" alone names no particular card.
    return (core.some(w => !PLAIN.has(w)) && whole.length >= 4 && joined.includes(` ${whole} `))
      || (cardWord && core.some(w => w.length >= 4 && !PLAIN.has(w) && said.includes(w)));
  });
}

export const cardAccounts = (data, live = liveIds(data, manifest)) => data.accounts
  .filter(a => live.get('accounts').has(a.id) && a.type === 'credit');

// A function: whether these entries, one payee's money out, are payments to a card.
export function looksLikeCardPayment(data) {
  const live = liveIds(data, manifest);
  const cards = cardAccounts(data, live);
  const onCard = new Set(cards.map(a => a.id));
  const names = cards.map(a => a.name);
  const never = neverTransfer(data, live);
  return records => records.length > 0
    && records.every(r => r.amountCents < 0 && !onCard.has(r.accountId) && !never(r))
    && records.some(r => !reward(r) && !merchantPayment(r) && (bankSays(r.bankCategory) || textSays(`${r.payee ?? ''} ${r.memo ?? ''}`, names)));
}

// Whether any card account has an entry.
export function cardImported(data) {
  const live = liveIds(data, manifest);
  const onCard = new Set(cardAccounts(data, live).map(a => a.id));
  return data.entries.some(r => live.get('entries').has(r.id) && [r.accountId, r.toAccountId].some(id => onCard.has(id)));
}

// The card entries these could be transfers with: {pairs: [{outId, inId}], unsure, refused, unmatched}. `unsure` could
// go with more than one, or another entry claims its one; `refused` was said not to be a transfer. `aside` is what
// Match transfers keeps: {refused: [JSON of [outId, inId]], dismissed: [ids]}.
export function cardMatches(data, ids, aside = {}) {
  const live = liveIds(data, manifest);
  const onCard = new Set(cardAccounts(data, live).map(a => a.id));
  const never = neverTransfer(data, live);
  const open = ends(data, live).filter(r => !never(r) && effectiveMark(r, spec, 'status') !== 'reconciled');
  const ins = open.filter(r => onCard.has(r.accountId) && r.amountCents > 0);
  const wanted = new Set(ids);
  // Every money out claims what it could go with, also another payee's.
  const all = open.filter(r => !onCard.has(r.accountId) && r.amountCents < 0)
    .sort((a, b) => compare(a.date, b.date) || compare(a.id, b.id));
  const said = new Set(aside.refused);
  const dismissed = new Set(aside.dismissed);
  const allowed = (out, into) => !said.has(JSON.stringify([out.id, into.id])) && !dismissed.has(out.id)
    && !dismissed.has(into.id);
  const could = new Map(all.map(out => [out.id, ins.filter(into => possiblePair(out, into))]));
  const found = new Map(all.map(out => [out.id, could.get(out.id).filter(into => allowed(out, into))]));
  const claims = new Map();
  for (const list of found.values()) for (const into of list) claims.set(into.id, (claims.get(into.id) ?? 0) + 1);
  const pairs = [];
  const unsure = [];
  const refused = [];
  const unmatched = [];
  for (const out of all.filter(r => wanted.has(r.id))) {
    const list = found.get(out.id);
    if (!list.length) (could.get(out.id).length ? refused : unmatched).push(out);
    else if (list.length === 1 && claims.get(list[0].id) === 1) pairs.push({ outId: out.id, inId: list[0].id });
    else unsure.push(out);
  }
  return { pairs, unsure, refused, unmatched };
}
