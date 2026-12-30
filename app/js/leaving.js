// Leaving the register on this device: Start a new register, Open another register, Remove data from this device.
// Nothing here merges. No DOM. `openSaving` supplies the lock, the queue and the file checks.
//
// The data is swapped or removed in one step of the store. What this device remembers about saving is written after
// it, in other steps, so it is written in an order that leaves no target rather than a wrong one. The kit keeps the
// replaced data as its one-step undo, and cannot delete old last-synced texts; only Remove clears those.

import { serialize } from '../kit/envelopes.js';
import { liveIds } from '../kit/merge.js';
import { hasPickers, pickOpen, readText } from './files.js';
import { newProblems } from './review.js';
import { createRegister, manifest, missingReferences, reimports } from './schema.js';
import { DIRTY_SINCE, DOWNLOAD, OPENED, SAVED_DOWNLOAD, setLastSynced, writeFiles } from './target.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const cancelled = () => refused('cancelled', '');
const stale = () => refused('stale',
  'The data on this device changed since you were asked, so nothing was changed. Choose the action again.');
const noFiles = () => ({ current: null, known: [] });
const must = result => {
  if (!result.ok) throw new Error(result.message);
};

export function openLeaving({
  store, env, locked, busy, guarded, enqueue, status, preview, behind, knownFile, markKnown, unread,
  // The target and the clock held in memory are replaced by `target`.
  reset,
  // Clears what the browser keeps beside the store, and says whether it all went.
  forget,
  // Tells the other tabs.
  left,
}) {
  // The register is another one from here on, whatever else fails.
  async function swapped(incoming, text, into) {
    let cleared = false;
    try {
      reset(null);
      cleared = forget();
      for (const key of [DOWNLOAD, SAVED_DOWNLOAD, OPENED, DIRTY_SINCE]) must(await store.setDevice(key, undefined));
      must(await writeFiles(store, noFiles()));
      let target = null;
      if (into?.handle) {
        target = { id: crypto.randomUUID(), fileId: incoming.fileId, name: into.name, handle: into.handle };
        must(await setLastSynced(store, target.id, text));
        must(await writeFiles(store, { current: target.id, known: [target] }));
        reset(target);
      } else if (into) {
        must(await store.setDevice(OPENED, { fileId: incoming.fileId, text }));
      }
      return { ok: true, stage: 'left', left: true, cleared, target: target && { name: target.name } };
    } catch (error) {
      return refused('failed', 'The register was replaced, but where to save it could not be remembered, so there is '
        + `no file to save to. Use Save as. (${error?.message ?? error})`, { left: true, cleared });
    } finally {
      left();
    }
  }

  // Puts `text` in place of the data, if that is still `mark`. Call under the lock.
  async function swap(mark, text, into) {
    if (typeof mark !== 'string') {
      return refused('cannot-swap', 'The stored data cannot be replaced. Remove data from this device first.');
    }
    if ((await store.exportText()).text !== mark) return stale();
    const review = await store.previewReplace(text);
    if (!review.ok) return review;
    // A target of data that cannot be read says nothing about what replaces it, which may have the same fileId. It is
    // let go first, so that there is none even if what comes after the swap fails.
    if (review.unreadable) {
      const detached = await writeFiles(store, noFiles());
      if (!detached.ok) return detached;
    }
    const done = await enqueue(() => store.replace(review, { backup: mark }));
    if (!done.ok) return done.code === 'changed' || done.code === 'backup-required' ? stale() : done;
    return swapped(review.incoming, text, into);
  }

  // What the user is asked about before a file takes the place of the data. Call under the lock.
  async function look(mark, name, text, handle) {
    if ((await store.exportText()).text !== mark) return stale();
    const known = await knownFile(handle);
    if (text === '') return markKnown(known, refused('empty-file', `"${name}" is empty, so nothing was changed.`));
    const review = await store.previewReplace(text);
    if (!review.ok) {
      return markKnown(known, { ...review, message: `"${name}" was not opened, so nothing was changed. ${review.message}` });
    }
    const { incoming } = review;
    if (review.current?.fileId === incoming.fileId) {
      if (known) {
        const found = await preview(text, known);
        if (!found.ok || behind(found)) await markKnown(known, found);
      }
      return refused('same-register', `"${name}" holds the register already on this device, not another one. `
        + 'To bring in what it holds, use Open a file.');
    }
    // A file saved to before that now holds another register does not hold this one, whatever is chosen next.
    if (known) {
      const marked = await markKnown(known, { ok: true });
      if (!marked.ok) return marked;
    }
    const live = liveIds(incoming, manifest);
    const copy = Boolean(review.copy);
    const another = {
      name,
      accounts: incoming.accounts.filter(a => live.get('accounts').has(a.id)).map(a => a.name),
      entries: live.get('entries').size,
      isCopy: copy,
      becomesTarget: Boolean(handle) && !copy,
      incoming,
      // What is known now of where the data is, after any mark above.
      now: await status(),
      warnings: review.warnings.filter(w => w.copy === 'incoming'),
      checks: {
        ...newProblems(createRegister(), incoming),
        missingReferences: missingReferences(incoming),
        reimports: reimports(incoming),
      },
      confirm: () => confirm(mark, name, text, handle, copy),
      cancel: cancelled,
    };
    return { ok: true, stage: 'another', another };
  }

  // The file can change while the question waits, so it is read again. That is not yet a write: a second question
  // asked from here must not take it for one.
  const confirm = (mark, name, text, handle, copy) => guarded(() => locked(async () => {
    if (handle) {
      let current;
      try {
        current = await readText(handle);
      } catch {
        return unread(handle, `"${name}" could not be read again, so nothing was changed.`);
      }
      if (current !== text) {
        const again = await look(mark, name, current, handle);
        return again.ok ? { ...again, changed: true } : again;
      }
    }
    // Without a file handle there is nowhere to save to: the text is only kept, to tell what is not unsaved.
    return busy(() => swap(mark, text, handle ? (copy ? null : { name, handle }) : {}));
  }));

  const lookAt = (mark, handle) => locked(async () => {
    let text;
    try {
      text = await readText(handle);
    } catch {
      return unread(handle, `"${handle.name}" could not be read, so nothing was changed.`);
    }
    return look(mark, handle.name, text, handle);
  });

  function plan(mark, now) {
    return {
      ok: true,
      state: now.state,
      // The stored text as it was when the user was asked: what a removal or swap must still find.
      mark,
      canSwap: typeof mark === 'string',
      pickers: now.pickers,
      colour: now.colour,
      unsaved: now.unsaved,
      target: now.target,
      startNew: () => guarded(() => locked(() => busy(() => swap(mark, serialize(createRegister()), null)))),
      // The picker is asked first, while the click still counts.
      chooseAnother() {
        if (!hasPickers(env)) return Promise.resolve(refused('no-pickers', 'Choose the file with the file box instead.'));
        const choosing = pickOpen(env);
        return guarded(async () => {
          const handle = await choosing;
          return handle ? lookAt(mark, handle) : cancelled();
        });
      },
      // A file already in hand: from a file box, or one that Open has just refused.
      anotherFrom: ({ name, text, handle }) => guarded(() => (handle
        ? lookAt(mark, handle) : locked(() => look(mark, name, text, null)))),
      remove: () => guarded(() => locked(() => busy(async () => {
        const done = await enqueue(() => store.deleteDatabase({ backup: mark }));
        if (!done.ok) return done.code === 'backup-required' ? stale() : done;
        reset(null);
        const cleared = forget();
        left();
        return { ok: true, stage: 'left', action: 'remove', left: true, cleared };
      }))),
    };
  }

  // The one step before any of the three: what is stored now, and whether a file holds it.
  return () => guarded(() => locked(async () => {
    const found = await store.exportText();
    return found.ok ? plan(found.text, await status()) : found;
  }));
}
