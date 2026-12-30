// Money as integer whole cents. Amounts are read and written as digits, never as fractions.

const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const inRange = big => big <= MAX && big >= -MAX;

// One signed amount: optional $, digits with or without thousands commas, up to two decimals.
const TERM = /\s*([+-])?\s*\$?(?:([1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|\.(\d{1,2}))\s*/y;

const invalid = reason => ({ ok: false, reason });

// Text such as "1,234.56" or "20-0.5+3" as {ok: true, cents}, or {ok: false, reason}. Nothing is rounded.
export function parseCents(text) {
  if (typeof text !== 'string' || !text.trim()) return invalid('Enter an amount.');
  if (/\.\d{3}/.test(text)) return invalid('An amount has at most two decimal places.');
  let total = 0n;
  TERM.lastIndex = 0;
  let first = true;
  do {
    const found = TERM.exec(text);
    if (!found || (!first && !found[1])) return invalid('This is not an amount.');
    const [, sign, whole = '0', decimals, bare] = found;
    const cents = BigInt(whole.replaceAll(',', '')) * 100n + BigInt((decimals ?? bare ?? '').padEnd(2, '0'));
    if (!inRange(cents)) return invalid('This amount is too large.');
    total += sign === '-' ? -cents : cents;
    first = false;
  } while (TERM.lastIndex < text.length);
  if (!inRange(total)) return invalid('This amount is too large.');
  return { ok: true, cents: Number(total) };
}

const needCents = value => {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Not a whole number of cents: ${String(value)}`);
};

// "$1,234.56" or "-$0.05".
export function formatCents(cents) {
  needCents(cents);
  const digits = String(Math.abs(cents)).padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${cents < 0 ? '-' : ''}$${whole}.${digits.slice(-2)}`;
}

// Twelve months of a yearly amount; all that does not divide goes in `remainderMonth` (1-12).
export function splitAnnualCents(annualCents, remainderMonth = 1) {
  needCents(annualCents);
  if (annualCents < 0) throw new RangeError('A yearly budget cannot be negative.');
  if (!Number.isInteger(remainderMonth) || remainderMonth < 1 || remainderMonth > 12) {
    throw new RangeError('The remainder month is 1 to 12.');
  }
  const total = BigInt(annualCents);
  return Array.from({ length: 12 }, (_, i) => Number(total / 12n + (i === remainderMonth - 1 ? total % 12n : 0n)));
}

// {ok, remainingCents, errors}. `remainingCents` is what the splits have still to account for, or null if unknown.
export function validateSplits(amountCents, splits) {
  const errors = [];
  if (!Number.isSafeInteger(amountCents)) errors.push('The amount must be whole cents.');
  if (!Array.isArray(splits)) return { ok: false, remainingCents: null, errors: [...errors, 'Splits must be a list.'] };
  let sum = 0n;
  let countable = true;
  for (const split of splits) {
    if (typeof split?.categoryId !== 'string' || !split.categoryId) errors.push('Each split needs a category.');
    if (split?.memo !== undefined && typeof split.memo !== 'string') errors.push('A split memo must be text.');
    if (Number.isSafeInteger(split?.amountCents)) sum += BigInt(split.amountCents);
    else {
      countable = false;
      errors.push('Each split amount must be whole cents.');
    }
  }
  let remainingCents = null;
  if (countable && Number.isSafeInteger(amountCents)) {
    const left = BigInt(amountCents) - sum;
    if (inRange(left)) remainingCents = Number(left);
    if (left !== 0n) errors.push('The splits do not add up to the amount.');
  }
  return { ok: errors.length === 0, remainingCents, errors };
}
