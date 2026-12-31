// Importing a bank file: the file, the institution, the account (which may be a new one), its columns (CSV) or statement
// (OFX), a preview of every row with its choice, and one Import. The file and the choices are kept for the tab until
// Import or Cancel.
// Rows are redrawn one at a time, so that a category box in use stays.

import { DATE_FORMATS, MAX_BYTES, mapRows, readBankFile } from '../bankfile.js';
import { findProfile, planImport } from '../importing.js';
import { bitcoinAccount, importWithAccounts, matchAccount, typeFromFile } from '../importaccount.js';
import {
  CLASS_WORDS, actionOf, chosen, dateChoices, itemFlags, itemMark, keptFile, moneyWords, sampleRows, startingProfile,
  tally, usableColumns, withColumn,
} from '../importpreview.js';
import { resolveName } from '../forms.js';
import { searchCategories } from '../suggest.js';
import { accountList, categoryLabels } from '../view.js';
import { makeAccount } from '../schema.js';
import { TYPE_NAMES, money } from '../wording.js';
import { categoryBox } from './category.js';
import { newAccountFields } from './newaccount.js';
import { combo } from './combo.js';
import { button, dialog, el, field, select } from './dom.js';
import { warningBox, warningLines } from './records.js';

const PAGE = 100;
const UNDO_NOTE = 'One Undo in the list of unsaved changes takes back the whole import. It needs a file that Quick Save '
  + 'writes to: there is none in a register never saved, or where Quick Save only downloads.';
const COLUMNS = [['dateCol', 'Date'], ['payeeCol', 'Payee'], ['memoCol', 'Memo'], ['amountCol', 'Amount (one column)'],
  ['outflowCol', 'Money out column'], ['inflowCol', 'Money in column'], ['idCol', 'Bank ID'], ['statusCol', 'Status'],
  ['categoryCol', 'Category'], ['balanceCol', 'Balance after each row']];
const ACTION_WORDS = { match: 'Match', add: 'Add as new', skip: 'Skip' };
const FILE_TYPES = { CHECKING: 'Checking', SAVINGS: 'Savings', CREDITCARD: 'Credit card', CREDITLINE: 'Credit line', MONEYMRKT: 'Money market' };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const where = held => (held.line !== undefined ? `Line ${held.line}` : `Transaction ${held.index}`);

