# Plan: finish Slice 3

**Status:** Owner said go, 2026-12-29. Sonnet builds, one task at a time. No commits. Reviews are paused until the implementation is solid (owner, 2026-12-29).

**Read with:** `AGENTS.md`, [3B plan](2026-12-29-slice-3b-open-merge-save.md) (still binding where this does not change it), [Slice 3 spec](2026-12-29-slice-3-files-save-sync.md), design spec, `docs/handoff/slice-1b-2026-12-29.md` (check table), `docs/handoff/leave-register-2026-12-29.md`, `../gonkulator-kit/docs/{sync-and-merge,file-menu-pattern,manifest-contract}.md`.

## Global constraints
- Never drop data, and never silently. Where something is removed, skipped or not undoable, the screen says which and why before the user confirms.
- Money is whole cents. User text reaches the page only through `textContent` or `value`. Relative paths. No external requests except Google (Task 6 only). No npm packages.
- Never open `private/`. Invented data only. Never commit, push or copy to the static site.
- Kit (`../gonkulator-kit`): nothing finance-specific. Any change bumps `KIT_VERSION`, is re-copied to `app/kit/`, and updates `KIT_HASH` and `schema.js`.
- Tests: `node --test tests/<file>.test.js`, only the files for what you touched. Write the failing test first.
- Each task writes `docs/handoff/<task>-2026-12-29.md`. Do not edit `docs/handoff.md` or `docs/manual/` (done at the end).

## Task 1: replace in one step; leaving discards the old register
Owner accepted, 2026-12-29: data, target, baseline and device values are written in one transaction, and Start new and Open another leave nothing of the old register in the browser.

**Kit:** `store.replace(review, {backup, device, lastSaved, discard})`.
- `device`: `{key: value}` written under the device prefix (handles allowed); `undefined` deletes. `lastSaved`: `[{destination, text}]`, each checked as `setLastSaved` checks (parses, not a copy, the incoming `fileId`); exact text stored. Any refusal writes nothing.
- `discard: true`: in the same transaction, clear everything the store holds, then write. No undo record. Explicit only: never inferred from `fileId`. Without it, behaviour is as today (undo copy kept), plus the extra writes.
- Before relying on the clear, list every key the store and app write and confirm none must survive.
- All refusals that exist today stay (`changed`, `backup-required`).

**App:** `leaving.js` uses it with `discard: true`; `swapped()` shrinks to what cannot be in the transaction (browser keys, telling other tabs). The early detach for unreadable data goes. Remove the "not one transaction" comment.
- Wording: both confirmations (`savewording.js`) say the old register is permanently removed from this browser and cannot be undone; for unreadable data, that a downloaded copy of the raw text is the only copy that will be left. Offering Save first or a copy stays.
- Tests that pin leftover keys now assert nothing of the old register remains and `undoInfo` has nothing. Add: a failed write leaves old data, target and baseline intact.
- Update the design spec line "leaves the old data in the browser until Remove" and the kit docs.

## Task 2: unsaved list and one-step Undo (3B-2)
- One function gives the list, and the count on the button and chip is its length. Baseline: the one `status()` uses.
- A line is a record whose **values** differ from the baseline, change times aside: Added, Changed or Deleted (settings: Changed). A record absent from the baseline and deleted now is no line.
- Button colour is still judged by full equality with the baseline. Yellow with no lines says: "Nothing to list. Press Quick Save to bring the file up to date."
- Per-line Undo, inside one `store.change`: add → mark deleted; change or delete → the baseline values with times just after the ones reversed (`nextTime(new Date(0), ...)`), so a later edit elsewhere still wins. Stay within the kit's edit rules; a deletion mark is never removed.
- Refuse, each with a plain reason and a test: record or baseline moved since listed; the undo would add a double count, duplicate bank ID or missing reference; the account or category is in use; no target (no Undo at all); the transfer of an unsaved close; anything the kit refuses (for example an immutable field). Conversion pairs undo together. A close and its transfer are listed apart.
- File menu **Undo** (named for what it undoes) for the kit's one-step undo of an Open, Quick Save merge, restore or replace (`undoInfo`/`undo`), disabled with no reason to show when there is nothing. After undoing a merge say the next Quick Save will offer the same changes; records in the file but not here are listed as that, not as deleted.
- Outline after 20 changes or 15 minutes stays.

## Task 3: Restore and Replace all data (rest of 3B-3)
- **Restore from a backup:** pick a file (picker, or file input), `compareBackup`, the user ticks records, `previewRestore`, the existing review screen, `applyMerge`. Show `bringAlong` and field removals. Run `doubleCounted`, `duplicateBankIds`, `closedWithBalance` and every other review check that applies to a restore.
- **Replace all data:** only a file of the same register, or any file when the stored data is unreadable (a different register offers Open another). `previewReplace`, list what will be lost, download the current data (required), confirm, `store.replace` without `discard`, clearing the file list and download records in the same transaction, so the next save is Save as. Warn that other copies can bring records back. Undo after it puts the data back and leaves no target.
- Reachable from the unreadable-data screen; the backup is then the raw text.
- Wire every remaining row of the 1B check table, each with a test. The review also names bank IDs on deleted records and re-adds not made.

## Task 4: offline (3C)
- `app/sw.js`, registered with a relative path. Cache name includes app, folder and version; delete only caches of this app and folder (the origin is shared).
- Precache every file of `app/` the app needs. Serve only same-origin GETs in that list; everything else passes through untouched.
- A test fails if the list and the files in `app/` differ, or if a file changed without the version changing (hash).
- A new version waits: show "Update ready"; activate only when the user presses it, then reload. Typed drafts survive. Other tabs are not reloaded mid-typing.
- Read `reference/flightlog/app/sw.js` and `js/update.js` first. Check in headless Chromium, offline, if available.

## Task 5: Google Drive against a fake (3D)
- Read `reference/flightlog/docs/GOOGLE-DRIVE.md`, `js/drive.js`, `js/drivebook.js`, `tests/fakedrive.js`. Permission `drive.file` only.
- Client ID from `app/drive-config.json` (public; blank or absent in the repository). With none, no Drive item appears and nothing is requested.
- Access token in memory only: never in the data file, exports, storage or logs.
- File menu: Open from Google Drive, Save as to Drive, Save a copy to Drive, and **Quick Save goes to** (Google Drive or this device; a setting, saves nothing).
- Drive is a target like a file: its own last synced text, the same review, checks, Undo and unreadable/behind rules as a device file. A copy marker is never a target. Never write a file of another register.
- Write only if unchanged since read. Find what the current Drive API can enforce (read its documentation); if a gap remains between check and write, re-read, verify after writing, and say so in the handoff and manual.
- Change the CSP only as far as sign-in and the Drive API need. Offline: say so; the service worker never caches Drive traffic. The precache list and version from Task 4 are updated.
- A real trial waits for the owner's web address and Google client. Say it is untried.

## End
Haiku updates the manual; index the handoffs. Then ask the owner about the full test sweep and commit.
