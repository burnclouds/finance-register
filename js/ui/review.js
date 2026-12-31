// The review of a merge: what opening or saving would change, with a choice for each conflict.

import { conflictText, invalidText, lookup, reviewIntro, reviewSections } from '../savewording.js';
import { button, dialog, el } from './dom.js';

const FIRST = 20;
const STEP = 100;

// A list that shows its total, and the rest on request.
export function section({ title, lines, note, summary }) {
  if (summary) return el('section', { class: 'review-part' },
    el('h3', {}, title), el('ul', {}, lines.map(line => el('li', {}, line))),
    summary.map(line => el('p', {}, line)));
  const list = el('ul', {});
  let shown = 0;
  const more = button('', () => show(STEP), { class: 'button small' });
  function show(n) {
    list.append(...lines.slice(shown, shown + n).map(line => el('li', {}, line)));
    shown = Math.min(lines.length, shown + n);
    more.textContent = `Show more (${lines.length - shown} not shown)`;
    more.hidden = shown >= lines.length;
  }
  show(FIRST);
  const heading = `${title} (${lines.length})`;
  if (note || /delet/i.test(title)) return el('details', { class: 'review-part' },
    el('summary', {}, heading), note && el('p', {}, note), list, more);
  return el('section', { class: 'review-part' }, el('h3', {}, heading), list, more);
}

// Shows `first`. `done(result)` gets what confirming gave, once the window is gone or was closed meanwhile.
export function reviewDialog(first, done) {
  let review = first;
  // Side chosen, by conflict.
  let choices = {};
  let working = false;
  let outcome = null;
  const notes = el('div', { class: 'review-notes', role: 'status' });
  const body = el('div', { class: 'review' });
  let action;
  let cancelling;

  function conflictBox(conflict, names, index) {
    const text = conflictText(conflict, review, names);
    const option = (side, label) => {
      const radio = el('input', { type: 'radio', name: `conflict-${index}`, value: side, 'data-key': conflict.key });
      radio.checked = choices[conflict.key] === side;
      radio.addEventListener('change', () => { choices[conflict.key] = side; });
      return el('label', { class: 'check' }, radio, el('span', {}, `${label}: ${text[side]}`));
    };
    return el('fieldset', { class: 'conflict' },
      el('legend', {}, text.title),
      text.note && el('p', { class: 'note' }, text.note),
      option('base', 'Keep this device’s'),
      option('incoming', review.source === 'restore' ? 'Keep the backup’s' : 'Keep the file’s'));
  }

  // A restore with what the ticked records use.
  async function include() {
    if (working) return;
    working = true;
    action.disabled = true;
    const next = await review.include();
    working = false;
    if (next.ok) {
      review = first = next.review;
      choices = {};
      notes.replaceChildren();
    } else notes.replaceChildren(el('p', { class: 'problem' }, next.message));
    draw();
  }

  function draw() {
    const names = lookup(review.incoming, review.base, review.data);
    const open = review.conflicts;
    body.replaceChildren(
      notes,
      ...reviewIntro(review).map(line => el('p', {}, line)),
      ...(open.length ? [el('h3', {}, `Choose one of each (${open.length})`),
        ...open.map((conflict, i) => conflictBox(conflict, names, i))] : []),
      ...(review !== first && !open.length && first.conflicts.length
        ? [button('Choose again', () => {
          review = first;
          choices = {};
          draw();
        }, { class: 'button small' })] : []),
      ...(review.errors.length ? [el('p', { class: 'problem' }, 'The merged data would not be valid, so it cannot be saved:'),
        ...invalidText(review.errors).map(line => el('p', { class: 'dropped' }, line))] : []),
      ...reviewSections(review).map(section),
      ...(review.bringAlong?.length ? [button('Tick those too', include, { class: 'button small' })] : []),
    );
    if (!action) return;
    action.textContent = open.length ? 'Use these choices'
      : { 'quick-save': 'Save', restore: 'Restore', 'drive-version': 'Merge' }[review.source] ?? 'Open';
    action.disabled = !open.length && !review.canConfirm;
  }
  draw();

  const closed = dialog({
    title: {
      'quick-save': `Save to ${first.name}`, restore: `Restore from ${first.name}`, 'drive-version': `Merge ${first.name}`,
    }[first.source] ?? `Open ${first.name}`,
    body: [body],
    action: 'Open',
    submit: async say => {
      if (review.conflicts.length) {
        const picked = Object.fromEntries(review.conflicts.filter(c => choices[c.key]).map(c => [c.key, choices[c.key]]));
        if (!Object.keys(picked).length) {
          say('Choose which to keep.');
          return false;
        }
        const next = review.choose(picked);
        if (!next.ok) say(next.message);
        else {
          review = next.review;
          notes.replaceChildren();
          draw();
        }
        return false;
      }
      if (!review.canConfirm) return false;
      working = true;
      action.disabled = cancelling.disabled = true;
      // Called while the click still counts: nothing is awaited before it.
      const confirming = review.confirm();
      notes.replaceChildren(el('p', {}, 'Working…'));
      const result = await confirming;
      working = false;
      cancelling.disabled = false;
      const here = body.isConnected;
      // The data or the file moved: show what it would do now.
      if (here && result.ok && result.stage === 'review') {
        review = first = result.review;
        choices = {};
        // A file that moved just before it was written leaves the merge on this device.
        const lost = review.source === 'drive-version';
        notes.replaceChildren(el('p', { class: 'problem' }, lost ? 'Check this too before it is merged.'
          : `The data or the file changed while you were looking, so ${
          { 'quick-save': 'the file was not written', restore: 'nothing was restored' }[review.source]
            ?? 'nothing was merged'}.${
          result.dataChanged ? ' The changes you agreed to are already on this device.' : ''} Check the list again.`));
        draw();
        notes.scrollIntoView({ block: 'nearest' });
        if (result.dataChanged) done({ ok: true, stage: 'reload', dataChanged: true });
        return false;
      }
      if (!here) done(result);
      else outcome = result;
      return true;
    },
  });
  const box = body.closest('dialog');
  action = box.querySelector('[type=submit]');
  cancelling = box.querySelector('.dialog-actions button');
  box.classList.toggle('wide', true);
  // Escape must not hide a save that is under way.
  box.addEventListener('cancel', event => {
    if (working) event.preventDefault();
  });
  draw();
  closed.then(() => {
    if (outcome) done(outcome);
    // Nothing is recorded.
    else if (!working) review.cancel();
  });
}
