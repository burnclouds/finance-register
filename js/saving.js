// Open, Quick Save, Save as, Save a copy, and what the save button shows. No DOM.
//
// Locks: public functions take the app's lock; nothing below them does, because it cannot be taken twice. Store writes
// also go through `enqueue`, the screens' queue for entry writes, always taken inside the lock.

import { parse, serializeCopy } from '../kit/envelopes.js';
import { liveIds, unresolved } from '../kit/merge.js';
import { sameJson } from '../kit/records.js';
import { askPermission, datedName, hasPickers, pickOpen, pickSave, readText, writeChecked } from './files.js';
import { openLeaving } from './leaving.js';
import { addReimports, newProblems, reviewChecks } from './review.js';
import { APP_ID, manifest, reimports } from './schema.js';
import {
  currentTarget, DIRTY_SINCE, DOWNLOAD, findKnown, lastSynced, OPENED, readFiles, SAVED_DOWNLOAD, setLastSynced,
  upsert, writeFiles,
} from './target.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const cancelled = () => refused('cancelled', '');
// Storage can fail after a merge was applied, so the screens are told to read the data again.
const failed = error => refused('failed', `It did not work: ${error?.message ?? error}`, { dataChanged: true });

// Where Web Locks are missing, one tab's saves still take turns. Other tabs are then not held off.
const chains = new Map();
const localLocks = {
  request(name, work) {
    const done = (chains.get(name) ?? Promise.resolve()).then(work);
    chains.set(name, done.catch(() => {}));
    return done;
  },
};

const MINUTES_15 = 15 * 60 * 1000;

// Records that differ between the data and what was saved: {changed, onlyHere, onlyThere, same}.
function differences(data, saved) {
  // Records count by ID, in any order, and the kit's version is not data.
  const [mine, theirs] = [data, saved].map(({ kitVersion, ...rest }) => rest);
  const out = { changed: 0, onlyHere: 0, onlyThere: 0 };
  for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    if (Object.hasOwn(manifest.collections, key)) {
      const was = new Map((theirs[key] ?? []).map(r => [r.id, r]));
      for (const record of mine[key] ?? []) {
        if (!was.has(record.id)) out.onlyHere += 1;
        else if (!sameJson(record, was.get(record.id))) out.changed += 1;
        was.delete(record.id);
      }
      out.onlyThere += was.size;
    } else if (!sameJson(mine[key], theirs[key])) {
      out.changed += 1;
    }
  }
  return { ...out, same: !out.changed && !out.onlyHere && !out.onlyThere };
}

const liveCount = data => [...liveIds(data, manifest).values()].reduce((sum, ids) => sum + ids.size, 0);

