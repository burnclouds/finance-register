// Restore from a backup and Replace all data. Neither merges a whole file, and neither touches a file or makes one
// the Quick Save target. No DOM. `openSaving` supplies the lock, the queue, the file checks and the review.

import { parse, serializeCopy } from '../kit/envelopes.js';
import { liveIds, selfLive } from '../kit/merge.js';
import { canonical, groupsOf } from '../kit/records.js';
import { datedName, hasPickers, pickOpen, readText } from './files.js';
import { newProblems, withReimports } from './review.js';
import {
  createRegister, deletedBankIds, manifest, missingReferences, notReAdded, reimports,
} from './schema.js';
import { DIRTY_SINCE, DOWNLOAD, filesValue, OPENED, readFiles, SAVED_DOWNLOAD } from './target.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const cancelled = () => refused('cancelled', '');
const stale = () => refused('stale', 'The data on this device changed since you were asked, so nothing was replaced. '
  + 'Choose Replace all data again and download a new copy.');

const specFor = collection => manifest.collections[collection] ?? manifest.singletons[collection];

// What a record holds, leaving out when it changed: two copies alike in this have nothing to restore or lose.
function contents(collection, record) {
  const times = new Set(['createdAt', 'updatedAt', 'deletedAt', 'notTaken', ...groupsOf(specFor(collection)).map(g => g.time)]);
  return canonical(Object.fromEntries(Object.entries(record).filter(([key]) => !times.has(key))));
}

// The differences of `compareBackup` as the rows of the Restore window, and how many differ only in change times.
export function restoreRows(differences) {
  const rows = [];
  let quiet = 0;
  for (const { collection, id, current, backup, currentLive, backupLive } of differences) {
    const spec = specFor(collection);
    const single = id === null;
    const mine = current !== undefined && (single || selfLive(current, spec));
    const theirs = single || selfLive(backup, spec);
    let kind = '';
    if (!current) kind = backupLive ? 'missing' : '';
    else if (!backupLive) kind = currentLive ? 'gone' : '';
    else if (!currentLive || (!mine && theirs)) kind = 'deleted';
    else if (contents(collection, current) !== contents(collection, backup)) kind = 'changed';
    if (kind) {
      rows.push({
        key: JSON.stringify([collection, id]), collection, id,
        kind: (kind === 'deleted' && current.convertedTo) || (kind === 'gone' && backup.convertedTo) ? 'paired' : kind,
        selectable: kind !== 'gone', current, backup,
      });
    } else quiet += 1;
  }
  return { rows, quiet };
}

// What a replace would do to the data: `review` is the store's.
export function replaceLists(review) {
  const lists = { lost: [], forgotten: [], deleted: [], returning: [], changed: [], added: [], addedDeleted: [], quiet: 0 };
  const { base, incoming } = review;
  if (!base) return { ...lists, unknown: [] };
  const [here, there] = [base, incoming].map(data => liveIds(data, manifest));
  const live = (map, collection, id) => id === null || map.get(collection).has(id);
  for (const one of review.currentOnly) {
    (live(here, one.collection, one.id) ? lists.lost : lists.forgotten).push(one);
  }
  for (const one of review.differing) {
    const [mine, theirs] = [live(here, one.collection, one.id), live(there, one.collection, one.id)];
    if (mine && !theirs) lists.deleted.push(one);
    else if (!mine && theirs) lists.returning.push(one);
    else if (mine && contents(one.collection, one.current) !== contents(one.collection, one.incoming)) lists.changed.push(one);
    else lists.quiet += 1;
  }
  for (const one of review.incomingOnly) {
    (live(there, one.collection, one.id) ? lists.added : lists.addedDeleted).push(one);
  }
  return { ...lists, unknown: review.unknown };
}

