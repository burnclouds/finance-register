# Uncategorised filter and range selection (backlog 22, 32)

## 22. "Show them" for uncategorised entries
- The budget screen's Uncategorised block (money out and money in not yet given a category) has a "Show them" button. It opens the register filtered to entries with no category in that month.
- There is no existing filter for this. Build the smallest one: a filter option "No category" on the register's existing filter controls, and make "Show them" open the register with that filter set for the month. Reuse the existing filter code; do not add a second filtering system.
- Test: an uncategorised entry appears under "No category" and a categorised one does not; the button opens the register for the right month.

## 32. Shift-click range selection in the register
- In the register, shift-click selects every row between the last clicked row and this one, for whatever the register's existing tick or select control does. Use the existing selection logic; do not invent a new one.
- Escape or a plain click clears the range in the usual way. Nothing is written by selecting; only the existing actions (for example Categorise or Set category) write.
- Touch devices have no shift key. Leave them unchanged and say so in the report.
- Test: shift-click from row 2 to row 5 selects rows 2 to 5; a plain click afterwards selects only that row.

## Rules
- Invented data only. Do not open private/. Do not commit or push. Do not edit the kit repo.
- Data safety: selection must not write. Check this in the test.
- Run only the closest test files: register tests, budget-screens, and the filter tests. Do not run the full suite.
- Run `node tools/sw-version.mjs` after your last app change. Run the help build if docs/manual changed.
- Report per item: done, or not done and why. Files changed. Tests with pass or fail counts. Keep it short.
