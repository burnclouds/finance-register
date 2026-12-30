// The filters and search, held until cleared and saved on this device only: never in the data file.

import { APP_ID } from './schema.js';

export const NO_FILTERS = Object.freeze({
  text: '', categoryId: '', status: '', dateFrom: '', dateTo: '', showClosed: false,
});

// Known fields of the right type only.
const clean = values => Object.fromEntries(Object.entries(NO_FILTERS)
  .filter(([key, value]) => typeof values?.[key] === typeof value)
  .map(([key]) => [key, values[key]]));

// `folder` as for the store's database. `storage` is localStorage or the like; if it fails, the filters are still held
// while the page is open.
export function openFilters({ folder, storage } = {}) {
  if (!folder) throw new Error('Give the folder.');
  const key = `gonkulator:${APP_ID}:${folder}:filters`;
  const attempt = work => {
    try {
      return work(storage ?? globalThis.localStorage);
    } catch {
      return undefined;
    }
  };
  let held = { ...NO_FILTERS, ...clean(attempt(s => JSON.parse(s.getItem(key)))) };
  let retired = false;
  const keep = () => { if (!retired) attempt(s => s.setItem(key, JSON.stringify(held))); };
  return {
    get: () => ({ ...held }),
    set(changes) {
      held = { ...held, ...clean(changes) };
      keep();
      return { ...held };
    },
    clear() {
      held = { ...NO_FILTERS };
      keep();
      return { ...held };
    },
    // The register they were set on has gone.
    retire() { retired = true; },
    isActive: () => Object.entries(NO_FILTERS).some(([name, value]) => held[name] !== value),
  };
}