export function openRestoring({
  store, env, now, locked, busy, guarded, enqueue, named, preview, behind, knownFile, markKnown, unread, wrap,
  reAdding, download, heldSaves,
  // The target and the clock held in memory are dropped, and other tabs told.
  reset, changed,
}) {
  // ---------------------------------------------------------------- Restore

  // A known file picked here has been read, so what it is seen to hold is recorded.
  async function note(name, text, handle) {
    const known = await knownFile(handle);
    if (!known) return;
    const found = await preview(text, known);
    if (!found.ok || behind(found)) await markKnown(known, found);
  }

  async function refusal(result, name, text, handle, done) {
    if (result.code === 'different-file') {
      const other = await named(result, text, name);
      return {
        ...other, message: `"${name}" is a different register from the one on this device, so ${done}.`,
        offerAnother: { name, text, handle },
      };
    }
    return { ...result, message: `"${name}" was not used, so ${done}. ${result.message}` };
  }

  // What the user ticks from.
  async function lookBackup(name, text, handle) {
    await note(name, text, handle);
    const compared = await store.compareBackup(text);
    if (!compared.ok) return refusal(compared, name, text, handle, 'nothing was restored');
    // For names, and to say what is not covered.
    const whole = await store.previewReplace(text);
    if (!whole.ok) return refusal(whole, name, text, handle, 'nothing was restored');
    const backup = whole.incoming;
    const data = whole.base;
    const there = liveIds(backup, manifest);
    const onlyHere = [...liveIds(data, manifest)].reduce((sum, [collection, ids]) => sum
      + [...ids].filter(id => !there.get(collection).has(id) && !backup[collection].some(r => r.id === id)).length, 0);
    const { rows, quiet } = restoreRows(compared.differences);
    const restore = {
      name, rows, quiet, onlyHere, data, backup, isCopy: Boolean(whole.copy),
      otherData: whole.unknown.map(one => one.key),
      preview: keys => guarded(() => locked(async () => {
        const picked = new Set(keys);
        const selections = rows.filter(r => r.selectable && picked.has(r.key)).map(({ collection, id }) => ({ collection, id }));
        if (!selections.length || selections.length !== picked.size) {
          return refused('nothing-picked', 'Tick at least one record that can be restored.');
        }
        return reviewRestore(name, text, backup, selections);
      })),
    };
    return { ok: true, stage: 'restore', restore };
  }

  // Call under the lock.
  async function reviewRestore(name, text, backup, selections, more) {
    const kit = await store.previewRestore(text, selections);
    if (!kit.ok) return refusal(kit, name, text, undefined, 'nothing was restored');
    const source = {
      kind: 'restore',
      name,
      backup,
      // With what the ticked records use.
      include: () => guarded(() => locked(() => reviewRestore(name, text, backup, [...selections, ...kit.bringAlong]))),
    };
    source.confirm = reviewed => guarded(() => locked(() => busy(async () => {
      const again = reAdding();
      const applied = await enqueue(() => store.applyMerge(reviewed, { edit: again.edit, label: { from: 'restore' } }));
      if (!applied.ok) {
        return applied.code === 'changed' ? reviewRestore(name, text, backup, selections, { changed: true }) : applied;
      }
      const after = (await store.load()).data;
      return {
        ok: true, stage: 'done', dataChanged: applied.written, restoredFrom: name, written: applied.written,
        reimported: again.list, notices: newProblems(reviewed.base, after),
      };
    })));
    return { ok: true, stage: 'review', review: wrap(kit, null, source), ...more };
  }

  // ---------------------------------------------------------------- Replace all data

  // Call under the lock.
  async function lookReplacement(name, text, handle) {
    const found = await store.exportText();
    if (!found.ok) return found;
    const mark = found.text;
    if (typeof mark !== 'string') {
      return refused('cannot-swap', 'The stored data cannot be replaced. Remove data from this device first.');
    }
    await note(name, text, handle);
    const review = await store.previewReplace(text);
    if (!review.ok) return refusal(review, name, text, handle, 'nothing was replaced');
    if (review.current && review.current.fileId !== review.incoming.fileId) {
      return refusal(refused('different-file', ''), name, text, handle, 'nothing was replaced');
    }
    // Every known file is forgotten by this, and with it what Drive still holds.
    const saves = heldSaves(await readFiles(store));
    const lists = replaceLists(review);
    const same = review.base && !review.currentOnly.length && !review.differing.length && !review.incomingOnly.length
      && !review.unknown.length;
    if (same) return refused('same-data', `"${name}" holds the same data as this device, so there is nothing to replace.`);
    const { incoming } = review;
    // Judged as it will be once what the bank sent after a deletion is added again.
    const list = reimports(incoming);
    const final = withReimports(incoming, list);
    const replace = {
      name,
      waiting: saves.waiting,
      unchecked: saves.unchecked,
      unreadable: review.unreadable,
      base: review.base,
      incoming,
      final,
      ...lists,
      warnings: review.warnings.filter(w => w.copy === 'incoming'),
      checks: {
        ...newProblems(createRegister(), final),
        missingReferences: missingReferences(final),
        reimports: list,
        deletedBankIds: deletedBankIds(final),
        notReAdded: notReAdded(final),
      },
      // The data exactly as `confirm` will find it, or nothing is replaced. Called in the click itself.
      backup() {
        if (review.unreadable) {
          const file = 'finance-register-unreadable.json';
          download(mark, file);
          return { name: file };
        }
        const file = datedName(now(), 'before-replace-');
        download(serializeCopy(parse(mark, manifest).data, { at: now() }), file);
        return { name: file };
      },
      confirm: () => guarded(() => locked(async () => {
        if (handle) {
          let current;
          try {
            current = await readText(handle);
          } catch {
            return unread(handle, `"${name}" could not be read again, so nothing was replaced.`);
          }
          if (current !== text) {
            const again = await lookReplacement(name, current, handle);
            return again.ok ? { ...again, changed: true } : again;
          }
        }
        return busy(async () => {
          const files = await readFiles(store);
          if (heldSaves(files).held !== saves.held) return stale();
          const { goes } = files;
          const again = reAdding();
          const done = await enqueue(() => store.replace(review, {
            backup: mark,
            edit: again.edit,
            label: { from: 'replace' },
            // No target and no download record: the next save is Save as, and nothing old counts as saved.
            device: {
              ...filesValue({ current: null, known: [], ...(goes === 'drive' && { goes }) }),
              [DOWNLOAD]: undefined, [SAVED_DOWNLOAD]: undefined, [OPENED]: undefined, [DIRTY_SINCE]: undefined,
            },
          }));
          if (!done.ok) return done.code === 'changed' || done.code === 'backup-required' ? stale() : done;
          reset();
          changed();
          return {
            ok: true, stage: 'done', dataChanged: true, replacedWith: name, reimported: again.list,
            notices: again.list.length ? newProblems(incoming, (await store.load()).data) : null,
          };
        });
      })),
    };
    return { ok: true, stage: 'replace', replace };
  }

  // ---------------------------------------------------------------- choosing the file

  // The picker is asked first, while the click still counts.
  function choose(look, done) {
    if (!hasPickers(env)) return Promise.resolve(refused('no-pickers', 'Choose the file with the file box instead.'));
    const choosing = pickOpen(env);
    return guarded(async () => {
      const handle = await choosing;
      if (!handle) return cancelled();
      return locked(async () => {
        let text;
        try {
          text = await readText(handle);
        } catch {
          return unread(handle, `"${handle.name}" could not be read, so ${done}.`);
        }
        return look(handle.name, text, handle);
      });
    });
  }
  const from = look => ({ name, text }) => guarded(() => locked(() => look(name, text, null)));

  return {
    chooseBackup: () => choose(lookBackup, 'nothing was restored'),
    backupFrom: from(lookBackup),
    chooseReplacement: () => choose(lookReplacement, 'nothing was replaced'),
    replacementFrom: from(lookReplacement),
  };
}
