// The paycheck window: gross pay, what was held back and where the rest went, with the difference to zero always on
// show. It starts from the employer's last paycheck. What it holds is read by paycheckdraft.js.

import { liveIds } from '../../kit/merge.js';
import { badDate } from '../forms.js';
import { matchCheck } from '../limits.js';
import { money } from '../wording.js';
import {
  accountsFor, blankRow, difference, editDraft, employers, entryRow, isDeposit, newDraft, readAmount, toInput,
} from '../paycheckdraft.js';
import {
  STARTER_CATEGORIES, addStarterCategories, deletePaycheck, depositCandidates, saveEmployer, savePaycheck, takeOffPlan,
} from '../paycheckcommands.js';
import { paycheckFigures } from '../paychecks.js';
import { PAY_FREQUENCIES, manifest } from '../schema.js';
import { unmarkTransfer } from '../setup.js';
import { categoryLabels, nameKey } from '../view.js';
import { amountInput, button, dialog, el, field, input, select } from './dom.js';
import { describeRecord } from './records.js';

export const FREQUENCY_NAMES = {
  weekly: 'Every week', biweekly: 'Every two weeks', semimonthly: 'Twice a month', monthly: 'Once a month',
};

const SECTIONS = [
  ['earning', 'Earnings (gross pay)', '+ Earnings'],
  ['tax', 'Taxes', '+ Tax'],
  ['pretax', 'Before-tax deductions', '+ Before-tax'],
  ['posttax', 'After-tax deductions', '+ After-tax'],
  ['retirement', 'TSP or 401(k), yours', '+ TSP or 401(k)'],
  ['employer', 'Employer money (not part of gross)', '+ Employer money'],
  ['deposit', 'Deposits and allotments', '+ Deposit'],
];

const liveOf = (data, name) => {
  const live = liveIds(data, manifest).get(name);
  return (data[name] ?? []).filter(r => live.has(r.id));
};

const check = (name, label, checked, onChange) => {
  const box = el('input', { type: 'checkbox', name });
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  return el('label', { class: 'check' }, box, label);
};

const ask = (title, action, lines, danger = false) => dialog({
  title, action, danger, body: lines.filter(Boolean).map(line => el('p', {}, line)),
});

// Opening takes a read of the data: a second tap meanwhile opens nothing more.
let opening = false;

