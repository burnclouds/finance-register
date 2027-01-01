# Failing test: budget chart entries

Test: tests/slice-16-screens.test.js, "Edit on the budget chart's entries opens the paycheck" (around line 302). It fails with "Nothing to click" at the step that clicks the button labelled "Entries of March 2026".

Known: it also fails on commit 5b59a4b (before today's changes). So it is an older regression, not from the colour or phone work.

## Task
1. Find out why the "Entries of …" month button is not on the page after "By month" is clicked. Start at app/js/ui/budget.js (the chart button near line 605 and the chart view near line 850) and app/js/ui/budgetchart.js (the month table near line 61).
2. Decide which is right: the UI has changed and the test is stale, or the UI lost the button. Say which, with evidence.
3. If the UI lost the button, fix the UI so the button is there again, with the same aria-label. If the test is stale, update the test to use the current, documented way to open a month's entries. Do not weaken the assertion (it must still check the paycheck window opens with "Delete paycheck").
4. If the fix needs a design choice, stop and write the choice in the handoff instead of guessing.

## Constraints
- Run only tests/slice-16-screens.test.js and tests/budget*.test.js (or the closest ones you find). Do not run the full suite.
- Run `node tools/sw-version.mjs` after any change to app/.
- Do not commit. Do not push. Do not touch private/. Do not edit the kit repo.
- The sandbox blocks some shell calls (EPERM). If a test fails that way, say so; do not change the test.

## Report
Cause, what changed, test results with pass or fail counts, anything not verified. Keep it short.
