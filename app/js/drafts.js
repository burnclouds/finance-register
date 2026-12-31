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
      for (const key of keys) {
        if (key.startsWith(prefix(folder)) || key.startsWith('register:last-import:')) storage.removeItem(key);
      }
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
    // Writes what is typed once more. False if a reload would not bring it back.
    keep(accountId, form) {
      if (retired) return true;
      this.set(accountId, form);
      return !formHasContent(form) || JSON.stringify(this.get(accountId)) === JSON.stringify(form);
    },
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

export function openLastImport({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = institution => `${prefix(folder)}lastImport:${institution.trim().toLowerCase()}`;
  let retired = false;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.localStorage);
    } catch {
      return null;
    }
  };
  // Remove preferences written before folder-scoped cleanup, retrying on subsequent opens.
  attempt(s => {
    for (let i = s.length - 1; i >= 0; i -= 1) {
      const old = s.key(i);
      if (old?.startsWith('register:last-import:')) s.removeItem(old);
    }
  });
  return {
    get: institution => attempt(s => s.getItem(key(institution))) ?? '',
    set(institution, accountId) {
      if (!retired) attempt(s => s.setItem(key(institution), accountId));
    },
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
    // False if a reload would not bring the list back as it is.
    kept() {
      const held = attempt(s => s.getItem(key));
      return items.length ? held === JSON.stringify(items) : true;
    },
    // As for the last account. What it holds is let go.
    retire() {
      retired = true;
      items = [];
    },
  };
}

// The statement date and balance typed for each account being reconciled, per tab, as text. The ticks are in the data.
export function openStatements({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = accountId => `gonkulator:${APP_ID}:${folder}:statement:${accountId}`;
  let retired = false;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.sessionStorage);
    } catch {
      return null;
    }
  };
  return {
    get: accountId => attempt(s => JSON.parse(s.getItem(key(accountId)))),
    // False if a reload would not bring it back.
    set(accountId, typed) {
      if (retired) return true;
      return attempt(s => {
        if (typed) s.setItem(key(accountId), JSON.stringify(typed));
        else s.removeItem(key(accountId));
        return true;
      }) === true;
    },
    retire() { retired = true; },
  };
}

// A bank import not yet made or cancelled, per tab: what was read from the file (`file`, written once) and what has
// been chosen (`state`). The file's content is in storage only until Import, Cancel or leaving the register.
export function openImports({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = name => `gonkulator:${APP_ID}:${folder}:${name}`;
  let retired = false;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.sessionStorage);
    } catch {
      return null;
    }
  };
  // False if a reload would not bring it back.
  const put = (name, value) => retired || attempt(s => {
    if (value) s.setItem(key(name), JSON.stringify(value));
    else s.removeItem(key(name));
    return true;
  }) === true;
  return {
    file: () => attempt(s => JSON.parse(s.getItem(key('importFile')))),
    state: () => attempt(s => JSON.parse(s.getItem(key('import')))),
    setFile(file) {
      // An older file must not be left for the new choices.
      if (!retired) attempt(s => s.removeItem(key('importFile')));
      return put('importFile', file);
    },
    setState: state => put('import', state),
    clear() {
      attempt(s => {
        s.removeItem(key('importFile'));
        s.removeItem(key('import'));
      });
    },
    retire() { retired = true; },
  };
}

// The budget setup guide, per tab: its place and what is chosen but not yet written. `name` 'match' is the matching
// screen's choices.
export function openSetup({ folder, storage, name = 'setup' } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = `gonkulator:${APP_ID}:${folder}:${name}`;
  let retired = false;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.sessionStorage);
    } catch {
      return null;
    }
  };
  return {
    get: () => attempt(s => JSON.parse(s.getItem(key))),
    // False if a reload would not bring it back.
    set: value => retired || attempt(s => {
      s.setItem(key, JSON.stringify(value));
      return true;
    }) === true,
    retire() { retired = true; },
  };
}

// What was said not to be a transfer, on this device only: {refused: [pair keys], dismissed: [entry IDs]}. Never in
// the data file.
export function openAside({ folder, fileId, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = `gonkulator:${APP_ID}:${folder}:aside:${fileId}`;
  // If storage fails, the page itself still holds it.
  let held = null;
  let retired = false;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.localStorage);
    } catch {
      return null;
    }
  };
  const list = value => (Array.isArray(value) ? value : []);
  return {
    get() {
      held ??= attempt(s => JSON.parse(s.getItem(key)));
      return { refused: [...list(held?.refused)], dismissed: [...list(held?.dismissed)] };
    },
    set(value) {
      if (retired) return;
      held = value;
      attempt(s => s.setItem(key, JSON.stringify(value)));
    },
    retire() { retired = true; },
  };
}
