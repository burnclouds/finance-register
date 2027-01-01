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
export function keepingNotice(storage, store, fileId) {
  const node = el('div', { class: 'warnings keeping', role: 'status', hidden: true });
  const key = 'keeping:' + fileId;
  function dismiss() {
    node.setAttribute('hidden', '');
    store.setDevice(key, { dismissed: true }, { fileId }).catch(() => {});
  }
  const ready = Promise.all([
    persist(storage), store.getDevice(key).catch(() => null),
  ]).then(([granted, saved]) => {
    // Earlier versions stored the unsaved period, including null after a save.
    if (granted || saved?.dismissed || saved?.period !== undefined) return;
    node.replaceChildren(
      el('p', {}, 'This browser would not promise to keep your entries: it may discard them when space is short. '
        + 'Keep them in a file as well, with Quick Save.'),
      button('Dismiss', dismiss, { class: 'button small' }));
    node.removeAttribute('hidden');
  });
  return { node, ready };
}
