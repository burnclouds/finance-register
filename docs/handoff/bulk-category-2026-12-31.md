# One category for many ticked entries (2026-12-31)

**Status:** built; every `tests/*.test.js` passes one by one; headless Chromium at 320 px with made-up data. Not committed, not reviewed. Writes money records' categories: review due.

- Command: `app/js/bulkcategory.js` (`planCategory`, `setCategory`), over `saveGroup` of `payeegroups.js` with entry IDs only, so no alias is written. UI: `app/js/ui/bulkcategory.js` (`bulkBar`, `rowPicker`).
- Screens: Payees, setup step 3, account register (**Select entries**; not on retirement, investment or Bitcoin accounts). `ui/register.js` changes: import, picker, two nodes, the date cell, one `drawn` call.
- Reconciled entries: category changes, mark stays, asked first. Splits, transfers, value and Bitcoin records left and counted.
- Undo: one write, but one line per entry under Unsaved changes. A single Undo for the batch would need a batch marker or new grouping in `unsaved.js`: owner decision.
- A group's remembered category (alias) is not updated, so it still wins on later imports.
- The sticky bar is about 185 px of a 640 px screen on Payees, 130 px elsewhere. Checked at 320 and 800 px.
- Tests: `tests/bulk-category.test.js`, `tests/bulk-category-screens.test.js`. Real devices and screen readers untried. Redaction tool tests not run (untouched).
