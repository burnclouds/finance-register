// A record in a few words, and the warnings over the whole data.

import { isBudgetTransfer } from '../budgettransfer.js';
import { formatSats } from '../btc.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { el } from './dom.js';

export function describeRecord(data, id) {
  const record = data.entries.find(r => r.id === id);
  if (!record) return id;
  const account = accountId => data.accounts.find(a => a.id === accountId)?.name ?? 'a missing account';
  const what = record.type === 'transfer'
    ? `transfer ${account(record.fromAccountId)} to ${account(record.toAccountId)}`
    : `${record.payee || (isBudgetTransfer(record) ? 'Budget transfer' : '(no payee)')} in ${account(record.accountId)}`;
  return `${record.date} ${what} ${money(record.amountCents)}`;
}

export const warningBox = lines => el('div', { class: 'warnings', hidden: !lines.length }, lines.map(line => el('p', {}, line)));

// Lines for `view.warnings`; with `accountId`, only what concerns that account.
export function warningLines(data, found, accountId) {
  const name = id => data.accounts.find(a => a.id === id)?.name ?? id;
  const mine = id => {
    const record = data.entries.find(r => r.id === id);
    return !accountId || [record?.accountId, record?.fromAccountId, record?.toAccountId].includes(accountId);
  };
  const lines = [];
  for (const one of found.duplicateNames) {
    const accounts = one.collection === 'accounts';
    if (accountId && !(accounts && one.ids.includes(accountId))) continue;
    const label = accounts ? one.name : categoryLabels(data).get(one.ids[0]);
    lines.push(`${one.ids.length} ${accounts ? 'accounts' : 'categories'} are called "${label}". They cannot be told apart by name.`);
  }
  for (const one of found.closedWithBalance) {
    if (accountId && one.accountId !== accountId) continue;
    lines.push(`${name(one.accountId)} is closed but has a balance of ${
      one.sats === undefined ? money(one.balanceCents) : formatSats(one.sats)}.`);
  }
  const before = found.beforeOpening.filter(one => !accountId || one.accountId === accountId);
  if (before.length) {
    lines.push(`${before.length === 1 ? 'One entry is' : `${before.length} entries are`} dated before the account's opening date${
      accountId ? '' : ` (${[...new Set(before.map(one => name(one.accountId)))].join(', ')})`}. They still count in the balance.`);
  }
  for (const { oldId, newId } of found.doubleCounted) {
    if (!mine(oldId) && !mine(newId)) continue;
    lines.push(`The same money may be counted twice: ${describeRecord(data, oldId)}; and ${describeRecord(data, newId)}.`);
  }
  for (const one of found.duplicateBankIds) {
    if (!one.ids.some(mine)) continue;
    lines.push(`One bank transaction is on more than one record: ${one.ids.map(id => describeRecord(data, id)).join('; ')}.`);
  }
  const missing = found.missingReferences.filter(one => !accountId || (one.collection === 'entries' && mine(one.id)));
  if (missing.length) {
    lines.push(`${missing.length === 1 ? 'One record points' : `${missing.length} records point`} at an account or category that is not there.`);
  }
  return lines;
}
