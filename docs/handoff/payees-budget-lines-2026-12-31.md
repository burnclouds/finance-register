# Budget lines and payee groups (2026-12-31)

State: built in a worktree. Not committed, not reviewed. No schema version change.

## Changes
- New: `app/js/payeenames.js` (resolver), `payeegroups.js`, `categorymanage.js`, `ui/payees.js`, `ui/categoryedit.js`; tests `payee-groups`, `category-manage`, `payee-screens`.
- Aliases carry two optional fields: `match` (`starts` or `contains`) for a rule, and `categoryId` for a group's category. An older build reads a rule as one exact alias and ignores the category.
- Small edits to shared files: `unsaved.js` (one call, `linkCategoryDeletes`), `ui/budget.js` (Edit window moved out, Payees link), `ui/register.js`, `view.js`, `suggest.js`, `importing.js`, `ui/start.js`, `ui/category.js`, `ui/newentry.js`, `savewording.js`, `css/app.css`.
- `importing.js`: the exact-payee tie-break now compares the bank text, the group comparison the bank text too; the group name counts only against an entry typed under it.

## Tests
Every `tests/*.test.js` run one by one. Headless Chromium at 320 px: payees, group window, budget, edit, delete; no sideways scroll. Redaction tool tests not run (untouched). No real data used.

## Open
- Saving a payee group is not one Undo (a line per entry and alias), unlike a deletion.
- Another task edits `budget.js`, `setup.js`, `register.js`, `unsaved.js`, `history.js` in the main checkout: merge `unsaved.js` by hand; `app/sw.js` and `app/js/build.js` are remade by `node tools/sw-version.mjs`.
- `categoryId` on an alias is not in `manifest.references`, so a category deleted by a merge is just ignored.
- Setup guide's own grouping (`payeeGroups`) is unchanged; it uses the new names.

## Next
Review.
