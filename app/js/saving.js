// Open, Quick Save, Save as, Save a copy (on this device or Google Drive), and what the save button shows. No DOM.
//
// Locks: public functions take the app's lock; nothing below them does, because it cannot be taken twice. Store writes
// also go through `enqueue`, the screens' queue for entry writes, always taken inside the lock.

import { parse, serialize, serializeCopy } from '../kit/envelopes.js';
import { liveIds, unresolved } from '../kit/merge.js';
import { sameJson } from '../kit/records.js';
import { driveHandle } from './drivefile.js';
import { askPermission, datedName, hasPickers, pickOpen, pickSave, readText, writeChecked } from './files.js';
import { openLeaving } from './leaving.js';
import { openRestoring } from './restoring.js';
import { addReimports, newProblems, reviewChecks } from './review.js';
import { APP_ID, manifest, reimports } from './schema.js';
import {
  amendFile, currentTarget, destination, destinationOf, DIRTY_SINCE, DOWNLOAD, entryFor, filesValue, findKnown, goTo,
  lastSynced, makeCurrent, OPENED, readFiles, SAVED_DOWNLOAD, setLastSynced, upsert, writeFiles,
} from './target.js';
import { changeLines, undoLine } from './unsaved.js';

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

const NO_DRIVE = { state: () => 'off', client: () => null, load: async () => {} };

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

// `note` is the label kept with the undo: {from, name?, clears?}.
const undoLabel = (kind, note) => {
  if (kind === 'change') return 'Undo the last change';
  if (note?.from === 'open') return `Undo opening ${note.name}`;
  if (note?.from === 'drive-version') return `Undo merging ${note.name}`;
  if (note?.from === 'quick-save') return 'Undo the Quick Save merge';
  return {
    adopt: 'Undo opening a file', restore: 'Undo the restore', replace: 'Undo replacing all data',
  }[kind] ?? 'Undo the last merge';
};

// What Drive may still hold of saves that were written over, among the files of the register `fileId`, or among all:
// {waiting: [{name, date}], unchecked}. `held` covers all of them, to tell whether that changed since a question.
function heldSaves(files, fileId) {
  const drive = files.known.filter(one => one.drive);
  const mine = drive.filter(one => fileId === undefined || one.fileId === fileId);
  return {
    waiting: mine.flatMap(one => (one.lost ?? []).map(lost => ({ name: one.name, date: lost.date }))),
    unchecked: mine.some(one => one.after),
    held: JSON.stringify(drive.map(one => [one.id, one.after ?? null, (one.lost ?? []).map(l => l.revision)])),
  };
}

const liveCount = data => [...liveIds(data, manifest).values()].reduce((sum, ids) => sum + ids.size, 0);

