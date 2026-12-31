// The window that turns money in and money out round on a card or loan whose bank file came in the wrong way.

import { balanceThrough } from '../balance.js';
import { today } from '../draft.js';
import { plain } from '../forms.js';
import { moneyWords, sampleRows } from '../importpreview.js';
import { parseCents } from '../money.js';
import { reverseAccount, reversible } from '../reversal.js';
import { accountList } from '../view.js';
import { balanceText } from '../wording.js';
import { amountInput, button, dialog, el, field } from './dom.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = at => (at ? today(new Date(at)) : '');
const note = (...text) => el('p', { class: 'note' }, ...text);
const LOOKS = {
  reversed: 'Looks reversed: purchases are money in and card payments money out.',
  standard: 'Looks right already: purchases are money out and card payments money in.',
};

function batchWords({ at, source, ids, corrected, look, turnedAt, inverted }) {
  const from = source === 'ofx' ? 'an OFX or QFX file, which has the usual signs' : 'a CSV file';
  return [`${plural(ids.length + corrected.length, 'entry', 'entries')} from ${from}${at ? `, imported ${day(at)}` : ''}.`,
    LOOKS[look] ?? (source === 'csv' && 'These rows do not show which way round they are: compare a few with the bank.'),
    inverted && 'They were imported with Invert on.', turnedAt && `Turned round on ${day(turnedAt)}: doing it again turns them back.`,
    corrected.length && `${corrected.length} already changed by hand to the other sign: ${corrected.length === 1 ? 'its amount stays' : 'their amounts stay'}.`]
    .filter(Boolean).join(' ');
}

