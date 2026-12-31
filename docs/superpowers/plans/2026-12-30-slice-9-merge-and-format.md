# Slice 9: merge, undo and file format (`schemaVersion` 2, kit 0.5.0)

**Status:** Design, 2026-12-30. No code changed. The owner approved fixing every finding below. Section 8 lists what still needs the owner.
**Sources:** `docs/reviews/2026-12-30-saving-sync.md` (S), `-budget-recurring.md` (B), `-gonkulator-kit.md` (K), and two import findings from the matching work (I1, I2).
Written against behaviour, not line numbers: other work is changing importing, recurring, setup, saving, history and screens. Read each file again before starting.

## 1. Decisions

| # | Finding | Decision | Reason |
|---|---|---|---|
| D1 | S1, S3, K M5 | **Undo puts the saved state back exactly, change times included. A record the saved copy does not have is removed.** There is no "withdrawn" mark. | A mark that loses to every real write says no more than no record at all, and its group times could still leak into the real record. With removal another device's copy stands, and a bill undone is due again with no change to the queue. |
| D2 | S4, K M2 | Undo that goes back to "no data" clears the whole store in one step. Undo of a replace, or of an adopt over a blank register, also puts back the device values and baselines that step wrote. Undo of a merge leaves them. | After a merge is undone the file still holds what was read from it, so its baseline is still true. |
| D3 | K M3 | `applyMerge` and `replace` take `edit`, `device`, `lastSaved` and `label`, all written in one transaction. | No half-finished state after a crash, and re-imports no longer end the undo. |
| D4 | K M4 | `setDevice` takes an optional `fileId` guard; new `updateDevice(key, fn)`. The app keeps its own lock. | A kit lock has no second user yet. |
| D5 | S7 | A kit group option `union: true`: the list keeps every distinct item of both copies. `imports` uses it. | Notes are never edited, only added. Deduplicate on the whole item: a paired transfer has several notes with one ID and side. |
| D6 | B M1, K M1 | The later mark still wins. The kit reports `markWeakened`; the app shows it unless the mark that lost was already in the last synced copy. | That exception is what an explicit Unreconcile looks like, so ordinary unmarking raises nothing. |
| D7 | B H2, L4 | **A cover is one record. The amount shown is worked out: own month amount, or else the yearly share, plus covers in, less covers out.** Existing covers are flagged as already in the amounts. | Two covers then always merge, and emptying one side cannot change the month's total. |
| D8 | B L1, L5 | Adjustments, statement lines and covers get IDs made from their content. | The same act on two devices is one record. |
| D9 | B L2 | `rollover` and `archived` each get their own merge group. | A rename no longer undoes them. |
| D10 | B L3 | Undo of a schedule change is refused while an unsaved entry stands for a date the old schedule does not have. | Simpler than joining the lines, and it says what to do. |
| D11 | I1 | The bank row's date joins the imported entry's record ID. | With reused IDs, March and April rows make one record today. |
| D12 | I2 | `duplicateBankIds` counts two records as one bank transaction only when their days are within 3 of each other, the import's own rule. | No new field, and it also works when the two rows came from two devices. |
| D13 | K H1 | Any new collection, group, mark coverage or union option raises `schemaVersion`. A shape fingerprint in an app test enforces it. | An older copy then refuses the file instead of damaging it. |

**Why old covers are not subtracted in the upgrade (D7).** After a version 1 merge, the same month record can sit beside one cover on one device and two on another. Working out an "own amount" from the covers present would then give two values at one change time (a conflict), or change the amount shown. Flagging each cover depends on that cover alone, so it meets both constraints. Totals already wrong from H2 are **not repaired**; they stay as shown today.

## 2. Record and field changes

