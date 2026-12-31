import { canonical } from '../../kit/records.js';
import { applyBank, previewBank, readBank, ruleKey, saveBank, undoBank } from '../bankcategories.js';
import { transferWindow } from './transferto.js';
import { categoryLabels } from '../view.js';
import { money } from '../wording.js';
import { button, el, field, input, select, openDialog } from './dom.js';

const note = text => el('p', { class: 'note' }, text);
const options = [['', 'Choose…'], ['skip', 'Leave for now'], ['new', 'New category'], ['transfer', "It's a transfer"], ['payee', 'Decide per payee']];
const chunk = 25;

export function bankPanel(app, redraw, saved) {
  const fileId = app.data().fileId;
  if (saved?.fileId !== fileId) saved = undefined;
  let before = saved?.before ?? {};
  let rules = saved?.rules ?? {};
  let drafts = saved?.drafts ?? [];
  let undo;
  let message = '';
  let retry;
  let busy = false;
  let remember = saved?.remember ?? true;
  let limit = chunk;
  let touched = Boolean(saved);
  let confirmed = null;
  let reviewedExceptions = '';
  let needsReview = false;
  const snapshot = () => ({ fileId, before, rules, drafts, remember });
  if (!saved && app.store?.getDevice) readBank(app.store, fileId).then(found => {
    if (touched || app.data()?.fileId !== fileId) return;
    before = found;
    rules = { ...found };
    if (Object.keys(found).length) redraw();
  }).catch(() => {
    message = 'Could not read saved choices. Check the entries before continuing.';
    redraw();
  });

  async function persist(snapshot = { before, rules: { ...rules } }) {
    if ((!remember && !retry) || canonical(snapshot.before) === canonical(snapshot.rules)) return;
    const saved = await saveBank(app.store, fileId, snapshot.before, snapshot.rules);
    retry = saved ? null : snapshot;
    if (saved) {
      before = snapshot.rules;
      message += ' Choices saved on this device.';
    }
    else message += ' Choices could not be saved on this device. Retry or check for changes in another tab.';
  }

  function panel({ year, rows, change, write, returnToPayee, released }) {
    const host = el('section', { class: 'bank-map' });
    const data = app.data();
    const labels = categoryLabels(data);
    const accounts = new Map(data.accounts.map(a => [a.id, a.name]));
    const used = drafts.filter(c => Object.values(rules).includes(c.id));
    for (const c of used) {
      const path = c.parentId ? labels.get(c.parentId) + ': ' : '';
      labels.set(c.id, path + c.name + ' (new)');
    }
    const inputValue = { fileId, year, rules, dismissed: app.aside?.get().dismissed, drafts: used, rows, released };
    const review = previewBank(data, inputValue);
    needsReview = false;
    const count = review.items.reduce((n, item) => n + item.ids.length, 0);
    const changed = canonical(before) !== canonical(rules);
    const unavailable = review.groups.some(g => g.entries.some(e => e.unavailable && !e.transfer && !e.record.manual));
    const rememberBox = el('input', { type: 'checkbox', name: 'remember-bank' });
    rememberBox.checked = remember;
    rememberBox.addEventListener('change', () => {
      remember = rememberBox.checked;
      change?.(snapshot());
      redraw();
    });
    let editor;
    function choose(key, value) {
      editor?.close();
      touched = true;
      confirmed = null;
      if (value) rules[key] = value;
      else delete rules[key];
      change?.(snapshot());
      redraw();
    }
    function picker(group, account) {
      const key = ruleKey(group.label, account);
      const current = rules[key] ?? '';
      const choices = [...options, ...review.categories.map(c => [c.id, labels.get(c.id)])];
      const box = select('bank-choice', choices, current, { 'aria-label': group.title + ' · ' +
        (account ? accounts.get(account) ?? 'New account' : 'All accounts') });
      const extra = el('div');
      const find = input('find-bank-category', { placeholder: 'Find a category' });
      find.addEventListener('input', () => {
        const text = find.value.trim().toLowerCase();
        box.replaceChildren(...choices.filter(([id, name]) => id === current || options.some(([key]) => key === id)
          || name.toLowerCase().includes(text)).map(([id, name]) => el('option', { value: id }, name)));
        box.value = current;
      });
      box.addEventListener('change', () => {
        if (box.value !== 'new') return choose(key, box.value);
        const name = input('bank-name');
        name.value = group.title;
        const kind = select('bank-kind', [['expense', 'Spending'], ['income', 'Income']], 'expense');
        const parent = select('bank-parent', [['', 'No parent'], ...review.categories
          .filter(c => !c.parentId && !drafts.includes(c)).map(c => [c.id, labels.get(c.id)])], '');
        parent.addEventListener('change', () => {
          const found = review.categories.find(c => c.id === parent.value);
          if (found) kind.value = found.kind;
          kind.disabled = Boolean(found);
        });
        extra.replaceChildren(field('Name', name), field('Parent', parent), field('Kind', kind),
          button('Use new category', () => {
            if (!name.value.trim()) return;
            const id = crypto.randomUUID();
            drafts.push({ id, name: name.value.trim(), kind: kind.value, parentId: parent.value || '' });
            choose(key, id);
          }), button('Cancel', () => {
            box.value = current;
            extra.replaceChildren();
          }));
        name.focus();
      });
      return el('div', {}, field('Find category for ' + group.title, find),
        field(account ? accounts.get(account) ?? 'New account' : 'All accounts', box), extra,
        current && button('Forget', () => choose(key, '')),
        current && before[key] === current && note('Remembered on this device'),
        current && !choices.some(([id]) => id === current) && note('Choose again. That category is unavailable.'));
    }
    function groupRow(group) {
      const ids = [...new Set(group.entries.map(e => e.record.accountId))];
      const details = el('div');
      let shown = 0;
      function more() {
        shown = Math.min(group.entries.length, shown + chunk);
        details.replaceChildren(...group.entries.slice(0, shown).map(({ record: r, categoryId, transfer, opposite, rule, source }) =>
          el('p', {}, r.date, ' · ', accounts.get(r.accountId) ?? 'New account', ' · ', r.payee || r.memo || '(no payee)',
            ' · ', money(r.amountCents), ' · ', r.bankCategory, ' → ',
            source + ' · ', r.manual ? 'Row choice: ' + (r.manualText || labels.get(r.manualId) || 'No category') : transfer ? 'Review as a transfer' : categoryId ? labels.get(categoryId) : rule === 'payee' ? 'Decide per payee' : 'No change',
            opposite && ' (check refund or reversal)', r.history && ' · Earlier payee split: ' + r.history.map(part =>
              (labels.get(part.categoryId) ?? 'Unavailable category') + ' ' + money(part.amountCents)).join(', '),
            !rows && transfer && returnToPayee && button('Decide per payee for this entry', () => returnToPayee(r.id)),
            !rows && transfer && button('Review transfer', async () => {
              await transferWindow(app, [r.id]);
              redraw();
            }))),
        ...(shown < group.entries.length ? [button('Show more entries', more)] : []));
      }
      const show = el('details', { ontoggle: () => {
        if (show.open && !shown) more();
      } }, el('summary', {}, 'Show me'), details);
      const match = review.categories.filter(c => labels.get(c.id)?.toLowerCase() === group.label
        && group.entries.some(e => (c.kind === 'income') === (e.record.amountCents > 0)));
      const fixed = !group.label || group.entries.every(e => e.payment);
      const title = group.title + ' · ' + group.entries.length;
      editor = el('dialog', { class: 'bank-map', 'aria-label': title },
        el('h3', {}, title), button('Done', () => editor.close()), show,
      fixed ? note('Review as a transfer') : el('div', {},
        picker(group),
        ...[...new Set(group.entries.map(e => e.source + (e.categoryId ? ' · ' + labels.get(e.categoryId) : '')))].map(noteText => note(noteText)),
        !rules[ruleKey(group.label)] && match.length === 1 && button('Same name: ' + labels.get(match[0].id),
          () => choose(ruleKey(group.label), match[0].id)),
        el('details', {}, el('summary', {}, 'Choose by account'), ids.map(id => picker(group, id)))));
      const box = editor;
      box.addEventListener('close', () => box.remove());
      document.body.append(box);
      openDialog(box);
    }
    function needsChoice(e) {
      return !e.record.manual && !e.transfer && !e.categoryId && (!e.rule || e.unavailable);
    }
    function compact(group) {
      const results = new Set(group.entries.map(e => {
        if (needsChoice(e)) return 'Choose…';
        if (e.record.manual) return 'Row choice';
        if (e.transfer) return 'Transfer review';
        return labels.get(e.categoryId) ?? (e.rule === 'payee' ? 'Decide per payee' : 'Leave for now');
      }));
      const sources = new Set(group.entries.map(e => e.source));
      const source = sources.size === 1 && ({ 'Register payees': 'from your entries', 'Name match': 'name match' })[group.entries[0].source];
      const result = results.has('Choose…') ? 'Choose…' : results.size > 1 ? '→ Mixed choices' :
        '→ ' + [...results][0] + (source ? ' · ' + source : '');
      return button([el('strong', {}, group.title + ' · ' + group.entries.length), el('span', {}, result)],
        () => groupRow(group), { class: 'button bank-label', 'aria-haspopup': 'dialog' });
    }
    async function submit() {
      if (busy) return;
      busy = true;
      try {
        if (count || used.length) {
          const ids = review.items.flatMap(i => i.ids);
          const result = await write(applyBank, { ...inputValue, review }, 'Categorising…', result => {
            undo = { ids, added: used.map(c => c.id), after: canonical(result.data) };
            return 'Categories applied.';
          });
          if (!result?.ok) return;
          drafts = [];
          message = count + ' entries categorised.';
        } else message = 'Choices saved.';
        await persist();
        change?.(snapshot());
        confirmed = null;
      } finally {
        busy = false;
        redraw();
      }
    }
    if (!review.groups.length && !undo && !message && !changed && !Object.keys(rules).length) return null;
    const exceptions = review.groups.flatMap(g => g.entries.filter(e => e.opposite || e.transfer || e.record.history));
    const summary = canonical({ review, rules, remember });
    const groups = review.groups.slice().sort((a, b) =>
      Number(b.entries.some(needsChoice)) - Number(a.entries.some(needsChoice)));
    host.append(el('h3', {}, 'Bank categories'),
      note('Tap a label to check entries or change its category.'),
      ...groups.slice(0, limit).map(compact));
    if (review.groups.length > limit) host.append(note((review.groups.length - limit) +
      ' more labels are included in the totals. Show them before confirming.'));
    if (review.groups.length > limit) host.append(button('Show more bank categories', () => {
      limit += chunk;
      redraw();
    }));
    const visibleKeys = new Set(review.groups.flatMap(g => [
      ruleKey(g.label), ...g.entries.map(e => ruleKey(g.label, e.record.accountId)),
    ]));
    for (const key of Object.keys(rules)) {
      const [label, account] = JSON.parse(key);
      if (!visibleKeys.has(key)) {
        host.append(button('Forget ' + label + (account ? ' · ' + (accounts.get(account) ?? 'Closed account') : ''), () => choose(key, '')));
      }
    }
    host.append(field('Remember on this device', rememberBox),
      note(count + ' to categorise. ' + review.transfers.length + ' for transfer review.'));
    if (rows || confirmed === summary) {
      const totalsByLabel = groups.slice(0, limit).map(g => {
        const totals = new Map();
        for (const e of g.entries) {
          const name = e.record.manual ? 'Keep row choice' : e.transfer ? 'Transfer review' : labels.get(e.categoryId) ?? 'No category change';
          totals.set(name, (totals.get(name) ?? 0) + 1);
        }
        return note(g.title + ' → ' + [...totals].map(([name, n]) => name + ' (' + n + ')').join(', '));
      });
      if (rows) host.append(el('details', {}, el('summary', {}, 'Preview changes'), totalsByLabel));
      else host.append(...totalsByLabel);
    }
    if (used.length) host.append(note('New categories: ' + used.map(c => labels.get(c.id)).join(', ') +
      '. Created on confirmation. After import, undo the import before removing a new category.'));
    if (exceptions.length) host.append(note('Check ' + exceptions.length +
      ' payments, opposite signs or earlier suggestions in Show me. Confirm only if opposite signs are refunds or reversals.'));
    const check = review.groups.flatMap(g => g.entries.filter(e => e.opposite
      || e.record.history && (e.categoryId || e.rule === 'payee' || e.transfer) && !e.record.manual));
    if (unavailable) host.append(note('A category is unavailable. Choose another or forget that choice before continuing.'));
    const moreLabels = groups.length > limit;
    needsReview = unavailable || moreLabels || Boolean(rows && check.length && reviewedExceptions !== summary);
    if (rows && check.length) {
      const accept = el('input', { type: 'checkbox', name: 'check-bank' });
      accept.checked = reviewedExceptions === summary;
      accept.addEventListener('change', () => {
        reviewedExceptions = accept.checked ? summary : '';
        redraw();
      });
      host.append(field('I checked the refunds, reversals and payee suggestions being replaced', accept));
    }
    if (!rows && !moreLabels && !unavailable && (count || used.length || changed)) {
      host.append(note('Undo bank categories takes back this group here until the register changes or you leave. Device choices are separate.'));
      host.append(confirmed === summary ? button(count ? 'Confirm categories' : 'Save choices', submit)
        : button('Preview changes', () => {
          confirmed = summary;
          redraw();
        }));
    }
    if (undo && undo.after === canonical(data)) host.append(button('Undo bank categories', async () => {
      await write(undoBank, undo, 'Undoing…', () => {
        undo = null;
        message = 'Categories undone. Device choices are separate.';
        return message;
      });
    }));
    if (message) host.append(note(message));
    if (retry) host.append(button('Retry saving choices', async () => {
      message = '';
      await persist(retry);
      redraw();
    }));
    return host;
  }
  return { panel, persist, transfers: year => previewBank(app.data(), { year, rules, dismissed: app.aside?.get().dismissed }).transfers,
    blocked: () => needsReview, snapshot, input: () => ({ rules, drafts: drafts.filter(d => Object.values(rules).includes(d.id)) }),
    retry: () => retry };
}