export function openSaving({
  store, env = globalThis, folder, download, locks = env.navigator?.locks ?? localLocks,
  now = () => new Date(), enqueue = work => work(), notify = () => {},
  // For leaving a register: clears what the browser keeps beside the store (false if it could not), and tells the
  // other tabs that this one is gone.
  forget = () => true, left = () => {},
}) {
  const lockName = `gonkulator:${APP_ID}:${folder}`;
  const locked = work => locks.request(lockName, work);
  // What the click handlers need before any await: the current target.
  let held = null;
  let writing = 0;
  const listeners = new Set();
  const repaint = () => listeners.forEach(run => run());
  // Something this or another tab should look at again.
  const changed = () => {
    notify();
    repaint();
  };

  async function guarded(work) {
    try {
      return await work();
    } catch (error) {
      return failed(error);
    }
  }

  async function state() {
    const loaded = await store.load();
    const files = await readFiles(store);
    const fileId = loaded.data?.fileId;
    held = currentTarget(files, fileId);
    return { loaded, files, fileId, target: held };
  }

  async function busy(work) {
    writing += 1;
    repaint();
    try {
      return await work();
    } finally {
      writing -= 1;
      changed();
    }
  }

  async function exported() {
    const found = await store.exportText();
    if (!found.ok) return found;
    const parsed = parse(found.text, manifest);
    return parsed.ok ? { ok: true, text: found.text, data: parsed.data } : parsed;
  }

  // Adds what `reimports` gives, worked out inside the write. Says whether that ended the one-step undo.
  async function addPending() {
    let list = [];
    const undo = await store.undoInfo();
    const saved = await enqueue(() => store.change(data => {
      list = reimports(data);
      return addReimports(data);
    }));
    if (!saved.ok) return saved;
    return { ok: true, reimported: saved.written ? list : [], endedUndo: saved.written && undo.ok };
  }

  // ---------------------------------------------------------------- reviews

  // The merge of `text`, against the last synced text of `entry` (a known file) if it has one.
  async function preview(text, entry) {
    const last = entry ? await lastSynced(store, entry.id, entry.fileId) : null;
    const kit = await store.previewMerge(text);
    return kit.ok ? { ok: true, kit, last } : kit;
  }

  // A review for the screens. The kit knows its reviews by the object itself, which is why `kit` is kept whole.
  function wrap(kit, last, source) {
    const checks = reviewChecks(kit, last);
    const open = unresolved(kit.report);
    const review = {
      source: source.kind,
      name: source.name,
      kind: kit.kind,
      isCopy: Boolean(kit.copy),
      // `added` are records in the file and not here.
      added: kit.report.added,
      changed: kit.report.changed,
      removed: kit.report.removed,
      restored: kit.report.restored,
      skipped: kit.report.skipped,
      warnings: kit.report.warnings,
      conflicts: open,
      errors: kit.errors,
      nothingToChange: kit.nothingToChange,
      checks,
      endsUndo: checks.reimports.length > 0,
      canConfirm: !open.length && !kit.errors.length,
      data: kit.result,
      base: kit.base,
      incoming: kit.incoming,
      choose(choices) {
        const next = store.chooseConflicts(kit, choices);
        return next.ok ? { ok: true, review: wrap(next, last, source) } : next;
      },
      confirm: () => source.confirm(kit),
      // Nothing is recorded.
      cancel: cancelled,
    };
    return review;
  }

  const asked = (kit, last, source, more) => ({ ok: true, stage: 'review', review: wrap(kit, last, source), ...more });

  // The refusal for another register, naming both.
  async function named(result, text, name) {
    if (result.code !== 'different-file') return result;
    const { loaded, target } = await state();
    const other = parse(text, manifest);
    const accounts = data => (data?.accounts ?? []).filter(a => a.deletedAt === undefined).map(a => a.name);
    return {
      ...result,
      message: `"${name}" is a different register from the one on this device, so nothing was merged or written.`,
      current: { fileId: result.current?.fileId ?? loaded.data?.fileId, name: target?.name ?? null, accounts: accounts(loaded.data) },
      other: { fileId: result.other?.fileId ?? other.data?.fileId, name, accounts: accounts(other.data) },
    };
  }

  // ---------------------------------------------------------------- Open

  const knownFile = async handle => {
    const { files, fileId } = await state();
    return findKnown(files, handle, fileId);
  };

  // A file seen not to hold the data. If Quick Save has written it before, its button stays yellow.
  async function markKnown(known, result) {
    if (!known) return result;
    const marked = await lacking(known.id, result);
    changed();
    return marked;
  }

  const unread = async (handle, message) => markKnown(await knownFile(handle), refused('unreadable', message));

  async function openSource(name, text, handle) {
    const look = async text => {
      const known = await knownFile(handle);
      const found = await preview(text, known);
      if (!found.ok) {
        const refusal = await named(found, text, name);
        // Another register can take the place of this one instead.
        return markKnown(known, refusal.code === 'different-file'
          ? { ...refusal, offerAnother: { name, text, handle } } : refusal);
      }
      return known && behind(found) ? markKnown(known, found) : found;
    };
    // The review of one reading of the file.
    const sourceFor = text => {
      const source = { kind: 'open', name };
      source.confirm = kit => guarded(() => locked(() => busy(async () => {
        // The file can change while the review waits, so what was read for it is not taken on trust.
        if (handle) {
          let current;
          try {
            current = await readText(handle);
          } catch {
            return unread(handle, 'The file could not be read again, so nothing was merged.');
          }
          if (current === '') {
            return markKnown(await knownFile(handle), refused('empty-file', 'The file is empty now, so nothing was merged.'));
          }
          if (current !== text) {
            const again = await look(current);
            return again.ok ? asked(again.kit, again.last, sourceFor(current), { changed: true }) : again;
          }
        }
        const applied = await enqueue(() => store.applyMerge(kit));
        if (!applied.ok) {
          if (applied.code !== 'changed') return applied;
          const again = await look(text);
          return again.ok ? asked(again.kit, again.last, source, { changed: true }) : again;
        }
        let dataChanged = applied.written;
        let entry = null;
        let offerSwitch = null;
        // From a file box there is no file to save to: what it holds is only kept, to tell what is not unsaved.
        if (!handle) {
          const kept = await store.setDevice(OPENED, { fileId: kit.result.fileId, text });
          if (!kept.ok) return { ...kept, dataChanged };
        }
        // A copy is never somewhere to save to.
        if (handle && !kit.copy) {
          const fileId = kit.result.fileId;
          let files = await readFiles(store);
          const known = await findKnown(files, handle, fileId);
          entry = { id: known?.id ?? crypto.randomUUID(), fileId, name, handle };
          const synced = await setLastSynced(store, entry.id, text);
          if (!synced.ok) return { ...synced, dataChanged };
          files = upsert(files, entry);
          const chosen = currentTarget(files, fileId);
          if (!chosen) files = { ...files, current: entry.id };
          else if (chosen.id !== entry.id) offerSwitch = { id: entry.id, name, current: chosen.name };
          const kept = await writeFiles(store, files);
          if (!kept.ok) return { ...kept, dataChanged };
          held = currentTarget(files, fileId);
        }
        const pending = await addPending();
        if (!pending.ok) return { ...pending, dataChanged };
        dataChanged ||= pending.reimported.length > 0;
        const after = (await store.load()).data;
        return {
          ok: true, stage: 'done', dataChanged, offerSwitch,
          target: held && { id: held.id, name: held.name },
          reimported: pending.reimported, endedUndo: pending.endedUndo, notices: newProblems(kit.base, after),
        };
      })));
      return source;
    };
    const found = await locked(() => look(text));
    return found.ok ? asked(found.kit, found.last, sourceFor(text)) : found;
  }

  // The picker is asked first, while the click still counts.
  function open() {
    if (!hasPickers(env)) return Promise.resolve(refused('no-pickers', 'Choose the file with the file box instead.'));
    const choosing = pickOpen(env);
    return guarded(async () => {
      const handle = await choosing;
      if (!handle) return cancelled();
      let text;
      try {
        text = await readText(handle);
      } catch {
        return locked(() => unread(handle, 'That file could not be read.'));
      }
      return openSource(handle.name, text, handle);
    });
  }

  // For a file input, where there are no pickers.
  const openText = ({ name, text }) => guarded(() => openSource(name, text, null));

  const useAsTarget = id => guarded(() => locked(async () => {
    const { files, fileId } = await state();
    const entry = files.known.find(one => one.id === id && one.fileId === fileId);
    if (!entry) return refused('no-target', 'That file is not known here. Open it again.');
    const kept = await writeFiles(store, { ...files, current: id });
    if (!kept.ok) return kept;
    held = entry;
    changed();
    return { ok: true, target: { id, name: entry.name } };
  }));

  // ---------------------------------------------------------------- Quick Save

  const moved = target => refused('target-changed',
    target ? `Quick Save now goes to "${target.name}". Press Quick Save again.` : 'Quick Save has no file now.');

  // Why nothing can be saved, when the data here is gone or unreadable: another tab can do either.
  const unusable = loaded => (loaded.state === 'ready' ? null : loaded.state === 'empty'
    ? refused('empty', 'There is no data on this device.')
    : refused('read-only', loaded.message));

  async function mustRead({ handle, id }) {
    let text;
    try {
      text = await readText(handle);
    } catch {
      return lacking(id, refused('unreadable', 'The file could not be read, so it was not written.'));
    }
    if (text === '') return lacking(id, refused('empty-file', 'The file is empty, so it was not written. Use Save as.'));
    return { ok: true, text };
  }

  // The file was just seen not to hold the data: the button stays yellow until a write is verified.
  async function lacking(id, result) {
    const marked = await setPending(id, true);
    return marked.ok ? result : marked;
  }

  async function previewTarget(text, target) {
    const found = await checkTarget(text, target);
    if (!found.ok) return lacking(target.id, found);
    return lacksSaved(found.kit, found.last) ? lacking(target.id, found) : found;
  }

  // Whether the file is behind on anything that was once synced with it.
  function lacksSaved({ incoming, result }, last) {
    const saved = last === null ? null : parse(last, manifest);
    if (!saved?.ok) return false;
    return Object.keys(manifest.collections).some(key => {
      const theirs = new Map(incoming[key].map(r => [r.id, r]));
      const merged = new Map(result[key].map(r => [r.id, r]));
      return (saved.data[key] ?? []).some(r => !theirs.has(r.id) || !sameJson(theirs.get(r.id), merged.get(r.id)));
    }) || Object.keys(manifest.singletons ?? {}).some(key => !sameJson(incoming[key] ?? null, result[key] ?? null));
  }

  // Quick Save's test of a file that reads: a copy, another register, or behind on what was synced with it.
  const behind = ({ kit, last }) => Boolean(kit.copy) || kit.incoming.fileId !== kit.base.fileId || lacksSaved(kit, last);

  // A merge of the target's text that may be written: the same register, not a copy.
  async function checkTarget(text, target) {
    const found = await preview(text, target);
    if (!found.ok) return named(found, text, target.name);
    if (found.kit.copy) return refused('is-copy', `"${target.name}" is a saved copy, so it was not written.`);
    // Blank data here would take any file's identity.
    if (found.kit.incoming.fileId !== found.kit.base.fileId) {
      return named(refused('different-file', ''), text, target.name);
    }
    return found;
  }

  function needsQuestion({ kit, last }, text) {
    const { added, changed: edited, removed, restored, conflicts } = kit.report;
    return added.length || edited.length || removed.length || restored.length || conflicts.length || kit.errors.length
      || text !== last || reimports(kit.result).length;
  }

  // `text` is what was read from the file for this review.
  function quickSource(target, text) {
    const source = { kind: 'quick-save', name: target.name };
    source.confirm = kit => {
      // Permission first, while the click still counts.
      const permitted = askPermission(target.handle);
      return guarded(async () => {
        if (!await permitted) return refused('no-permission', 'Writing to the file was not allowed, so nothing was saved.');
        return locked(() => busy(async () => {
          const { loaded, target: current } = await state();
          if (unusable(loaded)) return unusable(loaded);
          if (current?.id !== target.id) return moved(current);
          const read = await mustRead(current);
          if (!read.ok) return read;
          if (read.text !== text) return reviewAgain(current, read.text);
          return write(current, read.text, kit);
        }));
      });
    };
    return source;
  }

  async function reviewAgain(target, text) {
    const found = await previewTarget(text, target);
    if (!found.ok) return found;
    return asked(found.kit, found.last, quickSource(target, text), { changed: true });
  }

  async function setPending(id, pending) {
    const files = await readFiles(store);
    const entry = files.known.find(one => one.id === id);
    const { pending: was, ...rest } = entry;
    return writeFiles(store, upsert(files, pending ? { ...rest, pending: true } : rest));
  }

  // Applies a merge of `text`, read from the target, and writes the target. `attempt` counts merges that found the
  // data here changed under them.
  async function write(target, text, kit, attempt = 0) {
    const applied = await enqueue(() => store.applyMerge(kit));
    if (!applied.ok) {
      if (applied.code !== 'changed') return applied;
      const found = await previewTarget(text, target);
      if (!found.ok) return found;
      if (attempt < 3 && !needsQuestion(found, text)) return write(target, text, found.kit, attempt + 1);
      return reviewAgain(target, text);
    }
    let dataChanged = applied.written;
    // What both now share, until the write is confirmed.
    const synced = await setLastSynced(store, target.id, text);
    if (!synced.ok) return { ...synced, dataChanged };
    const pending = await addPending();
    if (!pending.ok) return { ...pending, dataChanged };
    dataChanged ||= pending.reimported.length > 0;
    const out = await exported();
    if (!out.ok) return { ...out, dataChanged };
    const marked = await setPending(target.id, true);
    if (!marked.ok) return { ...marked, dataChanged };
    let written;
    if (out.text === text) {
      written = await readText(target.handle) === text ? { ok: true }
        : refused('file-changed', 'The file changed while it was being saved.');
    } else {
      written = await writeChecked(target.handle, out.text, text);
    }
    if (written.code === 'file-changed') {
      const read = await mustRead(target);
      const again = read.ok ? await reviewAgain(target, read.text) : read;
      return { ...again, dataChanged };
    }
    if (!written.ok) return { ...written, dataChanged };
    const recorded = await setLastSynced(store, target.id, out.text);
    if (!recorded.ok) return { ...recorded, dataChanged };
    const cleared = await setPending(target.id, false);
    if (!cleared.ok) return { ...cleared, dataChanged };
    return {
      ok: true, stage: 'done', dataChanged, saved: { name: target.name },
      reimported: pending.reimported, endedUndo: pending.endedUndo, notices: newProblems(kit.base, out.data),
    };
  }

  function quickSave() {
    if (!hasPickers(env)) return saveDownload();
    const target = held;
    if (!target) {
      return guarded(async () => unusable(await store.load())
        ?? refused('no-target', 'There is no file to save to yet. Use Save as.'));
    }
    // Before the lock or any read, while the click still counts.
    const permitted = askPermission(target.handle);
    return guarded(async () => {
      if (!await permitted) return refused('no-permission', 'Writing to the file was not allowed, so nothing was saved.');
      return locked(() => busy(async () => {
        const { loaded, target: current } = await state();
        if (unusable(loaded)) return unusable(loaded);
        if (current?.id !== target.id) return moved(current);
        const read = await mustRead(current);
        if (!read.ok) return read;
        const found = await previewTarget(read.text, current);
        if (!found.ok) return found;
        if (needsQuestion(found, read.text)) {
          return asked(found.kit, found.last, quickSource(current, read.text));
        }
        return write(current, read.text, found.kit);
      }));
    });
  }

  // ---------------------------------------------------------------- Save as, Save a copy, downloads

  // A new file, which Quick Save uses from then on. The browser may empty a picked file before the app can look, so
  // the screen must say first that an existing file is chosen with Open.
  function saveAs() {
    if (!hasPickers(env)) return saveDownload();
    const choosing = pickSave(env, datedName(now()));
    return guarded(async () => {
      const handle = await choosing;
      if (!handle) return cancelled();
      return locked(() => busy(async () => {
        const out = await exported();
        if (!out.ok) return out;
        const { files, target: old } = await state();
        // Found before the read, so that a file that cannot be read is still marked.
        const known = await findKnown(files, handle, out.data.fileId);
        let before;
        try {
          before = await readText(handle);
        } catch {
          const result = refused('unreadable', 'That file could not be read, so it was not written.');
          return known ? lacking(known.id, result) : result;
        }
        if (before !== '') {
          const result = refused('not-empty', 'That file is not empty, so it was not written. To use an existing file, choose Open.');
          // A file saved to before may no longer hold the data.
          if (!known) return result;
          const found = await preview(before, known);
          return !found.ok || behind(found) ? lacking(known.id, result) : result;
        }
        // The picker may have emptied a file that was saved to before.
        if (known) {
          const marked = await setPending(known.id, true);
          if (!marked.ok) return marked;
        }
        const written = await writeChecked(handle, out.text, '');
        if (!written.ok) return written;
        const entry = { id: known?.id ?? crypto.randomUUID(), fileId: out.data.fileId, name: handle.name, handle };
        const synced = await setLastSynced(store, entry.id, out.text);
        if (!synced.ok) return synced;
        const kept = await writeFiles(store, { ...upsert(files, entry), current: entry.id });
        if (!kept.ok) return kept;
        held = entry;
        return {
          ok: true, stage: 'done', target: { id: entry.id, name: entry.name },
          // Other devices still use it.
          oldName: old && old.id !== entry.id ? old.name : null,
          reusedKnown: Boolean(known),
        };
      }));
    });
  }

  // Always a download: a picker could be pointed at the file Quick Save writes. It changes nothing here.
  const saveCopy = () => guarded(async () => {
    const out = await exported();
    if (!out.ok) return out;
    const name = datedName(now(), 'copy-');
    await download(serializeCopy(out.data, { at: now() }), name);
    return { ok: true, stage: 'downloaded', name };
  });

  // Where there are no pickers. It does not count as saved until the user says they have it.
  function saveDownload() {
    return guarded(() => locked(() => busy(async () => {
      const out = await exported();
      if (!out.ok) return out;
      const at = now();
      const record = {
        id: crypto.randomUUID(), fileId: out.data.fileId, name: datedName(at), at: at.toISOString(), text: out.text,
        confirmed: false,
      };
      await download(out.text, record.name);
      const kept = await store.setDevice(DOWNLOAD, record);
      if (!kept.ok) return kept;
      return { ok: true, stage: 'downloaded', download: { id: record.id, name: record.name, at: record.at } };
    })));
  }

  // "Got it", for one download.
  const confirmDownload = id => guarded(() => locked(async () => {
    const record = await store.getDevice(DOWNLOAD);
    if (record?.id !== id) return refused('another-download', 'A later copy was downloaded. Confirm that one.');
    const saved = await store.setDevice(SAVED_DOWNLOAD, { fileId: record.fileId, text: record.text });
    if (!saved.ok) return saved;
    const kept = await store.setDevice(DOWNLOAD, { ...record, confirmed: true });
    if (!kept.ok) return kept;
    changed();
    return { ok: true };
  }));

  // ---------------------------------------------------------------- what the button shows

  // Parsing checks every record, so each text is read once. At most two are compared.
  let parsed = new Map();
  function savedData(texts) {
    parsed = new Map(texts.map(text => {
      if (parsed.has(text)) return [text, parsed.get(text)];
      const found = parse(text, manifest);
      return [text, found.ok ? found.data : null];
    }));
    return [...parsed.values()].filter(Boolean);
  }

  let dirtySince = null;
  async function status() {
    const { loaded, fileId, target } = await state();
    const pickers = hasPickers(env);
    if (loaded.state !== 'ready') {
      return { state: loaded.state, pickers, writing: writing > 0, colour: null, unsaved: 0, outline: false, target: null, download: null };
    }
    const latest = await store.getDevice(DOWNLOAD);
    const own = !pickers && latest?.fileId === fileId ? latest : null;
    // Where the data is known to be: the target, or without one the confirmed download and the file last opened.
    let texts = [];
    if (target) texts = [await lastSynced(store, target.id, fileId)];
    else if (!pickers) {
      texts = [await store.getDevice(SAVED_DOWNLOAD), await store.getDevice(OPENED)]
        .filter(one => one?.fileId === fileId).map(one => one.text);
    }
    const total = one => one.changed + one.onlyHere + one.onlyThere + (one.same ? 0 : 1);
    // The nearest of them.
    const [diff = { changed: 0, onlyHere: liveCount(loaded.data), onlyThere: 0, same: false }] = savedData(
      texts.filter(text => text !== null),
    ).map(saved => differences(loaded.data, saved)).sort((a, b) => total(a) - total(b));
    const dirty = !diff.same || Boolean(target?.pending);
    const unsaved = diff.changed + diff.onlyHere + diff.onlyThere;
    const found = await store.getDevice(DIRTY_SINCE);
    // Another register's clock is not this one's.
    const stored = found?.fileId === fileId ? found.at : null;
    const remembered = dirtySince?.fileId === fileId ? dirtySince.at : null;
    // Kept in memory too, so that the button still repaints when storage takes no more.
    const since = dirty ? stored ?? remembered ?? now().toISOString() : null;
    dirtySince = since && { fileId, at: since };
    if (since !== stored) {
      try {
        await store.setDevice(DIRTY_SINCE, dirtySince ?? undefined);
      } catch {
        // Only the outline's clock is lost on reload.
      }
    }
    return {
      state: 'ready',
      pickers,
      writing: writing > 0,
      colour: writing ? 'green' : dirty ? 'yellow' : 'blue',
      unsaved,
      differences: { changed: diff.changed, onlyHere: diff.onlyHere, onlyThere: diff.onlyThere },
      outline: dirty && (unsaved >= 20 || now() - new Date(since) >= MINUTES_15),
      target: target && { id: target.id, name: target.name },
      download: own && { id: own.id, name: own.name, at: own.at, confirmed: own.confirmed },
    };
  }

  // Call once on load: reads the target, and adds re-imports that were never written.
  const start = () => guarded(() => locked(async () => {
    const { loaded } = await state();
    if (loaded.state !== 'ready') return { ok: true, reimported: [], endedUndo: false, notices: null };
    const pending = await addPending();
    if (!pending.ok) return pending;
    if (!pending.reimported.length) return { ...pending, notices: null };
    const after = (await store.load()).data;
    changed();
    return { ...pending, dataChanged: true, notices: newProblems(loaded.data, after) };
  }));

  const leaving = openLeaving({
    store, env, locked, busy, guarded, enqueue, status, preview, behind, knownFile, markKnown, unread, forget, left,
    reset(target) {
      held = target;
      dirtySince = null;
      parsed = new Map();
    },
  });

  return {
    leaving,
    start,
    // After another tab wrote.
    refresh: () => guarded(async () => {
      await state();
      repaint();
      return { ok: true };
    }),
    status,
    onChange(run) {
      listeners.add(run);
      return () => listeners.delete(run);
    },
    open,
    openText,
    useAsTarget,
    quickSave,
    saveAs,
    saveCopy,
    confirmDownload,
  };
}
