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
export function formatSats(sats) {
  if (!Number.isSafeInteger(sats)) return 'unknown';
  const [whole, decimals] = plainSats(Math.abs(sats)).split('.');
  return `${sats < 0 ? '-' : ''}${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${decimals ? `.${decimals}` : ''} BTC`;
}

// What `sats` are worth at `priceCents` a Bitcoin, to the nearest cent, halves away from zero. Null if either is not
// known or the value cannot be held exactly.
export function valueCents(sats, priceCents) {
  if (!Number.isSafeInteger(sats) || !Number.isSafeInteger(priceCents)) return null;
  const product = BigInt(sats) * BigInt(priceCents);
  const size = ((product < 0n ? -product : product) * 2n + SATS) / (SATS * 2n);
  return inRange(size) ? Number(product < 0n ? -size : size) : null;
}