export function openSaving({
  store, env = globalThis, folder, download, locks = env.navigator?.locks ?? localLocks,
  now = () => new Date(), enqueue = work => work(), notify = () => {},
  // For leaving a register: clears what the browser keeps beside the store (false if it could not), and tells the
  // other tabs that this one is gone.
  forget = () => true, left = () => {},
  // Whether Google Drive is set up, and its client (drive.js).
  drive = NO_DRIVE,
}) {
  const lockName = `gonkulator:${APP_ID}:${folder}`;
  const locked = work => locks.request(lockName, work);
  // What the click handlers need before any await: the current target.
  let held = null;
  let heldGoes = 'device';
  let writing = 0;
  // A Drive file being made: the same ID again, so that trying again cannot make a second file.
  let making = null;
  // The same for a copy, with the text it was given.
  let copying = null;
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
    heldGoes = destinationOf(files, fileId);
    return { loaded, files, fileId, target: held };
  }

  // The handle of a known file. A Drive one is made afresh: only its ID is kept.
  const handleOf = entry => (entry.drive ? driveHandle(drive.client(), entry.drive, entry.name) : entry.handle);

  // Asks for what a write or a later read needs, which must be done in the click itself: sign-in, or permission.
  // Null when granted, or the refusal.
  function permit(handle) {
    if (handle?.connect) {
      // The settings may be readable now.
      if (!drive.client()) Promise.resolve(drive.load()).catch(() => {});
      return handle.connect().then(() => null, error => refused('drive', `${error.message} Nothing was saved.`));
    }
    return askPermission(handle)
      .then(ok => (ok ? null : refused('no-permission', 'Writing to the file was not allowed, so nothing was saved.')));
  }

  // What Drive says when a file cannot be read, ahead of what that means.
  const why = error => (error?.name === 'DriveError' ? `${error.message} ` : '');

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
    if (!parsed.ok) return parsed;
    // Data stored by an earlier version is kept as it was until written over. Its text is never written out: a file
    // of this version would go back to the older one.
    const text = parsed.upgradedFrom === null ? found.text : serialize(parsed.data);
    return { ok: true, text, data: parsed.data };
  }

  // The `edit` of a merge or replacement: adds what `reimports` gives to the data about to be written, in the same
  // step, and keeps the list.
  function reAdding() {
    const out = { list: [] };
    out.edit = data => {
      out.list = reimports(data);
      return addReimports(data);
    };
    return out;
  }

  // For what was left unwritten, at start-up. Says whether that ended the one-step undo.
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

  // ---------------------------------------------------------------- the one-step undo

  // {kind, at, label, clears} of what can be undone now, or null. `clears`: undoing it leaves no register here.
  async function undoable() {
    const info = await store.undoInfo();
    if (!info.ok) return null;
    return {
      kind: info.kind, at: info.id, label: undoLabel(info.kind, info.label), clears: Boolean(info.label?.clears),
    };
  }

  // Everything held of the register in memory, when it has gone.
  function forgotten(target) {
    held = target;
    if (target) heldGoes = target.drive ? 'drive' : 'device';
    making = null;
    copying = null;
    dirtySince = null;
    parsed = new Map();
  }

  // `at` is that of the undo the user was asked about.
  const undoLast = at => guarded(() => locked(async () => {
    const info = await store.undoInfo();
    if (info.code === 'saved') return info;
    if (!info.ok || info.id !== at) {
      return refused('moved', 'The data changed since you were asked, so nothing was undone.');
    }
    const result = await enqueue(() => store.undo(at));
    if (!result.ok) return result;
    // Back to no register at all: what is half typed goes too, and other tabs are told, as for Remove.
    if ((await store.exportText()).code === 'empty') {
      let cleared = false;
      try {
        forgotten(null);
        heldGoes = 'device';
        cleared = forget();
      } finally {
        left();
      }
      return { ok: true, stage: 'left', action: 'undo', left: true, cleared, kind: info.kind };
    }
    changed();
    const { target } = await state();
    return {
      ok: true, dataChanged: true, kind: info.kind, pickers: hasPickers(env) || heldGoes === 'drive',
      // A version written over still waits, so the next Quick Save offers it rather than what a file holds.
      version: heldSaves(await readFiles(store), target?.fileId ?? (await store.load()).data?.fileId).waiting.length > 0,
    };
  }));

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
      // A weakened mark is said from `checks.weakenedMarks`, which leaves out an Unreconcile.
      warnings: kit.report.warnings.filter(w => w.type !== 'markWeakened'),
      conflicts: open,
      errors: kit.errors,
      nothingToChange: kit.nothingToChange,
      checks,
      canConfirm: !open.length && !kit.errors.length,
      data: kit.result,
      base: kit.base,
      incoming: kit.incoming,
      // A restore only: the backup, what it uses that was not ticked, and the way to tick that too.
      ...(source.kind === 'restore' && { backup: source.backup, bringAlong: kit.bringAlong, include: source.include }),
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
      source.confirm = kit => {
        // The sign-in may have run out while the review waited.
        const signed = handle?.driveId ? permit(handle) : null;
        return guarded(async () => (signed && await signed) || apply(kit));
      };
      const apply = kit => locked(() => busy(async () => {
        // The file can change while the review waits, so what was read for it is not taken on trust.
        if (handle) {
          let current;
          try {
            current = await readText(handle);
          } catch (error) {
            return unread(handle, `${why(error)}The file could not be read again, so nothing was merged.`);
          }
          if (current === '') {
            return markKnown(await knownFile(handle), refused('empty-file', 'The file is empty now, so nothing was merged.'));
          }
          if (current !== text) {
            const again = await look(current);
            return again.ok ? asked(again.kit, again.last, sourceFor(current), { changed: true }) : again;
          }
        }
        // What this device remembers of the file is written in the same step as the data.
        const fileId = kit.result.fileId;
        const device = {};
        const lastSaved = [];
        let entry = null;
        let offerSwitch = null;
        let files = await readFiles(store);
        // From a file box there is no file to save to: what it holds is only kept, to tell what is not unsaved.
        if (!handle) device[OPENED] = { fileId, text };
        // A copy is never somewhere to save to.
        else if (!kit.copy) {
          const known = await findKnown(files, handle, fileId);
          entry = {
            // What is still to be checked or merged stays with a Drive file.
            ...(known?.after && { after: known.after }), ...(known?.lost && { lost: known.lost }),
            ...entryFor(known?.id ?? crypto.randomUUID(), fileId, name, handle),
          };
          files = upsert(files, entry);
          const chosen = currentTarget(files, fileId);
          const kind = handle.driveId ? 'drive' : 'device';
          // A choice of where Quick Save goes is not changed by opening a file from elsewhere.
          if (!chosen && (files.goes ?? kind) === kind) files = makeCurrent(files, entry);
          else if (chosen?.id !== entry.id) {
            offerSwitch = { id: entry.id, name, current: chosen?.name ?? (files.goes === 'drive' ? 'Google Drive' : 'this device') };
          }
          Object.assign(device, filesValue(files));
          lastSaved.push({ destination: destination(entry.id), text });
        }
        // Said before the Undo is offered: where nothing is stored, undoing this leaves no register.
        const clears = (await store.exportText()).code === 'empty';
        const again = reAdding();
        const applied = await enqueue(() => store.applyMerge(kit, {
          edit: again.edit, device, lastSaved, label: { from: 'open', name, ...(clears && { clears }) },
        }));
        if (!applied.ok) {
          if (applied.code !== 'changed') return applied;
          const next = await look(text);
          return next.ok ? asked(next.kit, next.last, source, { changed: true }) : next;
        }
        if (entry) {
          held = currentTarget(files, fileId);
          heldGoes = destinationOf(files, fileId);
        }
        const after = (await store.load()).data;
        return {
          ok: true, stage: 'done', dataChanged: applied.written, offerSwitch,
          target: held && { id: held.id, name: held.name },
          reimported: again.list, notices: newProblems(kit.base, after),
        };
      }));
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

  // ---------------------------------------------------------------- Google Drive: the list, Open, the setting

  // The sign-in is asked for before anything is awaited. `work(client)` gets the client.
  function signedIn(work) {
    const client = drive.client();
    const signed = permit(driveHandle(client));
    return guarded(async () => (await signed) || work(client));
  }

  // The files Open from Drive can offer.
  const driveList = () => signedIn(async client => ({ ok: true, stage: 'drive-list', files: await client.list() }));

  const driveOpen = ({ id, name }) => signedIn(async client => {
    const handle = driveHandle(client, id, name);
    let text;
    try {
      text = await readText(handle);
    } catch (error) {
      return locked(() => unread(handle, `${why(error)}That file could not be read.`));
    }
    return openSource(name, text, handle);
  });

  // Where Quick Save goes, 'drive' or 'device'. It saves nothing.
  const setGoes = kind => guarded(() => locked(async () => {
    const { files, fileId } = await state();
    const next = goTo(files, kind, fileId);
    const kept = await writeFiles(store, next);
    if (!kept.ok) return kept;
    held = currentTarget(next, fileId);
    heldGoes = kind;
    changed();
    return { ok: true, goes: kind, target: held && { id: held.id, name: held.name } };
  }));

  // For a file input, where there are no pickers.
  const openText = ({ name, text }) => guarded(() => openSource(name, text, null));

  const useAsTarget = id => guarded(() => locked(async () => {
    const { files, fileId } = await state();
    const entry = files.known.find(one => one.id === id && one.fileId === fileId);
    if (!entry) return refused('no-target', 'That file is not known here. Open it again.');
    const next = makeCurrent(files, entry);
    const kept = await writeFiles(store, next);
    if (!kept.ok) return kept;
    held = entry;
    heldGoes = next.goes;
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

  async function mustRead(target) {
    const { id } = target;
    let text;
    try {
      text = await readText(handleOf(target));
    } catch (error) {
      return lacking(id, refused('unreadable', `${why(error)}The file could not be read, so it was not written.`));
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
      const permitted = permit(handleOf(target));
      return guarded(async () => {
        const no = await permitted;
        if (no) return no;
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

  // Changes what is remembered of one known file.
  const amend = (id, change) => amendFile(store, id, change);
  const setPending = (id, pending) => amend(id, ({ pending: was, ...rest }) => (pending ? { ...rest, pending: true } : rest));

  // ---------------------------------------------------------------- Drive: saves that were written over

  // A write not yet checked: what stands between its base and the file now was written over, or may have been.
  async function settle(target) {
    const client = drive.client();
    if (!target.after || !client) return { ok: true, entry: target };
    let gone;
    try {
      const head = await client.head(target.drive);
      const list = await client.revisions(target.drive);
      const start = list.findIndex(r => r.id === target.after);
      const end = list.findIndex(r => r.id === head.revision);
      // A list without the current version is behind, and proves nothing: asked again at the next save.
      if (end < 0) return { ok: true, entry: target };
      gone = start < 0 ? null : list.slice(start + 1, end).map(r => ({ revision: r.id, date: r.modifiedDate }));
    } catch {
      return { ok: true, entry: target };
    }
    for (const one of gone ?? []) await client.pin(target.drive, one.revision).catch(() => {});
    const done = await amend(target.id, ({ after, ...entry }) => (gone?.length ? withLost(entry, gone) : entry));
    // Its base is no longer kept by Drive, so it never can be checked. Said before anything more is written.
    return done.ok && gone === null ? refused('unchecked', `An earlier save of "${target.name}" can no longer be checked `
      + 'for having gone over someone else’s. If that may have happened, look in Google Drive under the file’s Manage versions. '
      + 'Try again to go on.') : done;
  }

  const withLost = (entry, gone) => ({
    ...entry,
    pending: true,
    lost: [...(entry.lost ?? []), ...gone.filter(one => !entry.lost?.some(l => l.revision === one.revision))],
  });
  const dropLost = (id, revision) => amend(id, ({ lost = [], ...entry }) => {
    const rest = lost.filter(one => one.revision !== revision);
    return rest.length ? { ...entry, lost: rest } : entry;
  });

  // Whether the one-step undo would take out the merge of the version called `name`.
  async function undoes(name) {
    const info = await store.undoInfo();
    return info.ok && info.label?.from === 'drive-version' && info.label.name === name;
  }

  // The review that merges the oldest version written over, or a refusal, or null when none is left to offer. One that
  // holds nothing that is not here is dropped, unless Undo could still take it out and `written` is not set: a write of
  // the data has then been verified. With `written`, nothing else is dropped. Call under the lock.
  async function offerLost(target, { written = false } = {}) {
    for (const one of target.lost ?? []) {
      const name = `the version of "${target.name}" saved ${new Date(one.date).toLocaleString()}`;
      const unusable = async reason => {
        const dropped = await dropLost(target.id, one.revision);
        return dropped.ok ? refused('lost-version', `${name[0].toUpperCase()}${name.slice(1)} was written over, and ${reason} `
          + 'It was not merged. Look for it in Google Drive under the file’s Manage versions. '
          + 'Try again to go on.') : dropped;
      };
      let text;
      try {
        const client = drive.client();
        await client.pin(target.drive, one.revision).catch(() => {});
        text = await client.readRevision(target.drive, one.revision);
      } catch (error) {
        if (written) continue;
        if (error.kind !== 'missing') return refused('drive', `${why(error)}Nothing was saved.`);
        return unusable('Drive no longer has it.');
      }
      const found = await preview(text, null);
      if (!found.ok) {
        if (written) continue;
        return unusable(`it could not be used (${found.message})`);
      }
      const { added, changed: edited, removed, restored } = found.kit.report;
      // A conflict already answered "keep this device's" stays one, and is not asked again.
      const open = unresolved(found.kit.report).some(c => !one.kept?.includes(c.key));
      if (added.length || edited.length || removed.length || restored.length || open
        || found.kit.errors.length || reimports(found.kit.result).length) {
        return asked(found.kit, null, lostSource(target, one, name, text));
      }
      // It holds nothing that is not here.
      if (!written && await undoes(name)) continue;
      const dropped = await dropLost(target.id, one.revision);
      if (!dropped.ok) return dropped;
    }
    return null;
  }

  // The Drive files of this register, `first`'s first.
  const driveFiles = async (fileId, first) => (await readFiles(store)).known
    .filter(one => one.drive && one.fileId === fileId)
    .sort((a, b) => Number(b.id === first) - Number(a.id === first));

  // Settles and offers what Drive still holds of this register, whichever of its files it is in: a review, a refusal,
  // or null. A version that cannot be read just now stays listed, and stops only the save of its own file, `own`. With
  // `report`, it is said if there is nothing else to offer. Call under the lock.
  async function heldBack(fileId, { own = null, report = false } = {}) {
    for (const one of await driveFiles(fileId, own)) {
      const settled = await settle(one);
      if (!settled.ok) return settled;
    }
    let unread = null;
    for (const one of await driveFiles(fileId, own)) {
      const offered = await offerLost(one);
      if (offered && (offered.code !== 'drive' || one.id === own)) return offered;
      unread ??= offered;
    }
    return report ? unread : null;
  }

  // After a verified write to Drive: the versions the data now holds are no longer waiting.
  async function dropWritten(fileId) {
    for (const one of await driveFiles(fileId)) await offerLost(one, { written: true });
  }

  // The version stays listed after its merge: the merge can be undone, and nothing else may hold it. The next Quick
  // Save drops it once it holds nothing that is not here.
  function lostSource(entry, one, name, text) {
    const source = { kind: 'drive-version', name };
    source.confirm = kit => guarded(() => locked(() => busy(async () => {
      const again = reAdding();
      const applied = await enqueue(() => store.applyMerge(kit, { edit: again.edit, label: { from: 'drive-version', name } }));
      if (!applied.ok) {
        if (applied.code !== 'changed') return applied;
        const { fileId, target } = await state();
        const still = fileId === entry.fileId && (await driveFiles(fileId)).find(f => f.id === entry.id);
        return (still && await offerLost(still)) || moved(target);
      }
      // What still differs was answered "keep this device's".
      const after = await preview(text, null);
      const kept = after.ok ? unresolved(after.kit.report).map(c => c.key) : [];
      const marked = await amend(entry.id, e => ({
        ...e, lost: e.lost.map(l => (l.revision === one.revision ? { ...l, kept } : l)),
      }));
      if (!marked.ok) return { ...marked, dataChanged: applied.written };
      return {
        ok: true, stage: 'done', merged: true, dataChanged: applied.written,
        reimported: again.list, notices: newProblems(kit.base, (await store.load()).data),
      };
    })));
    return source;
  }

  // Applies a merge of `text`, read from the target, and writes the target. `attempt` counts merges that found the
  // data here changed under them.
  async function write(target, text, kit, attempt = 0) {
    // In one step with the data: what both now share, and that the file is not yet written. Read afresh: what is
    // still to be checked or merged may have changed since `target` was.
    const files = await readFiles(store);
    const entry = files.known.find(one => one.id === target.id);
    const again = reAdding();
    const applied = await enqueue(() => store.applyMerge(kit, {
      edit: again.edit,
      device: filesValue(upsert(files, { ...entry, pending: true })),
      lastSaved: [{ destination: destination(target.id), text }],
      label: { from: 'quick-save' },
    }));
    if (!applied.ok) {
      if (applied.code !== 'changed') return applied;
      const found = await previewTarget(text, target);
      if (!found.ok) return found;
      if (attempt < 3 && !needsQuestion(found, text)) return write(target, text, found.kit, attempt + 1);
      return reviewAgain(target, text);
    }
    const dataChanged = applied.written;
    const out = await exported();
    if (!out.ok) return { ...out, dataChanged };
    const handle = handleOf(target);
    let written;
    // Set if the base noted here is this write's, and not one still waiting from before.
    let noted = false;
    if (out.text === text) {
      written = await readText(handle) === text ? { ok: true }
        : refused('file-changed', 'The file changed while it was being saved.');
    } else {
      written = await writeChecked(handle, out.text, text, {
        before: async revision => {
          const done = await amend(target.id, entry => {
            noted ||= entry.after === undefined;
            return { ...entry, after: entry.after ?? revision };
          });
          if (!done.ok) throw new Error(done.message);
        },
      });
    }
    if (target.drive) {
      const settled = await amend(target.id, entry => {
        const { after, ...rest } = entry;
        // A base waiting from before is still to be checked.
        if (written.gone?.length) return withLost(noted ? rest : entry, written.gone);
        return noted && !written.maybe && !written.unchecked ? rest : entry;
      });
      if (!settled.ok) return { ...settled, dataChanged };
      if (written.gone?.length) {
        if (written.ok) {
          const recorded = await setLastSynced(store, target.id, out.text);
          if (!recorded.ok) return { ...recorded, dataChanged };
        }
        const offered = await offerLost(settled.entry);
        if (offered) return { ...offered, dataChanged };
      }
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
    if (target.drive) await dropWritten(out.data.fileId);
    return {
      ok: true, stage: 'done', dataChanged, saved: { name: target.name }, unchecked: Boolean(written.unchecked),
      reimported: again.list, notices: newProblems(kit.base, out.data),
    };
  }

  function quickSave() {
    // A Drive target needs no file pickers, and nothing is downloaded or saved elsewhere in its place.
    const goesToDrive = heldGoes === 'drive';
    if (!goesToDrive && !hasPickers(env)) return saveDownload();
    const target = held;
    if (!target) {
      return guarded(async () => unusable(await store.load())
        ?? refused('no-target', 'There is no file to save to yet. Use Save as.', { drive: goesToDrive }));
    }
    // Before the lock or any read, while the click still counts.
    const permitted = permit(handleOf(target));
    return guarded(async () => {
      const no = await permitted;
      if (no) return no;
      return locked(() => busy(async () => {
        const { loaded, fileId, target: current } = await state();
        if (unusable(loaded)) return unusable(loaded);
        if (current?.id !== target.id) return moved(current);
        let entry = current;
        if (entry.drive) {
          const back = await heldBack(fileId, { own: entry.id });
          if (back) return back;
          entry = (await readFiles(store)).known.find(one => one.id === entry.id);
        }
        const read = await mustRead(entry);
        if (!read.ok) return read;
        const found = await previewTarget(read.text, entry);
        if (!found.ok) return found;
        if (needsQuestion(found, read.text)) {
          return asked(found.kit, found.last, quickSource(entry, read.text));
        }
        return write(entry, read.text, found.kit);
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
        const kept = await writeFiles(store, makeCurrent(files, entry));
        if (!kept.ok) return kept;
        held = entry;
        heldGoes = 'device';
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

  // A new Drive file holding `text`, read back. `attempt` keeps its ID until it works, so that trying again after a
  // lost answer finds the file and makes no second one.
  async function makeFile(client, attempt, name, text) {
    attempt.name ??= name;
    attempt.id ??= await client.newId();
    let second = false;
    try {
      await client.create(attempt.id, attempt.name, text);
    } catch (error) {
      if (error.kind !== 'exists') {
        if (!['offline', 'busy'].includes(error.kind)) return refused('not-written', `${error.message} No file was made.`);
        return refused('not-verified', `${error.message} A file may or may not have been made in Drive. Try again.`);
      }
      // An earlier try made it, holding what the data was then.
      if ((await client.read(attempt.id)).text !== text) {
        Object.assign(attempt, { id: await client.newId(), name });
        await client.create(attempt.id, name, text);
        second = true;
      }
    }
    const found = await client.read(attempt.id);
    if (found.text !== text) {
      return refused('not-verified', 'The new file does not read back as written, so it is not counted as saved.');
    }
    return { ok: true, id: attempt.id, name: found.head.name, second };
  }

  // A new Drive file, which Quick Save uses from then on. Nothing already in Drive is written.
  const driveSaveAs = () => signedIn(client => locked(() => busy(async () => {
    // Before anything is made: what was written over is offered first.
    const { loaded, fileId } = await state();
    if (unusable(loaded)) return unusable(loaded);
    const back = await heldBack(fileId);
    if (back) return back;
    const out = await exported();
    if (!out.ok) return out;
    const { files, target: old } = await state();
    if (making?.fileId !== out.data.fileId) making = { fileId: out.data.fileId };
    const made = await makeFile(client, making, datedName(now()), out.text);
    if (!made.ok) return made;
    const entry = { id: crypto.randomUUID(), fileId: out.data.fileId, name: made.name, drive: made.id };
    const synced = await setLastSynced(store, entry.id, out.text);
    if (!synced.ok) return synced;
    const kept = await writeFiles(store, makeCurrent(files, entry));
    if (!kept.ok) return kept;
    making = null;
    held = entry;
    heldGoes = 'drive';
    await dropWritten(out.data.fileId);
    return {
      ok: true, stage: 'done', target: { id: entry.id, name: entry.name }, inDrive: true,
      oldName: old?.name ?? null, secondFile: made.second,
    };
  })));

  // Marked as a copy, and never a target.
  const driveSaveCopy = () => signedIn(async client => {
    const out = await exported();
    if (!out.ok) return out;
    if (copying?.fileId !== out.data.fileId) copying = { fileId: out.data.fileId };
    // The text holds the time of the copy, so it is kept: a retry of the same data must find the same text.
    if (copying.source !== out.text) {
      const at = now();
      Object.assign(copying, { source: out.text, copy: serializeCopy(out.data, { at }), dated: datedName(at, 'copy-') });
    }
    const made = await makeFile(client, copying, copying.dated, copying.copy);
    if (!made.ok) return made;
    copying = null;
    return { ok: true, stage: 'done', copied: true, name: made.name, secondFile: made.second };
  });

  // Merges what was written over, wherever Quick Save goes. Called in the click, for the sign-in.
  const mergeWaiting = () => signedIn(() => locked(() => busy(async () => {
    const { loaded, fileId } = await state();
    if (unusable(loaded)) return unusable(loaded);
    const back = await heldBack(fileId, { report: true });
    if (back) return back;
    // Still listed: Undo could take its merge out.
    const kept = heldSaves(await readFiles(store), fileId).waiting.length > 0;
    return { ok: true, stage: 'done', checked: true, kept };
  })));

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
    return [...parsed].filter(([, data]) => data);
  }

  // Where the data is known to be: the target's last synced text, or without one the confirmed download and the file
  // last opened. Of several, the nearest. {text, saved, lines, diff}, with `text` and `saved` null where there is none.
  async function baseline(data, fileId, target) {
    let texts = [];
    if (target) texts = [await lastSynced(store, target.id, fileId)];
    else if (!hasPickers(env) && heldGoes !== 'drive') {
      texts = [await store.getDevice(SAVED_DOWNLOAD), await store.getDevice(OPENED)]
        .filter(one => one?.fileId === fileId).map(one => one.text);
    }
    texts = texts.filter(text => text !== null);
    const read = savedData(texts);
    const found = read.map(([text, saved]) => ({
      text, saved, diff: differences(data, saved), lines: changeLines(data, saved),
    })).sort((a, b) => Number(b.diff.same) - Number(a.diff.same) || a.lines.length - b.lines.length);
    return found[0] ?? {
      text: null, saved: null, lines: changeLines(data, null),
      diff: { changed: 0, onlyHere: liveCount(data), onlyThere: 0, same: false },
    };
  }

  // The unsaved changes: what the count counts, and what each Undo goes back to. There is Undo only with a target.
  const changes = () => guarded(async () => {
    const { loaded, fileId, target } = await state();
    if (loaded.state !== 'ready') return unusable(loaded);
    const { text, saved, lines } = await baseline(loaded.data, fileId, target);
    return {
      ok: true, lines, data: loaded.data, saved, text, targetId: target?.id ?? null,
      pickers: hasPickers(env) || heldGoes === 'drive',
      canUndo: Boolean(target && saved),
    };
  });

  // Undoes one line of `listed`, what `changes` gave.
  const undoChange = (listed, line) => guarded(() => locked(async () => {
    const { loaded, fileId, target } = await state();
    if (unusable(loaded)) return unusable(loaded);
    if (!target) return refused('no-target', 'There is no file to compare with, so there is no Undo.');
    const { text, saved } = await baseline(loaded.data, fileId, target);
    if (target.id !== listed.targetId || text !== listed.text) {
      return refused('moved', 'What was last saved changed since this was listed, so nothing was undone.');
    }
    let result;
    const written = await enqueue(() => store.change(data => {
      result = data.fileId === fileId ? undoLine(data, saved, line)
        : refused('moved', 'The data on this device is another register now.');
      return result.ok ? result.data : null;
    }, { saved }));
    if (!written.ok) {
      return written.code === 'bad-edit'
        ? refused('bad-edit', `This cannot be undone here. ${written.message}`) : written;
    }
    if (!result.ok) return result;
    changed();
    return { ok: true, dataChanged: written.written, warnings: written.warnings ?? [] };
  }));

  let dirtySince = null;
  async function status() {
    const { loaded, files, fileId, target } = await state();
    const pickers = hasPickers(env);
    if (loaded.state !== 'ready') {
      return {
        state: loaded.state, pickers, writing: writing > 0, colour: null, unsaved: 0, outline: false, target: null,
        download: null, undo: null, destination: heldGoes, drive: drive.state(), ...heldSaves(files),
      };
    }
    const latest = await store.getDevice(DOWNLOAD);
    const own = !pickers && heldGoes === 'device' && latest?.fileId === fileId ? latest : null;
    const { diff, lines } = await baseline(loaded.data, fileId, target);
    const saves = heldSaves(files, fileId);
    const dirty = !diff.same || Boolean(target?.pending) || saves.waiting.length > 0;
    const unsaved = lines.length;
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
      fileId,
      dirtySince: since,
      pickers,
      writing: writing > 0,
      colour: writing ? 'green' : dirty ? 'yellow' : 'blue',
      unsaved,
      differences: { changed: diff.changed, onlyHere: diff.onlyHere, onlyThere: diff.onlyThere },
      outline: dirty && (unsaved >= 20 || now() - new Date(since) >= MINUTES_15),
      target: target && { id: target.id, name: target.name },
      download: own && { id: own.id, name: own.name, at: own.at, confirmed: own.confirmed },
      undo: await undoable(),
      destination: heldGoes,
      drive: drive.state(),
      ...saves,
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
    permit, heldSaves,
    forgetDrive: () => drive.client()?.forget(),
    reset: forgotten,
  });

  const restoring = openRestoring({
    store, env, now, locked, busy, guarded, enqueue, named, preview, behind, knownFile, markKnown, unread, wrap,
    reAdding, download, changed, heldSaves,
    reset: () => forgotten(null),
  });

  return {
    ...restoring,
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
    driveList,
    driveOpen,
    driveSaveAs,
    driveSaveCopy,
    mergeWaiting,
    setGoes,
    saveCopy,
    confirmDownload,
    changes,
    undoChange,
    undoLast,
  };
}
