// The list of unsaved changes, each with an Undo. What may be undone is in unsaved.js.

import { lineDetail, lineTitle, undoQuestion } from '../savewording.js';
import { markLines } from '../wording.js';
import { noUndo } from '../unsaved.js';
import { button, dialog, el } from './dom.js';

const FIRST = 50;

// `reload()` shows the data as stored now, on the screens behind.
export async function unsavedDialog({ saving, reload }) {
  const body = el('div', { class: 'unsaved-list' }, el('p', {}, 'Looking…'));
  let listed = null;
  let shown = FIRST;
  // What the last Undo came to: {key, lines}. `key` is the refused line's.
  let said = null;
  let busy = false;

  async function load() {
    listed = await saving.changes();
    draw(await saving.status());
  }

  async function press(line) {
    if (busy) return;
    busy = true;
    try {
      const from = listed;
      if (!await dialog({
        title: 'Undo this change?', action: 'Undo', cancel: 'Keep it',
        body: undoQuestion(from, line).map(text => el('p', {}, text)),
      })) return;
      const result = await saving.undoChange(from, line);
      if (result.ok) {
        said = { key: null, lines: ['Undone.', ...markLines(result.warnings)] };
        await reload();
      } else {
        said = { key: line.key, lines: [result.message] };
      }
      await load();
    } finally {
      busy = false;
    }
  }

  function item(line) {
    const why = noUndo(line);
    const detail = lineDetail(listed, line);
    return el('li', {},
      el('div', { class: 'change-head' },
        el('p', {}, lineTitle(listed, line)),
        listed.canUndo && !why && button('Undo', () => press(line), { class: 'button small' })),
      detail && el('p', { class: 'note' }, detail),
      said?.key === line.key && el('p', { class: 'problem', role: 'alert' }, said.lines[0]));
  }

  // With nothing to list. A written-over save is merged by Quick Save only where that goes to Drive.
  function emptyText({ colour, waiting, destination }) {
    if (colour === 'blue') return 'Nothing has changed since your last save.';
    if (waiting?.length && destination !== 'drive') {
      return 'Nothing to list. A save that was written over is waiting: press Merge written-over save to bring it in.';
    }
    return 'Nothing to list. Press Quick Save to bring the file up to date.';
  }

  function draw(status) {
    if (!listed.ok) {
      body.replaceChildren(el('p', { class: 'problem' }, listed.message));
      return;
    }
    const { lines } = listed;
    const apart = said && !lines.some(line => line.key === said.key);
    body.replaceChildren(...[
      apart && el('div', { role: 'status' }, said.lines.map(text => el('p', {}, text))),
      !lines.length && el('p', {}, emptyText(status)),
      lines.length && !listed.canUndo && el('p', { class: 'note' },
        'There is no Undo here: Quick Save has no saved file to go back to.'),
      lines.length && el('ul', {}, lines.slice(0, shown).map(item)),
      lines.length > shown && button(`Show more (${lines.length - shown} not shown)`, () => {
        shown += FIRST;
        draw(status);
      }, { class: 'button small' }),
    ].filter(Boolean));
  }

  const closed = dialog({ title: 'Unsaved changes', body: [body], action: 'Done' });
  // One button is enough.
  body.closest('dialog').querySelector('.dialog-actions button').setAttribute('hidden', '');
  body.closest('dialog').classList.toggle('wide', true);
  await load();
  await closed;
}
