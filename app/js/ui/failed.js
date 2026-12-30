// Quick-add entries that were not added, above the panes on every screen until each is put back or discarded.

import { formHasContent } from '../forms.js';
import { button, dialog, el } from './dom.js';

export function failedPane(app) {
  const node = el('div', { class: 'failed', role: 'alert' });
  // Why one could not be put back, by its ID.
  const why = new Map();

  const account = id => app.data().accounts.find(a => a.id === id && !a.deletedAt);
  const summary = form => [form.date, form.payee || account(form.otherAccountId)?.name,
    form.outflow ? `out ${form.outflow}` : `in ${form.inflow}`, form.memo].filter(Boolean).join(' · ');
  const still = item => app.failed.list().some(one => one.id === item.id);

  async function putBack(item) {
    await app.reload();
    if (!still(item)) return;
    const found = account(item.accountId);
    if (!found || found.status === 'closed') {
      why.set(item.id, found ? `${found.name} is closed. Reopen it, then put the entry back.`
        : 'That account is not there, so the entry cannot be put back.');
      refresh();
      return;
    }
    // What is in the row now takes its place in the list, so that neither is lost.
    const before = app.show(item.accountId).putBack(item.form);
    app.failed.remove(item.id);
    if (before && formHasContent(before)) app.failed.add(item.accountId, before, 'Set aside.');
  }

  async function discard(item) {
    if (await dialog({
      title: 'Discard this entry?', action: 'Discard', danger: true,
      body: [el('p', {}, summary(item.form)), el('p', {}, 'It was never added, and cannot be brought back.')],
    })) app.failed.remove(item.id);
  }

  function refresh() {
    node.replaceChildren(...app.failed.list().map(item => el('div', { class: 'warnings' },
      el('p', { class: 'problem' },
        `Not added to ${account(item.accountId)?.name ?? 'a missing account'}: ${summary(item.form)}. ${item.message}`),
      why.has(item.id) && el('p', {}, why.get(item.id)),
      el('div', { class: 'actions' },
        button('Put it back', () => putBack(item), { class: 'button small' }),
        button('Discard', () => discard(item), { class: 'button small danger' })))));
  }

  app.failed.onChange(refresh);
  // They outlast a reload, but not the tab.
  globalThis.addEventListener?.('beforeunload', event => {
    if (app.failed.list().length) event.preventDefault();
  });
  refresh();
  return { node, refresh };
}
