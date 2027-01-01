// Opening and saving on screen: the File menu and Quick Save in the header, the line under it, and what each result
// leads to. `saving` does the work; click handlers here call it before anything is awaited, so that the browser still
// counts the click.

import { hasPickers } from '../files.js';
import {
  doneLines, downloadLine, leftLines, refusalLines, saveAsLines, targetLine, undoFileLines, undoneLines, unsavedText,
} from '../savewording.js';
import { button, dialog, el } from './dom.js';
import { createLeaveUI } from './leave.js';
import { fileMenu } from './menu.js';
import { createRestoreUI } from './restore.js';
import { reviewDialog } from './review.js';
import { unsavedDialog } from './unsaved.js';

// `reload()` shows the data as stored now, on whichever screen it calls for. `data()` gives it, or null. `left()` builds
// the screens afresh, the register on them having gone. `download` hands a file to the browser.
export function createSaveUI({ saving, env, reload, data, left, download, importFile, version, onStatus }) {
  // What the last open or save has to say. It outlasts the screens being built again.
  const said = el('div', { class: 'warnings said', role: 'status', hidden: true });
  // An action that goes with what is said, such as after a refusal.
  let offered = null;
  function say(lines, more = false, action = null) {
    offered = action ?? (more ? offered : null);
    const all = [...(more ? [...said.querySelectorAll('p')].map(p => p.textContent) : []), ...lines];
    said.hidden = !all.length;
    said.replaceChildren(...all.map(line => el('p', {}, line)),
      ...(all.length ? [offered, button('Dismiss', () => say([]), { class: 'button small' })].filter(Boolean) : []));
  }

  // One open or save at a time from this page.
  let running = false;
  // Set once what is not written yet has been read.
  let started = false;
  let header = null;

  // `call` calls `saving` at once.
  async function run(call) {
    if (running) return;
    running = true;
    say([]);
    let result;
    try {
      const calling = call();
      enable();
      result = await calling;
    } finally {
      running = false;
      enable();
    }
    await handle(result);
  }

  async function handle(result) {
    // The register that was on show has gone.
    if (result.left) {
      await left();
      const lines = leftLines(result);
      if (lines.length) say(lines, true);
      return;
    }
    if (result.dataChanged) await reload();
    if (!result.ok) {
      if (result.code === 'cancelled') return;
      if (result.code === 'no-target') {
        if (result.drive) await driveSaveAs('There is no file in Google Drive yet.');
        else await saveAs('There is no file to save to yet.');
        return;
      }
      if (result.code === 'empty' || result.code === 'read-only') await reload();
      const another = result.offerAnother;
      say(refusalLines(result), true, another
        && button('Open another register', () => leaving.begin('another', another), { class: 'button small' }));
      return;
    }
    if (result.stage === 'drive-list') {
      await chooseDrive(result.files);
      return;
    }
    if (result.stage === 'another') {
      await leaving.confirmAnother(result.another, result.changed);
      return;
    }
    if (result.stage === 'restore') {
      await restoring.restoreDialog(result.restore);
      return;
    }
    if (result.stage === 'replace') {
      await restoring.replaceDialog(result.replace, result.changed);
      return;
    }
    if (result.stage === 'review') {
      reviewDialog(result.review, handle);
      return;
    }
    if (result.stage === 'done') {
      // Opening on an empty device brings in the screens.
      await reload();
      // Only Save as gives `oldName`.
      const lines = [...('oldName' in result ? saveAsLines(result) : []), ...doneLines(result, data())];
      if (lines.length) say(lines, true);
      if (result.offerSwitch) await offer(result.offerSwitch);
    }
    // A download is told by the line under the header.
    paint();
  }

  async function offer({ id, name, current }) {
    if (!await dialog({
      title: 'Change where Quick Save writes?', action: 'Use the opened file', cancel: 'Keep it as it is',
      body: [el('p', {}, `Quick Save still writes to ${current}.`), el('p', {}, `You opened ${name}.`)],
    })) return;
    const result = await saving.useAsTarget(id);
    say(result.ok ? [`Quick Save now writes to ${result.target.name}.`] : [result.message]);
    paint();
  }

  // ---- the actions
  // Where there is no file picker.
  const fileInput = el('input', { type: 'file', accept: '.json,application/json', class: 'file-input', hidden: true });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    // So that the same file can be chosen again.
    fileInput.value = '';
    if (!file) return;
    run(async () => {
      let text;
      try {
        text = await file.text();
      } catch {
        return { ok: false, code: 'unreadable', message: 'That file could not be read.' };
      }
      return saving.openText({ name: file.name, text });
    });
  });
  document.body.append(fileInput);

  const open = () => {
    if (hasPickers(env)) run(() => saving.open());
    else {
      say([]);
      fileInput.click();
    }
  };
  const quickSave = () => run(() => saving.quickSave());

  async function saveAs(why) {
    let saved = null;
    const status = await saving.status();
    await dialog({
      title: 'Save as', action: 'Choose the file',
      body: [
        why && el('p', {}, why),
        el('p', {}, 'Make a new file. To use an existing file, choose Open in the File menu: a file picked here is '
          + 'emptied by the browser before the app can look at it.'),
        status.target && el('p', {}, `${status.target.name} is left as it is, and other devices still use it.`),
      ],
      submit: () => {
        // The picker must be asked for in the click itself.
        saved = run(() => saving.saveAs());
        return true;
      },
    });
    await saved;
  }

  const saveCopy = () => run(async () => {
    const result = await saving.saveCopy();
    if (result.ok) say([`Downloaded a copy: ${result.name}. It changes nothing about saving.`]);
    return result;
  });

  // ---- Google Drive
  const driveOpen = () => run(() => saving.driveList());

  async function chooseDrive(files) {
    let picked = null;
    const choices = files.map(file => {
      const radio = el('input', { type: 'radio', name: 'drive-file' });
      radio.addEventListener('change', () => { picked = file; });
      return el('li', {}, el('label', { class: 'check' }, radio,
        el('span', {}, `${file.name}, changed ${new Date(file.modified).toLocaleString()}`)));
    });
    let opening = null;
    await dialog({
      title: 'Open from Google Drive', action: 'Open',
      body: [
        el('p', {}, 'Only files this app saved to this Google account are listed.'),
        files.length ? el('ul', { class: 'restore-list' }, choices) : el('p', {}, 'There are none.'),
      ],
      submit: say => {
        if (!picked) {
          say(files.length ? 'Choose a file.' : 'There is nothing to open.');
          return false;
        }
        // Signing in again, if needed, must be asked for in the click itself.
        opening = run(() => saving.driveOpen(picked));
        return true;
      },
    });
    await opening;
  }

  async function driveSaveAs(why) {
    let saved = null;
    const status = await saving.status();
    await dialog({
      title: 'Save as to Drive', action: 'Save to Drive',
      body: [
        why && el('p', {}, why),
        el('p', {}, 'Makes a new file in your Google Drive, and Quick Save writes to it from then on. To use a file '
          + 'already in Drive, choose Open from Google Drive.'),
        status.target && el('p', {}, `${status.target.name} is left as it is, and other devices still use it.`),
      ],
      submit: () => {
        saved = run(() => saving.driveSaveAs());
        return true;
      },
    });
    await saved;
  }

  const driveCopy = () => run(() => saving.driveSaveCopy());

  async function setGoes(kind) {
    const result = await saving.setGoes(kind);
    if (!result.ok) say([result.message]);
    else say([]);
    await paint();
  }

  const showUnsaved = () => unsavedDialog({
    saving,
    reload: async () => {
      await reload();
      await paint();
    },
  });

  async function undoLast(offered) {
    const [title, ...body] = undoFileLines(offered.label, offered.clears);
    if (!await dialog({
      title, action: 'Undo', cancel: 'Keep it', body: body.map(line => el('p', {}, line)),
    })) return;
    let done = null;
    await run(async () => {
      done = await saving.undoLast(offered.at);
      return done;
    });
    // Where the register went, the first screen has said it.
    if (done?.ok && !done.left) say(undoneLines(done));
  }

  const leaving = createLeaveUI({ saving, env, download, run, handle, quickSave });
  const restoring = createRestoreUI({ saving, env, run, handle, say });

  // ---- the header
  function enable() {
    if (!header) return;
    header.save.disabled = running || !started;
    header.merge.disabled = running || !started;
    header.menu.disable(running || !started);
  }

  // Asked for while one is being drawn: draw again after it, so that the last word is the newest.
  let painting = false;
  let again = false;
  async function paint() {
    if (!header) return;
    if (painting) {
      again = true;
      return;
    }
    painting = true;
    try {
      do {
        again = false;
        const status = await saving.status();
        if (status.state === 'ready') draw(status);
      } while (again);
    } catch {
      // Storage that cannot be read is said by whatever writes next.
    } finally {
      painting = false;
    }
  }

  function draw(status) {
    onStatus?.(status);
    const { save, menu, line, chip, count, download, got, merge } = header;
    save.setAttribute('class', `button save ${status.colour}${status.outline ? ' outline' : ''}`);
    if (status.colour === 'yellow' && status.unsaved) save.setAttribute('data-count', status.unsaved);
    else save.removeAttribute('data-count');
    menu.setUndo(status.undo);
    menu.setDrive(status);
    line.textContent = targetLine(status);
    count.textContent = unsavedText(status);
    chip.hidden = !count.textContent;
    download.textContent = downloadLine(status.download);
    download.hidden = got.hidden = !download.textContent;
    got.setAttribute('data-download', status.download?.id ?? '');
    merge.hidden = !status.waiting?.length;
  }

  // The header's controls and the line under it, built afresh with each screen.
  function controls(calculators) {
    const save = button('Quick Save', quickSave, { class: 'button save', disabled: true });
    const menu = fileMenu({
      pickers: hasPickers(env), open, saveAs: () => saveAs(), saveCopy, undo: undoLast,
      restore: restoring.restore, replace: restoring.replace, importFile, version,
      leave: kind => leaving.begin(kind),
      drive: { open: driveOpen, saveAs: () => driveSaveAs(), saveCopy: driveCopy, goes: setGoes },
    });
    const line = el('span', { class: 'target' });
    const count = button('', showUnsaved, { class: 'unsaved-count', 'aria-haspopup': 'dialog' });
    const chip = el('span', { class: 'unsaved', role: 'status', hidden: true }, count);
    const download = el('span', { class: 'download', role: 'status', hidden: true });
    const got = button('Got it', async () => {
      const result = await saving.confirmDownload(got.getAttribute('data-download'));
      if (!result.ok) say([result.message]);
      paint();
    }, { class: 'button small', hidden: true });
    // Wherever Quick Save goes. Called in the click, for the sign-in.
    const merge = button('Merge written-over save', () => run(() => saving.mergeWaiting()),
      { class: 'button small', hidden: true });
    header = { save, menu, line, chip, count, download, got, merge };
    enable();
    return {
      help: menu.help,
      buttons: el('div', { class: 'head-actions' }, calculators, menu.node, save),
      bar: el('div', { class: 'savebar' }, line, chip, download, got, merge),
    };
  }

  // Once for each time the screens start.
  async function start() {
    started = false;
    enable();
    const result = await saving.start();
    started = true;
    enable();
    if (result.ok) {
      if (result.dataChanged) await reload();
      const lines = doneLines(result, data());
      if (lines.length) say(lines, true);
    } else {
      say(refusalLines(result), true);
    }
    await paint();
  }

  return {
    said, controls, start, paint, open, driveOpen,
    // An open or a save is under way.
    busy: () => running,
    leave: () => { header = null; },
    leaveRegister: kind => leaving.begin(kind),
    replaceAll: restoring.replace,
    // Nothing said about a register that has gone stays.
    reset: () => say([]),
  };
}
