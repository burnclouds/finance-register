// What is half typed in the "New entry" window, kept per tab until it is added: never in the data file. Per tab, so that
// two tabs cannot both add the same half-typed entry. The window keeps one, under NEW_ENTRY, with its account inside;
// the keys by account ID are those of the earlier row at the top of each register.

import { formHasContent } from './forms.js';
import { APP_ID } from './schema.js';

export const NEW_ENTRY = 'new';

// Everything this app keeps beside the store is under this, for this folder only.
const prefix = folder => `gonkulator:${APP_ID}:${folder}:`;

// Removes it from the named storages. False if one of them could not be cleared.
export function clearKept(folder, names = ['localStorage', 'sessionStorage']) {
  if (!folder) throw new Error('Give the folder.');
  let all = true;
  for (const name of names) {
    try {
      const storage = globalThis[name];
      const keys = [];
      for (let i = 0; i < storage.length; i += 1) keys.push(storage.key(i));
      for (const key of keys) if (key.startsWith(prefix(folder))) storage.removeItem(key);
    } catch {
      all = false;
    }
  }
  return all;
}

// What this tab keeps is marked with the register it belongs to. If another register is here now (a tab that did not
// hear of the change, or was reopened), it is dropped, so that nothing of the old one comes back.
export function claimKept(folder, fileId) {
  const key = `${prefix(folder)}register`;
  try {
    const was = globalThis.sessionStorage.getItem(key);
    if (was && was !== fileId) clearKept(folder, ['sessionStorage']);
    globalThis.sessionStorage.setItem(key, fileId);
  } catch {
    // Nothing is kept where storage fails.
  }
}

export function openDrafts({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = accountId => `gonkulator:${APP_ID}:${folder}:draft:${accountId}`;
  // If storage fails, nothing is kept over a reload; the page itself still holds what is typed.
  let retired = false;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.sessionStorage);
    } catch {
      return null;
    }
  };
  const remove = accountId => attempt(s => s.removeItem(key(accountId)));
  return {
    get: accountId => attempt(s => {
      const held = JSON.parse(s.getItem(key(accountId)));
      return held && Array.isArray(held.splits) ? held : null;
    }),
    set(accountId, form) {
      if (retired) return;
      if (formHasContent(form)) attempt(s => s.setItem(key(accountId), JSON.stringify(form)));
      else remove(accountId);
    },
    remove,
    // The register it belongs to has gone: what is still typed into the old window is not kept.
    retire() { retired = true; },
  };
}

// The account an entry was last added to, kept on this device.
export function openLastAccount({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = `gonkulator:${APP_ID}:${folder}:lastAccount`;
  let retired = false;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.localStorage);
    } catch {
      return null;
    }
  };
  return {
    get: () => attempt(s => s.getItem(key)) ?? '',
    set: id => { if (!retired) attempt(s => s.setItem(key, id)); },
    // The register it belongs to has gone: a write that finishes late records nothing.
    retire() { retired = true; },
  };
}

// New entries that were not added, for every account: [{id, accountId, form, message}]. Kept beside the drafts,
// so that they outlast the row they were typed in, and a reload.
export function openFailed({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = `gonkulator:${APP_ID}:${folder}:failed`;
  // If storage fails, the page itself still holds the list.
  const attempt = work => {
    try {
      return work(storage ?? globalThis.sessionStorage);
    } catch {
      return null;
    }
  };
  let items = attempt(s => {
    const held = JSON.parse(s.getItem(key));
    return Array.isArray(held) ? held.filter(one => Array.isArray(one?.form?.splits)) : null;
  }) ?? [];
  const listeners = [];
  let retired = false;
  const changed = () => {
    if (retired) return;
    attempt(s => (items.length ? s.setItem(key, JSON.stringify(items)) : s.removeItem(key)));
    for (const run of listeners) run();
  };
  return {
    list: () => [...items],
    add(accountId, form, message) {
      const id = Math.max(0, ...items.map(one => one.id)) + 1;
      items = [...items, { id, accountId, form, message }];
      changed();
    },
    remove(id) {
      items = items.filter(one => one.id !== id);
      changed();
    },
    onChange(run) { listeners.push(run); },
    // As for the last account. What it holds is let go.
    retire() {
      retired = true;
      items = [];
    },
  };
}
