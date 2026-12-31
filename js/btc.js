// Bitcoin as whole satoshis. Read and written as digits, never as fractions; products are taken in BigInt. No DOM.

export const SATS = 100_000_000n;
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const inRange = big => big <= MAX && big >= -MAX;
const invalid = reason => ({ ok: false, reason });

// "0.00123456", "1,000.5", "-.5", with or without "BTC": {ok: true, sats} or {ok: false, reason}. Nothing is rounded, so
// a ninth decimal place is refused unless it is a zero.
export function parseSats(text) {
  const found = /^\s*([+-])?\s*(?:₿\s*)?(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d*))?|\.(\d+))\s*(?:btc)?\s*$/i.exec(String(text ?? ''));
  if (!found) return invalid(String(text ?? '').trim() ? 'This is not an amount of Bitcoin.' : 'Enter an amount of Bitcoin.');
  const [, sign, whole = '0', after, bare] = found;
  const decimals = (after ?? bare ?? '').replace(/0+$/, '');
  if (decimals.length > 8) return invalid('Bitcoin has at most eight decimal places.');
  const sats = BigInt(whole.replaceAll(',', '')) * SATS + BigInt(decimals.padEnd(8, '0'));
  if (!inRange(sats)) return invalid('This amount is too large.');
  return { ok: true, sats: Number(sign === '-' ? -sats : sats) };
}

// The number alone, as a box holds it: "1.5", "0.00000001", "-2".
export function plainSats(sats) {
  if (!Number.isSafeInteger(sats)) throw new RangeError(`Not a whole number of satoshis: ${String(sats)}`);
  const digits = String(Math.abs(sats)).padStart(9, '0');
  const decimals = digits.slice(-8).replace(/0+$/, '');
  return `${sats < 0 ? '-' : ''}${digits.slice(0, -8)}${decimals ? `.${decimals}` : ''}`;
}

// "1,234.5 BTC", or "unknown".
export function formatBtc(sats) {
  if (!Number.isSafeInteger(sats)) return 'unknown';
  const [whole, decimals] = plainSats(Math.abs(sats)).split('.');
  return `${sats < 0 ? '-' : ''}${grouped(whole)}${decimals ? `.${decimals}` : ''} BTC`;
}

// Both units, so that neither can be taken for the other: "₿233,179 · 0.00233179 BTC". ₿ is satoshis, as in Cash App.
export function formatSats(sats) {
  if (!Number.isSafeInteger(sats)) return 'unknown';
  return `${sats < 0 ? '-' : ''}₿${grouped(Math.abs(sats))} · ${formatBtc(sats)}`;
}

const grouped = whole => String(whole).replace(/\B(?=(\d{3})+$)/g, ',');

export const UNITS = [['sats', 'Satoshis (₿ in Cash App)'], ['btc', 'BTC']];
// All the Bitcoin there can ever be. A limit on what is typed, not on what a file holds.
const CAP = 21_000_000n * SATS;

// What a box holds, in the unit chosen for it: {ok: true, sats} or {ok: false, reason}. `stored`, the figure the box
// was filled from (or `true` for one the app filled), is let through whatever its size.
export function readQuantity(text, unit = 'sats', stored) {
  const typed = String(text ?? '').trim();
  let found;
  if (unit === 'btc') {
    if (typed.includes('₿')) return invalid('₿ means satoshis here. Choose Satoshis, or remove the ₿.');
    found = parseSats(typed);
  } else {
    const whole = /^([+-])?\s*(?:₿\s*)?(\d{1,3}(?:,\d{3})+|\d+)$/.exec(typed);
    if (!whole) {
      if (!typed) return invalid('Enter a quantity of Bitcoin.');
      return invalid(/\.|btc/i.test(typed) ? 'Satoshis are whole numbers. For a decimal amount, choose BTC.'
        : 'This is not a whole number of satoshis.');
    }
    const size = BigInt(whole[2].replaceAll(',', ''));
    found = inRange(size) ? { ok: true, sats: Number(whole[1] === '-' ? -size : size) } : invalid('Too large.');
  }
  const huge = !found.ok && /too large/i.test(found.reason);
  if (huge || (found.ok && stored !== true && found.sats !== stored && (BigInt(found.sats) > CAP || BigInt(found.sats) < -CAP))) {
    return invalid('That is more than 21,000,000 BTC, all the Bitcoin there can ever be. Check the unit.');
  }
  return found;
}

// The number alone, as a box in that unit holds it.
export const quantityText = (sats, unit = 'sats') => (unit === 'btc' ? plainSats(sats) : String(sats));

// The line under a box: what is typed, said in the other unit.
export function otherUnit(text, unit = 'sats', stored) {
  if (!String(text ?? '').trim()) return '';
  const found = readQuantity(text, unit, stored);
  if (!found.ok) return found.reason;
  return unit === 'btc' ? `= ${found.sats < 0 ? '-' : ''}₿${grouped(Math.abs(found.sats))} satoshis`
    : `= ${formatBtc(found.sats)}`;
}

// What `sats` are worth at `priceCents` a Bitcoin, to the nearest cent, halves away from zero. Null if either is not
// known or the value cannot be held exactly.
export function valueCents(sats, priceCents) {
  if (!Number.isSafeInteger(sats) || !Number.isSafeInteger(priceCents)) return null;
  const product = BigInt(sats) * BigInt(priceCents);
  const size = ((product < 0n ? -product : product) * 2n + SATS) / (SATS * 2n);
  return inRange(size) ? Number(product < 0n ? -size : size) : null;
}