export function importScreen(app) {
  // `typed`: the institution was typed or picked for this file. `picked`: so was the account (`accountId` 'new' is one
  // to be made). Otherwise both follow the file.
  const blank = () => ({
    institution: '', typed: false, accountId: '', picked: false, why: '', statement: null, profile: null, remembered: false,
    choices: {}, seen: [], account: {}, bitcoin: {},
  });
  let file = app.imports.file();
  let state = { ...blank(), ...app.imports.state() };
  let fileKept = true;
  let kept = true;
  // The rows of the file as chosen: {ok, rows, held, reason}; and the plan over the data it was made from.
  let read = null;
  let plan = null;
  let planned = null;
  // After an import: what it did.
  let done = null;
  let importing = false;
  let limit = PAGE;
  let heldLimit = PAGE;
  let onlyUndecided = false;
  const rowNodes = new Map();
  // What the new-account fields came to: the accounts to make with the import.
  let accounts = { why: '' };

  const keep = () => {
    kept = app.imports.setState(state) && fileKept;
  };

  const newAccount = newAccountFields({
    state: () => state,
    changed: rows => {
      if (rows) {
        // A row recorded as a transfer has no category.
        for (const item of plan?.items ?? []) {
          const choice = item.row.bitcoin && state.choices[item.index];
          if (choice) {
            delete choice.categoryId;
            delete choice.categoryText;
          }
        }
        drawList();
      }
      keep();
      drawFooter();
    },
  });
  const head = el('div', { class: 'register-head' }, el('a', { href: '#', class: 'back' }, '‹ Accounts'),
    el('div', { class: 'title' }, el('h2', {}, 'Import bank file')));
  const notice = el('p', { class: 'notice', role: 'status' });
  const problem = el('p', { class: 'problem', role: 'alert' });
  const source = el('div', { class: 'import-source' });
  const fileLine = el('div');
  const columns = el('div');
  const summary = el('div');
  const tools = el('div');
  const list = el('ol', { class: 'rows import-rows' });
  const more = button('Show more', () => {
    limit += PAGE;
    drawList();
  });
  const footer = el('div', { class: 'import-end' });
  const result = el('div');
  const work = el('div', {}, source, columns, problem, summary, newAccount.bitcoinNode, tools, list, more,
    footer);
  const node = el('section', { class: 'register importing' }, head, notice, result, work);

  // ---- where it goes

  const institutions = () => [...new Set((app.data().importProfiles ?? []).filter(p => !p.deletedAt).map(p => p.institution))]
    .sort((a, b) => a.localeCompare(b));

  // The name is settled: the columns remembered for it, if any, replace those on show.
  let settled = state.institution;
  function settle() {
    if (settled === state.institution) return;
    settled = state.institution;
    const start = file?.format === 'csv' && state.institution.trim()
      && startingProfile(app.data(), state.institution, file.table);
    if (start?.remembered) {
      Object.assign(state, start);
      startOver();
    } else if (autoAccount()) startOver();
    else drawGate();
  }

  // Chooses the account the file seems to be for, unless the user has chosen. True if that changed it.
  function autoAccount() {
    if (state.picked) return false;
    const rows = readRows();
    const statement = file?.format === 'ofx' ? file.statements[state.statement] : null;
    const found = matchAccount(app.data(), {
      institution: state.institution, type: state.account.type ?? typeFromFile(statement?.accountType),
      rows: rows?.ok ? rows.rows : [],
    });
    state.why = found.why;
    if (found.id === state.accountId) return false;
    state.accountId = found.id;
    state.choices = {};
    state.seen = [];
    return true;
  }

  const institution = combo({
    name: 'institution', label: 'Institution', value: state.institution,
    options: typed => institutions().filter(name => name.toLowerCase().includes(typed.trim().toLowerCase()))
      .map(label => ({ label })),
    onType: typed => {
      state.institution = typed;
      state.typed = true;
      keep();
      drawGate();
    },
    onPick: item => {
      institution.set(item.label);
      state.institution = item.label;
      state.typed = true;
      settle();
      keep();
    },
    onLeave: settle,
  });

  const account = select('accountId', [], '');
  account.addEventListener('change', () => {
    state.accountId = account.value;
    state.picked = account.value !== '';
    state.why = '';
    notice.textContent = '';
    startOver();
  });
  const fileInput = el('input', { type: 'file', name: 'bankFile', accept: '.csv,.ofx,.qfx,.qbo,.CSV,.OFX,.QFX,.QBO,.txt,text/csv', class: 'file-input' });
  const fileField = field('Bank file (CSV, OFX, QFX or QBO)', fileInput);
  const whyAccount = el('p', { class: 'note' });
  const gateNote = el('p', { class: 'note' });
  source.append(fileField, fileLine, institution.node, field('Account', account), whyAccount, newAccount.node, gateNote);

  function drawAccounts() {
    const open = accountList(app.data());
    account.replaceChildren(...(open.length ? [el('option', { value: '' }, 'Choose…')] : []),
      ...open.map(a => el('option', { value: a.id }, `${a.name} (${TYPE_NAMES[a.type]})`)),
      el('option', { value: 'new' }, 'New account'));
    account.value = state.accountId;
    whyAccount.textContent = state.why;
  }

  function drawGate() {
    gateNote.textContent = !file ? 'Choose the bank’s file first.'
      : !state.institution.trim() ? 'Enter the institution: the bank or company the file is from.'
        : !state.accountId ? 'Choose the account.' : '';
    drawFooter();
  }

  fileInput.addEventListener('change', async () => {
    const picked = fileInput.files?.[0];
    fileInput.value = '';
    if (!picked) return;
    notice.textContent = '';
    let found;
    try {
      found = picked.size > MAX_BYTES ? { ok: false, reason: 'This file is larger than 20 MB.' }
        : readBankFile(new Uint8Array(await picked.arrayBuffer()));
    } catch {
      found = { ok: false, reason: 'That file could not be read.' };
    }
    file = found.ok ? keptFile(picked.name, found) : null;
    const { institution: had, typed, accountId, picked: chose } = state;
    state = { ...blank(), institution: had, typed, ...(chose && { accountId, picked: true }) };
    fileKept = app.imports.setFile(file);
    if (file?.format === 'ofx' && file.statements.length === 1) state.statement = 0;
    // What the file says of its institution replaces one carried over from the last file, not one typed for this.
    const said = !typed && file && institutionOf(file);
    if (said) {
      state.institution = said;
      institution.set(said);
    }
    if (file?.format === 'csv') Object.assign(state, startingProfile(app.data(), state.institution, file.table));
    settled = state.institution;
    autoAccount();
    startOver();
    if (!found.ok) problem.textContent = `Nothing was read. ${found.reason}`;
    else if (!fileKept) notice.textContent = 'This browser cannot keep the preview over a reload. Finish it before leaving the page.';
  });

  // An OFX file names it; a CSV layout remembered for one institution alone is taken to be that one's.
  function institutionOf(found) {
    if (found.format === 'ofx') return found.statements[0]?.org ?? '';
    const known = institutions().filter(name => findProfile(app.data(), name, found.table.header));
    return known.length === 1 ? known[0] : '';
  }

  // The rows or the account changed: earlier choices are about something else.
  function startOver() {
    state.choices = {};
    state.seen = [];
    limit = PAGE;
    heldLimit = PAGE;
    onlyUndecided = false;
    drawAll();
    keep();
  }

  // ---- the file

  function readRows() {
    if (!file) return null;
    if (file.format === 'ofx') {
      const statement = file.statements[state.statement];
      return statement ? { ok: true, rows: statement.rows, held: statement.held } : null;
    }
    return state.profile ? mapRows(file.table, state.profile) : null;
  }

  function statementWords(statement) {
    return `${FILE_TYPES[statement.accountType] ?? statement.accountType ?? 'Account'}${
      statement.accountId ? ` ending ${statement.accountId}` : ''}${statement.currency ? `, ${statement.currency}` : ''}`;
  }

  function drawFile() {
    if (!file) {
      fileLine.replaceChildren();
      return;
    }
    const lines = [el('p', {}, el('strong', {}, file.name))];
    if (file.format === 'ofx') {
      if (file.statements.length > 1) {
        const pick = select('statement', [['', 'Choose…'], ...file.statements.map((s, i) => [String(i),
          `${statementWords(s)}: ${plural(s.rows.length + s.held.length, 'row')}`])], String(state.statement ?? ''));
        pick.addEventListener('change', () => {
          state.statement = pick.value === '' ? null : Number(pick.value);
          state.account = {};
          autoAccount();
          startOver();
        });
        lines.push(field('This file holds several statements. Which one?', pick));
      }
      const statement = file.statements[state.statement];
      if (statement) {
        const chosenAccount = app.data().accounts.find(a => a.id === state.accountId);
        const into = state.accountId === 'new' ? 'a new account'
          : chosenAccount ? `${chosenAccount.name} (${TYPE_NAMES[chosenAccount.type]})` : 'no account chosen';
        lines.push(el('p', { class: 'file-account' }, `The file is for: ${statementWords(statement)}. Importing into: ${into}.`));
      }
    }
    fileLine.replaceChildren(...lines);
  }

  const columnsBox = el('details', { class: 'filters' });
  function drawColumns() {
    if (file?.format !== 'csv' || !state.profile) {
      columns.replaceChildren();
      return;
    }
    const { table } = file;
    const { profile } = state;
    const names = usableColumns(table.header);
    const change = (next, name) => {
      state.profile = next;
      autoAccount();
      startOver();
      columnsBox.querySelector(`[name=${name}]`)?.focus();
    };
    const picks = COLUMNS.map(([key, label]) => {
      const pick = select(key, [['', 'None'], ...names.map(name => [name, name])], profile[key] ?? '');
      pick.addEventListener('change', () => change(withColumn(table, state.profile, key, pick.value), key));
      return field(label, pick);
    });
    const dates = dateChoices(table, profile.dateCol);
    const offered = dates.candidates.length ? dates.candidates : DATE_FORMATS;
    const format = select('dateFormat', [['', 'Choose…'], ...offered.map(one => [one, one])], profile.dateFormat ?? '');
    format.addEventListener('change', () => change({ ...state.profile, dateFormat: format.value || null }, 'dateFormat'));
    const invert = el('input', { type: 'checkbox', name: 'invertSign' });
    invert.checked = Boolean(profile.invertSign);
    invert.addEventListener('change', () => change({ ...state.profile, invertSign: invert.checked }, 'invertSign'));
    const rows = read?.ok ? sampleRows(read.rows) : [];
    columnsBox.replaceChildren(...[
      el('summary', {}, state.remembered ? 'Columns (as remembered)' : 'Columns (check these)'),
      el('div', { class: 'column-fields' }, picks, field('Date format', format)),
      !profile.dateFormat && el('p', { class: 'problem' }, dates.reason ?? 'Choose how the dates are written.'),
      profile.amountCol && el('label', { class: 'check' }, invert, 'Invert: money in and money out are the wrong way round'),
    ].filter(Boolean));
    if (!state.remembered || !read?.ok) columnsBox.open = true;
    const ignored = read?.ok && read.ignoredIds && el('p', { class: 'problem' },
      `The column "${profile.idCol}" repeats a value on rows with different dates or amounts, so it is not used as the Bank ID.`);
    columns.replaceChildren(columnsBox, ...(ignored ? [ignored] : []), ...(rows.length ? [el('div', { class: 'samples' },
      el('p', { class: 'note' }, 'Sample rows. Check that money in and money out are the right way round.'),
      el('ul', {}, rows.map(row => el('li', {}, `${row.date} ${row.payee || '(no payee)'}: `,
        el('strong', {}, moneyWords(row.cents))))))] : []));
  }

  // ---- the plan

  // Works the plan out on the data as it is, and drops only the choices whose row now means something else.
  function replan() {
    planned = app.data();
    plan = null;
    if (state.accountId && state.accountId !== 'new' && !accountList(planned).some(a => a.id === state.accountId)) {
      state.accountId = '';
      state.picked = false;
      state.choices = {};
      state.seen = [];
      notice.textContent = 'That account is closed or gone. Choose another; the file is still here.';
    }
    read = readRows();
    if (!read?.ok || !state.accountId) return [];
    let over = planned;
    let into = state.accountId;
    if (into === 'new') {
      // Stands in for the account to be made, under the ID it will have, so that the rows can be looked at first.
      into = state.account.id ??= crypto.randomUUID();
      const standIn = makeAccount({
        name: `new ${into}`, type: 'checking', openingBalanceCents: 0, openingDate: '1900-01-01',
      }, new Date(), into);
      over = { ...planned, accounts: [...planned.accounts, standIn] };
    }
    const found = planImport(over, into, read.rows);
    if (!found.ok) {
      problem.textContent = found.message;
      return [];
    }
    plan = found;
    const usable = new Set(searchCategories(planned, '', { charge: true }).map(c => c.id));
    const changed = [];
    const marks = plan.items.map(itemMark);
    for (const item of plan.items) {
      const choice = state.choices[item.index];
      if (state.seen.length && state.seen[item.index] !== marks[item.index]) {
        changed.push(item);
        if (choice) delete choice.action;
      }
      if (choice?.categoryId && !usable.has(choice.categoryId)) {
        delete choice.categoryId;
        if (!changed.includes(item)) changed.push(item);
      }
    }
    state.seen = marks;
    if (changed.length) {
      const named = changed.slice(0, 8).map(item => `${item.row.date} ${item.row.payee || '(no payee)'}`).join('; ');
      notice.textContent = `The register has changed since the preview. Look again at ${plural(changed.length, 'row')}: ${
        named}${changed.length > 8 ? '; and others' : ''}.`;
    }
    return changed.map(item => item.index);
  }

  const choiceOf = index => (state.choices[index] ??= {});

  function targetWords(item) {
    const { target } = item;
    const data = app.data();
    const record = data.entries.find(r => r.id === target.id);
    const name = id => data.accounts.find(a => a.id === id)?.name ?? 'a missing account';
    let who = target.payee || '(no payee)';
    if (target.type === 'transfer') {
      who = target.side === 'from' ? `Transfer to ${name(record?.toAccountId)}` : `Transfer from ${name(record?.fromAccountId)}`;
    }
    if (item.class === 'moved') who += ` (in ${name(record?.accountId ?? record?.fromAccountId)})`;
    return `${target.date} ${who}: ${moneyWords(target.cents)}`;
  }

  function categoryPart(item) {
    const slot = el('div', { class: 'import-category' });
    const choice = state.choices[item.index];
    const id = choice?.categoryId !== undefined ? choice.categoryId : item.categoryId;
    const text = choice?.categoryText ?? (id ? categoryLabels(app.data()).get(id) ?? '' : '');
    const wrong = el('p', { class: 'field-problem', role: 'alert' });
    const sayWrong = () => {
      wrong.textContent = state.choices[item.index]?.categoryText === undefined ? ''
        : 'This names no category. Pick one, or clear the box.';
    };
    const open = () => {
      const box = categoryBox(app, {
        name: `category-${item.index}`, text, charge: true,
        onChange: (categoryId, typed) => {
          const held = choiceOf(item.index);
          if (typed.trim() && !categoryId) held.categoryText = typed;
          else {
            delete held.categoryText;
            held.categoryId = categoryId || null;
          }
          sayWrong();
          keep();
          drawFooter();
        },
      });
      sayWrong();
      slot.replaceChildren(box.node, wrong);
      return box;
    };
    if (choice?.categoryText !== undefined) open();
    else {
      slot.replaceChildren(button(`Category: ${text || 'Uncategorised'}`, () => open().text.focus(),
        { class: 'button small category-open' }));
    }
    return slot;
  }

  // Where the amounts differ, each way of matching says which one the entry keeps.
  function actionWords(item, value) {
    if (item.class !== 'repeating' || item.target.cents === item.row.cents) return ACTION_WORDS[value];
    if (value === 'match-bank') {
      return `Match and change the amount from ${money(Math.abs(item.target.cents))} to ${money(Math.abs(item.row.cents))}`;
    }
    return value === 'match' ? `Match and keep ${money(Math.abs(item.target.cents))}` : ACTION_WORDS[value];
  }

  function choicePart(item) {
    const action = actionOf(item, state.choices[item.index]);
    const set = next => {
      choiceOf(item.index).action = next;
      keep();
      redrawRow(item, next);
      drawSummary();
      drawFooter();
    };
    if (item.choices.length === 1) return el('p', { class: 'note' }, 'Will be skipped.');
    // Nothing to weigh: a row that is added unless unticked, or a pending one left out unless ticked.
    if (item.default === 'add' || item.row.pending || item.row.elsewhere) {
      const box = el('input', { type: 'checkbox', name: `row-${item.index}` });
      box.checked = action === 'add';
      box.addEventListener('change', () => set(box.checked ? 'add' : 'skip'));
      return el('label', { class: 'check' }, box, 'Import this row');
    }
    return el('fieldset', { class: 'import-choice' }, el('legend', {}, action === null ? 'Choose one' : 'Choice'),
      item.choices.map(value => {
        const radio = el('input', { type: 'radio', name: `row-${item.index}`, value });
        radio.checked = action === value;
        radio.addEventListener('change', () => set(value));
        return el('label', { class: 'check' }, radio, actionWords(item, value));
      }));
  }

  function fillRow(li, item) {
    const { row } = item;
    const action = actionOf(item, state.choices[item.index]);
    li.setAttribute('class', `row import-row${action === null ? ' undecided' : ''}`);
    li.replaceChildren(
      el('div', { class: 'import-head' },
        el('span', { class: 'r-date' }, row.date),
        el('strong', {}, row.payee || '(no payee)'),
        el('span', { class: `import-amount ${row.cents < 0 ? 'out' : 'in'}` }, moneyWords(row.cents))),
      ...[
        row.memo && row.memo !== row.payee && el('span', { class: 'note' }, row.memo),
        el('span', { class: 'badge' }, CLASS_WORDS[item.class]),
        ...itemFlags(item).map(text => el('span', { class: 'badge warn' }, text)),
        item.target && el('div', { class: 'import-target' },
          el('span', { class: 'note' }, 'In the register: '), targetWords(item)),
        choicePart(item),
        action === 'add' && (asTransfer(row) ? el('p', { class: 'note' }, 'A transfer: not spending or income.')
          : categoryPart(item)),
      ].filter(Boolean));
  }

  const asTransfer = row => row.bitcoin && !state.bitcoin.off && state.institution.trim();

  function redrawRow(item, focus) {
    const li = rowNodes.get(item.index);
    if (!li) return;
    fillRow(li, item);
    const controls = [...li.querySelectorAll(`[name=row-${item.index}]`)];
    (controls.length > 1 ? controls.find(one => one.getAttribute('value') === focus) : controls[0])?.focus({ preventScroll: true });
  }

  // ---- the list and what goes with it

  function drawList() {
    rowNodes.clear();
    const items = plan?.items ?? [];
    const shown = onlyUndecided ? items.filter(item => actionOf(item, state.choices[item.index]) === null) : items;
    list.replaceChildren(...shown.slice(0, limit).map(item => {
      const li = el('li', {});
      rowNodes.set(item.index, li);
      fillRow(li, item);
      return li;
    }));
    more.hidden = shown.length <= limit;
    more.textContent = `Show more (${shown.length - limit} not shown)`;
  }

  // Rows that the buttons for all rows leave to be chosen one by one.
  const onItsOwn = item => item.class === 'repeating' || item.class === 'reused-id';

  function bulk(action) {
    for (const item of plan.items.filter(one => !onItsOwn(one))) {
      if (actionOf(item, state.choices[item.index]) === null && item.choices.includes(action)) choiceOf(item.index).action = action;
    }
    keep();
    drawSummary();
    drawList();
    drawFooter();
  }

  function heldPart() {
    const held = read?.ok ? read.held : [];
    if (!held.length) return null;
    return el('div', { class: 'warnings held' },
      el('p', {}, el('strong', {}, `${plural(held.length, 'row')} held back. ${held.length === 1 ? 'It' : 'They'} will not be imported.`)),
      el('ul', {}, held.slice(0, heldLimit).map(one => el('li', {}, `${where(one)}: ${one.reason} `,
        el('span', { class: 'note' }, one.cells ? one.cells.join(' | ')
          : [one.dateText, one.payee, one.memo, one.amountText].filter(Boolean).join(' | '))))),
      ...(held.length > heldLimit ? [button(`Show more held rows (${held.length - heldLimit} not shown)`, () => {
        heldLimit += PAGE;
        drawSummary();
      }, { class: 'button small' })] : []));
  }

  function drawSummary() {
    if (!plan) {
      summary.replaceChildren(...[heldPart()].filter(Boolean));
      tools.replaceChildren();
      return;
    }
    const found = tally(plan.items, state.choices);
    const pending = plan.items.filter(item => item.row.pending).length;
    const counts = Object.entries(CLASS_WORDS).filter(([cls]) => found.classes.has(cls))
      .map(([cls, words]) => `${words}: ${found.classes.get(cls)}`);
    const parts = [
      el('p', {}, `${plural(plan.items.length, 'row')} to look at. ${counts.join('. ')}.${pending ? ` Pending: ${pending}.` : ''}`),
      el('p', { class: 'import-counts' }, `To add: ${found.add}. To match: ${found.match}. To skip: ${found.skip}. Undecided: ${found.undecided}.`),
      heldPart(),
    ].filter(Boolean);
    summary.replaceChildren(...parts);
    const open = plan.items.filter(item => actionOf(item, state.choices[item.index]) === null);
    const only = el('input', { type: 'checkbox', name: 'onlyUndecided' });
    only.checked = onlyUndecided;
    only.addEventListener('change', () => {
      onlyUndecided = only.checked;
      limit = PAGE;
      drawList();
    });
    tools.replaceChildren(...[
      open.some(item => !onItsOwn(item) && item.choices.includes('match')) && button('Match all suggested', () => bulk('match'), { class: 'button small' }),
      open.some(item => !onItsOwn(item) && item.choices.includes('add')) && button('Add all as new', () => bulk('add'), { class: 'button small' }),
      (open.length || onlyUndecided) && el('label', { class: 'check' }, only, `Show only undecided (${open.length})`),
    ].filter(Boolean));
    tools.setAttribute('class', 'actions');
  }

  function drawFooter() {
    const cancel = (file || state.institution || state.picked) && button('Cancel import', cancelImport);
    accounts = newAccount.draw({
      data: app.data(), plan, read,
      statement: file?.format === 'ofx' ? file.statements[state.statement] : null,
    });
    const found = plan && tally(plan.items, state.choices);
    const go = button('Import', run, { class: 'button primary', 'data-action': 'import' });
    const adds = found && found.add > 0;
    go.disabled = !found || !plan.items.length || found.undecided > 0 || found.badCategory > 0 || !state.institution.trim()
      || Boolean(accounts.why) || (state.accountId === 'new' && !adds);
    const why = !file || !plan ? ''
      : !plan.items.length ? 'No rows can be imported.'
        : found.undecided ? `${plural(found.undecided, 'row still needs', 'rows still need')} a choice.`
          : found.badCategory ? `${plural(found.badCategory, 'row has', 'rows have')} category text that names no category.`
            : !state.institution.trim() ? 'Enter the institution.'
              : state.accountId === 'new' && !adds ? 'No row is being added, so there is no account to make.' : accounts.why;
    footer.replaceChildren(...[why && el('p', { class: 'problem why' }, why),
      file && el('p', { class: 'note' }, UNDO_NOTE),
      el('div', { class: 'actions' }, file && go, cancel)].filter(Boolean));
  }

  function drawAll() {
    problem.textContent = '';
    replan();
    drawAccounts();
    drawFile();
    drawColumns();
    if (file && read && !read.ok) problem.textContent = read.reason;
    drawSummary();
    drawList();
    drawGate();
  }

  // ---- import and cancel

  function reset() {
    app.imports.clear();
    file = null;
    state = blank();
    fileKept = true;
    kept = true;
    settled = '';
    autoAccount();
    limit = PAGE;
    heldLimit = PAGE;
    onlyUndecided = false;
    institution.set('');
  }

  async function cancelImport() {
    if (Object.keys(state.choices).length && !await dialog({
      title: 'Cancel this import?', action: 'Cancel the import', cancel: 'Keep it', danger: true,
      body: [el('p', {}, 'Nothing has been written. The choices made here are dropped.')],
    })) return;
    reset();
    notice.textContent = '';
    drawAll();
  }

  async function run() {
    if (importing || !plan) return;
    const name = state.institution.trim();
    const input = {
      plan,
      choices: chosen(plan.items, state.choices),
      // A column that was not used is not remembered: a smaller file might not show what is wrong with it.
      profile: file.format === 'csv' ? {
        institution: name, header: file.table.header, mapping: { ...state.profile, ...(read.ignoredIds && { idCol: undefined }) },
      } : { institution: name },
      importId: crypto.randomUUID(),
      account: accounts.account ?? undefined,
      bitcoin: accounts.bitcoin,
      transferTo: accounts.transferTo,
    };
    const held = read.held.length;
    importing = true;
    notice.textContent = '';
    problem.textContent = '';
    let written;
    try {
      written = await app.gateway.write(importWithAccounts, input, 'Importing…');
    } finally {
      importing = false;
    }
    if (written.ok) {
      reset();
      done = { ...written, held, institution: name, made: [input.account, input.bitcoin].filter(Boolean).map(one => one.id) };
      plan = null;
      drawDone();
      return;
    }
    // The screen's data is behind: read it again, so that what no longer applies is dropped.
    if (['changed', 'bad-category', 'bad-account', 'closed-account', 'duplicate-name'].includes(written.code)) {
      await app.reload();
      notice.textContent = `Nothing was written. ${notice.textContent || 'The register has changed since the preview. Look at the rows again.'}`;
      return;
    }
    problem.textContent = app.gateway.refusal(written);
  }

  function drawDone() {
    work.hidden = Boolean(done);
    if (!done) {
      result.replaceChildren();
      return;
    }
    const data = app.data();
    const name = data.accounts.find(a => a.id === done.accountId)?.name ?? 'the account';
    const made = data.accounts.filter(a => done.made.includes(a.id)).map(a => a.name);
    result.replaceChildren(
      el('p', { class: 'notice' }, `${made.length ? `New ${made.length === 1 ? 'account' : 'accounts'}: ${made.join(', ')}. ` : ''
      }Imported into ${name}. Added: ${done.added}. Matched: ${done.matched}. Skipped: ${done.skipped}.${
        done.carried ? ` ID added to a replacing entry: ${done.carried}.` : ''}${
        done.amountsChanged ? ` Amounts changed to the bank’s: ${done.amountsChanged}.` : ''}${
        done.held ? ` Held back and not imported: ${done.held}.` : ''}`),
      warningBox(warningLines(data, {
        duplicateNames: [], beforeOpening: [], closedWithBalance: done.closedWithBalance, doubleCounted: done.doubleCounted,
        duplicateBankIds: done.duplicateBankIds, missingReferences: done.missingReferences,
      })),
      el('p', { class: 'note' }, UNDO_NOTE),
      el('div', { class: 'actions' }, el('a', { href: `#a/${done.accountId}`, class: 'button primary' }, 'Open the register'),
        button('Import another file', () => {
          startNext();
          drawAll();
          keep();
        })));
  }

  // The next file is often from the same institution, so its name stays.
  function startNext() {
    const kept = done.institution;
    done = null;
    drawDone();
    state = { ...blank(), institution: kept };
    institution.set(kept);
    settled = kept;
    autoAccount();
  }

  // A button that asked for an import, maybe naming the account.
  function take() {
    const asked = app.importAsked;
    if (!asked) return false;
    app.importAsked = null;
    if (done) {
      startNext();
      // Everything is drawn afresh: nothing of the file just imported may stay.
      planned = null;
    }
    const { accountId } = asked;
    if (!accountId || accountId === state.accountId) return true;
    if (file && state.accountId) {
      const name = app.data().accounts.find(a => a.id === state.accountId)?.name ?? 'another account';
      notice.textContent = `An import into ${name} is under way. Import or cancel it first.`;
    } else {
      state.accountId = accountId;
      state.picked = true;
      state.why = '';
      state.choices = {};
      state.seen = [];
      keep();
    }
    return true;
  }

  function refresh() {
    // The import's own write redraws once it has answered.
    if (importing) return true;
    const asked = take();
    if (done) return true;
    // With nothing chosen and nothing to choose from, New account is what there is.
    if (!state.picked && !state.accountId) autoAccount();
    if (planned === null) {
      drawAll();
      keep();
    } else if (app.data() !== planned || asked) {
      // Another write: the choices that still apply stay, and only rows that differ are drawn again.
      const before = plan;
      problem.textContent = '';
      const changed = replan();
      drawAccounts();
      drawFile();
      if (read && !read.ok) problem.textContent = read.reason;
      drawSummary();
      const same = before && plan && before.items.length === plan.items.length && !onlyUndecided;
      if (same) {
        for (const item of plan.items) {
          const old = before.items[item.index];
          const moved = changed.includes(item.index) || JSON.stringify(old.target) !== JSON.stringify(item.target) || itemMark(old) !== itemMark(item)
            || old.nearTaken !== item.nearTaken || old.beforeOpening !== item.beforeOpening;
          if (moved && rowNodes.has(item.index)) fillRow(rowNodes.get(item.index), item);
        }
      } else drawList();
      drawGate();
      keep();
    }
    return true;
  }

  // `pending`: a file that would not come back after a reload.
  return { node, refresh, noteAdded: () => {}, pending: () => !kept && Boolean(file) };
}
