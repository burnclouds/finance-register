# Slice 9: written-over Drive saves (review findings 2, 5, 6)

From [the saving review](../reviews/2026-12-30-saving-sync.md). Not committed, not reviewed. No new field in the data file or the device values.

## Changes
- **5:** a write that is written over no longer drops the base of an earlier unchecked write (`saving.js`, `write`).
- **6:** Save a copy to Drive keeps the file ID and text until it works, so a retry makes one copy. A second copy (data changed in between) is said.
- **2:** every known Drive file of the register is settled and offered before Drive Quick Save and Save as to Drive. The button stays yellow and **Merge written-over save** (`saving.mergeWaiting`) is shown whatever Quick Save writes to. Start new, Open another, Remove and Replace name what will be forgotten, and refuse as stale if that changed since the question.
- A version the data already holds now stays listed while Undo could take its merge out, until a Drive write is verified. Before, the next Quick Save dropped it ahead of the write.
- `docs/manual/register.md`, Google Drive section.

## Judgement calls
- Save as, Quick Save and downloads on this device are not blocked and ask no Drive sign-in (it would use up the click). The button and yellow state remain.
- Leaving is allowed after the warning, so that Drive being unreachable cannot trap the register on a device.
- An old file's version that cannot be read just now does not block saving elsewhere; it stays listed.
- After a merge while Quick Save goes to this device, a verified device save does not clear the yellow state. It clears after a verified Drive save, or after a later change and another press of **Merge written-over save**.

## Tests
`node --test tests/slice-3d*.test.js tests/slice-3b*.test.js tests/leave-register*.test.js tests/slice-3a2.test.js tests/close-scroll.test.js tests/update.test.js`: 336 pass, 0 fail. The new tests in `slice-3d.test.js` failed before the fix; the screen test was added after it. Full suite, real browser and real Google: not run.

`tests/sw.test.js`: 9 of 12 fail because the version hash is out of date. Run `tools/sw-version.mjs` once all current edits are in.

## Open
- `app/js/ui/unsaved.js:66` (not edited): with a written-over save waiting and no unsaved changes, the unsaved window says "Press Quick Save to bring the file up to date". Quick Save on this device will not clear it; it should point to **Merge written-over save**.
- Review findings 1, 3, 4 and 7 are not part of this task.
- `handoff.md` needs a line for this file.
