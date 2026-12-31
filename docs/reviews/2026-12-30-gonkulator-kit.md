# Review: Gonkulator Kit 0.4.0 (2026-12-30)

Kit paths are under `gonkulator-kit/`, app paths under `finance-register/`. No code changed.

**Checked:** `app/kit/*.js` is byte-identical to `kit/core/`; both `KIT_VERSION` files say 0.4.0; the app's hash test passes. Kit tests: 144 pass (Node 20). "Confirmed" means a script with invented data showed it, or the code leaves no doubt (said "by reading"). IndexedDB was not run.

**Short answer:** between copies running the *same* manifest, no defect found that makes merge itself lose or resurrect records, and no race in the store's data writes (each re-checks the stored text inside its transaction). The exceptions: a reconciled mark can be replaced by a weaker one with no warning (M1), and the kit has no way to take back a record without out-ranking another device's copy (M5). The serious weakness is between *different app versions* (H1). Basis: code reading, the 144 existing tests and targeted scripts; no new random testing.

## High

### H1. Adding a group or collection without raising `schemaVersion` is unsafe for an older copy of the app
`kit/core/records.js:142-151` (unnamed fields fall into `default`), `kit/core/merge.js:83-86` (a mark's fingerprint), `merge.js:344-359` (unknown collections). `docs/manifest-contract.md:14` says unknown fields and keys "are kept"; through a merge that is not so.

Confirmed:
- **Group:** the new app changes a field in a new group; an old copy later changes another field of the record and merges. The old copy takes its whole `default` group, so the newer value is replaced. A newer copy that still holds the value puts it back at its next merge; a copy that starts from the file does not have it.
- **Mark:** on a record holding a field of a new group, `reconciled` set by either version reads as `cleared` in the other, with nothing stored changed.
- **Collection:** two differing lists of a collection the old copy does not know are one conflict, chosen whole. The records on the side not chosen leave the result.
- **Moving an existing field into a new group** makes every earlier file invalid (`needs a valid <time>`), so it needs an upgrade that stamps the time.

The app added `budgetCovers`, a `schedule` group, and `imports`, `answers` and `bankCategory` at `schemaVersion` 1. Its handoffs for 4A, 4C and 7-2 say "update every copy together", and nothing enforces that.

**Fix:** make it a kit rule that any new collection, group or mark coverage raises `schemaVersion` with an upgrade step, so an old copy refuses with `newer-version`. Add a test helper that fails when a manifest's shape changes without a version change. Write the rule in the contract.

## Medium

### M1. A reconciled mark loses to a later, weaker value without a warning
`kit/core/merge.js:104-113`. Confirmed: copy A `reconciled` at time 2, copy B `cleared` at time 3 merge to `cleared` with no warning and no conflict, in either order (only a changed or skipped line). `marksInvalidated` looks only at records whose merged stored value is still the strong one, so it catches a stale fingerprint and nothing else. Seen from the app in the budget and recurring review (M1). **Fix:** warn when a holding strong mark in either copy merges to a weaker value; an explicit unmark should still win.

### M2. `undo` after a replace or an adopt puts back the data only
`kit/core/store.js:368-375`, `437-466`. Confirmed: after `replace` with `device` values and no `discard`, then `undo()`, the old data is back beside the new device values. `lastSaved` likewise. After undoing an adopt, the data is gone while device values and baselines remain, including any file text kept in them (the saving and sync review, finding 4). The app's Replace all data clears the save target (`app/js/restoring.js:224-233`), so after undoing it the old data is back with no target. **Fix:** keep the previous device values and baselines in the undo record, or say in the contract what undo leaves.

### M3. `applyMerge` cannot write anything else in the same step
`store.js:349-365` (compare `replace`, which takes `device` and `lastSaved`). By reading. The app follows a merge with separate writes for the baseline, the file list, the undo label and re-imported entries (`app/js/saving.js` `noteUndo`, `addPending` at 151, `setLastSynced`). A crash between them leaves them out of step, and `addPending` ends the one-step undo (known kit gap 2). **Fix:** `applyMerge(review, { edit, device, lastSaved, label })`.

### M4. Device values have no guard by dataset and no atomic update
`store.js:588-594`. By reading. `setDevice` accepts a write whenever any data is stored, so a late write from another tab lands beside a new register (slice 6 task 3, "Known limits"). The app reads, changes and writes its file list in two transactions and must hold its own lock (`app/js/target.js`). **Fix:** `setDevice(key, value, { fileId })` and `updateDevice(key, fn)`; consider the lock itself in the kit.

### M5. No way to withdraw a record or merge a set
`kit/core/merge.js:71`. `deleteRecord` always times a deletion after the record's own changes. Where two devices make the same ID (repeating items, budget months, imported rows), the app's Undo of a never-saved record deletes the other device's copy too (saving and sync review, finding 1, confirmed there; not rerun here). A list field in one group is also latest-wins, which drops one device's import notes (finding 7 there). **Fix:** a "withdrawn" state, or a deletion that loses to any real write; a group type that merges as a union by ID.

### M6. The kit cannot say what a copy came from
- The kit is not a git repository.
- 0.3.0 was changed in place and kept its number (`docs/handoff.md:134`).
- The hash is computed only by an app test (`tests/slice-1.test.js`, about line 100). There is no copy or stamp script in the kit.
- The app repeats the version as a constant (`app/js/schema.js:12`).
- A data file's `kitVersion` is set at creation and never advanced (confirmed: 0.2.0 stays after a change).

**Fix:** put the kit under git; add `tools/vendor.mjs` that copies, hashes and records the source commit; export `KIT_VERSION` from the kit.

### M7. Documents and code disagree
- `manifest-contract.md:14`, "Unknown fields … are kept": see H1.
- The `read-only` refusal of `change` and the previews (`store.js:153`, with `reason` and `raw`) is not in the contract. Fix: add it.
- The contract does not say that `upgrades` must be deterministic. Confirmed: an upgrade that makes an ID gives two records after merging two upgraded copies. Fix: state the rule.
- `records.js` helpers (`compare`, `canonical`, `groupsOf`, `groupValues`, `knownKeys`, `ms`, `sameJson`, `specOf`, `isTime`) are used all over the app and not documented as public. Fix: list them in the contract.
- `sync-and-merge.md:77` still lists Undo, Restore, Replace and Remove as missing from Finance. Fix: update the row.
- `Gonkulator Kit Handoff & Review.md:17-32` puts `csv.js`, `dedup.js`, `history-index.js`, `ui/` and `sync-drive.js` in the baseline. None exists. Mark that file as historical.

### M8. Missing tests
- `indexedDBBackend` (`kit/core/backends.js:58-120`) is tested only against a fake factory (`tests/device.test.js:244`). The handoffs record headless browser checks of earlier versions; 0.4.0's clear-and-write `replace` with `discard`, which Start new and Open another depend on, was not checked against real IndexedDB.
- No two-manifest (version skew) test.
- No test of device values or baselines after `undo` of a replace or adopt.
- Nothing checks that an upgrade gives the same result twice.

**Fix:** a short browser test page for the real backend, and a test for each of the other three.

## Low
- `backends.js:82-114`: `transact([], …)` never calls `work` in IndexedDB; the memory backend does. By reading; no caller today. Fix: call `work({})` when there are no keys.
- Replacing (keeping undo) over old-version data writes no `preUpgrade` copy (`store.js:461`, unlike `writes` at 170-175). Confirmed. The user was made to download a backup first, and the next apply overwrites the undo copy. Fix: use `writes` in `replace` when the undo copy is kept.
- Speed, 20,000 small records, Node, memory backend: a change 0.12 s, a preview of an identical file 0.84 s. The handoff records about 4 s for a Quick Save at 20,000 entries. Fix: profile preview and Quick Save before the next app relies on them.

## Known, still open (already in the kit handoff)
- `preUpgrade` and `beforeRepair` cannot be read back.
- `lastSaved` texts are never removed.
- `compareBackup` omits records only the current data has.
- An `ids` function that throws makes `previewMerge` reject instead of refusing (reproduced).
- Unknown top-level data that differs is asked about at every sync.
- No change notice between tabs.

## What the app had to work around
| Workaround | Where | Kit change |
|---|---|---|
| Own lock, with a fallback where Web Locks are missing | `saving.js:28-33`, `81-82` | Ship it |
| Undo named by a note matched on the undo's `at` | `saving.js` `noteUndo` | A `label` kept with the undo |
| `previewReplace` also called to find current-only records | `restoring.js:103-106` | `compareBackup` lists them |
| `setCalculatorState` not used; `calculatorState:<name>` device keys | `calculators.js:434-444` | Replace with guarded, named device values |
| `skipped` filtered for the app's `imported` group | `saving.js:223` | A "quiet" group flag |
| Missing-collection warning hidden for one new collection | `schema.js:448` | Say which version added a collection |
| Undo per change, timed from the epoch so later edits win | `unsaved.js:13` | Offer it in the kit and document the timing |
| Undo of an added record also deletes another device's copy with the same ID | `unsaved.js`, slice 5 task 2 "Known gaps" | M5 |
| `warn` sees one record at a time, so whole-dataset checks were built beside it | `review.js` `reviewChecks`, `newProblems`; comment above `warnEntry` in `schema.js` | A manifest hook given the whole data before and after (requirement B8) |

## What the app built that belongs in the kit
The kit's own rule is that a module joins when a second app needs it. Sorted by the work to generalise:

**Nearly ready**
- Offline update: `app/js/update.js` (no imports), `app/sw.js`, `tools/sw-version.mjs`, `tests/sw.test.js`. Pass in the cache prefix.
- Device files: `files.js`.
- Google Drive: `drive.js`, `drivefile.js`, `tests/fakedrive.js`. Pass in file naming and messages. Try against real Google first.

**Needs hooks**
- Saving and sync: `saving.js`, `target.js`, save bar and File menu. Hooks: manifest, app ID, checks on a review, pending edits after a merge, record names, wording.
- Leaving a register: `leaving.js`, `clearKept` and `claimKept` in `drafts.js`. Hooks: make an empty dataset, describe a dataset.
- Restore and replace: `restoring.js`. Hooks: row labels, extra checks.
- Tolerant CSV import: `bankfile.js` is pure and was written to move. Separate the lexer and repair rules from header recognition and bank words; amounts and dates as a second module; OFX stays optional. The preview's match and add-as-new flow needs matching hooks.
- Half-typed drafts: `drafts.js`.

**Mostly the app's**
- Unsaved list and Undo (`unsaved.js`): the line comparison and `savedIsNewer` are general; grouping of lines and `problem()` are finance rules. Fix M5 before copying its Undo of added records.

Before copying the saving code, apply the fixes in [the saving and sync review](2026-12-30-saving-sync.md) (1 high, 3 medium, 3 low). Real file pickers and real Google were still untried.
