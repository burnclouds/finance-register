// The File menu, and handing a file to the browser. Undo, Restore, Replace and Google Drive come later.

import { button, el } from './dom.js';

// The text as a file.
export function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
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

// `open`, `saveAs` and `saveCopy` are called in the click itself. `leave(kind)` asks before it does anything.
export function fileMenu({ pickers, open, saveAs, saveCopy, leave }) {
  const item = (label, work) => button(label, () => {
    show(false);
    work();
  });
  const items = [
    item('Open a file', open),
    // Without pickers a save is always a new download, which is what Quick Save does.
    pickers && item('Save as', saveAs),
    item('Save a copy', saveCopy),
  ].filter(Boolean);
  const leaving = [
    item('Start a new register', () => leave('new')),
    item('Open another register', () => leave('another')),
    item('Remove data from this device', () => leave('remove')),
  ];
  const panel = el('div', { class: 'menu-panel', id: 'file-menu', hidden: true },
    items,
    !pickers && el('p', { class: 'note' },
      'Quick Save downloads a dated file. On another device, or after working elsewhere, open the newest file first.'),
    el('p', { class: 'note' },
      'Your entries are in this browser, which can discard them: clearing its data does, and so may a shortage of '
      + 'space. A saved file keeps them outside it.'),
    el('div', { class: 'menu-leave', role: 'group', 'aria-label': 'Leave this register' }, leaving));
  const toggle = button('File', () => show(panel.hidden), { 'aria-expanded': 'false', 'aria-controls': 'file-menu' });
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
  return { node, disable: off => { for (const one of [...items, ...leaving]) one.disabled = off; } };
}
