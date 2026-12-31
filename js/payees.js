// Which payees count as one despite reference and store numbers, for grouping and for matching. Pure.

import { normalizePayee } from './schema.js';

// Words that say how money moved and not who it went to.
const GENERIC = new Set(('ach app atm authorized bill card cash check checkcard crd credit dbt debit deposit draft '
  + 'electronic fee from id in mastercard mobile no number of on online pay payment paypal pmt pos purchase pymt '
  + 'received recurring ref sent sq the to transfer tst venmo visa web withdrawal xfer zelle').split(' '));
// Put in front of a shop's name by the bank or the card reader.
const LEADING = new Set('ach authorized card checkcard crd dbt debit on pos purchase recurring sq tst visa'.split(' '));

// A short first word with digits is a shop's name ("7-Eleven", "7-11", "76"); elsewhere digits are numbering.
function isNoise(word, first) {
  if (/^x{3,}$/.test(word)) return true;
  const digits = word.replace(/\D/g, '').length;
  if (!digits) return false;
  if (first && (word.length <= 3 || (word.length <= 4 && word.includes('-')))) return false;
  if (!/\p{L}/u.test(word)) return true;
  return digits >= 2 && !(first && word.length <= 4);
}

// The words of a payee that are not numbering, and whether they are enough to say who it was.
function wordsOf(payee) {
  const whole = normalizePayee(payee);
  const words = whole.split(/[\s*#,;:|/\\()_]+/u).map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);
  while (words.length > 1 && (LEADING.has(words[0]) || /^\d{4,}$|^\d\d[-.]\d\d$/.test(words[0]))) words.shift();
  const kept = words.filter((word, i) => !isNoise(word, i === 0));
  return { whole, kept, tells: kept.join('').length >= 2 && kept.some(word => !GENERIC.has(word)) };
}

// What entries are grouped by. The payee itself is never changed. Where too little would be left to say who it was,
// the whole payee is the key, so that unlike payees are not put together.
export function payeeGroupKey(payee) {
  const { whole, kept, tells } = wordsOf(payee);
  return tells ? kept.join(' ') : whole;
}

// Text too general to tell one payer from another: "ONLINE TRANSFER 12345".
export const tooGeneral = payee => !wordsOf(payee).tells;
