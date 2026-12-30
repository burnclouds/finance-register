// One account's register: the filters and the rows, with edit and delete in place. New entries are made in the window of
// `newentry.js`. The filters and an open edit stay as they are while the rows are redrawn around them.

import { liveIds } from '../../kit/merge.js';
import { canonical } from '../../kit/records.js';
import { statementsOf } from '../reconcile.js';
import { today } from '../draft.js';
import { editCommand, formFromRow, parseCharge, resolveName } from '../forms.js';
import * as commands from '../register.js';
import { manifest } from '../schema.js';
import { searchCategories } from '../suggest.js';
import { TRANSFER_CATEGORY, accountList, categoryLabels, filterRows, registerView, warnings } from '../view.js';
import { TYPE_NAMES, balanceText, droppedLines, money } from '../wording.js';
import { accountDialog, closeDialog, closedTag } from './accounts.js';
import { categoryBox } from './category.js';
import { button, dialog, el, field, input, amountInput, select } from './dom.js';
import { entryForm } from './entryform.js';
import { ruleDialog } from './recurring.js';
import { describeRecord, warningBox, warningLines } from './records.js';

const PAGE = 200;

export function registerScreen(app, accountId) {
  const header = el('div', { class: 'register-head' });
  const warningSlot = el('div');
  const closedSlot = el('div');
  const notice = el('p', { class: 'notice', role: 'status' });
  const filterSlot = el('div');
  const count = el('p', { class: 'note', role: 'status' });
  // While there is nothing anywhere in the register.
  const setupButton = button('Set up a budget from bank files', () => {
    location.hash = '#setup';
    app.refresh();
  }, { class: 'button small', hidden: true });
  const list = el('ol', { class: 'rows' });
  const more = button('Show more', () => {
    limit += PAGE;
    drawRows();
  });
  const node = el('section', { class: 'register' }, header, warningSlot, closedSlot, filterSlot, notice, count, setupButton, list, more);

  let view = null;
  let limit = PAGE;
  let editing = null;
  // The record last added or changed, to say where it went if it is not among the rows shown.
  let touched = null;
  let checked = { data: null, found: null };

  const rowsById = () => new Map(view.rows.map(r => [r.id, r]));

  function drawClosed() {
    closedSlot.replaceChildren(...(view.account.status === 'closed' ? [el('p', { class: 'closed-note' },
      `This account was closed on ${view.account.closedDate}. Reopen it to add entries.`)] : []));
  }

  // ---- filters
  const filterText = input('search', { type: 'search' });
  const filterStatus = select('status',
    [['', 'Any mark'], ['unreconciled', 'Unreconciled'], ['cleared', 'Cleared'], ['reconciled', 'Reconciled']], '');
  const dateFrom = input('dateFrom', { type: 'date' });
  const dateTo = input('dateTo', { type: 'date' });
  let filterCategory = null;
  const filtered = changes => {
    app.filters.set(changes);
    limit = PAGE;
    drawRows();
  };
  filterText.addEventListener('input', () => filtered({ text: filterText.value }));
  filterStatus.addEventListener('change', () => filtered({ status: filterStatus.value }));
  dateFrom.addEventListener('input', () => filtered({ dateFrom: dateFrom.value }));
  dateTo.addEventListener('input', () => filtered({ dateTo: dateTo.value }));
  const filterTitle = el('summary', {}, 'Search and filter');
  const filterBox = el('details', { class: 'filters' }, filterTitle);

  function drawFilters() {
    const held = app.filters.get();
    filterText.value = held.text;
    filterStatus.value = held.status;
    dateFrom.value = held.dateFrom;
    dateTo.value = held.dateTo;
    filterCategory = categoryBox(app, {
      name: 'filterCategory', filter: true, text: categoryLabels(app.data()).get(held.categoryId) ?? '',
      // Narrowed only once the text names a category.
      onChange: (categoryId, text) => filtered({ categoryId: text ? categoryId || resolveName(searchCategories(app.data(), ''), text) : '' }),
    });
    filterBox.replaceChildren(filterTitle, el('div', { class: 'filter-fields' },
      field('Search', filterText), filterCategory.node, field('Mark', filterStatus),
      field('From', dateFrom), field('To', dateTo),
      button('Clear', () => {
        app.filters.clear();
        limit = PAGE;
        drawFilters();
        app.refresh();
      })));
    filterBox.open = app.filters.isActive() || filterBox.open;
    filterSlot.replaceChildren(filterBox);
  }

  // ---- edit and delete
  const pending = () => {
    if (!editing) return false;
    const command = editCommand(editing.opened, editing.current, editing.row);
    return !(command.ok && command.unchanged);
  };
  function closeEdit(focusId) {
    editing = null;
    drawRows();
    if (focusId) [...list.querySelectorAll('[data-id]')].find(node => node.getAttribute('data-id') === focusId)
      ?.querySelector('[data-action=edit]')?.focus();
  }

  async function startEdit(row) {
    if (pending() && !await dialog({
      title: 'Discard the changes to the other entry?', action: 'Discard them', danger: true,
    })) return;
    const opened = formFromRow(row, accountId, categoryLabels(app.data()));
    editing = { id: row.id, row, opened, current: opened };
    const mine = editing;
    mine.form = entryForm(app, {
      form: opened,
      row,
      latestRow: () => rowsById().get(row.id) ?? null,
      onInput: typed => { mine.current = typed; },
      onCancel: () => closeEdit(row.id),
      onConvert: () => convert(row),
      onDelete: () => remove(row),
      onSubmit: async (command, write) => {
        if (command.unchanged) {
          closeEdit(row.id);
          return '';
        }
        const result = await app.gateway.writeAsking(write, {},
          { doing: 'Updating…', title: 'Reconciled entry', action: 'Change it' });
        if (!result.ok) return app.gateway.refusal(result);
        touched = { id: row.id, what: 'The entry just changed' };
        closeEdit(row.id);
        return '';
      },
    });
    drawRows();
    mine.form.focus();
  }

  // What a question was asked about, to tell whether it is still so when the answer comes.
  const asWritten = (data, id) => canonical(JSON.parse(JSON.stringify(data.entries.find(r => r.id === id) ?? null)));
  const ifUnchanged = (command, id, asked) => (data, input, now) => (asWritten(data, id) === asked
    ? command(data, input, now)
    : { ok: false, code: 'changed-elsewhere', message: 'This was changed elsewhere since you were asked.' });

  // The row as it now is, or nothing, with the reason said.
  function current(id) {
    const row = rowsById().get(id);
    if (!row) {
      if (editing?.id === id) closeEdit();
      notice.textContent = 'That entry is no longer in this account.';
    }
    return row;
  }

  async function remove({ id }) {
    for (;;) {
      const row = current(id);
      if (!row) return;
      const asked = asWritten(app.data(), id);
      const what = `${row.date} ${row.payee || '(no payee)'} ${money(row.amountCents)}`;
      // A reconciled one is asked about by the command itself.
      if (row.status !== 'reconciled' && !await dialog({
        title: row.type === 'transfer' ? 'Delete this transfer?' : 'Delete this entry?', action: 'Delete', danger: true,
        body: [el('p', {}, what), row.type === 'transfer' && el('p', {}, 'It is taken out of both accounts.')],
      })) return;
      const result = await app.gateway.writeAsking(ifUnchanged(commands.deleteEntry, id, asked), { id },
        { doing: 'Deleting…', title: 'Reconciled entry', action: 'Delete', describe: () => [what] });
      // Changed since the question: ask again, about what is there now.
      if (result.code === 'changed-elsewhere') {
        await app.reload();
        continue;
      }
      if (result.ok) {
        if (editing?.id === id) editing = null;
        if (touched?.id === id) touched = null;
        drawRows();
      } else if (result.code !== 'cancelled') {
        notice.textContent = app.gateway.refusal(result);
      }
      return;
    }
  }

  // Takes the reconciled mark off, after the command's own question.
  async function unreconcile({ id }) {
    const result = await app.gateway.writeAsking(commands.setStatus, { id, accountId, value: 'unreconciled' },
      { doing: 'Unreconciling…', title: 'Reconciled entry', action: 'Unreconcile' });
    if (!result.ok && result.code !== 'cancelled') notice.textContent = app.gateway.refusal(result);
  }

  // ---- statement lines: a date and when it was reconciled, with no amount
  async function editStatementDate(line) {
    const date = input('statementDate', { type: 'date' });
    date.value = line.statementDate;
    await dialog({
      title: 'Statement date', action: 'Change date', body: [field('Statement date', date)],
      submit: async say => {
        const result = await app.gateway.write(commands.setStatementDate,
          { id: line.id, statementDate: date.value }, 'Changing…');
        if (!result.ok) say(app.gateway.refusal(result));
        return result.ok;
      },
    });
  }

  async function deleteStatement(line) {
    if (!await dialog({
      title: 'Delete this statement line?', action: 'Delete', danger: true,
      body: [el('p', {}, `${line.statementDate}. The entries it reconciled stay reconciled.`)],
    })) return;
    const result = await app.gateway.write(commands.deleteStatement, { id: line.id }, 'Deleting…');
    if (!result.ok) notice.textContent = app.gateway.refusal(result);
  }

  function statementNode(line) {
    return el('li', { class: 'row statement-line', 'data-id': line.id },
      el('span', { class: 'r-date' }, line.statementDate),
      el('div', { class: 'r-what' }, el('strong', {}, 'Statement reconciled'),
        el('span', { class: 'note' }, `on ${today(new Date(line.reconciledAt))}`)),
      el('div', { class: 'r-actions' },
        button('Edit date', () => editStatementDate(line), { class: 'button small' }),
        button('Delete', () => deleteStatement(line), { class: 'button small danger' })));
  }

  // The entry rows, newest first, with the statement lines among them by date, each above its own day. Lines older
  // than the oldest row shown wait for "Show more". A search for an entry leaves them out.
  function withStatements(data, shown, all, held) {
    if (held.text || held.categoryId || held.status) return shown.map(row => ({ row }));
    const lines = statementsOf(data, accountId)
      .filter(l => (!held.dateFrom || l.statementDate >= held.dateFrom) && (!held.dateTo || l.statementDate <= held.dateTo))
      .reverse();
    const found = [];
    for (const row of shown) {
      while (lines.length && lines[0].statementDate >= row.date) found.push({ line: lines.shift() });
      found.push({ row });
    }
    if (all) found.push(...lines.map(line => ({ line })));
    return found;
  }

  async function convert({ id }) {
    await app.reload();
    const row = current(id);
    if (!row) return;
    const toEntry = row.type === 'transfer';
    const body = [el('p', {}, `Now: ${describeRecord(app.data(), id)}`)];
    let request;
    let problemFor = () => '';
    if (toEntry) {
      const payee = input('payee');
      let category = { id: '', text: '' };
      const box = categoryBox(app, { name: 'category', onChange: (id, text) => { category = { id, text }; } });
      body.push(el('p', {}, `The entry stays in ${view.account.name}. The other account loses its line.`),
        field('Payee', payee), box.node);
      problemFor = () => (category.text && !category.id ? 'Choose a category from the list, or clear the box.' : '');
      request = () => ({ id: row.id, accountId, payee: payee.value, categoryId: category.id });
    } else {
      const others = accountList(app.data()).filter(a => a.id !== accountId);
      const other = select('otherAccountId', [['', 'Choose…'], ...others.map(a => [a.id, a.name])], '');
      const charge = amountInput('charge');
      let category = { id: '', text: '' };
      const box = categoryBox(app, {
        name: 'chargeCategory', label: 'Charge category', charge: true, onChange: (id, text) => { category = { id, text }; },
      });
      body.push(field('Payee (the other account)', other), el('div', { class: 'field transfer-category' },
        el('span', {}, 'Category'), el('p', { class: 'chip-line' }, TRANSFER_CATEGORY)),
      field('Transfer charge (optional)', charge), box.node);
      let chargeCents = 0;
      problemFor = () => {
        if (!other.value) return 'Choose the other account.';
        const parsed = parseCharge(charge.value);
        if (!parsed.ok) return parsed.reason;
        chargeCents = parsed.cents;
        if (category.text && !category.id) return 'Choose a category from the list, or clear the box.';
        return chargeCents > 0 && !category.id ? 'A charge needs a category.' : '';
      };
      request = () => ({
        id: row.id, otherAccountId: other.value, chargeCents,
        ...(chargeCents > 0 && { chargeCategoryId: category.id }),
      });
    }
    const title = toEntry ? 'Make it an ordinary entry' : 'Make it a transfer';
    await dialog({
      title, action: 'Continue', body,
      submit: async say => {
        const problem = problemFor();
        if (problem) {
          say(problem);
          return false;
        }
        const result = await app.gateway.writeAsking(toEntry ? commands.toEntry : commands.toTransfer, request(), {
          doing: 'Converting…', title: `${title}?`, action: title,
          // Read afresh, so that a question asked again shows the record as it now is.
          describe: async asked => {
            await app.reload();
            return [`Now: ${describeRecord(app.data(), id)}`, ...(asked.dropped?.length
              ? ['The new record will not keep:', ...droppedLines(asked.dropped, app.data())] : [])];
          },
        });
        if (!result.ok) {
          if (result.code !== 'cancelled') say(app.gateway.refusal(result));
          return false;
        }
        editing = null;
        touched = { id: result.id, what: 'The converted record' };
        drawRows();
        return true;
      },
    });
  }

  // ---- rows
  function rowNode(row, labels) {
    if (editing?.id === row.id) return el('li', { class: 'row editing', 'data-id': row.id }, editing.form.node);
    const transfer = row.type === 'transfer';
    // The other account of a transfer is its payee; Out or In says which way it went.
    const payee = transfer ? row.payee || 'a missing account' : row.payee;
    const category = transfer ? row.category : row.splits.length > 1
      // In the direction of the row, as they are typed.
      ? row.splits.map(s => `${labels.get(s.categoryId) ?? 'missing category'} ${
        money((row.amountCents < 0 ? 0 - s.amountCents : s.amountCents) || 0)}`).join(', ')
      : row.category || 'No category';
    const out = row.amountCents < 0;
    return el('li', { class: 'row', 'data-id': row.id },
      el('span', { class: 'r-date' }, row.date),
      el('div', { class: 'r-what' },
        el('strong', {}, payee || '(no payee)'),
        category && el('span', { class: 'r-category' }, category),
        row.memo && el('span', { class: 'note' }, row.memo),
        row.chargeCents > 0 && el('span', { class: 'note' },
          `Charge ${money(row.chargeCents)}, ${labels.get(row.chargeCategoryId) ?? 'missing category'}`),
        row.status !== 'unreconciled' && el('span', { class: 'badge' },
          row.status === 'reconciled' ? '✓✓ reconciled' : '✓ cleared'),
        row.beforeOpening && el('span', { class: 'badge warn' }, 'before the opening date')),
      el('span', { class: `r-amount ${out ? 'out' : 'in'}` },
        el('span', { class: 'r-label' }, out ? 'Out ' : 'In '), money(out ? 0 - row.amountCents : row.amountCents)),
      el('span', { class: 'r-balance' }, el('span', { class: 'r-label' }, 'Balance '), money(row.runningCents)),
      el('div', { class: 'r-actions' },
        row.status === 'reconciled' && button('Unreconcile', () => unreconcile(row),
          { class: 'button small', 'aria-label': `Unreconcile ${row.date} ${payee}` }),
        button('Edit', () => startEdit(row), { class: 'button small', 'data-action': 'edit', 'aria-label': `Edit ${row.date} ${payee}` }),
        button('Repeat', () => ruleDialog(app, { entry: app.data().entries.find(r => r.id === row.id) }),
          { class: 'button small', 'data-action': 'repeat', 'aria-label': `Repeat ${row.date} ${payee}` }),
        button('Delete', () => remove(row), { class: 'button small danger', 'aria-label': `Delete ${row.date} ${payee}` })));
  }

  function drawRows() {
    const data = app.data();
    const held = app.filters.get();
    const passed = filterRows(data, view.rows, held);
    // Newest first.
    const rows = [...passed.rows].reverse();
    const shown = rows.slice(0, limit);
    // An open edit stays, whatever the filters say.
    if (editing && !shown.some(r => r.id === editing.id)) {
      shown.unshift(rowsById().get(editing.id) ?? editing.row);
    }
    const labels = categoryLabels(data);
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    list.replaceChildren(...withStatements(data, shown, rows.length <= limit, held)
      .map(one => (one.row ? rowNode(one.row, labels) : statementNode(one.line))));
    if (focused?.isConnected) focused.focus({ preventScroll: true });
    more.hidden = rows.length <= limit;
    const active = app.filters.isActive() && passed.shown !== passed.total;
    filterTitle.textContent = `Search and filter${active ? ` (on: ${passed.shown} of ${passed.total} shown)` : ''}`;
    setupButton.hidden = data.entries.some(r => !r.deletedAt);
    count.textContent = !passed.total ? 'No entries yet.' : active && !passed.shown ? 'No entry passes the filters.'
      : rows.length > limit ? `Newest ${limit} of ${rows.length}.` : '';
    notice.textContent = '';
    if (touched) {
      if (!rowsById().has(touched.id)) {
        // Said only if it is still there, in another account: one deleted here or in another tab says nothing.
        const record = liveIds(data, manifest).get('entries').has(touched.id)
          && data.entries.find(r => r.id === touched.id);
        if (record) {
          const elsewhere = [record.accountId, record.fromAccountId, record.toAccountId].find(Boolean);
          const account = data.accounts.find(a => a.id === elsewhere);
          notice.textContent = `${touched.what} is now in ${account?.name ?? 'another account'}.`;
        }
      } else if (!passed.rows.some(r => r.id === touched.id)) {
        notice.textContent = `${touched.what} is hidden by the filters.`;
      } else if (!shown.some(r => r.id === touched.id)) {
        notice.textContent = `${touched.what} is further down the list.`;
      }
    }
  }

  function drawHeader() {
    const { account, balanceCents } = view;
    header.replaceChildren(
      el('a', { href: '#', class: 'back' }, '‹ Accounts'),
      el('div', { class: 'title' }, el('h2', {}, account.name),
        account.status === 'closed' && closedTag(), ' ',
        el('span', { class: 'note' }, TYPE_NAMES[account.type])),
      el('p', { class: 'balance' }, balanceText(account.type, balanceCents)),
      el('div', { class: 'actions' },
        el('a', { href: `#r/${accountId}`, class: 'button small' }, 'Reconcile'),
        account.status !== 'closed' && button('Import bank file', () => app.startImport(accountId), { class: 'button small' }),
        button('Edit account', () => accountDialog(app, app.data().accounts.find(a => a.id === accountId)),
          { class: 'button small' }),
        account.status === 'closed'
          ? button('Reopen', async () => {
            const result = await app.gateway.write(commands.reopenAccount, { id: accountId }, 'Reopening…');
            if (!result.ok) notice.textContent = app.gateway.refusal(result);
            app.refresh();
          }, { class: 'button small' })
          : button('Close account', () => closeDialog(app, { ...account, balanceCents }), { class: 'button small' })));
  }

  // False if the account is not there.
  function refresh() {
    const data = app.data();
    view = registerView(data, accountId);
    if (!view) return false;
    drawHeader();
    if (checked.data !== data) checked = { data, found: warnings(data) };
    warningSlot.replaceChildren(warningBox(warningLines(data, checked.found, accountId)));
    drawClosed();
    if (!filterCategory || !filterSlot.contains(document.activeElement)) drawFilters();
    drawRows();
    return true;
  }

  // One just added in the window, to say where it is if it cannot be seen.
  function noteAdded(id) {
    if (!view || !rowsById().has(id)) return;
    touched = { id, what: 'The entry just added' };
    drawRows();
  }

  // Opens one row for editing, for a screen that lists entries from elsewhere.
  async function edit(id) {
    if (editing?.id === id) {
      editing.form.focus();
      return;
    }
    const row = view && current(id);
    if (row) await startEdit(row);
  }

  // `pending`: an open edit holds a change that is only in this page.
  return { node, refresh, noteAdded, pending, edit };
}
