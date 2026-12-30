// Asks the browser not to discard this site's data, and says so if it will not.

import { button, el } from './dom.js';

// False if it will not, or cannot be asked.
async function persist(storage) {
  try {
    return await storage.persisted() || await storage.persist();
  } catch {
    return false;
  }
}

// `storage` is `navigator.storage`. The notice stays hidden unless the promise is refused.
export function keepingNotice(storage) {
  const node = el('div', { class: 'warnings', role: 'status', hidden: true });
  persist(storage).then(granted => {
    if (granted) return;
    node.replaceChildren(
      el('p', {}, 'This browser would not promise to keep your entries: it may discard them when space is short. '
        + 'Keep them in a file as well, with Quick Save.'),
      button('Dismiss', () => { node.setAttribute('hidden', ''); }, { class: 'button small' }));
    node.removeAttribute('hidden');
  });
  return node;
}
