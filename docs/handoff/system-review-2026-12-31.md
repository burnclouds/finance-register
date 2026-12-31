# System review and quality-of-life recommendations, 2026-12-31

Status: review written by the main session from `main` at 710f9da. Not reviewed by a second model. Project rules give reviews to Sonnet, and Opus for hard problems; this is a first pass that needs that second look before anything is published. No code changed.

Scope and limits: 83 test files, 1547 tests passing; about 30,000 lines of app JavaScript (largest: `schema.js` 1607, `ui/importing.js` 1225, `saving.js` 1180). I read the handoffs, the saving and money code paths I spot-checked, and the File menu and header changes. I did not read the whole codebase line by line, did not run a real browser on a phone, and did not test real Google Drive or real file pickers.

## Priority 1: fix before real data goes anywhere new

1. **Money data shares a web origin with other apps.** The design spec says money data should have its own origin. The static copy is served at `static.burnclouds.net/finance/`, on the same origin as the other apps there (see the static-site memory). Recommendation: decide the final origin before publishing more; until then, treat the static copy as a test copy.
2. **Floating-point rounding in calculator money math.** `app/js/calc.js` uses `Math.round` on products of cents and rates (lines 35, 41, 193, 245). AGENTS.md says money is whole cents and escalates money arithmetic. Recommendation: a targeted review of `calc.js` by a second model, with tests at the .5-cent boundaries.
3. **Pile of unreviewed, uncommitted work.** Many handoffs say "built, not committed, not reviewed". Recommendation: review and commit in batches, starting with the money and data-safety items, and stop starting new features until the backlog is down.

## Priority 2: correctness and clarity

6. **Import: changing one column clears every row choice** (`importing.js`, `startOver()`). Keep choices and re-plan (already in the import review).
7. **Duplicate account and category names are not refused.** Owner question still open. Recommendation: refuse, as the handoffs recommend.
8. **Paychecks in the wording module.** A handoff notes `savewording.js` does not know the paycheck data: its amounts would be treated as cents, and it says "Other data" for paychecks. Recommendation: fix before paychecks are used with real data.
9. **A $0.00 bank row can be offered as a match** (open, `importing.js`). Recommendation: skip rows that are budget transfers.
10. **Process rule that is easy to break.** `node tools/sw-version.mjs` must run after any `app/` change, or phones keep the old build. Only `tests/sw.test.js` catches a miss, and only if the test suite is run. Recommendation: a git pre-commit hook (there is no hook directory set up now) that runs `sw-version.mjs` and fails the commit if the build id changed without it.

## Quality of life: import

11. Remember the last account and file per bank, so a monthly download needs fewer taps.
12. A one-line summary of the column mapping above the plan (for example: "Date col 1, dd/mm/yyyy · Amount col 4 · Invert off · Change").
13. Put the Invert checkbox next to the sample rows, not only after the amount column is chosen.
14. Show problems directly under the field they concern, not in a separate line that may be off screen on a phone.
15. Show "New account" as the first choice when no accounts exist, rather than a disabled "Add an account first".

## Quality of life: budget creation and setup

16. Split setup step 1 into "Year" and "Import files" (step 1 currently mixes them).
17. Put setup messages next to the button that caused them, so they are not at the top while the button is at the bottom of a long step.
18. Tick each setup step when nothing is left to decide there.
19. One "Show more" per step, not per group, on the Categories step.
20. A short "what you will get" sentence at the start of the budget step: the monthly total, the number of lines and whether the year is complete.

## Quality of life: whole app

21. The File menu is now smaller (710f9da). The remaining notes at its bottom repeat the Quick Save and unsaved-changes wording; trim to one line.
22. One Help entry point: the header "?" is gone, so Help is in File and on the first screen. Losing the per-screen link is a real loss; consider restoring it as a link in each screen's own header, not the global one.
23. Use the same wording for the same state everywhere: "Not yet saved" and "N unsaved changes" are different states, but users will not see the difference. Recommendation: one short explanation in the manual, and a tooltip.
24. Make the "Calculators" button less prominent on phones: it competes with Quick Save for the header.

## What I would do next, in order

1. Decide the origin question (1) and the calculator review (2) with the owner.
2. Review and commit the open branches in batches, money and data safety first.
3. Then the quality-of-life items above, starting with 6, 16 and 12.

## Owner's view (2026-12-31): not priorities

- The one-way schema upgrade (earlier item 3) and the untested platforms (earlier item 4) were removed from Priority 1 at the owner's direction. Revisit only if the owner asks.

## Not covered

- A full line-by-line security review; the handoffs say none has been done on the Drive or sync code.
- Accessibility beyond what the handoffs record (no screen reader test).
- The kit (`app/js/kit`) except where the handoffs mention it.
