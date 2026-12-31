// Restore from a backup and Replace all data, on screen. `saving` does the work.

import { hasPickers } from '../files.js';
import { pairNote, RESTORE_GROUPS, replaceIntro, replaceSections, restoreIntro, restoreRowText } from '../savewording.js';
import { button, dialog, el } from './dom.js';
import { section } from './review.js';

const PAGE = 50;

// `run(call)` calls `call` at once and deals with its result; `handle` deals with a result already in hand.
export function createRestoreUI({ saving, env, run, handle, say }) {
  // Without pickers, a box for each, so that a file chosen for one is never used for the other.
  function fileBox(name, read) {
    const input = el('input', { type: 'file', accept: '.json,application/json', class: `file-input ${name}`, hidden: true });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      // So that the same file can be chosen again.
      input.value = '';
      if (!file) return;
      run(async () => {
        let text;
        try {
          text = await file.text();
        } catch {
          return { ok: false, code: 'unreadable', message: 'That file could not be read, so nothing was changed.' };
        }
        return read({ name: file.name, text });
      });
    });
    document.body.append(input);
    return input;
  }
  const backupBox = fileBox('restore-input', saving.backupFrom);
  const replaceBox = fileBox('replace-input', saving.replacementFrom);

  // The picker must be asked for in the click itself.
  const pick = (choose, box) => () => {
    if (hasPickers(env)) run(choose);
    else {
      say([]);
      box.click();
    }
  };

  async function restoreDialog(restore) {
    const ticked = new Set();
    const tickable = restore.rows.filter(row => row.selectable);
    const shown = new Map(RESTORE_GROUPS.map(([kind]) => [kind, PAGE]));
    const total = el('p', { role: 'status' });
    const list = el('div', {});
    const showTotal = () => { total.textContent = tickable.length ? `${ticked.size} ticked of ${tickable.length}.` : ''; };

    function row(one) {
      const text = el('span', {}, restoreRowText(restore, one));
      if (!one.selectable) return el('li', {}, text);
      const box = el('input', { type: 'checkbox' });
      box.checked = ticked.has(one.key);
      box.addEventListener('change', () => {
        ticked[box.checked ? 'add' : 'delete'](one.key);
        showTotal();
      });
      return el('li', {}, el('label', { class: 'restore-row' }, box, text));
    }

    function draw() {
      list.replaceChildren(...RESTORE_GROUPS.flatMap(([kind, title]) => {
        const rows = restore.rows.filter(one => one.kind === kind);
        if (!rows.length) return [];
        const limit = shown.get(kind);
        const collapsed = ['paired', 'gone', 'deleted'].includes(kind);
        return [el(collapsed ? 'details' : 'section', { class: 'review-part' },
          el(collapsed ? 'summary' : 'h3', {}, `${title} (${rows.length})`),
          kind === 'paired' && el('p', {}, pairNote),
          el('ul', { class: 'restore-list' }, rows.slice(0, limit).map(row)),
          rows.length > limit && button(`Show more (${rows.length - limit} not shown)`, () => {
            shown.set(kind, limit + PAGE);
            draw();
          }, { class: 'button small' }))];
      }));
      showTotal();
    }

    const tickAll = on => () => {
      for (const one of tickable) ticked[on ? 'add' : 'delete'](one.key);
      draw();
    };
    let outcome = null;
    const closed = dialog({
      title: `Restore from ${restore.name}`, action: 'Review',
      body: [el('div', { class: 'review' },
        restoreIntro(restore).map(line => el('p', {}, line)),
        tickable.length ? el('div', { class: 'actions' },
          button(`Tick all (${tickable.length})`, tickAll(true), { class: 'button small' }),
          button('Untick all', tickAll(false), { class: 'button small' })) : null,
        total, list)],
      submit: async tell => {
        const result = await restore.preview([...ticked]);
        if (!result.ok) {
          tell(result.message);
          return false;
        }
        outcome = result;
        return true;
      },
    });
    list.closest('dialog').classList.toggle('wide', true);
    draw();
    await closed;
    if (outcome) await handle(outcome);
  }

  function replaceDialog(replace, again) {
    let downloaded = false;
    const note = el('p', { class: 'note', role: 'status' });
    const held = el('input', { type: 'checkbox' });
    const get = button('Download the current data', () => {
      note.textContent = `Downloaded ${replace.backup().name}.`;
      downloaded = true;
    });
    const closed = dialog({
      title: 'Replace all data?', action: 'Replace it all', danger: true,
      body: [el('div', { class: 'review' },
        again && el('p', { class: 'problem' }, 'The file changed while you were looking. Check it again.'),
        replaceIntro(replace).map(line => el('p', {}, line)),
        replaceSections(replace).map(section),
        el('div', { class: 'actions' }, get), note,
        el('label', { class: 'check' }, held, el('span', {}, 'I have the downloaded file')))],
      submit: tell => {
        if (!downloaded) {
          tell('Download the current data first.');
          return false;
        }
        if (!held.checked) {
          tell('Tick that you have the downloaded file.');
          return false;
        }
        run(replace.confirm);
        return true;
      },
    });
    const box = get.closest('dialog');
    box.classList.toggle('wide', true);
    // Read from the top: what is lost comes before the box that says the file is here.
    box.querySelector('.dialog-actions button').focus({ preventScroll: true });
    box.scrollTop = 0;
    return closed;
  }

  return {
    restore: pick(saving.chooseBackup, backupBox),
    replace: pick(saving.chooseReplacement, replaceBox),
    restoreDialog,
    replaceDialog,
  };
}
