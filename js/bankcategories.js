import { liveIds, deleteRecord, editRecord } from '../kit/merge.js';
import { canonical } from '../kit/records.js';
import { balanceOnly, manifest } from './schema.js';
import { bankDefaults, choosable } from './learned.js';
import { merchantPayment, reward } from './setup.js';
import { looksLikeCardPayment } from './cardpayments.js';
import { applyChoices, reconciled } from './setup.js';
import { neverTransfer } from './nottransfers.js';
import { addCategory } from './register.js';

export const labelOf = text => (text ?? '').trim().replace(/\s+/gu, ' ').toLowerCase();
export const ruleKey = (label, account) => JSON.stringify(account ? [label, account] : [label]);
const deviceKey = id => 'bank-categories:' + id;
export async function readBank(store, id) {
  const held = await store?.getDevice(deviceKey(id)) ?? {};
  if (typeof held !== 'object' || Array.isArray(held)) throw new Error('Invalid bank choices');
  for (const [key, value] of Object.entries(held)) {
    const parts = JSON.parse(key);
    if (!Array.isArray(parts) || ![1, 2].includes(parts.length) || !parts.every(p => typeof p === 'string')
      || typeof value !== 'string') throw new Error('Invalid bank choice');
  }
  return held;
}

export async function saveBank(store, fileId, before, rules) {
  let conflict = false;
  try {
    const result = await store.updateDevice(deviceKey(fileId), held => {
      const next = { ...held };
      for (const key of new Set([...Object.keys(before), ...Object.keys(rules)])) {
        if (before[key] === rules[key]) continue;
        if (next[key] !== before[key] && next[key] !== rules[key]) {
          conflict = true;
          return held ?? undefined;
        }
        if (rules[key] === undefined) delete next[key];
        else next[key] = rules[key];
      }
      return next;
    }, { fileId });
    return result.ok && !conflict;
  } catch {
    return false;
  }
}

export function previewBank(data, { year, rules = {}, rows, drafts = [], released = {}, dismissed = [] } = {}) {
  const live = liveIds(data, manifest);
  const categories = [...choosable(data, live), ...drafts];
  const targets = new Map(categories.map(c => [c.id, c]));
  const suggest = bankDefaults(data);
  const card = looksLikeCardPayment(data);
  const blocked = neverTransfer(data, live);
  const allowed = new Set(dismissed);
  const never = r => blocked(r) || allowed.has(r.id) || reward(r) || merchantPayment(r);
  const groups = new Map();
  const items = new Map();
  const transfers = [];
  const excluded = {};
  let blank = 0;
  for (const r of rows ?? data.entries) {
    if (year && !r.date?.startsWith(year + '-')) continue;
    const label = labelOf(r.bankCategory);
    const reason = !rows && !live.get('entries').has(r.id) ? 'Deleted'
      : r.type !== 'entry' || r.convertedTo || r.convertedFrom || r.paycheckId || r.bitcoin || balanceOnly(r) ? 'Linked or special entry'
      : r.splits?.length ? 'Already categorised' : reconciled(r) ? 'Reconciled' : '';
    if (reason) {
      excluded[reason] = (excluded[reason] ?? 0) + 1;
      continue;
    }
    const payment = !released[r.id] && !never(r) && (/\b(payments?|transfers?|xfer|pmt|pymt|autopay)\b/i.test(label) || card([r]));
    if (!label) blank++;
    const group = groups.get(label) ?? { label, title: r.bankCategory || 'No bank category', entries: [] };
    const rule = released[r.id] ? 'payee' : rules[ruleKey(label, r.accountId)] ?? rules[ruleKey(label)];
    const hint = !rule && label && !payment ? suggest(label, r.amountCents > 0 ? 'income' : 'expense') : {};
    const target = targets.get(rule ?? hint.id);
    const source = r.manual || released[r.id] ? 'Entry choice' : payment ? 'Payment review'
      : rule ? 'Device choice' : hint.source ?? 'No suggestion';
    const unavailable = Boolean(rule && !target && !['payee', 'transfer', 'skip'].includes(rule));
    const transfer = !r.manual && (payment || rule === 'transfer' && !never(r));
    if (transfer) transfers.push(r.id);
    const categoryId = r.manual || transfer ? null : target?.id ?? null;
    if (categoryId) {
      if (!items.has(categoryId)) items.set(categoryId, { categoryId, ids: [] });
      items.get(categoryId).ids.push(r.id);
    }
    group.entries.push({ record: r, categoryId, transfer, rule, source, payment, unavailable,
      opposite: Boolean(categoryId && (target.kind === 'income') !== (r.amountCents > 0)) });
    if (label || transfer) groups.set(label, group);
  }
  return { groups: [...groups.values()].sort((a, b) => b.entries.length - a.entries.length),
    items: [...items.values()], transfers, blank, excluded, categories };
}

const stale = () => ({ ok: false, code: 'changed', message: 'The entries or categories changed. Review them again.' });

export function stageBank(data, drafts, now) {
  for (const draft of drafts) {
    if (data.categories.some(c => c.id === draft.id)) return stale();
    const made = addCategory(data, draft, now);
    if (!made.ok) return made;
    const categories = made.data.categories.map(c => c.id === made.id ? { ...c, id: draft.id } : c);
    data = { ...made.data, categories };
  }
  return { ok: true, data };
}

export function applyBank(data, input, now) {
  if (input.rows || input.fileId && input.fileId !== data.fileId) return stale();
  const plan = previewBank(data, input);
  if (canonical(plan) !== canonical(input.review)) return stale();
  const staged = stageBank(data, input.drafts ?? [], now);
  if (!staged.ok) return staged;
  const result = applyChoices(staged.data, { items: plan.items }, now);
  if (!result.ok || result.categorised !== plan.items.flatMap(i => i.ids).length) return stale();
  return result;
}

export function undoBank(data, { after, ids, added }, now) {
  if (canonical(data) !== after) return stale();
  const wanted = new Set(ids);
  const entries = data.entries.map(r => wanted.has(r.id)
    ? editRecord(r, { splits: [] }, manifest.collections.entries, now) : r);
  const categories = data.categories.map(c => added.includes(c.id)
    ? deleteRecord(c, manifest.collections.categories, now) : c);
  return { ok: true, data: { ...data, entries, categories } };
}

// Row numbers refer to the original plan, including skipped and matched rows.
export function importBank(data, plan, choices, input) {
  const rows = plan.items.filter(item => {
    const choice = choices[item.index];
    return (choice?.action ?? item.default) === 'add' && !item.row.bitcoin && !item.row.coinOnly && !item.paycheck;
  }).map(({ index, row, splits }) => ({
    ...row, type: 'entry', accountId: plan.accountId, id: String(index), amountCents: row.cents,
    history: splits.length ? splits : null,
    manual: choices[index]?.categoryId !== undefined || choices[index]?.categoryText !== undefined,
    manualId: choices[index]?.categoryId ?? null, manualText: choices[index]?.categoryText ?? '',
  }));
  const review = previewBank(data, { ...input, rows });
  const mapped = {};
  for (const { entries } of review.groups) {
    for (const { record, transfer, rule, categoryId } of entries) {
      if (record.manual || (!transfer && rule !== 'payee' && !categoryId)) continue;
      mapped[record.id] = categoryId;
    }
  }

  return { rows, review, mapped };
}
