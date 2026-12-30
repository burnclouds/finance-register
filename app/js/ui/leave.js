// Start a new register, Open another register and Remove data from this device, on screen: the one question before any
// of them, and the second before a file takes the place of the data. `saving.leaving()` does the work.

import { hasPickers } from '../files.js';
import { anotherLines, leaveLines } from '../savewording.js';
import { button, dialog, el } from './dom.js';

const KINDS = {
  new: { title: 'Start a new register?', action: 'Start new' },
  another: { title: 'Open another register?', action: 'Choose the file' },
  remove: { title: 'Remove data from this device?', action: 'Remove data' },
};

// `run(call)` calls `call` at once and deals with its result. `download(text, name)` hands a file to the browser.
export function createLeaveUI({ saving, env, download, run, handle, quickSave }) {
  // What the last question was asked about, and waits for the file box.
  let asked = null;
  // A box of its own, so that a choice made for Open can never replace the data.
  const fileInput = el('input', {
    type: 'file', accept: '.json,application/json', class: 'file-input another-input', hidden: true,
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    const plan = asked;
    if (!file || !plan) return;
    run(async () => {
      let text;
      try {
        text = await file.text();
      } catch {
        return { ok: false, code: 'unreadable', message: 'That file could not be read, so nothing was changed.' };
      }
      return plan.anotherFrom({ name: file.name, text });
    });
  });
  document.body.append(fileInput);

  // A copy of what is stored: as it is, where it cannot be read.
  async function copy(plan, note) {
    if (plan.state === 'ready') {
      const result = await saving.saveCopy();
      note.textContent = result.ok ? `Downloaded ${result.name}.` : result.message;
      return;
    }
    const name = 'finance-register-unreadable.json';
    download(typeof plan.mark === 'string' ? plan.mark : JSON.stringify(plan.mark), name);
    note.textContent = `Downloaded ${name}.`;
  }

  // `picked` is a file already in hand, {name, text, handle}: Open has just refused it.
  async function begin(kind, picked) {
    const plan = await saving.leaving();
    if (!plan.ok) {
      await handle(plan);
      return;
    }
    asked = plan;
    const { title, action } = KINDS[kind];
    const note = el('p', { class: 'note', role: 'status' });
    // Saving does not go on to the action: it may stop to ask, so the action is chosen again afterwards.
    const first = plan.state === 'ready' && plan.colour !== 'blue' && button('Save first', event => {
      event.target.closest('dialog').close();
      quickSave();
    });
    await dialog({
      title, action: picked ? 'Continue' : action, danger: true,
      body: [
        ...leaveLines(plan, kind).map(line => el('p', {}, line)),
        el('div', { class: 'actions' }, first, button('Download a copy', () => copy(plan, note))),
        note,
      ],
      submit: say => {
        if (kind !== 'remove' && !plan.canSwap) {
          say('This stored data cannot be replaced. Remove data from this device first.');
          return false;
        }
        // Each is called in the click itself, for the picker's sake.
        if (kind === 'new') run(() => plan.startNew());
        else if (kind === 'remove') run(() => plan.remove());
        else if (picked) run(() => plan.anotherFrom(picked));
        else if (hasPickers(env)) run(() => plan.chooseAnother());
        else fileInput.click();
        return true;
      },
    });
  }

  // The second question, naming the file.
  const confirmAnother = (another, changed) => dialog({
    title: `Replace the register with ${another.name}?`, action: 'Replace it', danger: true,
    body: anotherLines(another, another.now, changed).map(line => el('p', {}, line)),
    submit: () => {
      run(() => another.confirm());
      return true;
    },
  });

  return { begin, confirmAnother };
}
