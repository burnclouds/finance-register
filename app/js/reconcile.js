// Reconciling an account, as with a chequebook: the bank's balance against the opening balance, the reconciled entries
// and the ticked ones. No DOM, and nothing here writes.
//
// Each Done also leaves a statement line (a `statementCheckpoints` record): the statement's date, when it was
// reconciled, and in `entryIds` what that Done marked, for its Undo. It is a dated note and takes no part in any sum.
// The record holds `endingBalanceCents` because the format requires it; it is never shown or checked.

import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { manifest } from './schema.js';
import { registerView } from './view.js';

const exact = sum => (Number.isSafeInteger(Number(sum)) ? Number(sum) : null);

const effectiveDate = row => row.postedDate || row.date;
const inOrder = (a, b) => compare(effectiveDate(a), effectiveDate(b)) || compare(a.createdMs, b.createdMs)
  || compare(a.id, b.id);

// The account's live statement lines, oldest date first.
export function statementsOf(data, accountId) {
  const live = liveIds(data, manifest).get('statementCheckpoints');
  return (data.statementCheckpoints ?? []).filter(one => one.accountId === accountId && live.has(one.id))
    .sort((a, b) => compare(a.statementDate, b.statementDate) || compare(a.reconciledAt, b.reconciledAt)
      || compare(a.id, b.id));
}

// A Bitcoin account is reconciled in Bitcoin: `unit` is 'sats', and the figures and each row's `amountCents` are satoshis,
// with the trade's dollars in `dollarCents`.
// The account against the bank's balance, or null if the account is not there. `endingCents` null is "not typed yet".
// `rows` are all that are not reconciled. `countedCents` is the opening balance with the reconciled and the ticked.
export function reconcileView(data, accountId, endingCents = null) {
  const found = registerView(data, accountId);
  if (!found) return null;
  const coin = found.account.type === 'bitcoin';
  const view = coin ? {
    ...found, rows: found.rows.map(row => ({ ...row, amountCents: row.sats, dollarCents: row.amountCents })),
  } : found;
  // A budget transfer is on no statement.
  const rows = view.rows.filter(row => row.status !== 'reconciled' && !row.budgetTransfer).sort(inOrder);
  const ticked = rows.filter(row => row.status === 'cleared');
  const reconciled = view.rows.filter(row => row.status === 'reconciled');
  let sum = BigInt(coin ? view.account.openingSats ?? 0 : view.account.openingBalanceCents);
  for (const row of [...reconciled, ...ticked]) sum += BigInt(row.amountCents);
  const countedCents = exact(sum);
  return {
    account: view.account,
    unit: coin ? 'sats' : 'cents',
    rows,
    ticked,
    reconciled,
    countedCents,
    differenceCents: endingCents === null || countedCents === null ? null : exact(BigInt(endingCents) - BigInt(countedCents)),
  };
}

// What Done or an adjustment answers to: the ticked rows as shown.
export const tickedShown = view => view.ticked.map(row => [row.id, row.amountCents]).sort((a, b) => compare(a[0], b[0]));
