// One account's register: the filters and the rows, with edit and delete in place. New entries are made in the window of
// `newentry.js`. The filters and an open edit stay as they are while the rows are redrawn around them.

import { NO_CATEGORY } from '../view.js';
import { liveIds } from '../../kit/merge.js';
import { canonical } from '../../kit/records.js';
import { formatSats } from '../btc.js';
import { statementsOf } from '../reconcile.js';
import { registerCsv } from '../csv.js';
import { today } from '../draft.js';
import { editCommand, formFromRow, parseCharge, resolveName } from '../forms.js';
import { setEmployerMoney } from '../paycheckcommands.js';
import { REVERSIBLE } from '../reversal.js';
import * as commands from '../register.js';
import { INVESTMENT_TYPES, manifest } from '../schema.js';
import { searchCategories } from '../suggest.js';
import { startLabel, taxYears } from '../taxyear.js';
import { TRANSFER_CATEGORY, accountList, categoryLabels, filterRows, registerView, warnings } from '../view.js';
import { TYPE_NAMES, balanceText, droppedLines, money } from '../wording.js';
import { accountDialog, closeDialog, closedTag } from './accounts.js';
import { offWords } from './paychecks.js';
import {
  actionButton, bitcoinDialog, bitcoinSummary, contributionDialog, flowDialog, investmentSummary, priceDialog,
  updateValueDialog,
} from './balances.js';
import { categoryBox } from './category.js';
import { budgetTransferDialog } from './budgettransfer.js';
import { rowPicker } from './bulkcategory.js';
import { button, dialog, el, field, input, amountInput, select } from './dom.js';
import { entryForm } from './entryform.js';
import { neverDialog } from './nevertransfer.js';
import { ruleDialog } from './recurring.js';
import { reverseDialog } from './reverse.js';
import { describeRecord, warningBox, warningLines } from './records.js';
import { table } from './print.js';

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
  // Which years are shown: '' for the register, a closed year, or 'all'.
  let scope = '';
  let years = null;
  const yearSlot = el('div', { class: 'years' });
  const yearNote = el('p', { class: 'note year-note', role: 'status' });
  const elsewhereSlot = el('div', { class: 'elsewhere' });
  const more = button('Show more', () => {
    limit += PAGE;
    drawRows();
  });
  // Ticking rows to give them one category.
  const picker = rowPicker(app, () => drawRows());
  // The figures of a retirement, investment or Bitcoin account, above the rows.
  const summarySlot = el('div', { class: 'account-facts' });
  const node = el('section', { class: 'register' }, header, summarySlot, warningSlot, closedSlot, yearSlot, filterSlot, notice, yearNote,
    elsewhereSlot, count, setupButton, picker.toggle, picker.bar, list, more);

  let view = null;
  let limit = PAGE;
  let editing = null;
  // The record last added or changed, to say where it went if it is not among the rows shown.
  let touched = null;
  let checked = { data: null, found: null };
  // What to say when the year on view has just come back into the register.
  let reopened = '';

  const rowsById = () => new Map(view.rows.map(r => [r.id, r]));
  const isCoin = () => view.account.type === 'bitcoin';
  const isInvestment = () => INVESTMENT_TYPES.includes(view.account.type);
  // A balance in the account's own unit.
  const figure = cents => (isCoin() ? formatSats(cents) : balanceText(view.account.type, cents));

  // A balance record is changed in its own window.
  async function editRecordOf(row) {
    const record = app.data().entries.find(r => r.id === row.id);
    if (row.flow) await flowDialog(app, record);
    else {
      const ends = [record.accountId, record.fromAccountId, record.toAccountId];
      const account = app.data().accounts.find(a => ends.includes(a.id) && a.type === 'bitcoin');
      await bitcoinDialog(app, account, record);
    }
    app.refresh();
  }
  // Read afresh each time, so that a page left open over New Year turns with it.
  const thisYear = () => (app.today?.() ?? today()).slice(0, 4);
  node.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) picker.clearRange();
  });

  const inScope = date => scope === 'all' || (scope ? date.startsWith(`${scope}-`) : years.inScope(date.slice(0, 4)));
  const scopeOf = date => (years.inScope(date.slice(0, 4)) ? '' : date.slice(0, 4));

  function showYear(next) {
    scope = next;
    reopened = '';
    limit = PAGE;
    drawYears();
    drawRows();
  }

  // The choice of an earlier year, once there is one to choose.
  function drawYears() {
    const choices = [['', 'Current register'], ...years.closed.map(y => [y.year, y.year]).reverse(),
      ['all', 'All years']];
    let box = yearSlot.querySelector('select');
    const made = choices.map(([value]) => value).join();
    if (box?.getAttribute('data-choices') !== made) {
      box = select('years', choices, scope);
      box.setAttribute('data-choices', made);
      box.addEventListener('change', () => showYear(box.value));
      yearSlot.replaceChildren(...(years.closed.length ? [field('Previous years', box)] : []));
    }
    box.value = scope;
  }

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
  filterText.addEventListener('input', () => {
    matches.replaceChildren();
    filtered({ text: filterText.value });
  });
  filterStatus.addEventListener('change', () => filtered({ status: filterStatus.value }));
  dateFrom.addEventListener('input', () => filtered({ dateFrom: dateFrom.value }));
  dateTo.addEventListener('input', () => filtered({ dateTo: dateTo.value }));
  const filterTitle = el('summary', {}, 'Search and filter');
  const filterBox = el('details', { class: 'filters' }, filterTitle);

  const matches = el('div', { class: 'actions' });
  function findAcrossAccounts() {
    const text = filterText.value.trim();
    matches.replaceChildren();
    if (!text) {
      matches.textContent = 'Type a search first.';
      return;
    }
    const data = app.data();
    for (const account of accountList(data)) {
      const rows = registerView(data, account.id).rows;
      for (const row of filterRows(data, rows, { text }).rows) {
        matches.append(button(`${account.name} · ${row.date} · ${row.payee} · ${money(row.amountCents)}`,
          () => app.openEntry(account.id, row.id)));
      }
    }
    if (!matches.children.length) matches.textContent = 'No matching entries.';
  }

  function drawFilters() {
    const held = app.filters.get();
    matches.replaceChildren();
    filterText.value = held.text;
    filterStatus.value = held.status;
    dateFrom.value = held.dateFrom;
    dateTo.value = held.dateTo;
    filterCategory = categoryBox(app, {
      name: 'filterCategory', filter: true, text: held.categoryId === NO_CATEGORY ? 'No category' : categoryLabels(app.data()).get(held.categoryId) ?? '',
      // Narrowed only once the text names a category.
      onChange: (categoryId, text) => filtered({ categoryId: text ? categoryId || resolveName(searchCategories(app.data(), ''), text) : '' }),
    });
    filterBox.replaceChildren(filterTitle, el('div', { class: 'filter-fields' },
      field('Search', filterText), filterCategory.node, field('Mark', filterStatus),
      field('From', dateFrom), field('To', dateTo),
      button('Clear', () => {
        app.filters.clear();
        limit = PAGE;
        if (scope === 'all') scope = '';
        drawFilters();
        app.refresh();
      }),
      button('Find in all accounts', findAcrossAccounts)), matches);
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
    if (row.flow || row.isCoin) return editRecordOf(row);
    if (row.budgetTransfer) {
      const said = await budgetTransferDialog(app, { record: app.data().entries.find(r => r.id === row.id) });
      if (said) notice.textContent = said;
      return undefined;
    }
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
      onNever: row.type !== 'transfer' && (row.payee || row.memo)
        ? () => neverDialog(app, row.payee || row.memo) : null,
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
        saidOff(result);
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

  // A change to a paycheck's entry that leaves the paycheck not coming to zero is said.
  function saidOff(result) {
    if (!result.paycheckOff) return;
    const { cents } = result.paycheckOff;
    notice.textContent = `Its paycheck is now ${offWords(cents)}. Open it from Paychecks to put it right.`;
  }

  // Money into an HSA that the employer put there is not income.
  async function employerMoney(row, on) {
    const result = await app.gateway.writeAsking(setEmployerMoney, { id: row.id, on },
      { doing: 'Saving…', title: 'Reconciled entry', action: 'Change it' });
    if (!result.ok && result.code !== 'cancelled') notice.textContent = app.gateway.refusal(result);
  }

  // The year an IRA or HSA contribution counts toward, offered early in a year and wherever one is stored.
  function yearButton(row) {
    const type = view.account.type;
    if (type !== 'ira' && type !== 'hsa') return null;
    const record = app.data().entries.find(r => r.id === row.id);
    const into = record.type === 'transfer' ? record.toAccountId === accountId
      : record.flow === 'employee' || record.flow === 'match' || (!record.flow && record.amountCents > 0);
    if (!record.limitYear && !(into && row.date.slice(5, 7) <= '04')) return null;
    const year = Number(row.date.slice(0, 4));
    return button(`Counts toward ${record.limitYear ?? year}`, async () => {
      const box = select('limitYear', [[String(year), String(year)], [String(year - 1), String(year - 1)]],
        String(record.limitYear ?? year));
      await dialog({
        title: 'Counts toward year', action: 'Update', body: [field('Toward the limit of', box)],
        submit: async say => {
          const result = await app.gateway.writeAsking(
            record.type === 'transfer' ? commands.editTransfer : commands.editEntry,
            { id: record.id, limitYear: Number(box.value) === year ? '' : Number(box.value) },
            { doing: 'Saving…', title: 'Reconciled entry', action: 'Change it' });
          if (!result.ok && result.code !== 'cancelled') say(app.gateway.refusal(result));
          return result.ok;
        },
      });
    }, { class: 'button small' });
  }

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
      const what = `${row.date} ${row.payee || '(no payee)'} ${money(row.amountCents)}${
        row.sats ? `, ${formatSats(row.sats)}` : ''}`;
      // A reconciled one, or a paycheck's, is asked about by the command itself.
      if (row.status !== 'reconciled' && !row.paycheckId && !await dialog({
        title: row.type === 'transfer' ? 'Delete this transfer?' : 'Delete this entry?', action: 'Delete', danger: true,
        body: [el('p', {}, what), row.type === 'transfer' && el('p', {}, 'It is taken out of both accounts.')],
      })) return;
      const result = await app.gateway.writeAsking(ifUnchanged(commands.deleteEntry, id, asked), { id },
        { doing: 'Deleting…', title: row.status === 'reconciled' ? 'Reconciled entry' : 'Part of a paycheck',
          action: 'Delete', describe: () => [what] });
      // Changed since the question: ask again, about what is there now.
      if (result.code === 'changed-elsewhere') {
        await app.reload();
        continue;
      }
      if (result.ok) {
        if (editing?.id === id) editing = null;
        if (touched?.id === id) touched = null;
        drawRows();
        saidOff(result);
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
  function withStatements(data, shown, all, held, wanted = () => true) {
    if (held.text || held.categoryId || held.status) return shown.map(row => ({ row }));
    const lines = statementsOf(data, accountId)
      .filter(l => wanted(l.statementDate) && (!held.dateFrom || l.statementDate >= held.dateFrom) && (!held.dateTo || l.statementDate <= held.dateTo))
      .reverse();
    const found = [];
    for (const row of shown) {
      while (lines.length && lines[0].statementDate >= row.date) found.push({ line: lines.shift() });
      found.push({ row });
    }
    if (all) found.push(...lines.map(line => ({ line })));
    return found;
  }

  // A computed line, not an entry: what the rows above it start from.
  function startNode({ label, cents }) {
    return el('li', { class: 'row start-line' },
      el('span', { class: 'r-what' }, label),
      el('span', { class: 'r-balance' }, figure(cents)));
  }

  // The rows and statement lines, with a heading over each open year and the starting balance under the years it
  // starts. `all` is whether these are the oldest there are to show.
  function yearNodes(items, all, held, labels) {
    const nodes = [];
    const headed = new Set();
    const narrowed = held.text || held.categoryId || held.status;
    let start = scope || narrowed ? null : years.start;
    if (start && ((held.dateFrom && start.before < held.dateFrom)
      || (held.dateTo && start.before > held.dateTo))) start = null;
    for (const { row, line } of items) {
      const date = row ? row.date : line.statementDate;
      if (start && date < start.before) {
        nodes.push(startNode(start));
        start = null;
      }
      const year = date.slice(0, 4);
      if (years.open.has(year) && !headed.has(year) && (!scope || scope === 'all')) {
        headed.add(year);
        nodes.push(el('li', { class: 'year-head' }, el('h3', {}, `${year}: ${years.open.get(year)} left to reconcile`)));
      }
      nodes.push(row ? rowNode(row, labels) : statementNode(line));
    }
    if (start && all) nodes.push(startNode(start));
    return { nodes, headed };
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
      const others = accountList(app.data()).filter(a => a.id !== accountId && a.type !== 'bitcoin');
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

  // ---- export and print
  async function exportCsv() {
    const scope = select('scope', [['one', `${view.account.name} only`], ['all', 'All accounts']], 'one');
    const held = app.filters.get();
    await dialog({
      title: 'Export CSV', action: 'Download',
      body: [field('Accounts', scope), el('p', {}, `${filterWords(held).join(' ')}`),
        el('p', { class: 'note' }, 'For a spreadsheet. It is made on this device and sent nowhere. It is not a backup.')],
      submit: () => {
        const all = scope.value === 'all';
        const made = registerCsv(app.data(), { accountId: all ? '' : accountId, filters: held });
        if (made.leftOut) {
          notice.textContent = `${made.leftOut} ${made.leftOut === 1 ? 'entry belongs' : 'entries belong'} to no `
            + 'account here and is not in the file.';
        }
        const name = all ? 'all-accounts' : view.account.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
        app.download(made.text, `register-${name || 'account'}-${today()}.csv`, 'text/csv;charset=utf-8');
        return true;
      },
    });
  }

  // What narrows the rows, in words.
  function filterWords(held) {
    const labels = categoryLabels(app.data());
    const parts = [
      held.text.trim() && `Search “${held.text.trim()}”.`,
      held.categoryId === NO_CATEGORY ? 'No category.' : held.categoryId && `Category ${labels.get(held.categoryId) ?? 'missing'} and under.`,
      held.status && `Mark: ${held.status}.`,
    ].filter(Boolean);
    const dates = held.dateFrom && held.dateTo ? `From ${held.dateFrom} to ${held.dateTo}.`
      : held.dateFrom ? `From ${held.dateFrom}.` : held.dateTo ? `Up to ${held.dateTo}.` : 'All dates.';
    return [dates, ...(parts.length ? parts : ['No search or filters on text, category or mark.'])];
  }

  // Every row that passes, not only those on screen.
  function printView() {
    const data = app.data();
    const held = app.filters.get();
    const labels = categoryLabels(data);
    const passed = filterRows(data, view.rows, held);
    const rows = withStatements(data, [...passed.rows].reverse(), true, held).map(({ row, line }) => {
      if (line) return [line.statementDate, `Statement reconciled on ${today(new Date(line.reconciledAt))}`,
        '', '', '', '', '', '', ...(isCoin() ? [''] : [])];
      const transfer = row.type === 'transfer';
      const category = row.budgetTransfer ? row.category : transfer ? [row.category, row.chargeCents > 0
        && `charge ${money(row.chargeCents)}, ${labels.get(row.chargeCategoryId) ?? 'missing category'}`]
        .filter(Boolean).join(', ') : row.splits.length > 1
        ? row.splits.map(s => `${labels.get(s.categoryId) ?? 'missing category'} ${
          money((row.amountCents < 0 ? 0 - s.amountCents : s.amountCents) || 0)}`).join(', ')
        : row.category || 'No category';
      const out = row.amountCents < 0;
      return [row.date, row.named || row.payee || (transfer ? 'a missing account' : '(no payee)'), category, row.memo,
        out ? money(0 - row.amountCents) : '', out ? '' : money(row.amountCents),
        row.status === 'unreconciled' ? '' : row.status,
        ...(isCoin() ? [formatSats(row.sats), formatSats(row.runningSats)] : [money(row.runningCents)])];
    });
    return {
      title: `${view.account.name}: register`,
      notes: [filterWords(held).join(' '), `${passed.shown} of ${passed.total} entries, newest first. `
        + `${figure(isCoin() ? view.balanceSats : view.balanceCents)} now. Printed ${today()}.`],
      tables: [table('', [['Date', 'date'], 'Payee', 'Category', 'Memo', ['Out', 'num'], ['In', 'num'], ['Mark', 'date'],
        ...(isCoin() ? [['Bitcoin', 'num'], ['Bitcoin balance', 'num']] : [['Balance', 'num']])], rows)],
    };
  }

  // ---- rows
  function rowNode(row, labels) {
    if (editing?.id === row.id) return el('li', { class: 'row editing', 'data-id': row.id }, editing.form.node);
    const transfer = row.type === 'transfer';
    // The other account of a transfer is its payee; Out or In says which way it went.
    const payee = transfer ? row.payee || 'a missing account' : row.named || row.payee;
    const category = transfer || row.budgetTransfer ? row.category : row.splits.length > 1
      // In the direction of the row, as they are typed.
      ? row.splits.map(s => `${labels.get(s.categoryId) ?? 'missing category'} ${
        money((row.amountCents < 0 ? 0 - s.amountCents : s.amountCents) || 0)}`).join(', ')
      : row.category || 'No category';
    // On a Bitcoin account the figures are the Bitcoin's, with the trade's dollars beside them.
    const moved = isCoin() ? row.sats : row.amountCents;
    const out = moved < 0;
    const said = isCoin() ? formatSats : money;
    return el('li', { class: 'row', 'data-id': row.id },
      picker.mark(row, payee || '(no payee)'),
      el('div', { class: 'r-what' },
        el('strong', {}, payee || '(no payee)'),
        row.named && el('span', { class: 'r-category' }, `Bank text: ${row.payee}`),
        category && el('span', { class: 'r-category' }, category),
        row.memo && el('span', { class: 'note' }, row.memo),
        isCoin() && row.amountCents !== 0 && el('span', { class: 'note' },
          `${row.amountCents > 0 ? 'Paid' : 'Received'} ${money(Math.abs(row.amountCents))}`),
        row.chargeCents > 0 && el('span', { class: 'note' },
          `Charge ${money(row.chargeCents)}, ${labels.get(row.chargeCategoryId) ?? 'missing category'}`),
        row.status !== 'unreconciled' && el('span', { class: 'badge' },
          row.status === 'reconciled' ? '✓✓ reconciled' : '✓ cleared'),
        row.beforeOpening && el('span', { class: 'badge warn' }, 'before the opening date')),
      el('span', { class: `r-amount ${out ? 'out' : 'in'}` },
        el('span', { class: 'r-label' }, row.budgetTransfer ? '' : out ? 'Out ' : 'In '), said(out ? 0 - moved : moved)),
      el('span', { class: 'r-balance' }, el('span', { class: 'r-label' }, isInvestment() ? 'Value ' : 'Balance '),
        said(isCoin() ? row.runningSats : row.runningCents)),
      el('div', { class: 'r-actions' },
        row.paycheckId && button(`Paycheck, ${row.paycheckDate}`, () => app.openPaycheck(row.paycheckId),
          { class: 'button small' }),
        view.account.type === 'hsa' && !transfer && row.amountCents > 0 && (row.flow === 'match' || !row.flow)
          && button(row.flow === 'match' ? 'Not employer money' : 'Employer money',
            () => employerMoney(row, row.flow !== 'match'), { class: 'button small' }),
        yearButton(row),
        row.status === 'reconciled' && button('Unreconcile', () => unreconcile(row),
          { class: 'button small', 'aria-label': `Unreconcile ${row.date} ${payee}` }),
        button('Edit', () => startEdit(row), { class: 'button small', 'data-action': 'edit', 'aria-label': `Edit ${row.date} ${payee}` }),
        !row.flow && !row.isCoin && !row.budgetTransfer && !isCoin() && button('Repeat', () => ruleDialog(app, { entry: app.data().entries.find(r => r.id === row.id) }),
          { class: 'button small', 'data-action': 'repeat', 'aria-label': `Repeat ${row.date} ${payee}` }),
        button('Delete', () => remove(row), { class: 'button small danger', 'aria-label': `Delete ${row.date} ${payee}` })));
  }

  function drawRows() {
    const data = app.data();
    const held = app.filters.get();
    // Over every year at once, to say what passes outside those shown.
    const found = filterRows(data, view.rows, held);
    const scoped = view.rows.filter(row => inScope(row.date));
    const passed = found.rows.filter(row => inScope(row.date));
    const elsewhere = found.rows.length - passed.length;
    // Newest first.
    const rows = [...passed].reverse();
    const shown = rows.slice(0, limit);
    // An open edit stays, whatever the filters or the year say.
    const stray = editing && !shown.some(r => r.id === editing.id)
      ? rowsById().get(editing.id) ?? editing.row : null;
    const labels = categoryLabels(data);
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const all = rows.length <= limit;
    picker.drawn(view.rows, shown, !isCoin() && !isInvestment());
    const { nodes, headed } = yearNodes(withStatements(data, shown, all, held, inScope), all, held, labels);
    list.replaceChildren(...(stray ? [rowNode(stray, labels)] : []), ...nodes);
    if (focused?.isConnected) focused.focus({ preventScroll: true });
    more.hidden = all;
    const narrowed = Boolean(held.text.trim() || held.categoryId || held.status || held.dateFrom || held.dateTo);
    const active = narrowed && passed.length !== scoped.length;
    filterTitle.textContent = `Search and filter${active ? ` (on: ${passed.length} of ${scoped.length} shown)` : ''}`;
    setupButton.hidden = data.entries.some(r => !r.deletedAt);
    const none = !view.rows.length ? 'No entries yet.' : scope && scope !== 'all' ? `No entries in ${scope}.`
      : `No entries in ${thisYear()} yet.`;
    count.textContent = active && !passed.length ? 'No entry passes the filters.' : !scoped.length ? none
      : !all ? `Newest ${limit} of ${rows.length}.` : '';

    const closedYear = years.closed.find(y => y.year === scope);
    yearNote.textContent = closedYear ? `${scope}: ${startLabel(view, scope).replace(/^./, c => c.toLowerCase())}, ${
      figure(closedYear.startCents)}; ending balance, 31 December ${scope}, ${figure(closedYear.endCents)}.`
      // Open years whose headings are further down than the rows shown.
      : [...years.open].filter(([year]) => !scope && !narrowed && !headed.has(year))
        .map(([year, left]) => `${year}: ${left} left to reconcile.`).join(' ');

    const others = years.closed.map(y => y.year);
    const outside = scope !== 'all' && narrowed && (scope || others.length);
    elsewhereSlot.replaceChildren(...(outside ? [el('p', { class: 'note' }, `${scope ? `Only ${scope} is included`
      : `Earlier years (${others.join(', ')}) are not included`}: ${elsewhere} more ${
      elsewhere === 1 ? 'passes' : 'pass'} ${scope ? 'in other years' : 'there'}. `,
    button('Search all years', () => showYear('all'), { class: 'button small' }))] : []));

    notice.textContent = '';
    if (touched) {
      if (!rowsById().has(touched.id)) {
        // Said only if it is still there, in another account: one deleted here or in another tab says nothing.
        const record = liveIds(data, manifest).get('entries').has(touched.id)
          && data.entries.find(r => r.id === touched.id);
        if (record) {
          const other = [record.accountId, record.fromAccountId, record.toAccountId].find(Boolean);
          const account = data.accounts.find(a => a.id === other);
          notice.textContent = `${touched.what} is now in ${account?.name ?? 'another account'}.`;
        }
      } else if (!found.rows.some(r => r.id === touched.id)) {
        notice.textContent = `${touched.what} is hidden by the filters.`;
      } else if (!passed.some(r => r.id === touched.id)) {
        const { date } = rowsById().get(touched.id);
        notice.textContent = scopeOf(date) ? `${touched.what} is in ${scopeOf(date)}, under Previous years.`
          : `${touched.what} is in the current register.`;
      } else if (!shown.some(r => r.id === touched.id)) {
        notice.textContent = `${touched.what} is further down the list.`;
      }
    }
    if (reopened) notice.textContent = [reopened, notice.textContent].filter(Boolean).join(' ');
  }

  function drawHeader() {
    const { account, balanceCents } = view;
    header.replaceChildren(
      el('a', { href: '#', class: 'back' }, '‹ Accounts'),
      el('div', { class: 'title' }, el('h2', {}, account.name),
        account.status === 'closed' && closedTag(), ' ',
        el('span', { class: 'note' }, TYPE_NAMES[account.type])),
      el('p', { class: 'balance' }, figure(isCoin() ? view.balanceSats : balanceCents)),
      el('div', { class: 'actions' },
        el('a', { href: `#r/${accountId}`, class: 'button small' }, 'Reconcile'),
        account.status !== 'closed' && !isCoin() && !isInvestment()
          && button('Import bank file', () => app.startImport(accountId), { class: 'button small' }),
        account.status !== 'closed' && account.type === 'hsa'
          && actionButton('Add contribution', () => contributionDialog(app, account).then(() => app.refresh())),
        account.status !== 'closed' && isInvestment() && [
          actionButton('Update value', () => updateValueDialog(app, account).then(() => app.refresh())),
          actionButton('Add contribution', () => contributionDialog(app, account).then(() => app.refresh()))],
        account.status !== 'closed' && isCoin() && [
          actionButton('Record Bitcoin', () => bitcoinDialog(app, account).then(() => app.refresh())),
          actionButton('Set price', () => priceDialog(app, account).then(() => app.refresh()))],
        account.status !== 'closed' && REVERSIBLE.includes(account.type) && view.rows.length > 0
          && button('Money in and out are reversed', async () => {
            if (await reverseDialog(app, accountId)) notice.textContent = 'Money in and out were turned round. Check the balance.';
          }, { class: 'button small' }),
        button('Export CSV', exportCsv, { class: 'button small' }),
        button('Print', () => app.print(), { class: 'button small' }),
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

  // The year on view is no longer closed: back to the register, saying so.
  function readYears(data) {
    years = taxYears(view, statementsOf(data, accountId), thisYear());
    reopened = '';
    // With nothing closed there is no choice left to leave "All years" by.
    if (scope === 'all' && !years.closed.length) scope = '';
    if (!scope || scope === 'all' || years.closed.some(y => y.year === scope)) return;
    const left = years.open.get(scope);
    if (left) reopened = `${scope} is back in the register: ${left} left to reconcile.`;
    scope = '';
  }

  // False if the account is not there.
  function refresh() {
    const data = app.data();
    view = registerView(data, accountId);
    if (!view) return false;
    drawHeader();
    summarySlot.replaceChildren(...(isInvestment() ? investmentSummary(data, view.account, thisYear())
      : isCoin() ? bitcoinSummary(data, view.account) : []));
    if (checked.data !== data) checked = { data, found: warnings(data) };
    warningSlot.replaceChildren(warningBox(warningLines(data, checked.found, accountId)));
    drawClosed();
    readYears(data);
    if (app.uncategorisedAsked === accountId) {
      scope = years.closed.length ? 'all' : '';
      app.uncategorisedAsked = null;
    }
    drawYears();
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
    if (!row) return;
    if (!inScope(row.date)) showYear(scopeOf(row.date));
    await startEdit(row);
  }

  // `pending`: an open edit holds a change that is only in this page.
  return { node, refresh, noteAdded, pending, edit, printView };
}
