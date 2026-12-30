// A Drive file with the shape of a file handle, so that opening and saving treat both alike, and its guarded write.
// Only the file's ID is ever stored; this object is made afresh when needed. No DOM.

import { DriveError } from './drive.js';

const TRIES = 3;
// After these a write may have been made all the same.
const PERHAPS = ['offline', 'busy'];

const refused = (code, message, more) => ({ ok: false, code, message, ...more });

// `client` is from drive.js, or null when Drive cannot be used now: then every call says so.
export function driveHandle(client, id, name) {
  const usable = () => {
    if (!client) throw new DriveError('unavailable');
    return client;
  };
  return {
    driveId: id,
    name,
    connect: async () => usable().connect(),
    isSameEntry: async other => other?.driveId === id,
    async getFile() {
      const { head, text } = await usable().read(id);
      return { name: head.name, text: async () => text };
    },
    write: (text, expected, watch) => write(usable(), id, text, expected, watch),
  };
}

// The revisions written between two others, or null if that cannot be seen.
async function between(client, id, from, to) {
  try {
    const list = await client.revisions(id);
    const start = list.findIndex(r => r.id === from);
    const end = list.findIndex(r => r.id === to);
    return start >= 0 && end >= start ? list.slice(start + 1, end) : null;
  } catch {
    return null;
  }
}

// Writes `text` over a file that still holds `expected`, with If-Match, then reads it back and looks at the file's
// revisions for a save that was written over all the same. `before(revision)` is told what the write is based on
// before it is sent. The result also has `maybe` (it cannot be told whether the file was written), `unchecked`
// (the revisions could not be looked at) and `gone` ([{revision, date}] written over).
async function write(client, id, text, expected, { before } = {}) {
  let base;
  let revision;
  for (let attempt = 1; revision === undefined; attempt += 1) {
    let found;
    try {
      found = await client.read(id);
    } catch (error) {
      return refused('not-written', `${error.message} The file was not written.`);
    }
    if (found.text !== expected) {
      return refused('file-changed', 'The file changed while it was being saved, so it was not written.');
    }
    base = found.head.revision;
    await before?.(base);
    try {
      revision = await client.update(found.head, text);
    } catch (error) {
      // Only the file's details may have changed: the next read tells.
      if (error.kind === 'changed') {
        if (attempt < TRIES) continue;
        return refused('not-written', 'The file keeps changing, so it was not written. Wait a minute, then try again.');
      }
      if (PERHAPS.includes(error.kind)) {
        return refused('not-verified', `${error.message} The file may or may not have been written, so it is not counted `
          + 'as saved.', { maybe: true });
      }
      return refused('not-written', `${error.message} The file was not written.`);
    }
  }
  const lost = await between(client, id, base, revision);
  const gone = (lost ?? []).map(r => ({ revision: r.id, date: r.modifiedDate }));
  // Kept for good before anything else can fail.
  for (const one of gone) await client.pin(id, one.revision).catch(() => {});
  const more = { gone, unchecked: lost === null };
  let back;
  try {
    back = (await client.read(id)).text;
  } catch {
    return refused('not-verified', 'The file was written but could not be read back, so it is not counted as saved.',
      { ...more, maybe: true });
  }
  if (back !== text) {
    return refused('not-verified', 'The file does not read back as written, so it is not counted as saved.', more);
  }
  return { ok: true, ...more };
}
