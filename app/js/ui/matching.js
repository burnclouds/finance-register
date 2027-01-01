// Matching transfers: the step of the budget setup, and the screen reached from the accounts. transfers.js says what
// could be a pair, matchboard.js draws the cards; this says what is done with them.

import { liveIds } from '../../kit/merge.js';
import { plain } from '../forms.js';
import { PAIR_DAYS, doubleCounted, manifest, strandedEntries, wasMatched } from '../schema.js';
import { addOtherHalf, applyPairs, joinOtherHalf, unmarkTransfer } from '../setup.js';
import { transferBoard } from '../transfers.js';
import { accountList } from '../view.js';
import { balanceText, droppedLines, money } from '../wording.js';
import { button, dialog, el, field, input, select } from './dom.js';
import { matchCards } from './matchboard.js';
import { notTransferList, removeNotTransfer } from '../nottransfers.js';
import { neverDialog } from './nevertransfer.js';

const HAND = 20;
const note = (...text) => el('p', { class: 'note' }, ...text);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const key = (a, b) => JSON.stringify([a, b]);

// The line that says how a write is taken back, before and after it.
export function undoNotes(app, { transfers = false } = {}) {
  // Asked each time, as saving a file changes the answer without changing the data. Notes drawn together share it.
  let asking = null;
  return (granularity, after = false) => {
    const line = el('p', { class: 'note undo-note' });
    asking ??= app.canUndo().catch(() => false).finally(() => { asking = null; });
    asking.then(can => {
      if (transfers && !can) {
        line.textContent = 'You can take this back with Unmark, under Marked transfers.';
        return;
      }
      if (after && !can) {
        line.textContent = 'There was no saved file to undo from. Amounts can be changed on the Budget screen.';
        return;
      }
      line.textContent = can
        ? `To take it back, open Unsaved changes (the count beside Save at the top) and press Undo. ${granularity} A Quick Save empties that list.`
        : 'Save the register to a file first if you want to be able to undo this.';
    });
    return line;
  };
}

