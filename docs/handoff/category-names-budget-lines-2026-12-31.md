# Category names, budget-line button, Edit and Delete on each line (2026-12-31)

Three owner requests. Built; not committed, not reviewed.

- **"Parent: Parent: Child".** Cause: "Parent: Child" typed or prefilled as a name, with that parent chosen, was stored literally. `placeCategory`, `categoryTwin`, `withoutParent` in `view.js` now govern add, rename, move (and delete's subcategory move), New… and the bank-category match. `categoryLabels` is unchanged and no stored data is rewritten; repair by hand with Budget, Edit (manual).
- **Floating button** on `#budget` (month, year review, charts) is **+ New budget line**, with an optional amount (`addBudgetLine`, one change). The header's Add category is gone. Payees keeps the button hidden, as before.
- **Edit and Delete** beside each line's name on the month view. Year review is a report and has none.

Tests: `tests/category-names.test.js`, `tests/budget-line-button.test.js`; every `tests/*.test.js` passes one by one. Headless Chromium at 320 px: budget lines and the new window. Redaction tool tests not run (untouched). Real devices and screen readers untried.

Open: starter categories and bank import create no names with a parent, so were not changed.
