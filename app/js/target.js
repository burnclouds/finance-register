// What this device remembers about where it saves. Device values only: never part of the data file.
//
// 'files': {current, goes?, recent?, known: [{id, fileId, name, handle | drive, pending?, after?, lost?}]}. The pointer
// and the list change together. `goes` is where Quick Save goes, 'drive' or 'device', and `recent` the last file of
// each. A Drive file is kept by its ID alone (`drive`); `after` is the revision a write not yet checked was based on,
// and `lost` the revisions that were written over and are still to be merged.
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

const filesFrom = held => ({ ...held, current: held?.current ?? null, known: held?.known ?? [] });
export const readFiles = async store => filesFrom(await store.getDevice(FILES));
// Changes what is remembered of one known file, read and written in one step. {ok: true, entry}, or the refusal.
export async function amendFile(store, id, change) {
  let entry = null;
  const done = await store.updateDevice(FILES, held => {
    const files = filesFrom(held);
    const old = files.known.find(one => one.id === id);
    // Forgotten since: nothing is made up in its place.
    if (!old) return held ?? undefined;
    entry = change({ ...old });
    return upsert(files, entry);
  });
  return done.ok ? { ok: true, entry } : done;
}
export const writeFiles = (store, files) => store.setDevice(FILES, files);
// As a value to be written with the data, in one step.
export const filesValue = files => ({ [FILES]: files });

// The file Quick Save writes, if it is one of the data now stored.
export const currentTarget = (files, fileId) => files.known
  .find(one => one.id === files.current && one.fileId === fileId) ?? null;

// The known file that is the very file behind `handle`, for this data.
export async function findKnown(files, handle, fileId) {
  if (!handle) return null;
  for (const one of files.known) {
    if (one.fileId !== fileId) continue;
    if (handle.driveId || one.drive) {
      if (handle.driveId && one.drive === handle.driveId) return one;
      continue;
    }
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

const kindOf = entry => (entry.drive ? 'drive' : 'device');

// Where Quick Save goes: what was chosen, or else what the target is.
export const destinationOf = (files, fileId) => {
  const target = currentTarget(files, fileId);
  return files.goes ?? (target ? kindOf(target) : 'device');
};

// A known file for what was opened or saved to. What it holds is stored: no object with methods.
export const entryFor = (id, fileId, name, handle) => (handle.driveId
  ? { id, fileId, name, drive: handle.driveId } : { id, fileId, name, handle });

// `entry` becomes the file Quick Save writes.
export const makeCurrent = (files, entry) => ({
  ...upsert(files, entry),
  current: entry.id,
  goes: kindOf(entry),
  recent: { ...files.recent, [kindOf(entry)]: entry.id },
});

// Quick Save goes to `kind` from now on, using the last file of that kind for this register, if any.
export function goTo(files, kind, fileId) {
  const fits = one => one.fileId === fileId && kindOf(one) === kind;
  const entry = files.known.find(one => one.id === files.recent?.[kind] && fits(one)) ?? files.known.findLast(fits);
  return { ...files, goes: kind, current: entry?.id ?? null };
}

export const destination = id => `target:${id}`;
export const lastSynced = async (store, id, fileId) => (await store.getLastSaved(destination(id), fileId))?.text ?? null;
export const setLastSynced = (store, id, text) => store.setLastSaved(destination(id), text);