| Collection | Change |
|---|---|
| `categories` | Group `rollover` (`rolloverUpdatedAt`) and group `archived` (`archivedUpdatedAt`). Both restore a deleted record, as those fields do now. |
| `budgetMonths` | `budgetedCents` is the category's **own** amount, before covers. `covers` and `typedAt` are no longer written; old ones stay as they are. |
| `budgetCovers` | New ID `cover:<month>:<from>:<to>:<cents>:<n>`. New optional flag `inAmounts: true`: an old cover, already inside the month amounts and never added again. `toUnset` is no longer written. |
| `entries` | Group `imported` is a union. New notes carry `at` (the import's time). Adjustment ID `adj:<accountId>:<date>:<cents>:<n>`. Imported bank rows: see 5.4. **Nothing moves in or out of the main group**, or every reconciled mark would go stale. |
| `statementCheckpoints` | New ID `stmt:<accountId>:<statementDate>:<endingBalanceCents>:<n>`. |

`n` starts at 1 and is the first number whose ID is not in the data, deleted records included. A deliberate second one is kept, and a deleted one is not brought back. These IDs are never parsed: a statement whose date is changed later keeps its ID. Records already there keep their old IDs.

## 3. The upgrade, 1 to 2

`upgrades[1]` in the manifest. It looks at one record at a time, uses no clock and no random value, and is never edited once shipped.

1. `budgetCovers` missing: add an empty list.
2. Every cover, deleted ones too: `inAmounts: true`. `updatedAt` stays.
3. Every category, deleted ones too: `rolloverUpdatedAt = updatedAt` where `rollover` is present; the same for `archived`.

Nothing else changes. It runs before the kit checks the file's form, so it passes over a list that is not a list and a record that is not an object, and leaves the refusal to the kit's own codes.

What follows from it:
- Version 1 edits made before the upgrade merge as they would have in version 1. Only later edits gain from the new groups.
- An app still on version 1 refuses a version 2 file or store with `newer-version` and writes nothing.
- **Trap, confirmed by script:** if a merge changes nothing, the stored text stays version 1. `exported()` in `saving.js` returns that raw text, so a Quick Save could put version 1 text over a version 2 file. When `upgradedFrom` is set, `exported()` must return `serialize(data)`. The backup that `replace` and `deleteDatabase` compare stays the raw text.

## 4. Kit 0.5.0

### 4.1 Taking a change back
`store.change(edit, { saved })`. `saved` is parsed data of the same `fileId` and `schemaVersion`; anything else is refused with `bad-saved`. With it, `editProblem` also accepts, record by record:
- a record left out, only if `saved` does not have it;
- a group whose values **and** time both equal those in `saved`, though the time goes back;
- a `deletedAt` equal to the one in `saved`, absent included. The rule against leaving a record deleted is then skipped for that record.

`createdAt`, `notTaken`, immutable fields and top-level keys keep their rules. Without `saved`, nothing changes.

`asSaved(next, savedRecord, spec)` in `merge.js`, for an undo that takes back only part of a record: each group that holds the saved values gets the saved time, or none. It returns `next` as it is when the two `deletedAt` differ, since an older time could then leave the record deleted.

### 4.2 Union groups
`union: true` needs exactly one field, a list, and no `mark` (`checkManifest`). Merging:
- lists alike: kept as they are;
- otherwise: the distinct items of both by canonical text, **sorted by that text**. Sorting is what makes three copies agree in any order;
- `unionOrder(list)` is exported, and the app stores every new `imports` list in that order (`importing.js`, `convertPairToTransfer`, the import undo). Otherwise merging a list with its own older copy would reorder it, and an ordinary Quick Save would ask about a change. Lists from version 1 stay as they are; the worst case is one harmless "changed" line;
- time: the later one. Never a conflict, never in `skipped`;
- whole-record picks take the union too, or the other copy's items would return at the next merge.

Restoring from a backup cannot remove an item. That is accepted.

### 4.3 `markWeakened`
A report warning `{ type, collection, id, group, field, from: 'base' | 'incoming', was, reads }`, for a live merged record that both copies hold differently, where a live copy's mark reads strong and the merged **stored** value is not the strong one. A stored strong value that no longer holds stays with `markInvalidated`, so nothing is said twice.

### 4.4 The store
- `applyMerge(review, { edit, device, lastSaved, label })`, and the same `edit` and `label` on `replace`. `edit` is synchronous and works on the merged or incoming data; its result passes the `change` rules and the file check. "Unchanged" is judged **after** `edit`. `device` and `lastSaved` are written even when the data is unchanged; then there is no undo record and `written` is false. `lastSaved` is checked against the resulting `fileId`.
- Undo record: `{ before, after, kind, at, label, was }`. `was` holds the earlier values of the device and `lastSaved` keys written in that step, for `adopt` and `replace` only. `undoInfo` returns `label`.
- `undo()`: with no `before`, clear everything and drop the text held in memory; otherwise write `before` and `was`.
- `memoryBackend` keeps stand-in handles under `undo` as it does under `device:`.
- `setDevice(key, value, { fileId })` is refused with `different-file` when other data is stored. `updateDevice(key, fn, { fileId })` reads and writes in one transaction; `fn` is synchronous, and `undefined` deletes.
- `replace` that keeps an undo also keeps `preUpgrade` and `beforeRepair`, as `change` does.
- `transact([], work)` calls `work({})` in IndexedDB too.

Accepted limit: after opening over a blank register, then Save as, then Undo, that new file's last synced text stays in the browser. Remove data clears it.

### 4.5 Version, shape and vendoring
- `records.js` exports `KIT_VERSION`. No new file, so the service worker's list does not change. `schema.js` passes it on.
- `shapeOf(manifest)`: a fingerprint of the collections, groups (fields, time, `revives`, `union`, `mark`), immutable fields, singletons and reference ends. Functions are left out.
- `tools/vendor.mjs <app/kit folder>` copies `kit/core/*.js` and `KIT_VERSION`, and writes `KIT_HASH` with the algorithm of `kitHash` in `tests/slice-1.test.js`. It refuses if the constant and `KIT_VERSION` differ, or if the target was edited by hand (its hash does not match), unless given `--force`. In a git repository it prints the commit and refuses uncommitted kit changes. It does not put the commit in the app folder.
- A data file's `kitVersion` stays "the kit that made this file". Documented, not advanced.

### 4.6 Contract (K M7)
Update `manifest-contract.md`: all of section 4; the rule of D13; upgrades must be deterministic and work one record at a time; unknown fields survive a read, but a merge takes a group whole; `read-only` with `reason` and `raw`; the public helpers of `records.js`. Say what Undo's limit is (section 8). Correct the Finance row in `sync-and-merge.md` and mark `Gonkulator Kit Handoff & Review.md` as historical.

## 5. App rules

### 5.1 Unsaved list and Undo
For each member of a line, against the saved copy:
- **Saved copy has the record** (changed, deleted, or brought back): the saved record, keeping `createdAt` and `notTaken` as they are now. Settings work the same way.
- **It does not:** the record is removed. So are records it was made from (`convertedFrom`, `pairedFrom`, all the way back) that are deleted and also not in the saved copy, or their deletion marks would delete another device's import. The two halves of a pair still come back, as now.
- **Two exceptions, marked deleted as today:** an entry with `reimportedFrom`, because `reimports` would make it again; and an account or category that some other record still names, live or deleted, after all members are handled. If a live record names it, refuse with `in-use`.
- **Partial undo** (an import's marks on an entry, a Done's marks on its entries): the edit as now, then `asSaved`.

Check references directly in `problem()`: it relies today on a deletion mark staying live, and a removed record is not found at all. The write is `store.change(edit, { saved })`.

D10: a live unsaved record under `rec:<rule>:<date>`, or one whose unsaved `answers` names it, blocks the undo of that rule's schedule when `<date>` is no key of the saved pattern. Message: "Undo the entry dated … first. It was accepted under the new schedule."

Undoing an import walks its notes by `at`, latest first; notes without `at` count as oldest, in list order.
Keep `newCovers` grouping: it only finds covers from version 1 that were never saved. A new cover is one line.

### 5.2 Budget
One helper in `budget.js` gives, for a category and month, `{ ownCents, source, coveredCents, budgetedCents }`: own is the month record, else the yearly share, else null; covered is the net of live covers without `inAmounts`; budgeted is their sum, null only with neither. `budgetView`, `carried` and `yearReview` all use it. A month that has only a cover **without `inAmounts`** counts as a month with a budget, for the first carried month and for whether a row shows. A flagged cover never does: a month covered and then emptied under version 1 would otherwise move the first carried month and change the carry-over.
- The year review's "Covered by others" and "Covered for others", and whether its rows show, still count **all** live covers, flagged ones too. Only budgeted amounts leave the flagged ones out.
- `coverOverspend` keeps its checks and adds one cover record. `coverSources`: a line with zero or less budgeted can give nothing.
- `setMonthBudget` writes the own amount. In `ui/budget.js` the box fills from `ownCents`, **not** `line.budgetedCents`, or saving would count covers twice.
- New `removeCover(data, { id })`, offered in the month window beside each cover ("−100.00 to Fun · Take back"). A cover with `inAmounts` is listed as "already in this amount" and cannot be taken back.
- `copyPlan` copies own amounts. Only months touched by an `inAmounts` cover are asked about, with the amount as it stands and with those covers taken out where that is not below zero. The `typedAt`, `toUnset` and yearly-time guesses go.
- Two devices can together take more than a category had. The amount then shows below zero. `newProblems` gains `overCovered: [{ month, categoryId, cents }]`, and the review names it.

### 5.3 Reviews
`reviewChecks` gains `weakenedMarks`: the kit's `markWeakened` warnings, less those where the last synced copy holds the same mark, basis and time as the copy that lost. With no last synced copy, all are shown. `wrap` leaves the raw type out of `warnings`. Wording: "… was reconciled in the file, but a later mark on this device is kept, so it reads cleared. Reconcile it again if that is wrong." (and the reverse).

### 5.4 Bank IDs used again
Confirmed by script: today March and April rows with one ID, imported on two devices, merge into **one** entry, with three separate conflicts (main, posted, status).
- Record ID of a bank row: `imp:[accountId, "bank", bankId, cents, date, n, again]`. `n` counts rows of the same ID, cents **and date** in the file, or a file holding both months would number April differently from an April-only file. `repeatedId` keeps its own count by ID and cents. Rows without a bank ID keep their record ID; it holds the date already. The kind (`fitid` or `txId`) stays out of it.
- `WINDOW_DAYS` moves to `schema.js`; `importing.js` goes on exporting it. New `sameBankRow(a, b)`: same account and ID, and the least gap between {date, that side's posted date} of one and of the other is at most 3 days. Comparing all four pairs means that correcting an entry's date does not hide a real duplicate.
- `duplicateBankIds` reports groups joined by `sameBankRow`. `reimports` and `deadBankIds` use it for "taken" too: otherwise April's live entry would stop March's from being added again, unsaid.

Protection against doubles across formats:

| Case | Now | After |
|---|---|---|
| Same device, any format, dates within 3 days | reads as imported | the same |
| Two unsynced devices, same date | one entry | the same |
| Two unsynced devices, dates 1 to 3 days apart by format | one entry, three conflicts | two entries, named in the review as one bank transaction |
| Two unsynced devices, over 3 days apart | one entry, a transaction lost | two entries, no warning |

**The third row does not fully meet "the same export must not double"**: until the user deletes one, the money counts twice. The review names it before the merge is confirmed. An ID made from the file alone cannot ignore small date gaps and also tell large ones apart, and deleting one automatically would be a guess about money. See section 8, item 2. Until all devices have synced after the update, the same row imported on two devices, one before and one after it, gives the same named warning. Entries already joined by I1 cannot be separated by the upgrade.

## 6. Tasks

Run **strictly in order**, each by a fresh implementer, once the agents now working have finished. Source files do not overlap. Named tests only; the full sweep waits for the owner. `sw.js` is restamped once, at the end of task 3, so `sw.test.js` fails until then. Invented data only; never open `private/`.

### Task 1: kit
**Files:** `../gonkulator-kit/kit/core/*`, `tests/*`, `tools/vendor.mjs`, `docs/*`, `KIT_VERSION`. Do not vendor. Everything is additive except undo to "no data".

Tests:
1. `change` with `saved`: accepts a group put back with its time, a dropped `deletedAt`, a removed new record, a record put back to deleted. Refuses a removed saved record, saved values with a wrong time, an older time with other values, and `saved` of another file. All are refused without `saved`.
2. Shared record: B edits at 5, A at 6 and undoes. Merged both ways, B's value stands. The same for a fixed-ID record made on both.
3. `asSaved`: part put back; differing `deletedAt` leaves it alone.
4. Union: add it to the merge property tests (either order, any grouping, repeating); equal times with different lists; several items with one ID; a whole-record choice. Never a conflict or skipped line. An ordered list merged with part of itself comes back unchanged.
5. `markWeakened`: in both orders; not with `markInvalidated`; not on a deleted record; not when both are strong.
6. `applyMerge`: `edit`, device, baseline and label in one write; failing storage writes none of them; unchanged data still writes `device`; `undo` after an `edit` works.
7. Undo of an adopt on an empty store leaves `dump()` empty. Undo of a replace restores the target, a stand-in handle included. Undo of a merge leaves device values.
8. Device guard and `updateDevice`. `replace` keeps `preUpgrade`.
9. Two manifests: the older one refuses the newer data on parse, preview and load. `shapeOf` changes with a group, collection, mark or union, and not with a validator.
10. An upgrade run twice from one text gives identical data.
11. Vendor script into a temporary folder: hash right; mismatch and edited target refused.
12. `tests/browser.html`, opened by hand: real IndexedDB for replace with `discard`, undo to empty, empty `transact`, abort. Record the result in the handoff.
13. Measure a preview at 20,000 records. Fix it only if one plain cause shows; otherwise record the figure.

### Task 2: schema, upgrade, register, budget, review, import IDs
**Files:** `app/kit/*` (by the vendor script only), `app/js/schema.js`, `register.js`, `budget.js`, `review.js`, `importing.js`, `ui/budget.js`, their tests, `tests/fixtures/`, new `tests/slice-9-format.test.js`, `docs/manual/budget.md`, `import.md`, `reconcile.md`, and the design spec's data model.

**First**, before changing anything: write version 1 fixtures with invented data, one from `git show 4738db7:` code in a temporary folder and one from the current tree. Include covers (one merged into the H2 state), carry over, archived and deleted categories, a reconciled entry, imports a repeating rule, and a covered month emptied afterwards on a category that carries over. Then run the vendor script. Tests that turn `"schemaVersion": 1` into 2 to mean "newer" (`slice-3b1.test.js`) must use a higher number.

Leave `notRecordedThen` in place: it no longer matches anything, and other files import it.

Tests:
1. Both fixtures load. For every month and category, budgeted, carried and remaining are the same before and after, and so are the year review's covered columns, balances and effective marks. Compare with figures saved by the old code.
2. Two upgrades of one text are identical. Two devices' version 1 files upgraded separately and merged raise no conflict that version 1 did not.
3. The upgrade leaves malformed files with the refusal codes they have now. Deleted records are upgraded.
4. Shape pin: `SCHEMA_VERSION` and `shapeOf(manifest)` together.
5. Covers on two devices: the same source (total stays 520), the same target (1,020), the same cover (moved once). Over-covered is named.
6. Emptying one side of a covered month leaves the total unchanged. `removeCover` restores both sides. A cover onto a category with no budget. Carry over through covered months. A yearly amount changed after a cover.
7. Budget fuzz with covers: total budgeted equals the own amounts; year review equals its twelve months.
8. Month window: open and save with nothing typed on a covered month changes nothing.
9. Rename on one device; Carry over or Archived on the other: both kept.
10. The same adjustment and the same Done on two devices: one record each. Two on one device: two.
11. `weakenedMarks`: Done on A, ticked later on B: named. An explicit Unreconcile of a synced mark: silent.
12. Import: March and April on two devices give two entries, no conflict and no warning. One device adding a reused ID: no warning. A file with both months against an April-only file: two entries in all.
13. One export as CSV and as OFX, on one device and on two: one set of entries. A day apart on two devices: two entries, named.
14. `duplicateBankIds` still finds a duplicate whose entry date was moved. Re-import of March with April live is added.

### Task 3: unsaved, recurring, saving
**Files:** `app/js/unsaved.js`, `recurring.js`, `recurringcommands.js`, `saving.js`, `savewording.js`, `restoring.js`, `leaving.js`, `target.js`, `calculators.js`, the save, undo and unsaved screens under `app/js/ui/` that show changed words, `tools/sw-version.mjs` run on `app/sw.js`, their tests, new `tests/slice-9-undo.test.js`, `docs/manual/recurring.md`, and a new `docs/manual/saving.md` for Undo (the manual has no saving page).

- `unsaved.js`: section 5.1. `recurring.js` needs no change for S3; add only what D10 needs.
- `saving.js`: `exported()` as in section 3. Open, Quick Save, Drive version and Restore pass `edit` (re-imports), `label`, and the baseline and file list they have by then to `applyMerge`. Keep Quick Save's order: baseline, then pending, then the file write. `noteUndo`, `UNDO_FROM` and `endsUndo` go. `addPending` stays for start-up. Drop the `imported` filter on `skipped`.
- `restoring.js`: Replace passes `edit` and `label`. After an Undo of Replace, the earlier target is back.
- Undo to "no data" also clears drafts and tells other tabs, as Remove does. Its question says so.
- `amend` and `setPending` use `updateDevice`. Calculator values pass `fileId`; check that they still save after a blank register takes a file's identity.
- `savewording.js`: `weakenedMarks`, `overCovered`, covers, and Undo's text for a repeating item ("It will be due again").

Tests:
1. S1 as reviewed: a shared entry changed or deleted then undone; and accepted, budgeted and imported records on both devices. Merged both ways, B's stands. Also `ab:`, `alias:`, `conv:`.
2. An undone record equals the saved one exactly, and its line is gone. Undo of a record brought back from deleted.
3. Accept then Undo: due again, not under Skipped. Skip and Delete behave as before.
4. An imported row converted or paired, then undone: no deletion mark is left that deletes B's import.
5. A re-imported entry undone is not added again. An added category used by a deleted entry; one used by a live entry (refused).
6. Undo of an import: hand edits stay; two imports on one entry in the right order; after a merge, only this device's import goes. Undo of a Done, with a tick made before it.
7. D10: refused with an accepted entry and with an answered one; allowed after those are undone, and for a date both schedules have.
8. Unsaved version 1 cover, then the app updates: its lines still undo together.
9. Open on an empty device, then Undo: nothing held, by file box and by handle.
10. Quick Save with a re-import, then Undo works. Failing storage at each step leaves no half state.
11. Stored version 1 against an equal version 2 file: Quick Save never writes version 1 text. Version 1 file: Quick Save writes version 2 and asks nothing extra. Two imports noted on one entry, then Quick Save onto the older file: nothing asked.
12. Two devices each import: both notes survive, and a row without a bank ID reads as imported.
13. Restamp `sw.js`; `sw.test.js` passes.

## 7. Before it goes out
1. Save a copy from every device while still on version 1. There is no way back to version 1 from the app.
2. Update every device, then sync each one, before importing on two of them.
3. Browser check: `tests/browser.html`, Undo after opening on an empty device, and the budget month window at 320 px.

## 8. For the owner
None of these stops task 1. **1 and 2 are needed before task 2.**

1. **What does the month's budget box hold once there is a cover?** Recommended: the amount before covers, with each cover listed under it and a "Take back" button. Today you type the amount after covers. Keeping that would need negative amounts underneath and would bring back the "empty one side" problem.
2. **One export imported on two unsynced devices in two formats, whose dates differ by 1 to 3 days: accept two entries, named in the review?** Recommended: yes. Same-date exports still make one entry. The alternative is to keep today's IDs and lose a transaction whenever a bank uses an ID again.
3. **Put the kit under git?** Recommended: yes. The vendor script works without it, but cannot say which version of the source a copy came from.

To know, with nothing to decide:
- Undone means "as if never done". If another file, or a downloaded copy, already holds the undone version, merging it brings that version back, and the review shows it.
- Budget totals already wrong from two covers merged under version 1 stay as they are shown today.
