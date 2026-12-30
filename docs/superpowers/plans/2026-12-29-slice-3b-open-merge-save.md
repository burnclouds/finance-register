# Plan — 3B: Open, merge, save and undo (device files)

**Status:** Revised 2026-12-29 after Opus plan review; owner choices decided (end). Drive is 3D.

**Progress (2026-12-29):** built, including the rest of 3B (see the [finishing plan](2026-12-29-slice-3-finish.md)); unreviewed.

**Read with:** design spec; `gonkulator-kit/docs/sync-and-merge.md`, `file-menu-pattern.md`, `manifest-contract.md`; handoffs for 1B (call table) and 3A2; Flightlog `js/files.js`, `where.js`, `undo.js`, `filemenu.js`.

## Screens
- Header: File and **Quick Save**, with a line naming the target file, or saying a copy is downloaded.
- Button blue when the data equals the baseline, yellow when it differs (not judged by the count of lines), green while writing. Chip "N unsaved changes" (3B-2; as built, the count is on the yellow button). No "saved" card. Outline after 20 changes or 15 minutes.
- File menu: Open a file · Save as · Save a copy · Undo (named for what it undoes) · Restore from a backup · Start a new register · Open another register · Replace all data · Remove data from this device.
- First run offers "Open a file" beside "New register", and says that a second register started there can only be joined by Replace.
- Remove the old "a copy cannot be loaded back" wording.

## What is remembered
- A target: generated ID, file handle and name (match reopened files with `isSameEntry`). Handles never go into a key.
- Per target, **last synced text**: the text read and merged, or written and read back.
- Apart from it, **last download**: name, time and text. A download is never a merge baseline.
- An opened file that is not a known target gets the one-line amount summary, not another file's baseline.

## Locking and tabs
- One Web Lock, named by app and folder, around each read-merge-write and around Undo, Restore, Replace and Remove. Not held while a review waits for the user.
- Merge, undo, replace and restore use the same queue as entry writes; preview again on `changed`. Target and baseline changes are broadcast; other tabs handle `empty` and `readonly`.
- In a click handler, ask file permission first, before queue, reads or merge.

## Quick Save (with a file handle)
1. Read the target. Always preview a merge of its text; equal text never permits a write by itself.
2. No question only if `added`, `changed`, `removed`, `restored`, `conflicts` are all empty and the text equals the baseline. Otherwise review. (`nothingToChange` is not the test.) Cancel records nothing.
3. Preview (with the old baseline for dropped amounts), `applyMerge`, store the text read as the baseline, add `reimports`, rerun the checks, `exportText`.
4. Re-read the target just before `close()`; if it is not the text merged, abort and review again. Write, close, read back, compare, then record that exact text.
- A target that cannot be read, is another register or a newer version is never written. An empty file is writable only if Save as just made it.
- The button turns yellow, even after Cancel, once the target is seen not to hold the data (unreadable, empty, malformed, another register, or behind the last synced text). Only a verified write clears it; a file that merely holds more stays blue.
- A late save never switches the target back. A sync program can still write in the last instant; the manual says so.
- After an undone merge, say the next Quick Save will offer the same changes. Records in the file but not here are listed as that, not as deleted.

## Save as, Save a copy, downloads
- **Save as:** suggest a unique dated name and say before the picker "To use an existing file, choose Open" (the browser empties a picked file before the app can look). Say other devices still use the old file.
- **Save a copy:** copy marker; changes nothing; never a Quick Save target.
- **No pickers** (detect the feature): Open uses a file input; saving downloads a dated name. Say "open the newest file first".

## Open and review
- Lists added, changed, removed, restored, skipped, conflicts (repeat until none) and warnings. Cancel changes nothing.
- Checks, one test each: `doubleCounted`, `duplicateBankIds`, `lostConversions`, `closedWithBalance`, `droppedAmounts`, `reimports` and its dropped values, bank IDs on records deleted after an import, re-adds not made. Missing references come from the kit warning. Show only problems new against the current data.
- `reimports` also runs on load, recomputed inside `store.change`; they end the one-step undo and the review says so.
- Adopt works on an empty store; undoing it returns to first run. A different register is refused, naming both.

## Tasks (Sonnet builds; a fresh Sonnet reviews each)
**3B-1** kit, then Open, Quick Save, Save as, Save a copy, button colour and count.
- Kit: copy marker stripped by `parse` and returned beside the data, never stored or merged; `base` and `incoming` copies on reviews; whether an undo exists and what it covers; device-only get/set; a handle test seam (`memoryBackend` cannot clone fake handles); tested database delete. Re-copy into the app and update `KIT_VERSION`, hash and `schema.js`.

**3B-2** unsaved list and Undo.
- Compare data with the baseline (or last download). Undo times the change just after the one it reverses (pass `new Date(0)`), so a later edit elsewhere still wins.
- Refuse inside `store.change` if the record or baseline moved, or if it adds a double count, duplicate bank ID or missing reference.
- No Undo for an account or category in use. Conversion pairs undo together. Closing and its transfer are listed apart; the transfer has no Undo while the close is unsaved. No target: no Undo.

**3B-3** Restore, Replace, Remove.
- **Moved ahead of 3B-2 (owner, 2026-12-29):** Start a new register, Open another register and Remove data, built to `gonkulator-kit/docs/file-menu-pattern.md`, "Leaving a dataset". A `different-file` refusal from Open offers Open another. First run keeps "Open a file" and "New register".
- Restore: show `bringAlong`; run `doubleCounted`, `duplicateBankIds`, `closedWithBalance`.
- Replace: show losses, download current data, ask; then clear the target so the next save is Save as; warn that other copies can bring records back. Reachable from the unreadable-data screen; backup is the raw text.
- Remove: offer a copy, confirm, `deleteDatabase({ backup })` with the stored text (refused if it changed), clear this app's `localStorage` keys, reload other tabs under the same lock. Never put file text in `setCalculatorState`.

## Tests must show
No path writes over a file that changed, is another register or cannot be read; a failure after each Quick Save step leaves nothing lost and the button yellow; two tabs; cancel; undo then merge with another device's later edit.

## Not in 3B
Drive, service worker (3C), import, recurring, reconciliation screen.

## Owner decisions (2026-12-29)
1. A download does not count as saved: stays yellow until "Got it" in the header line.
2. Opening a file sets the Quick Save target only if none is set; otherwise it offers to switch.
3. Save as: a warning before the picker; no folder access.
