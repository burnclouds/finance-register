// Which way round a card's CSV has money in and money out. Some banks write purchases as positive and payments to the
// card as negative; the entries here are the other way. Pure.
//
// The direction belongs to the account (`csvReversed`), not to the remembered columns: a bank's checking and card files
// can have the same header.

import { mapRows } from './bankfile.js';
import { accountsWithRows } from './importing.js';
import { normalizePayee } from './schema.js';

const wordsOf = text => normalizePayee(text ?? '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
const SAID = /^(credit )?card payments?$|^payments?$|^payments? (and|to) (credits?|(credit )?cards?)$|^credit card$|^transfers?$/;
const TEXT = /\bpayments? (thank you|received)\b|\b(auto|automatic|online|mobile|electronic|web|internet) ?(pay )?(payment|pymt|pmt)\b|\bautopay\b|\b(credit )?card (payment|pymt|pmt)\b/;
const BUYING = /\b(purchase|pos|debit|refund|insurance|loan|mortgage)\b/;

// Whether the bank says this row is a payment to the card. Its category speaks first.
export function isCardPayment({ bankCategory, payee, memo }) {
  if (/\b(rewards?|cash back|cashback)\b/.test(wordsOf([payee, memo, bankCategory].join(' ')))) return false;
  const category = wordsOf(bankCategory);
  if (category) return SAID.test(category);
  const text = wordsOf(`${payee ?? ''} ${memo ?? ''}`);
  return TEXT.test(text) && !BUYING.test(text);
}

const MIN_ROWS = 3;

// 'reversed', 'standard', or null where the rows do not show it: rows of a card, {cents, payee, memo?, bankCategory?}, as
// the file has them. Payments show it best; the rest are mostly purchases. Where the two disagree nothing is said.
export function cardLook(rows) {
  const vote = (list, least, wanted) => {
    const [plus, minus] = [1, -1].map(sign => list.filter(row => Math.sign(row.cents) === sign).length);
    if (plus + minus < least) return null;
    // Refunds and returned payments go the other way.
    return plus >= wanted * (plus + minus) ? 1 : minus >= wanted * (plus + minus) ? -1 : 0;
  };
  const payments = rows.filter(isCardPayment);
  const paid = vote(payments, 1, 0.75);
  const spent = vote(rows.filter(row => !payments.includes(row)), MIN_ROWS, 0.7);
  if (paid === 0 || spent === 0 || (paid && spent && paid === spent)) return null;
  const purchases = spent ?? (paid && 0 - paid);
  return purchases ? (purchases > 0 ? 'reversed' : 'standard') : null;
}

export const turnedRows = rows => rows.map(row => ({ ...row, cents: 0 - row.cents || 0 }));

// The rows of a CSV with one amount column, as the file has them and turned round: {plain, turned}, or null.
export function bothWays(table, profile) {
  if (!table || !profile?.amountCol) return null;
  for (const invertSign of [false, true]) {
    const read = mapRows(table, { ...profile, invertSign });
    if (read.ok) return { plain: invertSign ? turnedRows(read.rows) : read.rows, turned: invertSign ? read.rows : turnedRows(read.rows) };
  }
  return null;
}

// Which way to read the file for an account of type `type`, there already (`account`) or not:
// {applies, invert, look, held, count}. `held`: the account has `count` of these rows, read this way ('plain' or
// 'turned'). `remembered` is what the columns were kept with. Only a card is judged by its rows.
export function csvDirection(data, { account, type, both, remembered = false }) {
  if (!both || !['credit', 'loan'].includes(type)) return { applies: false, invert: remembered };
  const look = type === 'credit' ? cardLook(both.plain) : null;
  const [plain, turned] = account ? [both.plain, both.turned].map(rows => accountsWithRows(data, rows).get(account.id) ?? 0) : [0, 0];
  const held = plain > turned ? 'plain' : turned > plain ? 'turned' : null;
  const invert = held ? held === 'turned' : look ? look === 'reversed' : account?.csvReversed ?? remembered;
  return { applies: true, invert, look, held, count: Math.max(plain, turned) };
}
