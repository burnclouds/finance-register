// The File menu, and handing a file to the browser.

import { button, el, field, select } from './dom.js';
import { helpLink } from './helplink.js';
import { applyTheme, setThemeChoice, themeChoice } from '../theme.js';

// The text as a file.
export function download(text, name, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// One listener each for the page, whichever menu is shown.
let shown = null;
let listening = null;
function listen() {
  if (listening === document.body) return;
  listening = document.body;
  document.addEventListener('click', event => {
    if (shown && !shown.node.contains(event.target)) shown.show(false);
  });
}

// `open`, `saveAs`, `saveCopy` and the `drive` actions are called in the click itself. `leave(kind)` and `undo(offered)`
// ask before they do anything.
export function fileMenu({ pickers, open, saveAs, saveCopy, importFile, undo, restore, leave, drive, version }) {
  const item = (label, work) => button(label, () => {
    show(false);
    work();
  });
  const help = helpLink('Help', { class: 'button' });
  const colour = select('theme', [
    ['system', 'Match the system'], ['light', 'Light'], ['dark', 'Dark'],
  ], themeChoice());
  colour.addEventListener('change', () => {
    setThemeChoice(colour.value);
    applyTheme(colour.value);
  });
  const items = [
    item('Open a file', open),
    // Without pickers a save is always a new download, which is what Quick Save does.
    pickers && item('Save as', saveAs),
    item('Save a copy', saveCopy),
  ].filter(Boolean);
  const leaving = [
    item('Remove data from this device', () => leave('remove')),
  ];
  const importItem = item('Import bank file', importFile);
  // The one-step undo: {label, at}, or null when there is nothing to undo.
  let offered = null;
  let blocked = false;
  const undoItem = item('Undo', () => undo(offered));
  undoItem.setAttribute('data-undo-last', '');
  undoItem.disabled = true;
  const restoreItem = item('Restore from a backup', restore);
  // Filled when Google Drive is set up, or when Quick Save already goes there.
  const driveGroup = el('div', { class: 'menu-drive', role: 'group', 'aria-label': 'Google Drive', hidden: true });
  let driveItems = [];
  let driveShown = '';
  function setDrive({ drive: state, destination }) {
    const on = state === 'on';
    const stuck = !on && destination === 'drive';
    const key = `${on} ${stuck} ${destination}`;
    if (key === driveShown) return;
    driveShown = key;
    const choice = (label, kind) => {
      const one = item(label, () => drive.goes(kind));
      one.setAttribute('aria-pressed', String(destination === kind));
      return one;
    };
    const actions = on ? [
      item('Open from Google Drive', drive.open), item('Save as to Drive', drive.saveAs),
      item('Save a copy to Drive', drive.saveCopy),
    ] : [];
    const choices = on ? [choice('Google Drive', 'drive'), choice('This device', 'device')]
      : stuck ? [choice('This device', 'device')] : [];
    driveItems = [...actions, ...choices];
    for (const one of driveItems) one.disabled = blocked;
    driveGroup.hidden = !driveItems.length;
    driveGroup.replaceChildren(...actions, ...(choices.length
      ? [el('p', { class: 'note' }, 'Quick Save goes to'), ...choices] : []));
  }
  const panel = el('div', { class: 'menu-panel', id: 'file-menu', hidden: true },
    items,
    undoItem,
    restoreItem,
    driveGroup,
    el('div', { class: 'menu-tools', role: 'group', 'aria-label': 'Tools' },
      importItem, help, field('Colour', colour)),
    !pickers && el('p', { class: 'note' },
      'Quick Save downloads a dated file. On another device, or after working elsewhere, open the newest file first.'),
    el('p', { class: 'note' },
      'Your entries are in this browser, which can discard them: clearing its data does, and so may a shortage of '
      + 'space. A saved file keeps them outside it.'),
    el('div', { class: 'menu-leave', role: 'group', 'aria-label': 'Leave this register' }, leaving),
    version.node);
  const toggle = button('File', () => {
    if (panel.hidden) version.reset();
    show(panel.hidden);
  }, { 'aria-expanded': 'false', 'aria-controls': 'file-menu' });
  const node = el('div', { class: 'menu' }, toggle, panel);
  function show(on) {
    panel.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
  }
  node.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      show(false);
      toggle.focus();
    }
  });
  listen();
  shown = { node, show };
  const enableUndo = () => { undoItem.disabled = blocked || !offered; };
  return {
    node,
    setDrive,
    disable: off => {
      for (const one of [...items, restoreItem, importItem, ...leaving, ...driveItems]) one.disabled = off;
      blocked = off;
      enableUndo();
    },
    setUndo: next => {
      offered = next ?? null;
      undoItem.textContent = offered?.label ?? 'Undo';
      enableUndo();
    },
  };
}
