// What this device remembers about where it saves. Device values only: never part of the data file.
//
// 'files': {current, known: [{id, fileId, name, handle, pending?}]}. The pointer and the list change together.
// Each known file has a last synced text (the store's lastSaved): what was read and merged, or written and read back.
// 'download': the latest download, {id, fileId, name, at, text, confirmed}. 'savedDownload': the one the user has
// confirmed, {fileId, text}. A download is never a merge baseline.
// 'opened': without pickers, the latest file opened, {fileId, text}. It only says what is not unsaved, never a baseline.
//
// Change these only while holding the app's lock.

const FILES = 'files';
export const DOWNLOAD = 'download';
export const SAVED_DOWNLOAD = 'savedDownload';
export const OPENED = 'opened';
export const DIRTY_SINCE = 'dirtySince';

export async function readFiles(store) {
  const held = await store.getDevice(FILES);
  return { current: held?.current ?? null, known: held?.known ?? [] };
}
export const writeFiles = (store, files) => store.setDevice(FILES, files);

// The file Quick Save writes, if it is one of the data now stored.
export const currentTarget = (files, fileId) => files.known
  .find(one => one.id === files.current && one.fileId === fileId) ?? null;

// The known file that is the very file behind `handle`, for this data.
export async function findKnown(files, handle, fileId) {
  if (!handle) return null;
  for (const one of files.known) {
    if (one.fileId !== fileId) continue;
    try {
      if (await handle.isSameEntry(one.handle)) return one;
    } catch {
      // A handle that cannot be compared is not the same file.
    }
  }
  return null;
}

export const upsert = (files, entry) => ({
  ...files,
  known: files.known.some(one => one.id === entry.id)
    ? files.known.map(one => (one.id === entry.id ? entry : one))
    : [...files.known, entry],
});

const destination = id => `target:${id}`;
export const lastSynced = async (store, id, fileId) => (await store.getLastSaved(destination(id), fileId))?.text ?? null;
export const setLastSynced = (store, id, text) => store.setLastSaved(destination(id), text);
