// The "New entry" button and its window, which holds the one form for new entries. It is made once for the screens and
// only shown and hidden, so that what is typed, the date and a write in progress outlast a close.

import { today } from '../draft.js';
import { NEW_ENTRY } from '../drafts.js';
import { blankForm, formHasContent } from '../forms.js';
import * as commands from '../register.js';
import { MONEY_TYPES } from '../schema.js';
import { accountList, filterRows, registerView } from '../view.js';
import { budgetTransferDialog } from './budgettransfer.js';
import { button, el, openDialog } from './dom.js';
import { entryForm } from './entryform.js';
import { failedLine } from './failed.js';
import { describeRecord } from './records.js';

export function newEntry(app) {
  let form = null;
  const failure = el('p', { class: 'problem entry-failed', role: 'alert' });
  const added = el('p', { class: 'notice', role: 'status' });
  const onBudget = () => app.hash?.() === '#budget';
  const onPaychecks = () => app.hash?.() === '#paychecks';
  // The window closes first, keeping what is typed in it.
  const paycheck = button('Enter a paycheck', () => {
    box.close();
    app.openPaycheck();
  }, { class: 'button small entry-paycheck' });
  const line = button('New budget line', () => {
    box.close();
    app.addLine();
  }, { class: 'button small' });
  const move = button('Budget transfer…', async () => {
    box.close();
    const said = await budgetTransferDialog(app, { accountId: defaultAccount() });
    if (said) app.refresh();
  }, { class: 'button small', name: 'budget-transfer' });
  const opener = button('+ New entry', () => (onBudget() && !openAccounts().length ? app.addLine() : onPaychecks() ? app.openPaycheck() : open()),
    { class: 'button primary new-entry', 'aria-haspopup': 'dialog' });
  const box = el('dialog', { class: 'entry-dialog', 'aria-labelledby': 'entry-title' },
    el('div', { class: 'entry-head' }, el('h2', { id: 'entry-title' }, 'New entry'), button('Close', () => box.close())),
    el('div', { class: 'actions' }, paycheck, move, line), failure, added);
  box.addEventListener('close', () => {
    // A notice of a write still running stays in sight.
    for (const notice of box.querySelectorAll('.busy')) document.body.append(notice);
    opener.focus({ preventScroll: true });
  });

  // The page's list of entries not added is behind the window, so it is said here as long as there is one.
  function showFailed() {
    const items = app.failed.list();
    const more = items.length > 1 ? ` And ${items.length - 1} more.` : '';
    failure.textContent = items.length ? `${failedLine(app.data(), items.at(-1))}${more} Listed at the top of the page; `
      + 'close this window to see it.' : '';
  }
  app.failed.onChange(showFailed);

  const openAccounts = () => accountList(app.data()).filter(a => MONEY_TYPES.includes(a.type));
  const isOpen = id => openAccounts().some(a => a.id === id);
  // The account on screen, or else the one an entry was last added to, if it can take one.
  const defaultAccount = () => [app.accountId(), app.lastAccount.get()].find(id => id && isOpen(id)) ?? '';

  // A command that refuses an account, on either side of it, closed or removed since the form last heard of it.
  const ifOpen = (command, accountId) => (data, input, now) => {
    const open = new Set(accountList(data).filter(a => a.type !== 'bitcoin').map(a => a.id));
    const shut = [accountId, input.fromAccountId, input.toAccountId].find(id => id !== undefined && !open.has(id));
    if (shut === undefined) return command(data, input, now);
    const name = data.accounts.find(a => a.id === shut)?.name ?? 'That account';
    return { ok: false, code: 'closed-account', message: `${name} is closed or gone.` };
  };

  async function submit(command, sent) {
    added.textContent = '';
    const result = await app.gateway.writeAsking(ifOpen(commands[command.command], sent.accountId), command.input,
      { doing: 'Adding…', title: 'Confirm', action: 'Add', keep: box });
    // Closed while it was written: the button could not take the focus until now.
    if (!box.hasAttribute('open') && (document.activeElement === document.body || box.contains(document.activeElement))) opener.focus({ preventScroll: true });
    if (!result.ok) return app.gateway.refusal(result);
    app.lastAccount.set(sent.accountId);
    app.added?.(result.id);
    const data = app.data();
    const hidden = !filterRows(data, registerView(data, sent.accountId)?.rows ?? [], app.filters.get())
      .rows.some(r => r.id === result.id);
    added.textContent = `Added: ${describeRecord(data, result.id)}.${hidden ? ' It is hidden by the filters.' : ''}`;
    return '';
  }

  function make() {
    const held = app.drafts.get(NEW_ENTRY);
    form = entryForm(app, {
      form: { ...blankForm({ accountId: '', date: today() }), ...held },
      onInput: typed => app.drafts.set(NEW_ENTRY, typed),
      onSubmit: submit,
    });
    // What was said about the last one goes once the next is begun.
    form.node.addEventListener('input', () => { added.textContent = ''; });
    box.append(form.node);
  }

  // `asItIs` leaves the account of what is there alone: it is about to be set aside.
  function open(asItIs = false) {
    if (box.hasAttribute('open')) return;
    if (!form) make();
    showFailed();
    added.textContent = '';
    // What is typed keeps its account; an empty form takes the default. One whose account was taken off takes none:
    // no other is put in its place without the user.
    const held = form.value();
    if (!formHasContent(held) || (!held.accountId && !held.lostAccount && !asItIs)) form.setAccount(defaultAccount());
    form.syncAccounts();
    if (!box.isConnected) document.body.append(box);
    openDialog(box);
    form.redraw();
    if (form.value().accountId) form.focusDate();
    else form.accountControl.focus();
  }

  return {
    button: opener,
    // Opens the window with `next` in it, and returns what was there.
    putBack(next) {
      open(true);
      return form.putBack(next);
    },
    // False if something half typed would not come back after a reload.
    keepTyped: () => !form || app.drafts.keep(NEW_ENTRY, form.value()),
    refresh() {
      // It would cover the cards of the setup and matching screens.
      opener.textContent = onBudget() ? '+ Add entry' : onPaychecks() ? '+ New paycheck' : '+ New entry';
      opener.hidden = !onBudget() && !onPaychecks() && (!openAccounts().length || ['#setup', '#match', '#payees', '#categories'].includes(app.hash?.()));
      form?.syncAccounts();
    },
    // The screens are going.
    destroy() {
      if (box.hasAttribute('open')) box.close();
      box.remove();
    },
  };
}