// `held()` gives {picks, hand}, changed in place, and `keep()` stores it. `write(command, input, doing, after)` writes
// and draws again. `say(text)` and `fail(text)` show a message.
export function transferMatching(app, { held, keep, write, redraw, say, fail, undoNote }) {
  const limits = {};
  let handOpen = false;
  // Worked out once for the data and choices on show.
  let memo = { key: '', data: null, found: null };
  const found = year => {
    const aside = app.aside.get();
    const wanted = JSON.stringify([year ?? null, held().picks, aside]);
    if (memo.data !== app.data() || memo.key !== wanted) {
      memo = { data: app.data(), key: wanted, found: transferBoard(app.data(), { year, picks: held().picks, ...aside }) };
    }
    return memo.found;
  };

  const account = id => app.data().accounts.find(a => a.id === id);
  const accountName = id => account(id)?.name ?? 'a missing account';
  const balance = (accountId, cents) => (cents === null ? 'unknown' : balanceText(account(accountId)?.type, cents));

  function setAside(change) {
    const aside = app.aside.get();
    change(aside);
    app.aside.set(aside);
    redraw();
  }

  // Choosing takes both from whatever else had them.
  function choose(candidate) {
    const picks = held().picks;
    for (const [a, b] of Object.entries(picks)) if (a === candidate.a || b === candidate.b) delete picks[a];
    picks[candidate.a] = candidate.b;
    keep();
    redraw();
  }

  // `shown` is what the window lists of the pairs.
  async function makeTransfers(pairs, shown = []) {
    // Tried first without writing, to say what a transfer cannot hold.
    const trial = applyPairs(app.data(), { pairs }, new Date());
    if (!trial.ok) {
      fail(trial.message);
      return;
    }
    const lost = trial.dropped.map(one => {
      const made = trial.data.entries.find(r => r.id === one.transferId);
      return `${made.date}, ${money(made.amountCents)}: ${droppedLines([one], app.data())[0]}`;
    });
    if (!await dialog({
      title: `Mark ${plural(pairs.length, 'transfer')}?`, action: 'Mark them',
      body: [el('p', {}, 'Each pair becomes one transfer, dated the day the money left. No balance changes.'), shown,
        lost.length > 0 && el('p', {}, 'A transfer does not hold these, so they will be left behind:'),
        lost.length > 0 && el('ul', { class: 'overrides' }, lost.map(text => el('li', {}, text))),
        undoNote('One Undo takes back all of them.')],
    })) return;
    await write(applyPairs, { pairs }, 'Marking…', result => {
      for (const { outId } of pairs) delete held().picks[outId];
      return `${plural(result.paired, 'transfer')} marked.`;
    });
  }

  // ---- the other half is not here

  async function notHere(entryId) {
    const data = app.data();
    const entry = data.entries.find(r => r.id === entryId);
    const out = entry.amountCents < 0;
    const others = accountList(data).filter(a => a.id !== entry.accountId && a.status !== 'closed' && a.type !== 'bitcoin');
    if (!others.length) {
      fail('There is no other account it could have gone to or come from. Add the account first.');
      return;
    }
    const pick = select('otherAccountId', [['', 'Choose an account'], ...others.map(a => [a.id, a.name])], '');
    const said = el('div');
    const sure = el('input', { type: 'checkbox', name: 'anyway' });
    let chosen = null;
    function describe() {
      chosen = others.find(a => a.id === pick.value) ?? null;
      sure.checked = false;
      if (!chosen) {
        said.replaceChildren();
        return;
      }
      const after = chosen.balanceCents === null ? null : chosen.balanceCents - entry.amountCents;
      const trial = addOtherHalf(data, { entryId, otherAccountId: chosen.id }, new Date());
      const there = trial.code === 'may-be-there' ? trial.entryIds.map(id => data.entries.find(r => r.id === id)) : [];
      const tried = there.length ? addOtherHalf(data, { entryId, otherAccountId: chosen.id, anyway: true }, new Date()) : trial;
      const start = [chosen.balanceDate, chosen.openingDate].filter(Boolean).sort().at(-1);
      said.replaceChildren(...[
        el('p', {}, el('strong', {}, `This adds ${money(Math.abs(entry.amountCents))} ${out ? 'into' : 'out of'} ${chosen.name}, `
          + `dated ${entry.date}, and changes its balance from ${balance(chosen.id, chosen.balanceCents)} to ${balance(chosen.id, after)}.`)),
        el('p', {}, `When you import ${chosen.name} later, choose Match on the bank’s row for this money, not Add as new.`),
        start && entry.date <= start && el('p', { class: 'problem' }, `${chosen.name}’s balance was given as of ${start}. `
          + 'If it already includes this money, adding it here counts it twice.'),
        tried.ok && tried.dropped.length > 0 && el('p', {}, 'A transfer does not hold these, so they will be left behind:'),
        tried.ok && tried.dropped.length > 0 && el('ul', { class: 'overrides' },
          droppedLines(tried.dropped, data).map(text => el('li', {}, text))),
        there.length > 0 && el('p', { class: 'problem' }, `${chosen.name} already has this amount. It is probably the other half: `
          + 'cancel, and choose it instead.'),
        there.length > 0 && el('ul', { class: 'overrides' }, there.map(r => el('li', {}, `${r.date}: ${r.payee || '(no payee)'}`))),
        there.length > 0 && el('label', { class: 'check' }, sure, 'None of these is the other half'),
        undoNote('Undo takes the added side out again.'),
      ].filter(Boolean));
    }
    pick.addEventListener('change', describe);
    let anyway = false;
    if (!await dialog({
      title: out ? 'Where did it go?' : 'Where did it come from?', action: 'Add the other side',
      body: [field(out ? 'It went to' : 'It came from', pick), said],
      submit: problem => {
        if (!chosen) {
          problem('Choose an account.');
          return false;
        }
        const trial = addOtherHalf(app.data(), { entryId, otherAccountId: chosen.id, anyway: sure.checked }, new Date());
        if (!trial.ok) {
          problem(trial.code === 'may-be-there' ? 'Tick that none of those is the other half, or cancel.' : trial.message);
          return false;
        }
        anyway = sure.checked;
        return true;
      },
    })) return;
    const name = chosen.name;
    await write(addOtherHalf, { entryId, otherAccountId: chosen.id, anyway }, 'Adding the other side…',
      () => `Transfer marked; the other side was added to ${name}.`);
  }

  async function join(one) {
    const entry = app.data().entries.find(r => r.id === one.entryId);
    if (!await dialog({
      title: 'Join them?', action: 'Join them',
      body: [el('p', {}, `The entry of ${entry.date}, “${entry.payee || '(no payee)'}”, becomes the side of the transfer that was `
        + `added by hand. ${accountName(entry.accountId)} then counts the money once. Its payee is left behind.`),
      undoNote('Undo brings the entry back.')],
    })) return;
    await write(joinOtherHalf, { transferId: one.transferId, entryId: one.entryId }, 'Joining…', () => 'Joined.');
  }

  async function unmark(id) {
    const t = app.data().entries.find(r => r.id === id);
    const added = t.pairedFrom === undefined;
    const trial = unmarkTransfer(app.data(), { transferId: id }, new Date());
    if (!trial.ok) {
      fail(trial.message);
      return;
    }
    if (!await dialog({
      title: 'Unmark this transfer?', action: 'Unmark',
      body: [el('p', {}, `${transferWords(id)}. `, added
        ? 'The entry comes back as it was, and the side added by hand is taken out, so that account’s balance changes back.'
        : 'The two entries come back as they were. No balance changes.')],
    })) return;
    await write(unmarkTransfer, { transferId: id }, 'Unmarking…', () => {
      // Not suggested again unless brought back.
      if (!added) {
        const aside = app.aside.get();
        aside.refused.push(key(t.convertedFrom, t.pairedFrom));
        app.aside.set(aside);
      }
      return 'Unmarked.';
    });
  }

  // Those matching made, latest first, so that one can be taken back with or without a saved file.
  let markedOpen = false;
  function markedPart() {
    const live = liveIds(app.data(), manifest).get('entries');
    const list = app.data().entries.filter(r => live.has(r.id) && wasMatched(r)).sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!list.length) return false;
    const limit = limits.marked ?? HAND;
    const box = el('details', { open: markedOpen }, el('summary', {}, `Marked transfers (${list.length})`),
      el('ul', { class: 'budget-rows' }, list.slice(0, limit).map((r, i) => el('li', { class: 'budget-row' },
        el('p', {}, `${transferWords(r.id)}.`),
        button('Unmark', () => unmark(r.id), { class: 'button small', name: `unmark-${i}` })))),
      list.length > limit && button(`Show more (${list.length - limit} not shown)`, () => {
        limits.marked = limit + HAND;
        redraw();
      }, { class: 'button small', name: 'more-marked' }));
    box.addEventListener('toggle', () => { markedOpen = box.open; });
    return box;
  }

  // ---- what is drawn

  // One half, with what is needed to recognise it.
  function half(data, id, heading) {
    const one = data.item(id);
    return el('div', { class: 'match-item' },
      el('p', {}, `${heading || (one.cents < 0 ? 'Money out' : 'Money in')}: `, el('strong', {}, `${money(Math.abs(one.cents))}`),
        ` · ${accountName(one.accountId)} · ${one.date}`),
      el('p', {}, one.payee || '(no payee)'),
      one.memo && note(`Memo: ${one.memo}`),
      note(`${accountName(one.accountId)} balance after it: ${balance(one.accountId, one.balanceCents)}`));
  }

  const transferWords = id => {
    const r = app.data().entries.find(one => one.id === id);
    return `Transfer of ${money(r.amountCents)} from ${accountName(r.fromAccountId)} to ${accountName(r.toAccountId)}, ${r.date}`;
  };
  const entryWords = id => {
    const r = app.data().entries.find(one => one.id === id);
    return `${money(Math.abs(r.amountCents))} ${r.amountCents < 0 ? 'out of' : 'into'} ${accountName(r.accountId)}, ${r.date}, ${r.payee || '(no payee)'}`;
  };

  // What a merge of two devices that marked differently leaves, and Unmark puts right.
  function mergedPart() {
    const records = app.data().entries;
    const record = id => records.find(r => r.id === id);
    const marked = id => record(id) && wasMatched(record(id));
    const rows = [
      ...strandedEntries(app.data()).map(one => ({
        id: one.transferId,
        text: `${entryWords(one.entryId)}, is no longer counted: two devices marked this differently. ${
          transferWords(one.transferId)}. Unmark it, then mark again.`,
      })),
      ...doubleCounted(app.data()).filter(one => marked(one.oldId) && marked(one.newId)).map(one => ({
        id: one.newId,
        text: `May be counted twice: ${transferWords(one.oldId)}; and ${transferWords(one.newId)}. Unmark one.`,
        other: one.oldId,
      })),
    ];
    if (!rows.length) return [];
    return [el('h4', {}, `To put right (${rows.length})`), el('ul', { class: 'budget-rows' }, rows.map((row, i) =>
      el('li', { class: 'budget-row' }, el('p', { class: 'problem' }, row.text),
        el('div', { class: 'budget-actions' }, [row.id, row.other].filter(Boolean).map((id, j) =>
          button(row.other ? `Unmark the ${j ? 'first' : 'second'}` : 'Unmark', () => unmark(id),
            { class: 'button small', name: `fix-${i}-${j}` }))))))];
  }

  function doublesPart(data) {
    if (!data.doubles.length) return [];
    return [el('h4', {}, `May be counted twice (${data.doubles.length})`),
      el('ul', { class: 'budget-rows' }, data.doubles.map((one, i) => el('li', { class: 'budget-row' },
        el('p', {}, `${transferWords(one.transferId)}. One side was added by hand.`),
        el('p', {}, one.entryId ? `Also there: ${entryWords(one.entryId)}.`
          : `Also there: ${transferWords(one.otherId)}. Delete one of the two in the register.`),
        el('div', { class: 'budget-actions' },
          one.entryId ? button('It is the same: join them', () => join(one), { class: 'button small primary', name: `join-${i}` })
            : button('Open in the register', () => app.openEntry(
              app.data().entries.find(r => r.id === one.otherId).fromAccountId, one.otherId), { class: 'button small' }),
          button('They are different', () => setAside(aside => aside.refused.push(key(one.transferId, one.entryId ?? one.otherId))),
            { class: 'button small', name: `differ-${i}` })))))];
  }

  function handPart(data) {
    const hand = held().hand ??= {};
    const search = input('handSearch');
    search.value = hand.search ?? '';
    const only = select('handAccount', [['', 'Every account'], ...accountList(app.data()).map(a => [a.id, a.name])], hand.account ?? '');
    const lists = el('div');
    const actions = el('div');
    const matches = r => (!hand.account || r.accountId === hand.account) && (!hand.search?.trim()
      || [r.date, r.payee ?? '', r.memo ?? '', money(Math.abs(r.amountCents)), plain(Math.abs(r.amountCents))]
        .some(text => text.toLowerCase().includes(hand.search.trim().toLowerCase())));
    function drawActions() {
      const [a, b] = [hand.out, hand.in].map(id => data.usable.find(r => r.id === id));
      let why = '';
      if (!a || !b) why = 'Choose one of money out and one of money in.';
      else if (a.accountId === b.accountId) why = 'Both are in one account.';
      else if (a.amountCents !== -b.amountCents) {
        why = 'The amounts differ, and marking never changes a balance. For a charge, use the register’s transfer charge.';
      }
      const days = a && b ? Math.round(Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 86_400_000) : 0;
      const make = button('Mark this transfer', () => makeTransfers([{ outId: a.id, inId: b.id, byHand: true }]),
        { class: 'button small primary', name: 'handMake' });
      make.disabled = Boolean(why);
      actions.replaceChildren(...[why ? note(why) : days > PAIR_DAYS && el('p', { class: 'problem' }, `These are ${days} days apart.`),
        make].filter(Boolean));
    }
    function drawLists() {
      lists.replaceChildren(...[['out', 'Money out', r => r.amountCents < 0], ['in', 'Money in', r => r.amountCents > 0]].map(([way, label, is]) => {
        const all = data.usable.filter(r => is(r) && matches(r)).reverse();
        // What is chosen stays in sight whatever is searched for.
        const chosen = data.usable.find(r => r.id === hand[way]);
        const shown = [...(chosen && !all.slice(0, HAND).includes(chosen) ? [chosen] : []), ...all.slice(0, HAND)];
        return el('fieldset', { class: 'match-options' }, el('legend', {}, label), shown.map(r => {
          const radio = el('input', { type: 'radio', name: `hand-${way}`, value: String(data.usable.indexOf(r)) });
          radio.checked = r.id === hand[way];
          radio.addEventListener('change', () => {
            hand[way] = r.id;
            keep();
            drawActions();
          });
          return el('label', { class: 'check match-option' }, radio, el('div', {}, half(data, r.id, '')));
        }), all.length > HAND && note(`${all.length - HAND} more: search to narrow.`), !shown.length && note('None matches.'));
      }));
    }
    search.addEventListener('input', () => {
      hand.search = search.value;
      keep();
      drawLists();
    });
    only.addEventListener('change', () => {
      hand.account = only.value;
      keep();
      drawLists();
    });
    const box = el('details', { open: handOpen }, el('summary', {}, 'Pick two entries by hand'));
    const fill = () => {
      drawLists();
      drawActions();
      box.replaceChildren(box.firstChild, field('Find by amount, date or payee', search), field('Account', only), lists, actions);
    };
    // The lists are long: built when first opened.
    box.addEventListener('toggle', () => {
      handOpen = box.open;
      if (handOpen) fill();
    });
    if (handOpen) fill();
    return box;
  }

  function neverPart() {
    const list = notTransferList(app.data());
    if (!list.length) return false;
    return el('div', {}, el('h4', {}, `Never a transfer (${list.length})`),
      el('ul', { class: 'budget-rows' }, list.map((one, i) => el('li', { class: 'budget-row' },
        el('p', {}, one.name),
        note(`${plural(one.count, 'entry', 'entries')}${one.marked.length ? `, ${one.marked.length} already marked` : ''}`),
        button('Remove', () => write(removeNotTransfer, { name: one.name }, 'Removing…', () => `${one.name} removed.`),
          { class: 'button small', name: `never-remove-${i}`, 'aria-label': `Remove ${one.name} from never a transfer` })))));
  }

  function asidePart(data) {
    const live = liveIds(app.data(), manifest).get('entries');
    const { refused, dismissed } = app.aside.get();
    const describe = id => {
      const r = app.data().entries.find(one => one.id === id);
      return r.type === 'transfer' ? transferWords(id) : entryWords(id);
    };
    const rows = [
      ...refused.map(one => ({ ids: JSON.parse(one), back: aside => { aside.refused = aside.refused.filter(k => k !== one); } })),
      ...dismissed.map(id => ({ ids: [id], back: aside => { aside.dismissed = aside.dismissed.filter(x => x !== id); } })),
    ].filter(row => row.ids.every(id => live.has(id)));
    if (!rows.length) return false;
    return el('details', {}, el('summary', {}, `Said not to be a transfer (${rows.length})`),
      note('Kept on this device only, not in your file.'),
      el('ul', { class: 'budget-rows' }, rows.map((row, i) => el('li', { class: 'budget-row' },
        row.ids.map(id => el('p', {}, describe(id))),
        button('Bring back', () => setAside(row.back), { class: 'button small', name: `back-${i}` })))));
  }

  function parts(year, feedback = false) {
    const data = found(year);
    if (data.stale.length) {
      for (const id of data.stale) delete held().picks[id];
      keep();
      say('A choice you made is no longer possible, as an entry changed. Look again.');
    }
    const { counts } = data;
    const selected = new Set();
    const dismiss = ids => setAside(aside => aside.dismissed.push(...ids));
    const batch = button('Not transfers this time (0)', () => dismiss([...selected]));
    batch.disabled = true;
    const drawn = matchCards({
      found: data,
      words: {
        a: 'Money out', b: 'Money in', away: 'Other half is not here', apply: 'Mark this transfer', refuse: 'Not this pair',
        weak: 'Little but the amount and date agree.', none: 'No entry of the same amount is free to pair it with.',
      },
      item: (id, heading) => half(data, id, heading),
      on: {
        choose,
        apply: one => makeTransfers([{ outId: one.a, inId: one.b }]),
        refuse: one => {
          delete held().picks[one.a];
          keep();
          setAside(aside => aside.refused.push(key(one.a, one.b)));
        },
        away: notHere,
        never: async id => {
          const entry = app.data().entries.find(r => r.id === id);
          if (await neverDialog(app, entry.payee || entry.memo || '')) redraw();
        },
        setAside: id => dismiss([id]),
        select: (id, checked) => {
          if (checked) selected.add(id);
          else selected.delete(id);
          batch.disabled = !selected.size;
          batch.textContent = `Not transfers this time (${selected.size})`;
        },
      },
      limits,
      redraw,
    });
    const likely = data.cards.filter(one => one.sure === 'likely');
    const all = button(`Mark ${plural(likely.length, 'likely transfer')}`, () => makeTransfers(likely.map(one => ({ outId: one.a, inId: one.b }))),
      { class: 'button primary', 'data-action': 'pair', name: 'acceptLikely' });
    all.disabled = !likely.length;
    const nothing = !data.cards.length && !data.loose.length;
    return [
      note('Money moved between your own accounts shows as money out of one and into another. Marking it makes it one '
        + 'transfer, so that it is not counted as spending or income. Nothing is marked until you press a button. A '
        + 'transfer with a charge, such as a loan payment, is for the register.'),
      data.reconciledLeftOut > 0 && note(`${plural(data.reconciledLeftOut, 'reconciled entry', 'reconciled entries')} could be half of a transfer `
        + 'and will not be marked.'),
      ...mergedPart(),
      ...doublesPart(data),
      nothing ? el('p', {}, year === undefined ? 'Nothing left to match.' : `Nothing left to match in ${year}.`)
        : el('p', { class: 'match-counts' }, `${plural(counts.likely, 'likely transfer')}. `
          + `${counts.check ? plural(counts.check, 'transfer') : 'No transfers'} to check. ${plural(counts.unmatched, 'unmatched transfer')}.`),
      data.cards.length > 0 && el('div', { class: 'actions' }, all),
      feedback,
      ...drawn.cards,
      drawn.loose.length > 0 && el('h4', {}, 'Looks like a transfer, unmatched'),
      data.loose.length > 1 && batch,
      ...drawn.loose,
      !nothing && undoNote('One Undo takes back all the transfers made together; do that before undoing the import they came from.'),
      handPart(data),
      markedPart(),
      asidePart(data),
      neverPart(),
    ].filter(Boolean);
  }
  // For a card payment on the categories step.
  parts.mark = makeTransfers;
  parts.transferIds = year => {
    const { cards, loose } = found(year);
    return new Set([...cards.flatMap(card => [card.a, card.b]), ...loose.map(one => one.id)]);
  };
  return parts;
}

