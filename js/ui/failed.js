// New entries that were not added, above the panes on every screen until each is put back or discarded.

import { formHasContent } from '../forms.js';
import { button, dialog, el } from './dom.js';

const accountOf = (data, id) => data.accounts.find(a => a.id === id && !a.deletedAt);
const summaryOf = (data, form) => [form.date, form.payee || accountOf(data, form.otherAccountId)?.name,
  form.outflow ? `out ${form.outflow}` : `in ${form.inflow}`, form.memo].filter(Boolean).join(' · ');

// One item of the list in a sentence.
export function failedLine(data, item) {
  const to = item.accountId ? `Not added to ${accountOf(data, item.accountId)?.name ?? 'a missing account'}`
    : 'Not added (no account chosen)';
  return `${to}: ${summaryOf(data, item.form)}. ${item.message}`;
}

export function failedPane(app) {
  const node = el('div', { class: 'failed', role: 'alert' });
  // Why one could not be put back, by its ID.
  const why = new Map();

  const account = id => accountOf(app.data(), id);
  const summary = form => summaryOf(app.data(), form);
  const still = item => app.failed.list().some(one => one.id === item.id);

  async function putBack(item) {
    await app.reload();
    if (!still(item)) return;
    // One set aside before an account was chosen has none to check. A transfer has a second one.
    const unfit = [item.accountId, item.form.otherAccountId].filter(Boolean)
      .find(id => { const one = account(id); return !one || one.status === 'closed'; });
    if (unfit) {
      const found = account(unfit);
      why.set(item.id, found ? `${found.name} is closed. Reopen it, then put the entry back.`
        : 'That account is not there, so the entry cannot be put back.');
      refresh();
      return;
    }
    // What is in the window now takes its place in the list, so that neither is lost.
    const before = app.entry.putBack(item.form);
    app.failed.remove(item.id);
    if (formHasContent(before)) app.failed.add(before.accountId, before, 'Set aside.');
  }

  async function discard(item) {
    if (await dialog({
      title: 'Discard this entry?', action: 'Discard', danger: true,
      body: [el('p', {}, summary(item.form)), el('p', {}, 'It was never added, and cannot be brought back.')],
    })) app.failed.remove(item.id);
  }

  function refresh() {
    node.replaceChildren(...app.failed.list().map(item => el('div', { class: 'warnings' },
      el('p', { class: 'problem' }, failedLine(app.data(), item)),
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
