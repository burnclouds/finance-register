// Working out what is being typed in the quick-add row and the split rows. No data is read or written.

import { formatCents, parseCents, validateSplits } from './money.js';

const no = reason => ({ ok: false, reason });
const blank = text => text === undefined || text === null || String(text).trim() === '';

// The signed amount from the outflow and inflow boxes: {ok: true, cents} or {ok: false, reason}. One box only, and a
// box cannot come to less than zero: the direction is never turned round for the user.
export function amountFromInputs(outflow, inflow) {
  if (!blank(outflow) && !blank(inflow)) return no('Fill in outflow or inflow, not both.');
  if (blank(outflow) && blank(inflow)) return no('Enter an amount.');
  const out = !blank(outflow);
  const parsed = parseCents(out ? outflow : inflow);
  if (!parsed.ok) return parsed;
  if (parsed.cents < 0) return no(`This comes to less than zero. Use the ${out ? 'inflow' : 'outflow'} box.`);
  return { ok: true, cents: out ? 0 - parsed.cents : parsed.cents };
}

// The two boxes for an amount already held.
export const inputsFromCents = cents => ({
  outflow: cents < 0 ? formatCents(0 - cents) : '',
  inflow: cents < 0 ? '' : formatCents(cents),
});

// A split box. A split is typed in the entry's direction: in an outflow, "5" is money out and "-5" comes back.
export function splitAmountFromInput(text, entryCents) {
  const parsed = parseCents(text);
  if (!parsed.ok) return parsed;
  return { ok: true, cents: entryCents < 0 ? 0 - parsed.cents : parsed.cents };
}

// {ok, remainingCents, errors}. A split with no amount yet (null) counts as nothing towards the remainder.
export function splitState(amountCents, splits) {
  const counted = splits.map(s => ({ ...s, amountCents: s.amountCents ?? 0 }));
  const { remainingCents, errors } = validateSplits(amountCents, counted);
  const unfilled = splits.some(s => s.amountCents === null || s.amountCents === undefined);
  const all = unfilled ? [...errors, 'A split has no amount.'] : errors;
  return { ok: all.length === 0, remainingCents, errors: all };
}

// New splits with what remains added to one of them: by default the first with no amount, else the last.
export function assignRemainder(amountCents, splits, index) {
  const empty = splits.findIndex(s => s.amountCents === null || s.amountCents === undefined);
  const at = index ?? (empty >= 0 ? empty : splits.length - 1);
  const { remainingCents } = splitState(amountCents, splits);
  if (remainingCents === null || !splits[at]) return splits;
  return splits.map((s, i) => (i === at ? { ...s, amountCents: (s.amountCents ?? 0) + remainingCents } : s));
}

// A transfer as typed in one account's register: money out goes to the other account, money in comes from it.
// `amountCents` is what moves in this account, so money received with a charge was sent as that plus the charge.
export function transferFromSigned({ accountId, otherAccountId, amountCents, chargeCents = 0 }) {
  if (!amountCents) return no('A transfer needs an amount above zero.');
  return amountCents < 0
    ? { ok: true, fromAccountId: accountId, toAccountId: otherAccountId, amountCents: 0 - amountCents, chargeCents }
    : { ok: true, fromAccountId: otherAccountId, toAccountId: accountId, amountCents: amountCents + chargeCents, chargeCents };
}

const pad = (n, width = 2) => String(n).padStart(width, '0');

// Today on this device's clock, as YYYY-MM-DD.
export const today = (now = new Date()) => `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

// A date moved by whole days. Text that is not a date comes back as it was.
export function stepDate(date, days) {
  const found = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date);
  if (!found) return date;
  const [year, month, day] = found.slice(1).map(Number);
  const moved = new Date(Date.UTC(2000, 0, 1));
  moved.setUTCFullYear(year, month - 1, day + days);
  return moved.toISOString().slice(0, 10);
}