// The screen reached from the accounts.
export function matchingScreen(app) {
  let state = { picks: {}, hand: {}, ...app.matching.get() };
  let kept = true;
  let busy = false;
  let drawnData = null;
  const keep = () => {
    kept = app.matching.set(state);
  };
  const notice = el('p', { class: 'notice', role: 'status' });
  const problem = el('p', { class: 'problem', role: 'alert' });
  const body = el('div', { class: 'setup-body' });
  const node = el('section', { class: 'budget setup matching' },
    el('div', { class: 'register-head' }, el('a', { href: '#', class: 'back' }, '‹ Accounts'),
      el('div', { class: 'title' }, el('h2', {}, 'Match transfers'))),
    notice, problem, body);

  async function write(command, inputValue, doing, after) {
    if (busy) return;
    busy = true;
    notice.textContent = '';
    problem.textContent = '';
    let result;
    let said = '';
    try {
      result = await app.gateway.write(command, inputValue, doing);
      if (result.ok) said = after(result) ?? '';
      else await app.reload();
    } finally {
      busy = false;
    }
    keep();
    draw();
    if (result.ok) notice.textContent = said;
    else problem.textContent = `Nothing was written. ${app.gateway.refusal(result)}`;
    notice.scrollIntoView?.({ block: 'nearest' });
  }

  const parts = transferMatching(app, {
    held: () => state,
    keep,
    write,
    redraw: () => draw(),
    say: text => { notice.textContent = text; },
    fail: text => { problem.textContent = text; },
    undoNote: undoNotes(app, { transfers: true }),
  });

  function draw() {
    drawnData = app.data();
    const focused = body.contains(document.activeElement) ? document.activeElement : null;
    const [name, value] = [focused?.getAttribute('name'), focused?.getAttribute('value')];
    body.replaceChildren(...parts(undefined));
    if (name) body.querySelector(value === null ? `[name=${name}]` : `[name=${name}][value="${value}"]`)?.focus({ preventScroll: true });
  }

  return {
    node,
    refresh() {
      if (!busy && app.data() !== drawnData) draw();
      return true;
    },
    noteAdded: () => {},
    pending: () => !kept && Object.keys(state.picks).length > 0,
  };
}
