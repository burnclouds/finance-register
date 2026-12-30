// The browser's files: pickers, reading, and the guarded write. Everything comes in through `env`. No DOM.

const refused = (code, message, more) => ({ ok: false, code, message, ...more });

export const hasPickers = env => typeof env?.showOpenFilePicker === 'function' && typeof env?.showSaveFilePicker === 'function';

const TYPES = [{ description: 'Finance Register data', accept: { 'application/json': ['.json'] } }];

// The pickers need the click that asked for them: call these before any await. Null if the user cancels.
async function picked(work) {
  try {
    return await work();
  } catch (error) {
    if (error?.name === 'AbortError') return null;
    throw error;
  }
}
export const pickOpen = env => picked(async () => (await env.showOpenFilePicker({ types: TYPES }))[0] ?? null);
export const pickSave = (env, suggestedName) => picked(() => env.showSaveFilePicker({ suggestedName, types: TYPES }));

export const readText = async handle => (await handle.getFile()).text();

// Permission to write. It needs the click too, so call it before any await.
export function askPermission(handle) {
  if (!handle.requestPermission) return Promise.resolve(true);
  try {
    return Promise.resolve(handle.requestPermission({ mode: 'readwrite' })).then(state => state === 'granted', () => false);
  } catch {
    return Promise.resolve(false);
  }
}

// Writes `text` over a file that still holds `expected`, and reads it back. The file changes only on close(), so it is
// read once more just before. A sync program can still write in the last instant.
export async function writeChecked(handle, text, expected, watch) {
  // A Drive file guards its own write (drivefile.js).
  if (handle.write) return handle.write(text, expected, watch);
  let writable;
  const giveUp = async () => {
    try {
      await writable?.abort();
    } catch {
      // Nothing was closed, so the file is as it was.
    }
  };
  try {
    writable = await handle.createWritable();
    await writable.write(text);
    if (await readText(handle) !== expected) {
      await giveUp();
      return refused('file-changed', 'The file changed while it was being saved, so it was not written.');
    }
    await writable.close();
  } catch (error) {
    await giveUp();
    return refused('not-written', `The file could not be written: ${error?.message ?? error}`);
  }
  let back;
  try {
    back = await readText(handle);
  } catch {
    return refused('not-verified', 'The file was written but could not be read back, so it is not counted as saved.');
  }
  if (back !== text) {
    return refused('not-verified', 'The file does not read back as written, so it is not counted as saved.');
  }
  return { ok: true };
}

// A dated name, to the second, in local time.
export function datedName(at, kind = '') {
  const two = n => String(n).padStart(2, '0');
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return `finance-register-${kind}${day}-${time}.json`;
}
