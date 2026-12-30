// The word that a new version is here, above whichever screen is on show.

import { button, el } from './dom.js';

const WORDS = {
  ready: ['A new version of the app is ready. It is used once you press the button, which reloads this page.',
    'Update ready'],
  applying: ['Updating…', ''],
  elsewhere: ['A new version of the app is now in use. Reload this page when you are ready.', 'Reload'],
};

export function updateNotice(updates) {
  const node = el('div', { class: 'warnings update', role: 'status', hidden: true });
  function draw() {
    const { kind, message } = updates.state();
    node.hidden = !kind;
    if (!kind) {
      node.replaceChildren();
      return;
    }
    const [words, label] = WORDS[kind];
    node.replaceChildren(...[el('p', {}, words), message && el('p', { class: 'problem' }, message),
      label && button(label, () => updates.apply(), { class: 'button small' })].filter(Boolean));
  }
  updates.onChange(draw);
  draw();
  return node;
}
