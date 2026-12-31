// The window that makes or changes a budget transfer (budgettransfer.js).

import { partsOf, sentence, splitsFor } from '../budgettransfer.js';
import { today } from '../draft.js';
import { plain } from '../forms.js';
import { parseCents } from '../money.js';
import { addEntry, deleteEntry, editEntry } from '../register.js';
import { MONEY_TYPES, isDate } from '../schema.js';
import { accountList, categoryLabels } from '../view.js';
import { categoryBox, typedMatch } from './category.js';
import { amountInput, button, dialog, el, field, input, select } from './dom.js';

// `record` is the entry to change; without it one is added to `accountId`. Resolves to what to say, or ''.
export async function budgetTransferDialog(app, { record, accountId = '' } = {}) {
  const held = record ? partsOf(app.data(), record) : null;
  const labels = () => categoryLabels(app.data());
  const open = accountList(app.data(), { showClosed: true }).filter(a => a.id === record?.accountId
    || (a.status !== 'closed' && MONEY_TYPES.includes(a.type)));
  const account = select('moveAccount', [['', 'Choose…'], ...open.map(a => [a.id, a.name])],
    record?.accountId ?? accountId);
  const date = input('moveDate', { type: 'date' });
  date.value = record?.date ?? today();
  const amount = amountInput('moveAmount');
  amount.value = held ? plain(held.cents) : '';
  const memo = input('moveMemo');
  memo.value = record?.memo ?? '';
  const effect = el('p', { class: 'note move-effect', 'aria-live': 'polite' });
  const chosen = { from: { id: held?.fromId ?? '', text: '' }, to: { id: held?.toId ?? '', text: '' } };
  const idOf = one => one.id || typedMatch(app.data(), one.text);
  const read = () => {
    const parsed = parseCents(amount.value);
    const parts = { fromId: idOf(chosen.from), toId: idOf(chosen.to), cents: parsed.ok ? parsed.cents : null };
    return { parts, built: splitsFor(app.data(), parts, record?.splits) };
  };
  function show() {
    const { parts, built } = read();
    effect.textContent = built.ok ? sentence(app.data(), parts, labels())
      : parts.fromId && parts.toId && parts.cents > 0 ? built.message
        : 'Give an amount and two categories to see what it does.';
  }
  const box = (which, name, label) => categoryBox(app, {
    name, label, charge: true,
    text: chosen[which].id ? labels().get(chosen[which].id) ?? '' : '',
    onChange: (id, text) => {
      chosen[which] = { id: id || typedMatch(app.data(), text), text };
      show();
    },
  });
  const from = box('from', 'moveFrom', 'From category (will show less)');
  const to = box('to', 'moveTo', 'To category (will show more)');
  amount.addEventListener('input', show);
  show();
  let said = '';
  const remove = record && button('Delete', async () => {
    if (!await dialog({ title: 'Delete this budget transfer?', action: 'Delete', danger: true })) return;
    const result = await app.gateway.writeAsking(deleteEntry, { id: record.id },
      { doing: 'Deleting…', title: 'Reconciled entry', action: 'Delete' });
    if (!result.ok) return;
    said = 'Budget transfer deleted.';
    remove.closest('dialog').close();
  }, { class: 'button small danger' });
  await dialog({
    title: record ? 'Change budget transfer' : 'Budget transfer', action: record ? 'Update' : 'Add',
    body: [el('p', { class: 'note' }, 'Moves what counts as spent from one category to another. No money moves.'),
      field('Account', account), field('Date', date), field('Amount', amount), from.node, to.node,
      field('Note (optional)', memo), effect, remove && el('div', { class: 'actions' }, remove)],
    submit: async say => {
      if (!account.value) {
        say('Choose the account.');
        return false;
      }
      if (!isDate(date.value)) {
        say('Give the date.');
        return false;
      }
      const { built } = read();
      if (!built.ok) {
        say(built.message);
        return false;
      }
      const fields = { accountId: account.value, date: date.value, memo: memo.value, amountCents: 0, splits: built.splits };
      const result = await app.gateway.writeAsking(record ? editEntry : addEntry,
        record ? { id: record.id, ...fields } : fields,
        { doing: record ? 'Updating…' : 'Adding…', title: 'Reconciled entry', action: 'Change it' });
      if (!result.ok) {
        if (result.code !== 'cancelled') say(app.gateway.refusal(result));
        return false;
      }
      said = record ? 'Budget transfer updated.' : 'Budget transfer added.';
      return true;
    },
  });
  return said;
}
