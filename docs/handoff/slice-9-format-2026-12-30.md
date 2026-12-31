# Slice 9 task 2: schema version 2, upgrade, budget covers, fixed IDs, bank IDs used again

**Status:** built; not committed, not reviewed, no browser check. `sw.js` not restamped (task 3).
**Do not deploy this tree before task 3:** `exported()` in `saving.js` still returns the stored text as it is, so a Quick Save can write version 1 text over a version 2 file.

Plan: [slice 9](../superpowers/plans/2026-12-30-slice-9-merge-and-format.md), sections 2, 3 and 5.2 to 5.4.

## Done
- Kit 0.5.0 vendored (source commit 2b8f679). `schema.js` passes on the kit's `KIT_VERSION`.
- `schemaVersion` 2 and `upgrades[1]`; `rollover`, `archived` and union `imports` groups. Shape pinned in the new test.
- `budget.js`: `monthAmounts`, `coversOf`, `overCovered`; rows carry `ownCents`. `register.js`: a cover is one record, `removeCover`, content-made IDs.
- Month window: box holds the amount before covers; covers listed below with **Take back**, on yearly lines too.
- `review.js`: `newProblems.overCovered`, `reviewChecks.weakenedMarks`.
- `importing.js`: date in the record ID of a bank row; notes carry `at`. `sameBankRow` decides duplicates, re-imports and dead IDs.
- Manual: budget, reconcile, import. Design spec data model.

## Fixtures
`tests/fixtures/slice-9-v1-{4738db7,tree}*.json`, made by version 1 code before any change: a file, two diverged copies, and what that code showed (every budget line for 16 months, year reviews, balances, marks, merge conflicts, refusal codes). Invented data. Do not regenerate them with later code.

## Choices and departures from the plan
- App-made row IDs are one transaction whatever the dates, as matching already treats them. The plan did not say.
- Upgraded covers in the year copy: a month whose flagged covers cancel out is copied without a question.
- `adj:` IDs are for the reconciliation adjustment only, not the closing-account adjustment.
- Two devices' adjustments with different reasons are one entry; the later reason wins and the other is in the review's older values.

## For task 3
- `unsaved.js` undoes import notes in list order, and `unionOrder` now changes that order: Undo of two imports on one entry is wrong until it walks by `at`.
- `overCovered` and `weakenedMarks` are computed and not yet shown. The kit's raw `markWeakened` still reaches `warnings`, so a review can show `warning "markWeakened"` until `wrap` leaves it out.
- Undo of Replace now restores the earlier target (kit); `slice-3b3.test.js` still expects none.
- Undo of an added cover still marks it deleted; section 5.1 removes it.
- `savewording.js` `HIDDEN` may need `inAmounts`.
- `docs/manual/recurring.md`, `saving.md`; restamp `sw.js`.

## Tests
`slice-9-format.test.js`: 37 of 37; `budget-screens.test.js`: 14 of 14. The existing files that use the app's data or screens (34, listed in the run): all pass but two, both waiting for task 3:
- `importing.test.js` "Undo puts back what each import found"
- `slice-3b3.test.js` "replace lists what is lost, … and Undo brings the data back"

`sw.test.js`: 9 of 12 fail on the stale version, until task 3 restamps. `bankfile.test.js` and `calc.test.js` pass. Kit tests not rerun (the kit is unchanged since its task).

Existing tests changed for intended behaviour: version literals (`slice-1`, `slice-3b1`), one Done line for the same Done on two devices (`reconcile`), a day apart is two entries (`importing`), a used-again ID is not reported (`importing`), duplicate dates within 3 days (`slice-2`), a cover is one line and copy questions only for old covers (`budget`, `budget-screens`).
