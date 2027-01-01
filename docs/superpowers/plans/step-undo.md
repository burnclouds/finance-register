# Step undo: undo the last change of any kind

## What the owner asked for
File → Undo should undo the last change to the register, whatever it was (an entry, a budget line, a tick, a reconcile, a category, a recurring rule), not only file actions. One level: one step back.

## Today
- `store.change` (app/kit/store.js, around line 353) is the path every register command uses (`register.js` `run`). It writes only the data file and records no undo.
- Only file actions (`applyMerge`, `replace`, and the undo record's `was` values) record an undo, as `UNDO` holding `{before, after, kind, at, label, was}`. `before` and `after` are whole data texts.
- `undo()` restores `before` if the data still equals `after` (`undoRefusal`).

## Design
1. **Record a step in `change`.** When `change` writes (`written: true`), add `[UNDO]: { before: raw, afterHash, kind: 'change', at, label }` to the same `writes`. `before` is the prior raw text. Only on a real write, never on `written: false` or a refusal.
2. **Store a hash of `after`, not the text.** Keeping both full texts triples the stored size (the data file is about the size of the real register, so this matters for the browser's storage limit). Compare the hash in `undoRefusal`. File-action records keep `after` as they are today, so `undo()` must accept both shapes.
3. **Hash.** Use the same digest the store already uses for `mark`, or a SHA-256 of the text if none exists. Name it in the code comment.
4. **Keep the in-memory copy consistent.** After `undo()` restores data, the `kept` copy (used by `keepable`/`isKept`) must match what is on disk, or be cleared. Check both branches.
5. **Label.** `run(store, command, input, now)` may pass an optional `label` (the command's name or a short text, e.g. "Add entry"). Store it so the menu can say what it will undo. Optional: if no label, the menu says "Undo the last change".
6. **One visible Undo.** File → Undo becomes the single undo for changes and file actions. Keep its existing refusal messages ("nothing to undo", "changed since"). Update the manual (docs/manual/register.md) to say it undoes the last change of any kind, one step, and is refused if the data changed since.
7. **Saving.** Undo restores the unsaved state and does not change what Quick Save last wrote. The unsaved-changes count must follow the restored data.

## Tests (invented data only)
- Each command type (add entry, edit entry, delete, tick, reconcile, budget line, category, recurring accept) records one step; undo restores the exact prior text.
- A refused command records nothing; a no-op edit records nothing.
- Undo twice: the second is refused (nothing to undo).
- After an undo, a new change records a new step.
- After a change, a file action still works and undo refers to the file action's record.
- `undo()` after a step works when `kept` is set (the keepable path).
- Stored record size: the step holds a hash, not the after text.
- Existing file-action undo tests still pass.

## Risks for review
- Data safety: a wrong undo restores stale data. The `afterHash` check must refuse when the data changed since.
- Storage: one extra full copy (`before`) is kept. Confirm the backend's quota and whether the copy should be dropped when the app closes.
- Existing undo records from file actions must still work after upgrade (no stored-format break).
- The data format version does not change, but the device-side undo record does; confirm it does not need a schema bump.

## Review changes (Opus, approve with changes)
Settled:
- **Store the full `after` text** (not a hash). Exact check, one record shape, no hash function needed. Cost: one more full copy per edit. Default backend is IndexedDB, so the size limit is much larger than localStorage's.
- **Opt-in recording.** `change(edit, { saved, undo: { label } })`, passed by `run`. Commands that are not user actions do not record a step. List every `store.change` caller and every user action that calls `run` more than once before coding.
- **Undo the step the menu showed.** `undo()` takes the record's `at` (or an id); refuse on mismatch, so another tab's change is never reversed.
- **Never clear on a step.** Refuse if a `kind: 'change'` record lacks `before`, or a record has neither `after` nor a matching value.
- **Clear the in-memory `kept` copy after every successful undo.** Do not set it from `before`.
- Tests added: change, save, undo, then merge the saved file; data written without a record is refused and untouched; two stores on one backend; PRE_UPGRADE and BEFORE_REPAIR copies survive undo; `load()` and a new change after undo use restored data; a failed write leaves DATA and UNDO unchanged; an old-shape file-action record with `was` still undoes; `change` without the option records nothing; a second undo is refused.

Owner decision (not yet made): **undo after Quick Save.** Option A: refuse the step undo once the change has been saved. Option B: undo as a new edit, with new times and deletion marks, so the saved file stays correct when merged.

## Decided (owner, 2026-01-01): option A
- Saving clears the step. When a save writes the register (Quick Save or any `lastSaved` write), the UNDO record is removed in the same write. Undo after a save is refused with "Saved; this change can no longer be undone." (a new refusal code, e.g. `saved`).
- Implement the clear in the save path (`setLastSaved` / the device write that records lastSaved), so it is one atomic write with the save.
- Tests: change, save, undo is refused and data untouched; change, undo works; change, save, change, undo reverses only the second change.
