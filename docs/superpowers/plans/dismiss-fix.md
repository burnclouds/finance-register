# Fix: Dismiss stays hidden (backlog 9, correction)

Owner decision: once Dismiss is pressed, the Quick Save warning stays hidden. It comes back only when Remove data from this device is used, or a different register is opened.

The current build brings the warning back on the first unsaved change after a clean save. Remove that rule.

Change:
1. The warning is hidden whenever the device value for this register says dismissed.
2. Do not reset the dismissal on saves, edits, reloads, or unsaved-change timing.
3. The dismissal is cleared only by Remove data from this device (existing behaviour, keep it) or by opening a different register (the device value is keyed by file ID, so this already happens; confirm it).
4. Remove the code and tests that bring the warning back on the first change after a save.

Tests (invented data only): dismiss, then save, then make a change: the warning stays hidden. Dismiss, then open a different register: the warning shows for that register. Remove data clears the dismissal (keep the existing test).

Rules: do not open private/. Do not commit or push. Do not edit the kit repo. Run only the closest test files (keeping, save-state, leave-register and slice-3a2). Do not run the full suite. Run `node tools/sw-version.mjs` after your last app change. Report per item, files changed, tests with pass or fail counts. Keep it short.
