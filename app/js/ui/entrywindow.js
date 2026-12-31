// One entry in a window over whatever is on show, to look at and change, with the same form as in the register.
// Deleting it and making it a transfer stay in the register.

import { editCommand, formFromRow } from '../forms.js';
import { categoryLabels, registerView } from '../view.js';
import { dialog, el, openDialog } from './dom.js';
import { entryForm } from './entryform.js';
import { offWords } from './paychecks.js';

const GONE = 'That entry is no longer there.';

// Resolves once the window is closed, to what there is to say about it, or ''.
export async function openEntryWindow(app, id) {
  await app.reload();
  const record = app.data().entries.find(r => r.id === id);
  const rowNow = () => record && registerView(app.data(), record.accountId)?.rows.find(r => r.id === id);
  const row = rowNow();
  if (!row || row.flow || row.isCoin) return GONE;
  const opened = formFromRow(row, record.accountId, categoryLabels(app.data()));
  let current = opened;
  let note = '';
  const account = app.data().accounts.find(a => a.id === record.accountId);

  return new Promise(resolve => {
    const quit = async () => {
      const command = editCommand(opened, current, row);
      if (!(command.ok && command.unchanged) && !await dialog({
        title: 'Discard the changes to this entry?', action: 'Discard them', danger: true,
      })) return;
      box.close();
    };
    const form = entryForm(app, {
      form: opened,
      row,
      latestRow: () => rowNow() ?? null,
      onInput: typed => { current = typed; },
      onCancel: () => box.close(),
      onSubmit: async (command, write) => {
        if (!command.unchanged) {
          const result = await app.gateway.writeAsking(write, {},
            { doing: 'Updating…', title: 'Reconciled entry', action: 'Change it' });
          if (!result.ok) return app.gateway.refusal(result);
          if (result.paycheckOff) {
            note = `Its paycheck is now ${offWords(result.paycheckOff.cents)}. Open it from Paychecks to put it right.`;
          }
        }
        box.close();
        return '';
      },
    });
    const box = el('dialog', { class: 'entry-dialog', 'aria-labelledby': 'entry-window-title' },
      el('div', { class: 'entry-head' }, el('h2', { id: 'entry-window-title' }, `Entry in ${account.name}`)), form.node);
    // Escape and the back gesture ask before losing what was typed.
    box.addEventListener('cancel', event => {
      event.preventDefault();
      quit();
    });
    box.addEventListener('close', () => {
      box.remove();
      resolve(note);
    });
    document.body.append(box);
    openDialog(box);
    form.redraw();
  });
}
