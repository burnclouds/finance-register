// The window that makes entries transfers with another account: it lists what would be done with each, and writes
// nothing until "Mark them" is pressed. transferto.js says what that is.

import { stepDate } from '../draft.js';
import { MONEY_TYPES } from '../schema.js';
import { importsFrom, moveToAccount, planMove } from '../transferto.js';
import { accountList } from '../view.js';
import { balanceText, droppedLines, money } from '../wording.js';
import { accountDialog } from './accounts.js';
import { button, dialog, el, field, select } from './dom.js';
import { undoNotes } from './matching.js';
import { describeRecord } from './records.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const note = text => el('p', { class: 'note' }, text);

// What the button says, by the way the money went: entries of money out, in, or both.
export const transferWords = amounts => (amounts.every(a => a < 0) ? 'Transfer to…'
  : amounts.every(a => a > 0) ? 'Transfer from…' : 'Transfer…');

// Resolves to what to say once written, or ''.
export async function transferWindow(app, ids) {
  const wanted = new Set(ids);
  // Ticked transfers have no direction and no account of their own: they are only listed as left alone.
  const entries = () => app.data().entries.filter(r => wanted.has(r.id) && r.type === 'entry');
  const words = transferWords(entries().map(r => r.amountCents));
  const to = words === 'Transfer to…';
  const title = el('span', {}, words.replace('…', ''));
  const pick = select('otherAccountId', [], '');
  const said = el('div', { class: 'fields', 'aria-live': 'polite' });
  const undoNote = undoNotes(app);
  const undo = undoNote('One Undo takes back all of them.');
  let shown = null;
  let done = '';

  const account = id => app.data().accounts.find(a => a.id === id);
  const line = r => `${r.date} ${money(r.amountCents)} ${r.payee || r.memo || '(no payee)'} · ${
    account(r.accountId)?.name ?? 'a missing account'}`;

  function choices(chosen) {
    const own = new Set(entries().map(r => r.accountId));
    const list = accountList(app.data()).filter(a => MONEY_TYPES.includes(a.type) && a.status !== 'closed'
      // Not the one they are all in.
      && !(own.size === 1 && own.has(a.id)));
    pick.replaceChildren(...[['', 'Choose an account'], ...list.map(a => [a.id, a.name])]
      .map(([value, label]) => el('option', { value }, label)));
    pick.value = list.some(a => a.id === chosen) ? chosen : '';
  }

  function itemNode(item, byId, other) {
    const own = byId.get(item.id);
    if (!own) return el('li', {}, item.why);
    if (own.type !== 'entry') {
      return el('li', {}, el('div', {}, describeRecord(app.data(), own.id)), el('div', { class: 'note' }, `Left alone. ${item.why}`));
    }
    if (item.how === 'link') {
      const [out, into] = own.amountCents < 0 ? [own, byId.get(item.targetId)] : [byId.get(item.targetId), own];
      return el('li', {}, el('div', {}, `From: ${line(out)}`), el('div', {}, `To: ${line(into)}`),
        el('div', { class: 'note' }, `Already in both accounts: the two are linked.`), item.unsure && el('div', { class: 'problem' },
          'More than one entry could match. Check this is the right pair, or cancel and choose under Transfers (step 2).'));
    }
    const does = item.how === 'join' ? `Joined to the transfer of ${byId.get(item.targetId).date}, which has this side already.`
      : item.how === 'add' ? `A new matching entry is made in ${other.name}.` : `Left alone. ${item.why}`;
    return el('li', {}, el('div', {}, line(own)), el('div', { class: 'note' }, does));
  }

  function draw() {
    const other = account(pick.value);
    shown = other ? planMove(app.data(), { ids, otherAccountId: other.id, aside: app.aside.get() }) : null;
    if (!shown?.ok) {
      title.textContent = words.replace('…', '');
      said.replaceChildren(note(shown ? shown.message : `${plural(wanted.size, 'entry', 'entries')}. Choose the account ${
        to ? 'the money went to' : words === 'Transfer from…' ? 'the money came from' : 'on the other side'}.`));
      return;
    }
    const count = how => shown.items.filter(one => one.how === how).length;
    const [linked, added, left] = [count('link') + count('join'), count('add'), count('skip')];
    title.textContent = linked + added ? `Mark ${plural(linked + added, 'transfer')}?` : 'Nothing to mark';
    const data = app.data();
    const byId = new Map(data.entries.map(r => [r.id, r]));
    const trial = moveToAccount(data, { ids, otherAccountId: other.id, aside: app.aside.get() }, new Date());
    const balance = from => {
      const found = accountList(from).find(a => a.id === other.id).balanceCents;
      return found === null ? 'unknown' : balanceText(other.type, found);
    };
    const start = [other.balanceDate, other.openingDate].filter(Boolean).sort().at(-1);
    const lost = trial.ok ? [...new Set(droppedLines(trial.dropped, data))] : [];
    const adds = shown.items.filter(one => one.how === 'add').map(one => byId.get(one.id));
    said.replaceChildren(...[
      linked > 0 && note(`${plural(linked, 'entry is', 'entries are')} linked with what is already recorded.`),
      added > 0 && note(`${plural(added, 'entry gets', 'entries get')} a new matching entry in ${other.name}.`),
      left > 0 && note(`${plural(left, 'entry is', 'entries are')} left alone.`),
      trial.ok && balance(trial.data) !== balance(data)
        && el('p', {}, el('strong', {}, `${other.name}: balance ${balance(data)} becomes ${balance(trial.data)}.`)),
      !trial.ok && el('p', { class: 'problem' }, trial.code === 'nothing' ? '' : trial.message),
      // Cash has no bank file, unless one was imported into it.
      added > 0 && (other.type !== 'cash' || importsFrom(data, other.id)) && el('p', { class: 'problem' }, `${
        importsFrom(data, other.id) ? `${other.name} gets bank imports. When you import` : `If you import ${other.name} later`
      }, the bank’s row for this money is offered as Match if its date is within 5 days: choose Match, not Add as new. `
        + 'Dated further off, it is listed as new and would count the money twice.'),
      start && adds.some(r => r.date <= start) && el('p', { class: 'problem' }, `${other.name}’s balance was given as of `
        + `${start}. If it already includes this money, adding it here counts it twice.`),
      el('ul', { class: 'overrides move-list' }, shown.items.map(item => itemNode(item, byId, other))),
      lost.length > 0 && el('details', {}, el('summary', {}, 'What a transfer does not hold, and leaves behind'),
        el('ul', { class: 'overrides' }, lost.map(text => el('li', {}, text)))),
      note('A transfer is not spending: it is in no category and no budget line.'),
      undo,
    ].filter(Boolean));
  }

  const add = button('New account…', async () => {
    const before = new Set(app.data().accounts.map(a => a.id));
    const at = location.hash;
    const first = entries().map(r => r.date).sort()[0];
    // Opened the day before the first of them, with nothing in it.
    await accountDialog(app, null, { values: { type: 'cash', amount: '0', ...(first && { openingDate: stepDate(first, -1) }) } });
    // The account window goes to what it made; this one stays where it was.
    if (location.hash !== at) {
      location.hash = at;
      app.refresh();
    }
    const made = app.data().accounts.find(a => !before.has(a.id));
    choices(made?.id ?? pick.value);
    draw();
    pick.focus();
  }, { class: 'button small', name: 'new-account' });
  pick.addEventListener('change', draw);
  choices('');
  draw();

  await dialog({
    title, action: 'Mark them',
    body: [field(to ? 'It went to' : words === 'Transfer from…' ? 'It came from' : 'The other account', pick),
      el('div', { class: 'actions' }, add), said],
    submit: async say => {
      if (!shown?.ok) {
        say(shown?.message ?? 'Choose an account.');
        return false;
      }
      if (shown.items.every(one => one.how === 'skip')) {
        say('There is nothing here to move.');
        return false;
      }
      const otherAccountId = pick.value;
      const name = account(otherAccountId).name;
      const result = await app.gateway.write(moveToAccount,
        { ids, otherAccountId, aside: app.aside.get(), expect: shown.stamp }, 'Marking…');
      if (!result.ok) {
        await app.reload();
        choices(otherAccountId);
        draw();
        say(app.gateway.refusal(result));
        return false;
      }
      const total = result.linked + result.added;
      done = [`${plural(total, 'transfer')} with ${name} marked.`,
        result.added > 0 && `${plural(result.added, 'matching entry', 'matching entries')} made in ${name}.`,
        result.skipped > 0 && `${result.skipped} left alone.`].filter(Boolean).join(' ');
      return true;
    },
  });
  return done;
}