// True once it is written.
export async function reverseDialog(app, accountId) {
  let found = reversible(app.data(), accountId);
  if (!found) return false;
  const canUndo = await app.canUndo().catch(() => false);
  const saved = canUndo ? await app.savedData().catch(() => null) : null;
  const savedNotes = new Set((saved?.entries ?? []).flatMap(r => (r.imports ?? []).map(one => one.id)));
  const { type, name } = found.account;
  const ticks = { batches: new Set(), entries: new Set(), rules: new Set() };
  const amount = amountInput('owedNow');
  // Follows what is ticked until something is typed.
  let typed = false;
  let waiting;
  amount.addEventListener('input', () => {
    typed = amount.value.trim() !== '';
    // Working it all out again takes a moment on a phone, so not at every key.
    clearTimeout(waiting);
    waiting = setTimeout(draw, 300);
  });
  const choices = el('div', { class: 'fields' });
  const outcome = el('div', { class: 'fields', role: 'status' });
  const copied = el('input', { type: 'checkbox', name: 'copySaved' });
  const copyNote = el('p', { class: 'note', role: 'status' });

  function start() {
    ticks.batches = new Set(found.batches.filter(b => b.preselect).map(b => b.id));
    ticks.entries = new Set();
    ticks.rules = new Set(found.rules.filter(one => one.preselect).map(one => one.record.id));
    const tick = (set, id, label, words) => {
      const box = el('input', { type: 'checkbox', name: label, value: id });
      box.checked = set.has(id);
      box.addEventListener('change', () => {
        if (box.checked) set.add(id);
        else set.delete(id);
        draw();
      });
      return el('label', { class: 'check' }, box, el('span', {}, words));
    };
    const line = r => `${r.date} ${r.payee || '(no payee)'}: now ${moneyWords(r.amountCents)}`;
    choices.replaceChildren(...[
      found.batches.length > 0 && el('fieldset', { class: 'reverse-choice' }, el('legend', {}, 'Imported entries to turn round'),
        found.batches.map(b => tick(ticks.batches, b.id, 'reverseBatch', batchWords(b)))),
      found.singles.length > 0 && el('details', { class: 'filters' },
        el('summary', {}, `Entries typed by hand (${found.singles.length}): left as they are unless ticked`),
        found.singles.map(r => tick(ticks.entries, r.id, 'reverseEntry', line(r)))),
      found.rules.length > 0 && el('fieldset', { class: 'reverse-choice' }, el('legend', {}, 'Repeating items on this account'),
        found.rules.map(({ record: { id, template: t } }) => tick(ticks.rules, id, 'reverseRule',
          `${t.payee || '(no payee)'}: posts ${moneyWords(t.amountCents)}. Tick to post ${moneyWords(0 - t.amountCents)}.`))),
      found.linked.length > 0 && note(`${plural(found.linked.length, 'entry is', 'entries are')} part of a paycheck and not `
        + 'changed. Take it off the paycheck first if it is wrong.'),
      found.transfers > 0 && note(`${plural(found.transfers, 'transfer')} with other accounts ${found.transfers === 1 ? 'is' : 'are'
      } not changed: a transfer’s direction is the other account’s too.`),
    ].filter(Boolean));
  }

  const input = () => {
    const owed = parseCents(amount.value);
    return {
      accountId, batches: [...ticks.batches], entryIds: [...ticks.entries], ruleIds: [...ticks.rules], shown: found.shown,
      ...(typed && { balance: { cents: owed.ok ? 0 - owed.cents || 0 : NaN, date: today() } }),
    };
  };

  function draw() {
    const data = app.data();
    // Without a typed figure first, as that is what the box is filled from.
    const result = reverseAccount(data, input(), new Date());
    if (!result.ok) {
      if (!typed) amount.value = '';
      if (result.code !== 'in-transfer') {
        outcome.replaceChildren(el('p', { class: 'problem' }, typed && !parseCents(amount.value).ok
          ? 'Enter the amount owed today as dollars and cents.' : result.message));
        return;
      }
      const names = new Map(accountList(data, { showClosed: true }).map(a => [a.id, a.name]));
      const held = data.entries.filter(r => result.transferIds.includes(r.id));
      outcome.replaceChildren(el('p', { class: 'problem' }, `${plural(held.length, 'row')} of these imports ${
        held.length === 1 ? 'is' : 'are'} in a transfer, so nothing can be turned round yet. Take ${held.length === 1 ? 'it' : 'them'
      } apart first: press Unmark on Match transfers, or open the transfer in the register and make it an entry again.`),
      el('ul', {}, held.map(r => el('li', {}, `${r.date} ${names.get(r.fromAccountId)} to ${names.get(r.toAccountId)}: ${
        moneyWords(r.amountCents).replace('Money in ', '')}`))),
      button('Go to Match transfers', event => {
        event.target.closest('dialog').close();
        location.hash = '#match';
        app.refresh();
      }, { class: 'button small' }));
      return;
    }
    const now = balanceThrough(data, accountId, today());
    const then = balanceThrough(result.data, accountId, today());
    if (!typed) amount.value = then === null ? '' : plain(0 - then || 0);
    const after = new Map(result.data.entries.map(r => [r.id, r]));
    const changed = data.entries.filter(r => after.get(r.id).amountCents !== r.amountCents)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    const reconciled = changed.filter(r => r.status === 'reconciled').length;
    const { doubles } = result;
    const unsaved = canUndo && found.batches.some(b => ticks.batches.has(b.id) && b.at && !savedNotes.has(b.id.slice(b.id.indexOf(':') + 1)));
    const opening = result.data.accounts.find(a => a.id === accountId);
    outcome.replaceChildren(...[
      el('p', {}, el('strong', {}, `${plural(result.turned, 'entry', 'entries')} will be turned round.`),
        ' Categories, payees, splits, memos and marks stay.'),
      el('ul', { class: 'reverse-samples' }, sampleRows(changed.map(r => ({ ...r, cents: r.amountCents }))).map(r => el('li', {},
        `${r.date} ${r.payee || '(no payee)'}: ${moneyWords(r.cents)} → `, el('strong', {}, moneyWords(0 - r.cents))))),
      reconciled > 0 && note(`${reconciled} of them ${reconciled === 1 ? 'is' : 'are'} reconciled and will stay so. Check the next `
        + 'statement’s figures with care.'),
      doubles.length > 0 && el('div', { class: 'warnings' },
        el('p', {}, `${plural(doubles.length, 'entry', 'entries')} may then be here twice, as something of the same amount is there already. `
          + 'Afterwards look at each pair. Where both are the same money, delete the one from the file, or join it on Match transfers if it is '
          + 'listed there. Do this before you trust the balance.'),
        el('ul', { class: 'reverse-samples' }, doubles.slice(0, 5).map(({ id, otherId }) => {
          const [one, other] = [after.get(id), after.get(otherId)];
          return el('li', {}, `${one.date} ${one.payee || '(no payee)'}, ${moneyWords(one.amountCents)}: also ${other.date} ${
            other.type === 'transfer' ? 'a transfer' : other.payee || '(no payee)'}`);
        })),
        doubles.length > 5 && el('p', {}, `And ${doubles.length - 5} more.`)),
      unsaved && el('p', { class: 'problem' }, 'An import chosen here is not saved yet, so one Undo would take out the imported entries as '
        + 'well. To be able to undo this step alone, press Cancel and Quick Save first.'),
      el('p', {}, 'Balance today: ', el('strong', {}, balanceText(type, now)), ' → ', el('strong', {}, balanceText(type, then)), '.'),
      opening.openingBalanceCents !== found.account.openingBalanceCents && note(`The starting balance goes from ${
        balanceText(type, found.account.openingBalanceCents)} to ${balanceText(type, opening.openingBalanceCents)}, so that the `
        + `balance ${typed ? 'you typed' : `you gave for ${found.account.balanceDate}`} holds.`),
      opening.csvReversed !== undefined && note(opening.csvReversed
        ? 'Later CSV files for this account will be read with Invert on.' : 'Later CSV files for this account will be read as they are, with Invert off.'),
    ].filter(Boolean));
  }

  start();
  draw();
  const done = await dialog({
    title: `Turn money in and out round: ${name}`, action: 'Turn them round', danger: true, cls: 'wide',
    body: [
      el('p', {}, 'For a card or loan whose bank file had it the wrong way: purchases show as money in, and payments to it as '
        + 'money out. Purchases should be money out.'),
      choices, outcome,
      field('Amount owed today', amount),
      note('Check this with your bank and correct it if it differs. Money you owe is typed as a plain number; if the card owes '
        + 'you, put a minus before it.'),
      canUndo ? note('One Undo in Unsaved changes (the count beside Save at the top) takes all of it back, until the next save. '
        + 'Doing this again also turns the entries back.')
        : [el('p', { class: 'problem' }, 'There is no Undo for this here, as Quick Save has no file to go back to. Save a copy first.'),
          button('Save a copy now', async () => {
            const result = await app.saveCopy();
            copyNote.textContent = result.ok ? `Saved ${result.name ?? 'a copy'}. Check that you have it, then tick the box.`
              : result.message ?? 'No copy was saved.';
          }, { class: 'button small' }), copyNote,
          el('label', { class: 'check' }, copied, 'I have a copy saved from before this change')],
      note('If you use this register on another device, save and open it there before changing this account on it.'),
    ],
    submit: async say => {
      if (!canUndo && !copied.checked) {
        say('Save a copy first, then tick the box that says you have it.');
        return false;
      }
      if (typed && !parseCents(amount.value).ok) {
        say('Enter the amount owed today.');
        amount.focus();
        return false;
      }
      const result = await app.gateway.write(reverseAccount, input(), 'Turning them round…');
      if (result.ok) return true;
      if (result.code === 'changed-elsewhere') {
        await app.reload();
        found = reversible(app.data(), accountId) ?? found;
        start();
        draw();
      }
      say(app.gateway.refusal(result));
      return false;
    },
  });
  if (done) app.refresh();
  return done;
}
