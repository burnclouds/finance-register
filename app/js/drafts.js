// What is half typed in the quick-add row, kept per account and per tab until it is added: never in the data file.
// Per tab, so that two tabs cannot both add the same half-typed entry.

import { formHasContent } from './forms.js';
import { APP_ID } from './schema.js';

export function openDrafts({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = accountId => `gonkulator:${APP_ID}:${folder}:draft:${accountId}`;
  // If storage fails, nothing is kept over a reload; the page itself still holds what is typed.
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
      if (formHasContent(form)) attempt(s => s.setItem(key(accountId), JSON.stringify(form)));
      else remove(accountId);
    },
    remove,
  };
}

// Quick-add entries that were not added, for every account: [{id, accountId, form, message}]. Kept beside the drafts,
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
  let listener = () => {};
  const changed = () => {
    attempt(s => (items.length ? s.setItem(key, JSON.stringify(items)) : s.removeItem(key)));
    listener();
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
    onChange(run) { listener = run; },
  };
}
