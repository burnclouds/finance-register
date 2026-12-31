# Review: saving, opening and syncing (2026-12-30)

Current working tree. "Confirmed" means reproduced with a script on invented data (memory store, pretend Drive), not in a browser. No project code or tests were changed.

## High

### 1. Unsaved-list Undo overrides or deletes another device's earlier work (confirmed; needs a design decision)
`app/js/unsaved.js:269-277` (with `app/kit/merge.js:52-74`)

An Undo is stamped 1 ms after **this device's** change, so it beats anything another device wrote before that, although this device ends with no net change.

**Any shared entry (the common case):**
1. B changes an entry from 1.00 to 5.55 at 05:00.
2. A, without B's file, changes the same entry at 06:00 (or deletes it), then presses Undo.
3. Merged either way round, the amount is 1.00. B's correction is gone.

The review does show it: "Changed by the file" on B, "Older values in the file, not taken" on A, and an amounts line on both. There is no conflict to choose.

**Records with the same ID on every device** (`rec:` accepted repeating items, `bm:` budget amounts, `imp:` imported rows): Undo of an *added* one marks it deleted, and B's own copy goes with it.
1. B accepts a bill, types a month's budget or imports a file at 05:00.
2. A does the same at 06:00 and presses Undo.
3. After merging either way round, B's record is deleted.

- Reproduced for all three. B's review lists it under "Removed here, because the file has it deleted"; it cannot be declined on its own, only the whole merge cancelled. A sees at most a "changed" or "older values" line for a record already deleted.
- An import B made **after** A's Undo is recovered by `reimports`; one made **before** is not.
- Suspected, not run: `ab:`, `alias:`, `conv:`.

The timing is deliberate: task 2 of the Slice 3 finish plan asks for "times just after the ones reversed … so a later edit elsewhere still wins". The code follows the plan. The plan does not cover **earlier** edits elsewhere that this device has not seen, and for `rec:` the result contradicts the spec's "any accept beats it". So this is for the owner or main session to decide.

Options, both needing kit work: `editProblem` in `app/kit/store.js` refuses a time that moves backwards, so an Undo cannot be re-stamped old (as skips are, at 1970) through `store.change`. Either the kit allows that for a withdrawn change, or records carry a "withdrawn" mark that loses to any real write. Trade-off: "unsaved" only means not in the current target, so with older times, another file or downloaded copy that holds the undone version could bring it back.

## Medium

### 2. A written-over Drive save is forgotten after "Save as to Drive" (confirmed)
`app/js/saving.js:857`; also `app/js/restoring.js:228` and `app/js/leaving.js:61` (from the code, not run)

1. Quick Save finds it wrote over someone's save and offers to merge it. The user cancels.
2. Save as to Drive.
3. The button is blue, the other person's entry is neither here nor in the new file, and it is not offered again.

The `lost` note stays on the old file's entry, so it returns only if that file is opened or made current again. The revision stays pinned in Drive. Replace all data, Start new and Open another discard the note altogether, and their questions do not mention it. From the code, not run: device Save as and "Quick Save goes to: This device" keep the note and offer it again on switching back, but the button can be blue meanwhile although the version still waits.

Suggested fix: while any known Drive file of this register has `lost`, offer it before Save as, Replace or leaving, and keep the button yellow.

### 3. Unsaved-list Undo of an accepted repeating item does not make it due again (confirmed)
`app/js/unsaved.js:274`, `app/js/recurring.js:193`, `app/js/savewording.js:395`

Accept a due bill, then Undo it: the Due list is empty and the item is under Skipped. Putting accepted-then-deleted items there is intended (the comment on `queue()`); the defect is that Undo behaves like Delete without saying so. The question says only "Take out: … It was added since your last save". A bill can be missed. The queue treats any deleted `rec:` record as handled.

Suggested fix: the queue needs a "withdrawn" state, distinct from deleted and skipped, that counts as waiting (`handledIds` counts every `rec:` record, so re-stamping it like a skip is not enough). At least, say in the question "it will be listed under Skipped".

### 4. Undo of opening a file on an empty device leaves the register's text in the browser (confirmed without file pickers)
`app/kit/store.js:368-374`, `app/js/saving.js:183`

1. On a new device, open a file. 2. File, Undo. The screen says the device has no register again.

The data and undo keys are removed, but `device:opened` still holds the whole file text (and with pickers, from the code, `lastSaved:*` and `device:files` would too). The welcome screen has no "Remove data from this device". Starting a new register keeps the old text beside it.

Suggested fix: when undo restores "no data", clear everything the store holds in the same transaction.

## Low

### 5. An earlier unchecked Drive write is never checked if a later one is written over (confirmed; needs several failures)
`app/js/saving.js:697-700`

Preconditions: Google does not enforce `If-Match`, and the revision list fails on the first save and again at the next save's check.

1. Save 1 writes over someone's save ("There1"); the check fails, so `after` is kept.
2. Save 2: the check fails again, and this write goes over another save ("There2").
3. `written.gone` is non-empty, so the entry is stored without `after`. Only "There2" is pinned and offered. "There1" is never looked for again and is not pinned. Button blue.

Suggested fix: keep the older `after` when `entry.after` predates this write; settle it on a later save.

### 6. "Save a copy to Drive" retried after a lost answer makes a second file (confirmed)
`app/js/saving.js:883`

`makeFile(client, {}, …)` gets a fresh attempt each time, so no ID is reused. Two copy files result. The spec says a lost answer makes no duplicate. Fix: keep the attempt, as `driveSaveAs` does with `making`.

### 7. Merging keeps only one device's import notes (confirmed)
`app/js/schema.js:391`, `app/js/saving.js:223`

`imports` is one group and the later time wins, with no conflict and nothing in the review (it is filtered out of `skipped`). The filter's comment calls it an Undo note, but it also remembers row IDs. After A's note (which remembered a row ID) lost to B's, re-importing the file without bank IDs showed the row as "possible" instead of "imported". The user is asked, so no silent double. From the code, not run: Undo of A's import would also no longer cover that entry. Fix: merge `imports` as a union by import ID and side. This needs kit support, as a group is taken whole from the later side.

## Checked, nothing found
- `reimports` run twice on one deleted entry adds nothing more, and two devices' results merge into one record (one simple case).
- No `innerHTML`, `eval` or other HTML sinks in `app/js` or `app/kit`.
- The `sw.js` version hash matches the current `app/`.
- Merge applies only if the stored text is unchanged since the review; store writes are single transactions.

## Not covered
- A real browser: IndexedDB backend, file pickers, service worker install and update, several tabs at once, Web Locks.
- Real Google Drive and sign-in; whether it enforces `If-Match`.
- Restore, Replace all data, Start new / Open another / Remove, drafts and the update flow were read, not exercised.
- Devices on different app versions: new fields and lists were added without a `schemaVersion` change. Not tested.
- Import matching, budget setup, history, calculators and register commands, except where saving or merging touches them. `bankfile.js`, `setup.js`, `budget.js`, `view.js` and most of `savewording.js` were not reviewed.
- The test suite was not run (needs the owner's go-ahead).
