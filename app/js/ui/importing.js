import { today } from '../draft.js';
import { bankPanel } from './bankcategories.js';
import { importBank, stageBank } from '../bankcategories.js';
import { canonical } from '../../kit/records.js';
// Importing a bank file: the file, the institution, the account (which may be a new one), its columns (CSV) or statement
// (OFX), a preview of every row with its choice, and one Import. The file and the choices are kept for the tab until
// Import or Cancel.
// Rows are redrawn one at a time, so that a category box in use stays.

import { DATE_FORMATS, MAX_BYTES, mapRows, readBankFile } from '../bankfile.js';
import { fileRank, findProfile, planImport } from '../importing.js';
import { balanceThrough, importQuestion, importShift, satsThrough } from '../balance.js';
import { formatSats } from '../btc.js';
import { bothWays, csvDirection, turnedRows } from '../carddirection.js';
import { bitcoinAccount, importWithAccounts, matchAccount, typeFromFile } from '../importaccount.js';
import { statementsOf } from '../reconcile.js';
import { reversible } from '../reversal.js';
import {
  CLASS_WORDS, actionOf, chosen, classWords, dateChoices, itemFlags, itemMark, keptFile, moneyWords, paycheckNotes, sampleRows, startingProfile,
  rowMoney, runningBalances, tally, usableColumns, withColumn,
} from '../importpreview.js';
import { resolveName } from '../forms.js';
import { searchCategories } from '../suggest.js';
import { suggester } from '../learned.js';
import { accountList, categoryLabels, registerView } from '../view.js';
import { MONEY_TYPES, makeAccount, normalizePayee } from '../schema.js';
import { TYPE_NAMES, balanceText, money } from '../wording.js';
import { categoryBox, categoryFlag, typedMatch } from './category.js';
import { offer } from './suggestions.js';
import { newAccountFields } from './newaccount.js';
import { combo } from './combo.js';
import { reverseDialog } from './reverse.js';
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
    choices: {}, seen: [], account: {}, bitcoin: {}, include: {},
    // Invert as the columns were remembered with, and whether the user set it for this file and account.
    // `invertKeep`: they said that what is in the account is right, though the file looks the other way.
    invertBase: false, invertPicked: false, invertKeep: false,
  });
  let file = app.imports.file();
  let state = { ...blank(), ...app.imports.state() };
  // Kept by the version before this one, which did not note it.
  if (app.imports.state()?.invertBase === undefined) state.invertBase = Boolean(state.profile?.invertSign);
  let fileKept = true;
  let kept = true;
  // The rows of the file as chosen: {ok, rows, held, reason}; and the plan over the data it was made from.
  let read = null;
  let plan = null;
  let planned = null;
  let bank = bankPanel(app, drawAll, state.bank);
  const bankSlot = el('div');
  let mapped = {};
  let bankReview;

  function drawBank() {
    mapped = {};
    bankSlot.replaceChildren();
    if (!plan) return;
    const found = importBank(app.data(), plan, state.choices, bank.input());
    mapped = found.mapped;
    bankReview = canonical(found.review);
    const panel = bank.panel({ rows: found.rows, change: snapshot => {
      state.bank = snapshot;
      keep();
    } });
    if (panel) bankSlot.append(panel);
  }

  // After an import: what it did.
  let done = null;
  let importing = false;
  let limit = PAGE;
  let heldLimit = PAGE;
  let onlyUndecided = false;
  // "Show me": only the rows whose typed category matches nothing.
  let onlyUnmatched = false;
  const filterNote = el('div');
  const rowNodes = new Map();
  // The balance after each row, by row index, as words; and the registers it is worked out over.
  let afterRows = new Map();
  let registers = { data: null, views: new Map() };
  // What the new-account fields came to: the accounts to make with the import.
  let accounts = { why: '' };

  const keep = () => {
    kept = app.imports.setState(state) && fileKept;
  };

  const newAccount = newAccountFields({
    state: () => state,
    changed: rows => {
      // The type chosen for a new account says whether its file is judged as a card's.
      if (direct()) startOver();
      else drawDirection();
      if (rows) {
        // A row recorded as a transfer has no category.
        for (const item of plan?.items ?? []) {
          // With no Bitcoin account, a row that moves only Bitcoin cannot be added.
          if (item.row.coinOnly) {
            if (state.bitcoin.off) choiceOf(item.index).action = 'skip';
            else delete state.choices[item.index];
            continue;
          }
          const choice = item.row.bitcoin && state.choices[item.index];
          if (choice) {
            delete choice.categoryId;
            delete choice.categoryText;
          }
        }
        drawSummary();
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
  // Which way round a card's file has money in and out.
  const directionSlot = el('div', { class: 'import-direction', role: 'status' });
  const summary = el('div');
  const tools = el('div');
  const list = el('ol', { class: 'rows import-rows' });
  const more = button('Show more', () => {
    limit += PAGE;
    drawList();
  });
  const footer = el('div', { class: 'import-end' });
  const result = el('div');
  // Whether the rows are in a balance typed for an account that is already there.
  const include = el('div');
  let asked = '';
  // What decides the import, and Import itself, come before the rows, of which there may be hundreds.
  const mappingLine = el('p', { class: 'note' });
  const work = el('div', {}, source, columns, directionSlot, problem, mappingLine, summary, bankSlot, tools, include, footer, filterNote, list,
    more);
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
      begin(start);
      autoAccount();
      startOver();
    } else if (autoAccount()) startOver();
    else drawGate();
  }

  // Chooses the account the file seems to be for, unless the user has chosen. True if that changed it.
  function autoAccount() {
    if (state.picked) return false;
    const rows = readRows();
    const statement = file?.format === 'ofx' ? file.statements[state.statement] : null;
    const type = state.account.type ?? typeFromFile(statement?.accountType);
    const found = matchAccount(app.data(), {
      institution: state.institution, type,
      rows: rows?.ok ? rows.rows : [], turned: rows?.ok && file.format === 'csv' && state.profile.amountCol ? turnedRows(rows.rows) : [],
    });
    const last = file && state.institution.trim() && app.lastImport.get(state.institution);
    if (last && (!found.id || found.id === 'new') && accountList(app.data()).some(a =>
      a.id === last && MONEY_TYPES.includes(a.type) && (!type || a.type === type))) {
      found.id = last;
      found.why = 'Last imported from this institution on this device.';
    }
    state.why = found.why;
    if (found.id === state.accountId) return false;
    state.accountId = found.id;
    state.invertPicked = state.invertKeep = false;
    state.choices = {};
    state.seen = [];
    return true;
  }

  // The columns to start from, with what they were remembered with kept apart from what this account needs.
  function begin(start) {
    Object.assign(state, start, { invertBase: start.profile.invertSign, invertPicked: false, invertKeep: false });
  }

  // How the file stands to the account it is for; `applies` false for all but a CSV of one amount column into a card or loan.
  // Asked at every key typed for a new account, so it is worked out once for what it rests on.
  let judged = { data: null, file: null, key: '', found: null };
  function direction() {
    const data = app.data();
    const chosen = data.accounts.find(a => a.id === state.accountId);
    const type = chosen?.type ?? (state.accountId === 'new' ? state.account.type : undefined);
    const key = JSON.stringify([state.accountId, type, state.invertBase, { ...state.profile, invertSign: null }]);
    if (judged.data !== data || judged.file !== file || judged.key !== key) {
      judged = { data, file, key, found: csvDirection(data, {
        account: chosen, type, both: file?.format === 'csv' ? bothWays(file.table, state.profile) : null,
        remembered: Boolean(state.invertBase),
      }) };
    }
    return judged.found;
  }

  // Turns Invert on or off by the file and the account, unless the user has. True if that changed it.
  function direct() {
    if (file?.format !== 'csv' || !state.profile?.amountCol || state.invertPicked) return false;
    const { invert } = direction();
    if (Boolean(state.profile.invertSign) === invert) return false;
    state.profile = { ...state.profile, invertSign: invert };
    state.invertKeep = false;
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
    state.invertPicked = state.invertKeep = false;
    notice.textContent = '';
    startOver();
  });
  const fileInput = el('input', { type: 'file', name: 'bankFile', accept: '.csv,.ofx,.qfx,.qbo,.CSV,.OFX,.QFX,.QBO,.txt,text/csv', class: 'file-input' });
  const fileField = field('Bank file (CSV, OFX, QFX or QBO)', fileInput);
  const whyAccount = el('p', { class: 'note' });
  const gateNote = el('p', { class: 'note' });
  source.append(fileField, fileLine, institution.node, field('Account', account), whyAccount, newAccount.node, newAccount.bitcoinSlot, gateNote);

  function drawAccounts() {
    const open = accountList(app.data()).filter(a => MONEY_TYPES.includes(a.type));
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
    // What was typed for a new account before there was any file stays.
    const first = !file;
    if (!first) bank = bankPanel(app, drawAll);
    file = found.ok ? keptFile(picked.name, found) : null;
    const { institution: had, typed, accountId, picked: chose, account: held } = state;
    state = { ...blank(), institution: had, typed, ...(chose && { accountId, picked: true }),
      ...(first && accountId === 'new' && { account: held }) };
    fileKept = app.imports.setFile(file);
    if (file?.format === 'ofx' && file.statements.length === 1) state.statement = 0;
    // What the file says of its institution replaces one carried over from the last file, not one typed for this.
    const said = !typed && file && institutionOf(file);
    if (said) {
      state.institution = said;
      institution.set(said);
    }
    if (file?.format === 'csv') begin(startingProfile(app.data(), state.institution, file.table));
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
    direct();
    state.choices = {};
    state.seen = [];
    state.include = {};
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
          // The first choice of statement keeps what was typed; another one is about another account.
          if (state.statement !== null) state.account = {};
          state.statement = pick.value === '' ? null : Number(pick.value);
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

  // Why the file cannot go in this way round, or ''.
  let turnedWrong = '';
  // Says which way a card's file is read and why, and where that looks wrong.
  let drawnFor = null;
  function setInvert(on) {
    state.profile = { ...state.profile, invertSign: on };
    autoAccount();
    // After it, as another account would forget the choice. What would be chosen anyway goes on following the account.
    const { applies, invert } = direction();
    state.invertPicked = !applies || invert !== on;
    startOver();
  }
  function drawDirection() {
    const judgement = direction();
    const { applies, look, held, count } = judgement;
    const drawing = [judgement, Boolean(state.profile?.invertSign), state.invertKeep];
    if (drawnFor && drawing.every((one, i) => one === drawnFor[i])) return;
    drawnFor = drawing;
    turnedWrong = '';
    directionSlot.replaceChildren();
    if (!applies) return;
    const on = Boolean(state.profile.invertSign);
    const shows = on ? 'turned' : 'plain';
    const chosen = app.data().accounts.find(a => a.id === state.accountId);
    const other = button(on ? 'Turn Invert off' : 'Turn Invert on', () => {
      setInvert(!on);
      directionSlot.querySelector('button')?.focus();
    }, { class: 'button small' });
    const reverse = chosen && chosen.type === 'credit' && button(`Turn round what is in ${chosen.name}`, async () => {
      await reverseDialog(app, chosen.id);
    }, { class: 'button small' });
    const inFile = look === 'reversed' ? 'In this file purchases are positive and card payments negative, the wrong way round for a card.'
      : look === 'standard' ? 'In this file purchases are negative and card payments positive, which is the usual way.' : '';
    const say = (cls, words, ...actions) => el('div', { class: cls }, el('p', {}, words),
      el('div', { class: 'budget-actions' }, actions.filter(Boolean)));
    const lines = [];
    if (held && held !== shows) {
      turnedWrong = 'This file is being read the other way round from what is in the account.';
      lines.push(say('warnings', `${plural(count, 'row')} of this file ${count === 1 ? 'is' : 'are'} already in ${chosen.name} `
        + 'with money in and out the other way round. Imported like this, they would be there twice.', other));
    } else if (held && look && (look === 'reversed') !== on) {
      turnedWrong = `Money in and out are the wrong way round in ${chosen.name}. Turn them round first.`;
      lines.push(say('warnings', `${inFile} ${plural(count, 'row')} of it ${count === 1 ? 'is' : 'are'} already in ${chosen.name} `
        + `the wrong way round. Turn round what is there first; this file will then be read with Invert ${on ? 'off' : 'on'}.`, reverse));
      // A file judged wrongly must not shut the account.
      if (state.invertKeep) turnedWrong = '';
      lines.push(el('label', { class: 'check' }, keepBox(), 'What is in the account is right: import this file the same way'));
    } else if (look && (look === 'reversed') !== on) {
      lines.push(say('warnings', `${inFile} Invert is ${on ? 'on' : 'off'}, so purchases would come in as money in. Check the rows.`, other));
    } else if (on) {
      lines.push(say('notice', `Invert is on: money in and out are turned round. ${inFile || (chosen?.csvReversed
        ? 'This account’s files were read that way before.' : 'That is how these rows were read before.')} Check the rows below.`, other));
    } else if (!look && chosen?.csvReversed) {
      lines.push(say('warnings', 'Invert is off, though this account’s files were read with it on before. Check the rows.', other));
    }
    // Rows there that this file does not list.
    if (!held && look && chosen && !turnedWrong
      && reversible(app.data(), chosen.id)?.batches.some(b => b.source === 'csv' && b.look === 'reversed')) {
      // Rows from before the app gave them IDs are not known again either, so they may be in this file too.
      if (!state.invertKeep) turnedWrong = `The entries already in ${chosen.name} look the wrong way round. Turn them round first.`;
      lines.push(say('warnings', `The entries already in ${chosen.name} look the wrong way round: purchases are money in. Any that are `
        + 'also in this file would be there twice. Turn them round first.', reverse),
      el('label', { class: 'check' }, keepBox(), 'Import this file anyway'));
    }
    directionSlot.replaceChildren(...lines);
  }
  function keepBox() {
    const box = el('input', { type: 'checkbox', name: 'invertKeep' });
    box.checked = Boolean(state.invertKeep);
    box.addEventListener('change', () => {
      state.invertKeep = box.checked;
      drawDirection();
      drawFooter();
      keep();
      directionSlot.querySelector('[name=invertKeep]')?.focus();
    });
    return box;
  }

  const columnsBox = el('details', { class: 'filters' });
  function drawColumns() {
    drawDirection();
    mappingLine.textContent = '';
    if (file?.format !== 'csv' || !state.profile) {
      columns.replaceChildren();
      return;
    }
    const { table } = file;
    const { profile } = state;
    const names = usableColumns(table.header);
    const column = key => profile[key] ? 'column ' + (table.header.indexOf(profile[key]) + 1) : 'none';
    const amount = profile.amountCol ? 'Amount: ' + column('amountCol')
      : 'Money out: ' + column('outflowCol') + ' · Money in: ' + column('inflowCol');
    mappingLine.textContent = ['Date: ' + column('dateCol') + (profile.dateFormat ? ' (' + profile.dateFormat + ')' : ''),
      amount, 'Invert: ' + (profile.invertSign ? 'on' : 'off')].join(' · ');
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
    invert.addEventListener('change', () => {
      setInvert(invert.checked);
      columnsBox.querySelector('[name=invertSign]')?.focus();
    });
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
        el('strong', {}, rowMoney(row))))))] : []));
  }

  // ---- the plan

  // Works the plan out on the data as it is, and drops only the choices whose row now means something else.
  function replan() {
    planned = app.data();
    plan = null;
    if (state.accountId && state.accountId !== 'new'
      && !accountList(planned).some(a => a.id === state.accountId && MONEY_TYPES.includes(a.type))) {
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

  function matchDetails(item) {
    if (item.class !== 'possible' && item.class !== 'maybe') return [];
    const { target, row } = item;
    const lines = [];
    if (item.class === 'possible' && target.date === row.date && target.cents === row.cents
      && normalizePayee(target.payee ?? '') && normalizePayee(target.payee) === normalizePayee(row.payee ?? '')) {
      lines.push(el('div', {}, 'Suggested: match'));
    }
    const data = app.data();
    const record = data.entries.find(r => r.id === target.id);
    const at = record?.imports?.find(note => note.made === true
      && (note.side ?? '') === (target.side ?? ''))?.at;
    if (at && Number.isFinite(Date.parse(at))) {
      const id = target.side === 'from' ? record.fromAccountId : target.side === 'to' ? record.toAccountId : record.accountId;
      const account = data.accounts.find(a => a.id === id);
      lines.push(el('div', { class: 'note' }, `${account?.name ?? 'a missing account'} · Imported ${today(new Date(at))}`));
    }
    return lines;
  }

  function categoryPart(item) {
    const slot = el('div', { class: 'import-category' });
    const choice = state.choices[item.index];
    const id = choice?.categoryId !== undefined ? choice.categoryId
      : Object.hasOwn(mapped, item.index) ? mapped[item.index] : item.categoryId;
    const text = choice?.categoryText ?? (id ? categoryLabels(app.data()).get(id) ?? bank.input().drafts.find(c => c.id === id)?.name ?? '' : '');
    const wrong = el('div');
    const settle = categoryId => {
      const held = choiceOf(item.index);
      delete held.categoryText;
      held.categoryId = categoryId;
      keep();
      matchTyped();
      redrawRow(item);
      drawBank();
      drawFooter();
      rowNodes.get(item.index)?.querySelector('.category-open')?.focus();
    };
    const sayWrong = () => {
      const typed = state.choices[item.index]?.categoryText;
      wrong.replaceChildren(...(typed === undefined ? [] : [categoryFlag(app, {
        name: `instead-${item.index}`, text: typed, kind: item.row.cents > 0 ? 'income' : 'expense',
        outcome: 'this row can’t be imported yet', onChoose: settle, onClear: () => settle(null),
      })]));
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
          drawBank();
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
    // A learned or bank-named category is only offered: a row is imported without one unless this is pressed.
    const suggestion = !Object.hasOwn(mapped, item.index) && !text && choice?.categoryId === undefined && suggester(app.data())({ payee: item.row.payee,
      bankCategory: item.row.bankCategory, direction: item.row.cents > 0 ? 'in' : 'out' });
    if (!suggestion) return slot;
    return el('div', { class: 'fields' }, slot, el('div', { class: 'budget-actions' }, offer(app, suggestion, () => {
      choiceOf(item.index).categoryId = suggestion.categoryId;
      keep();
      redrawRow(item);
      drawBank();
      drawFooter();
      rowNodes.get(item.index)?.querySelector('.category-open')?.focus();
    })));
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

  // The balance line of one row: empty while the starting figure is not known.
  const balanceLine = index => el('p', { class: 'note row-balance' }, afterRows.get(index) ?? '');

  // Works out the balance after every row, those not yet shown among them, and writes it on the rows on show.
  function drawBalances(open) {
    afterRows = new Map();
    if (plan) {
      const data = app.data();
      if (registers.data !== data) registers = { data, views: new Map() };
      const view = id => {
        if (!registers.views.has(id)) registers.views.set(id, registerView(data, id));
        return registers.views.get(id);
      };
      const rank = fileRank(plan.rows);
      const actions = plan.items.map(item => actionOf(item, state.choices[item.index]));
      // {words, byId, byIndex} for one account, or null. `unit` is 'cents' or 'sats'.
      const over = (id, unit, fresh, moves) => {
        const account = id && data.accounts.find(a => a.id === id);
        const question = open.find(one => one.account.id === id);
        const figure = unit === 'sats' ? 'openingSats' : 'openingBalanceCents';
        const opening = !account ? fresh?.opening : !question ? account[figure] ?? 0
          : !question.answer ? null : question.answer === 'no' ? account[figure] ?? 0 : question.shift?.changes[figure];
        const kind = account?.type ?? fresh?.type;
        if (opening === null || opening === undefined || !kind) return null;
        const existing = (account ? view(id).rows : []).map(row => (
          { id: row.id, date: row.date, amount: unit === 'sats' ? row.sats : row.amountCents }));
        const added = [];
        const changed = new Map();
        for (const item of plan.items) {
          const amount = moves(item.row);
          if (amount === null) continue;
          if (actions[item.index] === 'add') {
            added.push({ index: item.index, date: item.row.date, amount, order: rank(item.index) });
          } else if (actions[item.index] === 'match-bank') changed.set(item.target.id, amount);
        }
        return {
          words: cents => (cents === null ? 'unknown' : unit === 'sats' ? formatSats(cents) : balanceText(kind, cents)),
          ...runningBalances(opening, existing, added, changed),
        };
      };
      const isNew = state.accountId === 'new';
      const money = over(isNew ? null : state.accountId, 'cents',
        { opening: accounts.openingCents, type: accounts.kind }, row => (row.coinOnly || onCoin(row) ? null : row.cents));
      const coin = (accounts.transferTo || accounts.bitcoin)
        ? over(accounts.transferTo, 'sats', { opening: accounts.openingSats, type: 'bitcoin' },
          row => (row.bitcoin ? row.sats : null)) : null;
      for (const item of plan.items) {
        const { row, index } = item;
        const action = actions[index];
        const parts = [];
        for (const [one, label, moved] of [[money, 'Balance after', !row.coinOnly && !onCoin(row)],
          [coin, 'Bitcoin after', Boolean(row.bitcoin)]]) {
          if (!one || !moved) continue;
          if (action === 'add') parts.push(`${label}: ${one.words(one.byIndex.get(index))}`);
          // Matched, or left as it is in the register: the balance after that entry.
          else if (item.target && one.byId.has(item.target.id)
            && (action === 'match' || action === 'match-bank' || item.class === 'imported'
              || item.class === 'changed-amount' && action === 'skip')) {
            parts.push(`${label}: ${one.words(one.byId.get(item.target.id))}`);
          } else parts.push(action === null ? `${label}: not counted until you choose` : 'Not in the balance');
        }
        if (parts.length) afterRows.set(index, [...new Set(parts)].join(' · '));
      }
    }
    for (const [index, li] of rowNodes) {
      const line = li.querySelector('.row-balance');
      if (line) line.textContent = afterRows.get(index) ?? '';
    }
  }

  function fillRow(li, item) {
    const { row } = item;
    const action = actionOf(item, state.choices[item.index]);
    li.setAttribute('class', `row import-row${action === null ? ' undecided' : ''}`);
    li.replaceChildren(
      el('div', { class: 'import-head' },
        el('span', { class: 'r-date' }, row.date),
        el('strong', {}, row.payee || '(no payee)'),
        el('span', { class: `import-amount ${(row.coinOnly ? row.sats : row.cents) < 0 ? 'out' : 'in'}` }, rowMoney(row))),
      ...[
        row.memo && row.memo !== row.payee && el('span', { class: 'note' }, row.memo),
        el('span', { class: 'badge' }, classWords(item)),
        ...itemFlags(item).map(text => el('span', { class: 'badge warn' }, text)),
        balanceLine(item.index),
        item.target && el('div', { class: 'import-target' },
          el('span', { class: 'note' }, 'In the register: '), targetWords(item)),
        ...matchDetails(item),
        choicePart(item),
        action === 'add' && (onCoin(row) ? el('p', { class: 'note' }, 'On the Bitcoin account: not spending or income.')
          : asTransfer(row) ? el('p', { class: 'note' }, 'A transfer: not spending or income.') : categoryPart(item)),
        row.coinOnly && state.bitcoin.off && el('p', { class: 'note' }, 'Left out: Bitcoin is not being recorded.'),
      ].filter(Boolean));
  }

  const asTransfer = row => row.bitcoin && !state.bitcoin.off && state.institution.trim();
  const onCoin = row => asTransfer(row) && (row.coinOnly || row.elsewhere);

  function redrawRow(item, focus) {
    const li = rowNodes.get(item.index);
    if (!li) return;
    fillRow(li, item);
    const controls = [...li.querySelectorAll(`[name=row-${item.index}]`)];
    (controls.length > 1 ? controls.find(one => one.getAttribute('value') === focus) : controls[0])?.focus({ preventScroll: true });
  }

  // ---- the list and what goes with it

  // Text typed before its category existed is that category now. Not while a window is open over the box.
  function matchTyped() {
    if (document.querySelector('dialog[open]')) return;
    let matched = 0;
    for (const [index, held] of Object.entries(state.choices)) {
      const id = held.categoryText !== undefined && typedMatch(app.data(), held.categoryText);
      if (!id) continue;
      delete held.categoryText;
      held.categoryId = id;
      matched += 1;
      const item = plan?.items[index];
      if (item && rowNodes.has(item.index)) fillRow(rowNodes.get(item.index), item);
    }
    if (!matched) return;
    keep();
    notice.textContent = `${plural(matched, 'typed category', 'typed categories')} now ${
      matched === 1 ? 'matches' : 'match'} a category, and ${matched === 1 ? 'is' : 'are'} selected.`;
  }

  const unmatched = item => actionOf(item, state.choices[item.index]) === 'add'
    && state.choices[item.index]?.categoryText !== undefined;

  function drawList() {
    rowNodes.clear();
    const items = plan?.items ?? [];
    const flagged = items.filter(unmatched);
    if (!flagged.length) onlyUnmatched = false;
    const shown = onlyUnmatched ? flagged
      : onlyUndecided ? items.filter(item => actionOf(item, state.choices[item.index]) === null) : items;
    const most = onlyUnmatched ? shown.length : limit;
    filterNote.replaceChildren(...(onlyUnmatched ? [el('p', { class: 'note' },
      `Showing only the ${plural(shown.length, 'row')} with a typed category to fix.`), button('Show all', () => {
      onlyUnmatched = false;
      drawList();
      footer.querySelector('[data-action=show-categories]')?.focus();
    }, { class: 'button small', name: 'show-all-rows' })] : []));
    list.replaceChildren(...shown.slice(0, most).map(item => {
      const li = el('li', {});
      rowNodes.set(item.index, li);
      fillRow(li, item);
      return li;
    }));
    more.hidden = shown.length <= most;
    more.textContent = `Show more (${shown.length - limit} not shown)`;
  }

  // Rows that the buttons for all rows leave to be chosen one by one.
  // A paycheck deposit dated well away is asked about too, one at a time.
  const onItsOwn = item => item.class === 'repeating' || item.class === 'reused-id'
    || Boolean(item.paycheck && item.dateDiffers);

  function bulk(action) {
    for (const item of plan.items.filter(one => !onItsOwn(one) && !(action === 'add' && one.addedHalf))) {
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
    drawBank();
    if (!plan) {
      summary.replaceChildren(...[heldPart()].filter(Boolean));
      tools.replaceChildren();
      return;
    }
    const found = tally(plan.items, state.choices);
    const pending = plan.items.filter(item => item.row.pending).length;
    const deposits = plan.items.filter(item => classWords(item) !== CLASS_WORDS[item.class]);
    const counts = [...Object.entries(CLASS_WORDS).map(([cls, words]) =>
      [words, (found.classes.get(cls) ?? 0) - deposits.filter(item => item.class === cls).length]),
    ['May be a paycheck deposit', deposits.length]].filter(([, n]) => n).map(([words, n]) => `${words}: ${n}`);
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
      onlyUnmatched = false;
      limit = PAGE;
      drawList();
    });
    tools.replaceChildren(...[
      open.some(item => !onItsOwn(item) && item.choices.includes('match')) && button('Match all suggested', () => bulk('match'), { class: 'button small' }),
      open.some(item => !onItsOwn(item) && !item.addedHalf && item.choices.includes('add')) && button('Add all as new', () => bulk('add'), { class: 'button small' }),
      (open.length || onlyUndecided) && el('label', { class: 'check' }, only, `Show only undecided (${open.length})`),
    ].filter(Boolean));
    tools.setAttribute('class', 'actions');
  }

  // The accounts that are there and take rows dated by their balance date: {account, rows, question, answer, shift}.
  function questions() {
    if (!plan) return [];
    const data = app.data();
    const adding = plan.items.filter(item => actionOf(item, state.choices[item.index]) === 'add').map(item => item.row);
    const into = [[state.accountId, adding.filter(row => !row.coinOnly && !onCoin(row))
      .map(row => ({ date: row.date, cents: row.cents }))]];
    // An existing Bitcoin account takes the other side of each transfer, and what moves only Bitcoin.
    if (accounts.transferTo) {
      into.push([accounts.transferTo, adding.filter(row => row.bitcoin)
        .map(row => ({ date: row.date, cents: 0 - row.cents || 0, sats: row.sats }))]);
    }
    return into.flatMap(([id, rows]) => {
      const account = data.accounts.find(a => a.id === id);
      const question = account && importQuestion(account, rows);
      if (!question) return [];
      const picked = state.include[id];
      const answer = question.choices.includes(picked) ? picked : question.default;
      const shift = answer && answer !== 'no' ? importShift(account, rows, answer) : null;
      return [{ account, rows, question, answer, shift }];
    });
  }

  function answerWords(one, choice) {
    const { account, rows, question } = one;
    const { date } = question;
    const data = app.data();
    // A Bitcoin account's balance is said in Bitcoin.
    const coin = account.type === 'bitcoin';
    const through = coin ? satsThrough : balanceThrough;
    const now = through(data, account.id, date);
    const shown = cents => (coin ? formatSats(cents) : balanceText(account.type, cents));
    const figure = coin ? 'openingSats' : 'openingBalanceCents';
    if (choice === 'no') {
      const after = now + rows.filter(row => row.date <= date).reduce((sum, row) => sum + (coin ? row.sats ?? 0 : row.cents), 0);
      return `No, add them on top: the balance on ${date} becomes ${shown(after)} (now ${shown(now)}). The opening `
        + 'balance stays.';
    }
    const { changes, included } = importShift(account, rows, choice);
    const which = question.choices.length > 2 ? (choice === 'before' ? ` dated before ${date}` : ` up to and including ${date}`) : '';
    const rest = rows.filter(row => row.date <= date).length - included.length;
    return `Yes, it includes ${which ? `those${which}` : 'them'}: the balance stays ${
      shown(through(data, account.id, changes.balanceDate))} on ${changes.balanceDate}. The opening balance ${
      shown(account[figure])} on ${account.openingDate} becomes ${shown(changes[figure])} on ${
      changes.openingDate}.${rest ? ` The ${plural(rest, 'row')} of ${date} ${rest === 1 ? 'is' : 'are'} added on top.` : ''}`;
  }

  function drawIncludes(list) {
    const key = JSON.stringify(list.map(one => [one.account.id, one.account.name, one.account.openingBalanceCents,
      one.account.openingDate, one.account.balanceDate, one.rows, one.answer,
      balanceThrough(app.data(), one.account.id, one.question.date)]));
    if (key === asked) return;
    asked = key;
    const held = document.activeElement?.getAttribute?.('name');
    include.replaceChildren(...list.map((one, i) => {
      const { account, question, answer } = one;
      const about = question.marked ? `Its balance was typed as of ${question.date}.`
        : `Its opening balance is dated ${question.date}.`;
      const reconciled = statementsOf(app.data(), account.id).length;
      return el('fieldset', { class: 'include-question' },
        el('legend', {}, `Does the balance of “${account.name}” already include these rows?`),
        el('p', { class: 'note' }, `${plural(question.rows.length, 'row')} to be added ${
          question.rows.length === 1 ? 'is' : 'are'} dated ${question.date} or earlier. ${about}`),
        question.choices.map(choice => {
          const radio = el('input', { type: 'radio', name: `include-${i}`, value: choice });
          radio.checked = answer === choice;
          radio.addEventListener('change', () => {
            state.include[account.id] = choice;
            keep();
            drawFooter();
          });
          return el('label', { class: 'check' }, radio, el('span', {}, answerWords(one, choice)));
        }),
        reconciled > 0 && el('p', { class: 'note' }, 'This account has a finished statement. If the opening balance moves, '
          + 'it will not match again until the imported rows are ticked.'));
    }));
    if (held?.startsWith('include-')) include.querySelector(`[name=${held}]`)?.focus();
  }

  function drawFooter() {
    const cancel = (file || state.institution || state.picked) && button('Cancel import', cancelImport);
    accounts = newAccount.draw({
      data: app.data(), plan, read,
      header: file?.format === 'csv' ? file.table.header : null,
      statement: file?.format === 'ofx' ? file.statements[state.statement] : null,
    });
    const open = questions();
    drawIncludes(open);
    drawBalances(open);
    const unsaid = open.some(one => !one.answer) || open.some(one => one.answer !== 'no' && !one.shift);
    const found = plan && tally(plan.items, state.choices);
    const go = button('Import', run, { class: 'button primary', 'data-action': 'import' });
    const adds = found && found.add > 0;
    go.disabled = bank.blocked() || !found || !plan.items.length || found.undecided > 0 || found.badCategory > 0 || !state.institution.trim()
      || Boolean(accounts.why) || Boolean(turnedWrong) || (state.accountId === 'new' && !adds) || unsaid;
    // A reason about something elsewhere on the page comes with the way to it.
    const undecided = () => {
      const item = plan.items.find(one => actionOf(one, state.choices[one.index]) === null);
      if (!item) return;
      if (!rowNodes.has(item.index)) {
        onlyUndecided = true;
        limit = PAGE;
        drawSummary();
        drawList();
      }
      rowNodes.get(item.index)?.querySelector('input')?.focus();
    };
    const why = !file || !plan ? ''
      : !plan.items.length ? 'No rows can be imported.'
        : turnedWrong ? turnedWrong
        : found.undecided ? `${plural(found.undecided, 'row still needs', 'rows still need')} a choice.`
          : found.badCategory ? `${plural(found.badCategory, 'row has', 'rows have')} a typed category that doesn’t match any of your categories.`
            : !state.institution.trim() ? 'Enter the institution.'
              : state.accountId === 'new' && !adds ? 'No row is being added, so there is no account to make.'
                : accounts.why || (unsaid ? 'Say whether the balance already includes the earlier rows.' : '');
    const showUnmatched = !turnedWrong && !found?.undecided && found?.badCategory > 0;
    const to = !why || !plan?.items.length ? null
      : turnedWrong ? () => directionSlot.querySelector('button')?.focus()
      : found.undecided ? undecided
        : found.badCategory ? () => {
          onlyUnmatched = true;
          drawList();
          const first = list.querySelector('.category-flag');
          first?.focus({ preventScroll: true });
          first?.scrollIntoView?.({ block: 'center' });
        }
        : !state.institution.trim() ? () => institution.node.querySelector('input').focus()
          : accounts.why ? accounts.control && (() => accounts.control.focus())
            : unsaid ? () => include.querySelector('input')?.focus() : null;
    footer.replaceChildren(...[why && el('p', { class: 'problem why' }, why),
      to && button(showUnmatched ? 'Show me' : 'Go to it', to,
        { class: 'button small', 'data-action': showUnmatched ? 'show-categories' : 'go-to' }),
      file && el('p', { class: 'note' }, UNDO_NOTE),
      el('div', { class: 'actions' }, file && go, cancel)].filter(Boolean));
  }

  function drawAll() {
    problem.textContent = '';
    direct();
    replan();
    matchTyped();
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
    if (!importing && !bank.retry()) bank = bankPanel(app, drawAll);
    fileKept = true;
    kept = true;
    settled = '';
    autoAccount();
    limit = PAGE;
    heldLimit = PAGE;
    onlyUndecided = false;
    onlyUnmatched = false;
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
    // A card's direction is kept with the account: the same columns may be a checking file's, the usual way round.
    const { applies } = direction();
    drawBank();
    if (bank.blocked()) {
      problem.textContent = 'Check the bank categories before importing.';
      return;
    }
    const mapping = structuredClone(bank.input());
    const choices = chosen(plan.items, state.choices);
    for (const [index, categoryId] of Object.entries(mapped)) {
      choices[index] = { ...choices[index], categoryId };
    }
    const input = {
      ...(applies && { inverted: Boolean(state.profile.invertSign) }),
      plan,
      choices,
      // A column that was not used is not remembered: a smaller file might not show what is wrong with it.
      profile: file.format === 'csv' ? {
        institution: name, header: file.table.header, mapping: { ...state.profile, ...(applies && { invertSign: Boolean(state.invertBase) }),
          ...(read.ignoredIds && { idCol: undefined }) },
      } : { institution: name },
      importId: crypto.randomUUID(),
      account: accounts.account ?? undefined,
      bitcoin: accounts.bitcoin,
      transferTo: accounts.transferTo,
      includes: Object.fromEntries(questions()
        .map(one => [one.account.id, { answer: one.answer, ...one.shift?.changes }])),
    };
    const held = read.held.length;
    importing = true;
    notice.textContent = '';
    problem.textContent = '';
    let written;
    try {
      const reviewed = bankReview;
      const original = structuredClone(state.choices);
      written = await app.gateway.write((data, request, now) => {
        const fresh = importBank(data, request.plan, original, mapping);
        if (canonical(fresh.review) !== reviewed) {
          return { ok: false, code: 'changed', message: 'Bank categories changed. Review the entries again.' };
        }
        const staged = stageBank(data, mapping.drafts, now);
        return staged.ok ? importWithAccounts(staged.data, request, now) : staged;
      }, input, 'Importing…');
    } finally {
      importing = false;
    }
    if (written.ok) {
      importing = true;
      try {
        await bank.persist();
      } finally {
        importing = false;
      }
      app.lastImport.set(name, written.accountId);
      reset();
      done = { ...written, held, institution: name, made: [input.account, input.bitcoin].filter(Boolean).map(one => one.id) };
      plan = null;
      drawDone();
      return;
    }
    // The screen's data is behind: read it again, so that what no longer applies is dropped.
    if (['changed', 'include-unanswered', 'bad-category', 'bad-account', 'closed-account', 'duplicate-name'].includes(written.code)) {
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
      ...(bank.retry() ? [el('p', {}, 'Import complete. Device choices still need saving.'),
        button('Retry saving choices', async () => {
          await bank.persist(bank.retry());
          drawDone();
        })] : []),
      el('p', { class: 'notice' }, `${made.length ? `New ${made.length === 1 ? 'account' : 'accounts'}: ${made.join(', ')}. ` : ''
      }Imported into ${name}. Added: ${done.added}. Matched: ${done.matched}. Skipped: ${done.skipped}.${
        done.carried ? ` ID added to a replacing entry: ${done.carried}.` : ''}${
        done.coinsLeft ? ` Bitcoin movements left out: ${done.coinsLeft}.` : ''}${
        done.amountsChanged ? ` Amounts changed to the bank’s: ${done.amountsChanged}.` : ''}${
        done.held ? ` Held back and not imported: ${done.held}.` : ''}`),
      ...paycheckNotes(data, done).map(text => el('p', { class: 'problem' }, text)),
      done.added > 0 && data.accounts.find(a => a.id === done.accountId)?.type === 'hsa' && el('p', { class: 'note' },
        'If some of this is your employer’s money, open the register and press Employer money on it: it is not income.')
        || '',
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
    bank = bankPanel(app, drawAll);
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
    const { accountId, carried } = asked;
    // From Add account: a new account, with what was typed there.
    if (carried && !file) {
      Object.assign(state, { accountId: 'new', picked: true, why: '', choices: {}, seen: [] });
      if (Object.keys(carried.account).length) state.account = carried.account;
      if (carried.institution) {
        state.institution = settled = carried.institution;
        state.typed = true;
        institution.set(carried.institution);
      }
      keep();
      return true;
    }
    // A file the browser could not keep is known only here, so the window could not tell that one was under way.
    if (carried && (carried.institution || Object.keys(carried.account).length)) {
      notice.textContent = 'An import is already under way, so what you typed was not carried over. Import or cancel it first.';
      return true;
    }
    if (!accountId || accountId === state.accountId) return true;
    const wanted = app.data().accounts.find(a => a.id === accountId);
    if (wanted && !MONEY_TYPES.includes(wanted.type)) {
      notice.textContent = 'A bank file is not imported into a Bitcoin, retirement or investment account. Choose the '
        + 'account the money is in.';
      return true;
    }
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
      // The account may have been turned round.
      if (direct()) {
        startOver();
        return true;
      }
      const changed = replan();
      matchTyped();
      drawAccounts();
      drawFile();
      drawDirection();
      if (read && !read.ok) problem.textContent = read.reason;
      drawSummary();
      const same = before && plan && before.items.length === plan.items.length && !onlyUndecided && !onlyUnmatched;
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