// {id} to change that paycheck; else a new one, of `employer` or of whoever paid last. True once something was written.
export async function paycheckDialog(app, { id, employer } = {}) {
  if (opening || document.querySelector('dialog.paycheck-dialog')) return false;
  opening = true;
  try {
    await app.reload();
  } finally {
    opening = false;
  }
  let draft = id ? editDraft(app.data(), id) : newDraft(app.data(), employer, app.today());
  if (!draft) return false;
  // `typed`: something here would be lost. `typedRows`: a template must not replace it unasked.
  let typed = false;
  let typedRows = false;
  let dateTyped = false;
  let written = false;
  // Entries taken off here, which stay, and may be the money a new row is for.
  const freed = [];

  const bar = el('div', { class: 'pay-diff', role: 'status' });
  const body = el('div', { class: 'pay-form' });
  const matchNote = el('p', { class: 'problem' });
  const candidateSlots = new Map();

  const labels = () => categoryLabels(app.data());
  const accountName = accountId => app.data().accounts.find(a => a.id === accountId)?.name ?? 'a missing account';
  const typeOf = accountId => app.data().accounts.find(a => a.id === accountId)?.type;

  function drawBar() {
    const off = difference(draft);
    const gross = draft.rows.reduce((all, r) => all + (r.kind === 'earning' ? readAmount(r.amount) || 0 : 0), 0);
    const cents = off === null ? null : Number(off);
    bar.className = `pay-diff ${cents === 0 && gross > 0 ? 'even' : 'uneven'}`;
    bar.replaceChildren(
      el('strong', {}, cents === null ? 'An amount cannot be read.'
        : cents === 0 ? (gross > 0 ? '✓ Nothing left over' : 'Type the gross pay')
          : cents > 0 ? `⚠ ${money(cents)} not accounted for` : `⚠ ${money(-cents)} more listed than gross`),
      el('span', {}, `Gross ${money(gross)}`));
  }

  function drawMatch() {
    const data = app.data();
    const bps = Math.round(Number(draft.match || '5') * 100);
    const rows = draft.rows.filter(r => readAmount(r.amount) > 0);
    const own = rows.filter(r => r.kind === 'retirement');
    const lines = rows.filter(r => !isDeposit(r)).map(r => ({
      kind: r.kind, amountCents: readAmount(r.amount), base: r.base,
    }));
    const contributions = own.filter(isDeposit)
      .map(r => ({ accountId: r.accountId, amountCents: readAmount(r.amount) }));
    const found = Number.isInteger(bps) && bps >= 0 ? matchCheck(data, { id: 'typed', employer: draft.employer, lines },
      { held: new Map([['typed', { contributions }]]) }, undefined, bps) : null;
    matchNote.textContent = !found ? (own.length && bps > 0 && !lines.some(l => l.base)
      ? 'Tick “Base pay” on an earnings row to check the employer match.' : '')
      : found.shortCents ? `Your contribution is ${money(found.shortCents)} under the ${bps / 100}% of base pay that is matched.` : '';
  }

  function drawCandidates(row) {
    const slot = candidateSlots.get(row);
    if (!slot) return;
    const data = app.data();
    const cents = readAmount(row.amount);
    const used = new Set(draft.rows.map(r => r.entryId));
    // Only money of this row's kind: what the paycheck counts goes by the entry, not by the row it is chosen in.
    const flow = { deposit: undefined, retirement: 'employee', employer: 'match' }[row.kind];
    const fits = one => (one.type === 'entry' ? data.entries.find(r => r.id === one.id).flow === flow
      : row.kind === 'deposit');
    const there = row.accountId && !badDate(draft.date) ? depositCandidates(data, {
      accountId: row.accountId, amountCents: cents, date: draft.date, employer: draft.employer, freed,
    }).filter(one => !used.has(one.id)) : [];
    const found = there.filter(fits).slice(0, 4);
    const unmarked = row.kind === 'employer' && typeOf(row.accountId) === 'hsa'
      && there.some(one => one.exact && one.type === 'entry' && !fits(one));
    slot.replaceChildren(...unmarked ? [el('p', { class: 'note' }, 'A deposit of this amount is in the HSA. If it is '
      + 'the employer’s, press Employer money on it in the HSA register first.')] : [], ...found.length ? [
      el('p', { class: 'note' }, 'Already in this account. Use it rather than adding it twice:'),
      ...found.map(one => el('div', { class: 'pay-candidate' },
        el('span', {}, `${one.date} · ${one.type === 'transfer' ? 'transfer' : one.payee || '(no payee)'} · ${money(one.amountCents)}`),
        one.type === 'entry' ? button('Use this one', () => use(row, one.id), { class: 'button small' })
          : one.canUnmark ? button('Unmark transfer', () => unmark(one.id), { class: 'button small' })
            : el('span', { class: 'note' }, 'A transfer: change it in the register first.'))),
    ] : []);
  }

  function touch() {
    typed = true;
    typedRows = true;
    drawBar();
    drawMatch();
  }

  function use(row, entryId) {
    const record = app.data().entries.find(r => r.id === entryId);
    const own = entryRow(app.data(), record, draft.id);
    draft.rows[draft.rows.indexOf(row)] = own;
    touch();
    draw();
  }

  async function unmark(transferId) {
    if (!await ask('Unmark this transfer?', 'Unmark', [describeRecord(app.data(), transferId),
      'It goes back to what it was before it was marked. Then choose the entry here.'])) return;
    const result = await app.gateway.write(unmarkTransfer, { transferId }, 'Unmarking…');
    if (!result.ok) {
      await ask('Not unmarked', 'OK', [app.gateway.refusal(result)]);
      return;
    }
    written = true;
    draw();
  }

  function categorySelect(row, kind) {
    const names = labels();
    const list = liveOf(app.data(), 'categories')
      .filter(c => c.kind === kind && (!c.archived || c.id === row.categoryId))
      .map(c => [c.id, names.get(c.id)]).sort((a, b) => a[1].localeCompare(b[1]));
    const box = select('category', [['', 'No category'], ...list], row.categoryId,
      { 'aria-label': `Category of ${row.label || kind}` });
    if (row.locked) box.disabled = true;
    box.addEventListener('change', () => {
      row.categoryId = box.value;
      touch();
    });
    return box;
  }

  function yearSelect(row) {
    const year = Number(draft.date.slice(0, 4));
    if (!(draft.date.slice(5, 7) <= '04' || row.limitYear)) return null;
    const box = select('limitYear', [['', `${year}`], [String(year - 1), `${year - 1}`]],
      row.limitYear === String(year) ? '' : row.limitYear);
    box.addEventListener('change', () => {
      row.limitYear = box.value;
      touch();
    });
    return field('Counts toward year', box);
  }

  function rowNode(row) {
    const data = app.data();
    const existing = row.entryId !== undefined;
    const amount = amountInput('amount', { placeholder: '0.00', enterkeyhint: 'next',
      'aria-label': `Amount, ${row.label || row.kind}` });
    amount.value = row.amount;
    if (row.locked) amount.disabled = true;
    amount.addEventListener('input', () => {
      row.amount = amount.value;
      touch();
      drawCandidates(row);
    });
    amount.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const boxes = [...body.querySelectorAll('[name=amount]')];
      boxes[boxes.indexOf(amount) + 1]?.focus();
    });
    const remove = button('✕', () => {
      if (existing) freed.push(row.entryId);
      draft.rows.splice(draft.rows.indexOf(row), 1);
      touch();
      draw();
    }, { class: 'button small pay-remove', 'aria-label': `Remove ${row.label || row.kind} row` });

    const label = input('label', { placeholder: 'Name on the statement', 'aria-label': 'Name' });
    label.value = row.label;
    label.addEventListener('input', () => {
      row.label = label.value;
      typed = true;
      typedRows = true;
    });

    const takesAccount = ['retirement', 'employer', 'deposit'].includes(row.kind);
    let account = null;
    if (takesAccount && !existing) {
      const choices = accountsFor(data, row.kind).map(a => [a.id, a.name]);
      account = select('account', [['', row.kind === 'deposit' ? 'Choose an account' : 'No account here'], ...choices],
        row.accountId, { 'aria-label': 'Account' });
      account.addEventListener('change', () => {
        row.accountId = account.value;
        row.limitYear = '';
        touch();
        draw();
        body.querySelector(`[data-row="${draft.rows.indexOf(row)}"] [name=account]`)?.focus();
      });
    }
    const first = existing ? el('span', { class: 'pay-fixed' }, `${accountName(row.accountId)}, ${row.date}`)
      : row.kind === 'deposit' ? account : label;

    const extra = [];
    // Beside the amount: the category, so that a row is two lines on a phone and the name has one to itself.
    let beside = null;
    // With no account, the name above is the line's; with one, the account says it.
    if (account && row.kind !== 'deposit') beside = account;
    if (row.kind === 'earning') {
      beside = categorySelect(row, 'income');
      extra.push(check('base', 'Base pay', row.base, on => { row.base = on; touch(); }));
    } else if (['tax', 'pretax', 'posttax'].includes(row.kind)) {
      beside = categorySelect(row, 'expense');
    } else if (row.kind === 'deposit') {
      const type = typeOf(row.accountId);
      if (type !== 'hsa' && type !== 'fsa') beside = categorySelect(row, 'income');
    }
    const type = typeOf(row.accountId);
    if (row.kind === 'retirement' && (!row.accountId || ['tsp', '401k'].includes(type))) {
      const treatment = select('taxTreatment', [['', 'Traditional or Roth not said'], ['traditional', 'Traditional'],
        ['roth', 'Roth']], row.taxTreatment, { 'aria-label': 'Traditional or Roth' });
      treatment.addEventListener('change', () => { row.taxTreatment = treatment.value; touch(); });
      extra.push(treatment);
    }
    const noHsa = !data.accounts.some(a => !a.deletedAt && a.type === 'hsa');
    if (!existing && !row.accountId && ['pretax', 'employer'].includes(row.kind) && (noHsa || row.hsa)) {
      extra.push(check('hsa', 'Counts to HSA limit', row.hsa, on => { row.hsa = on; touch(); draw(); }));
    }
    if (row.hsa || (isDeposit(row) && (type === 'hsa' || (type === 'ira' && row.kind === 'retirement')))) {
      extra.push(yearSelect(row));
    }
    if (existing && row.locked) {
      extra.push(el('p', { class: 'note' }, 'Already in the register. Change its amount there.'));
    }
    const candidates = !existing && takesAccount ? el('div', { class: 'pay-candidates' }) : null;
    if (candidates) candidateSlots.set(row, candidates);
    return el('div', { class: `pay-row pay-section-${row.kind}`, 'data-row': draft.rows.indexOf(row) },
      el('div', { class: 'pay-line' }, first, remove),
      el('div', { class: 'pay-line' }, beside ?? el('span'), amount), ...extra.filter(Boolean), candidates);
  }

  function header() {
    const data = app.data();
    const name = input('employer', { list: 'employers' });
    name.value = draft.employer;
    name.addEventListener('input', () => {
      draft.employer = name.value;
      typed = true;
    });
    name.addEventListener('change', () => {
      if (draft.id) return;
      const next = newDraft(app.data(), name.value, app.today());
      if (next.from === undefined) {
        // One not paid by before: nothing of the last employer goes with it.
        if (draft.from !== undefined) {
          for (const row of draft.rows) row.payee = '';
          Object.assign(draft, { match: next.match, frequency: next.frequency, from: undefined, leftOut: undefined });
          draw();
        }
        return;
      }
      if (typedRows) {
        draw();
        return;
      }
      draft = { ...next, employer: name.value, ...(dateTyped && { date: draft.date }) };
      draw();
    });
    const date = input('date', { type: 'date' });
    date.value = draft.date;
    date.addEventListener('input', () => {
      draft.date = date.value;
      typed = true;
      dateTyped = true;
      for (const row of candidateSlots.keys()) drawCandidates(row);
    });
    const last = !draft.id && typedRows && newDraft(data, draft.employer, app.today());
    return el('div', { class: 'fields' },
      field('Employer', name), el('datalist', { id: 'employers' }, employers(data).map(one => el('option', { value: one }))),
      field('Pay date', date),
      last && last.from !== undefined && last.from !== draft.from && button(`Start from the paycheck of ${last.from}`, () => {
        draft = { ...last, employer: draft.employer, date: draft.date };
        typedRows = false;
        draw();
      }, { class: 'button small' }));
  }

  function footer() {
    const data = app.data();
    const match = amountInput('match');
    match.value = draft.match;
    match.addEventListener('input', () => {
      draft.match = match.value;
      typed = true;
      drawMatch();
    });
    const frequency = select('frequency', [['', 'Not said'], ...PAY_FREQUENCIES.map(one => [one, FREQUENCY_NAMES[one]])],
      draft.frequency);
    frequency.addEventListener('change', () => {
      draft.frequency = frequency.value;
      typed = true;
    });
    const memo = input('memo');
    memo.value = draft.memo;
    memo.addEventListener('input', () => {
      draft.memo = memo.value;
      typed = true;
    });
    const have = new Set(liveOf(data, 'categories').map(c => nameKey(c.name)));
    const missing = STARTER_CATEGORIES.filter(([name]) => !have.has(nameKey(name)));
    return el('div', { class: 'fields' },
      field('Employer matches up to (% of base pay)', match),
      field('Paid', frequency),
      field('Memo (optional)', memo),
      missing.length > 0 && button('Add tax categories', addCategories, { class: 'button small' }),
      missing.length > 0 && el('p', { class: 'note' }, `Adds ${missing.map(([name]) => name).join(', ')}. They are budgeted `
        + 'only in the Gross reading.'),
      draft.id && button('Delete paycheck', remove, { class: 'button small danger' }));
  }

  async function addCategories() {
    const result = await app.gateway.write(addStarterCategories, {}, 'Adding the categories…');
    if (!result.ok) {
      await ask('Not added', 'OK', [app.gateway.refusal(result)]);
      return;
    }
    written = true;
    const names = labels();
    for (const row of draft.rows) {
      if (row.categoryId || !['earning', 'tax', 'pretax', 'posttax'].includes(row.kind)) continue;
      const wanted = nameKey(row.kind === 'earning' ? 'Gross pay' : row.label);
      const found = liveOf(app.data(), 'categories').find(c => nameKey(c.name) === wanted
        && (c.kind === 'income') === (row.kind === 'earning') && names.has(c.id));
      if (found) row.categoryId = found.id;
    }
    draw();
  }

  async function remove() {
    const plan = takeOffPlan(app.data(), draft.id);
    const data = app.data();
    if (!await ask('Delete this paycheck?', 'Delete', [
      ...plan.deleted.map(one => `Deleted with it: ${describeRecord(data, one)}`),
      ...plan.unlinked.map(one => `Stays in the register: ${describeRecord(data, one)}`),
      !plan.deleted.length && !plan.unlinked.length && 'No entry in any account is affected.',
    ], true)) return;
    const result = await app.gateway.write(deletePaycheck, { id: draft.id, shown: draft.shown }, 'Deleting…');
    if (!result.ok) {
      await ask('Not deleted', 'OK', [app.gateway.refusal(result)]);
      return;
    }
    written = true;
    typed = false;
    document.querySelector('dialog.paycheck-dialog')?.close();
  }

  function notes() {
    const data = app.data();
    const out = [];
    if (draft.from !== undefined) out.push(`Filled in from the paycheck of ${draft.from}. Change what differs.`);
    const gone = [
      ...(draft.leftOut?.accountIds ?? []).map(accountName),
      ...(draft.leftOut?.categoryIds ?? []).map(one => labels().get(one) ?? 'a deleted category'),
    ];
    if (gone.length) out.push(`Left out, being closed or archived: ${gone.join(', ')}.`);
    const stored = draft.id && liveOf(data, 'paychecks').find(p => p.id === draft.id);
    const missing = stored ? paycheckFigures(data, stored).missing : [];
    for (const record of missing) out.push(`Was on it, now deleted: ${describeRecord(data, record.id)}.`);
    out.push('Rows left blank are not saved.');
    return out.map(text => el('p', { class: 'note' }, text));
  }

  function draw() {
    candidateSlots.clear();
    body.replaceChildren(
      header(), ...notes(),
      ...SECTIONS.flatMap(([kind, title, add]) => [
        el('h3', {}, title),
        ...draft.rows.filter(row => row.kind === kind).map(rowNode),
        button(add, () => {
          const row = blankRow(kind);
          draft.rows.push(row);
          touch();
          draw();
          const rows = [...body.querySelectorAll('.pay-section-' + kind)];
          rows.at(-1)?.querySelector('input, select')?.focus();
        }, { class: 'button small pay-add' }),
        kind === 'retirement' && matchNote,
      ].filter(Boolean)),
      footer());
    for (const row of candidateSlots.keys()) drawCandidates(row);
    drawBar();
    drawMatch();
  }

  // The message stays in sight above the buttons; the cursor goes to what is wrong.
  const wrong = (say, text, box) => {
    say(text);
    box?.focus();
    return false;
  };

  async function submit(say) {
    if (!draft.employer.trim()) return wrong(say, 'Give the employer.', body.querySelector('[name=employer]'));
    if (badDate(draft.date)) return wrong(say, badDate(draft.date), body.querySelector('[name=date]'));
    if (!/^\s*(\d{1,3}(\.\d{1,2})?)?\s*$/.test(draft.match)) {
      return wrong(say, 'The employer match is a percentage, such as 5.', body.querySelector('[name=match]'));
    }
    const made = toInput(app.data(), draft);
    if (!made.ok) {
      return wrong(say, made.reason,
        made.row && body.querySelector(`[data-row="${draft.rows.indexOf(made.row)}"] [name=amount]`));
    }
    const request = { ...made.input, anyway: [] };
    if (draft.id) {
      const data = app.data();
      const plan = takeOffPlan(data, draft.id, request.deposits.map(d => d.entryId).filter(Boolean));
      if ((plan.deleted.length || plan.unlinked.length) && !await ask('Take these off the paycheck?', 'Save', [
        ...plan.deleted.map(one => `Deleted: ${describeRecord(data, one)}`),
        ...plan.unlinked.map(one => `Stays in the register: ${describeRecord(data, one)}`),
      ], true)) return false;
    }
    for (;;) {
      const result = await app.gateway.write(savePaycheck, request, 'Saving the paycheck…');
      if (result.ok) break;
      if (result.code === 'same-paycheck') {
        if (!await ask('Another one that day', 'Add it anyway', [result.message])) return false;
        request.anyway.push(...result.records.map(r => r.id));
      } else if (result.code === 'may-be-there') {
        if (!await ask('This may be there already', 'Add another anyway', [
          ...result.records.map(r => `${r.date} ${r.type === 'transfer' ? 'transfer' : r.payee || '(no payee)'} ${
            money(r.amountCents)}`),
          'Cancel, and press “Use this one” under the deposit, if it is the same money.',
        ], true)) return false;
        request.anyway.push(...result.records.map(r => r.id));
      } else if (result.code === 'unbalanced') {
        const cents = result.unallocatedCents;
        if (!await ask('It does not come to zero', 'Save anyway', [
          cents > 0 ? `${money(cents)} of the gross pay is not accounted for.`
            : `${money(-cents)} more is listed than the gross pay.`,
          'It is kept and shown as Unallocated until you put it right.',
        ], true)) return false;
        request.unallocatedCents = cents;
      } else {
        if (result.code === 'changed-elsewhere') await app.reload();
        say(app.gateway.refusal(result));
        return false;
      }
    }
    written = true;
    const was = settingsFor(draft.employer);
    if (draft.match.trim() !== was.match || draft.frequency !== was.frequency) {
      const result = await app.gateway.write(saveEmployer, {
        name: draft.employer, matchBps: draft.match.trim() ? Math.round(Number(draft.match) * 100) : '',
        payFrequency: draft.frequency,
      }, 'Saving the employer…');
      if (!result.ok) await ask('The paycheck is saved', 'OK', [`The match and pay frequency were not: ${result.message}`]);
    }
    return true;
  }

  // What is stored for the employer, as the two boxes show it.
  const settingsFor = name => {
    const { match, frequency } = newDraft(app.data(), name, app.today());
    return { match, frequency };
  };

  draw();
  await dialog({
    title: draft.id ? 'Paycheck' : 'New paycheck', action: 'Save', cls: 'wide paycheck-dialog',
    body: [bar, body], submit,
    leave: async () => !typed || ask('Discard what you typed?', 'Discard it', ['This paycheck has not been saved.'], true),
  });
  app.refresh();
  return written;
}
