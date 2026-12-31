// The word that a new version is here, above whichever screen is on show, and the version line that asks for one.

import { versionLine } from '../version.js';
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

const FOUND = {
  ready: 'A new version is ready.',
  applying: 'Updating…',
  elsewhere: 'A new version of the app is now in use.',
};

const CHECKS = {
  checking: 'Checking for a new version…',
  installing: 'A new version was found. Downloading it…',
  latest: 'This is the latest version.',
  'install-failed': 'The app’s files on the server could not be downloaded whole. Nothing was changed. Try again later.',
  offline: 'You are offline, so there was no check.',
  failed: 'The check failed: the server could not be reached, or did not answer properly.',
  unavailable: 'No check can be made: this page has no service worker, as at a plain http address. Reload the page '
    + 'to fetch it again.',
};

// The version line, as a button that checks the server, with what came of it. Made once and moved to whichever screen
// or menu shows it.
export function versionBox(updates) {
  const status = el('p', { class: 'version-status', role: 'status' });
  const problem = el('p', { class: 'problem', role: 'alert' });
  const apply = button('', () => updates.apply(), { class: 'button small version-apply' });
  const node = el('div', { class: 'version-box' },
    button(versionLine(), () => updates.check(), { class: 'note version', title: 'Check for a new version' }),
    status, problem, apply);
  function draw() {
    const { kind, message } = updates.state();
    const check = updates.checked();
    const found = check === 'found' || check === 'latest' ? FOUND[kind] : '';
    status.textContent = found || CHECKS[check] || '';
    problem.textContent = check && kind ? message : '';
    const label = check && check !== 'checking' && kind ? WORDS[kind][1] : '';
    apply.textContent = label;
    apply.hidden = !label;
  }
  updates.onChange(draw);
  draw();
  return { node, reset: () => updates.forget() };
}
