# Budget transfers, the group checkbox label, and the Categories screen (2026-12-31)

Built in a worktree; not committed, not reviewed.

## Budget transfers
- One $0.00 `entry` with two splits, -X and +X (`app/js/budgettransfer.js`; no format change). From A to B: A shows X less, B more. Spending: A +X, B -X. Income: the reverse. Kinds are not mixed (refused in `addEntry`/`editEntry` for $0 entries).
- New entry window: **Budget transfer…** (`ui/budgettransfer.js`); the register's Edit opens the same window.
- Left out of reconcile, the open tax year, payee grouping, learned suggestions; history labels it under its own key.
- **Open:** `importing.js` (owned by other work) can still offer a $0.00 bank row as a match. Fix: where `standing` is built, skip records for which `isBudgetTransfer` is true. There is a `todo` test in `tests/budget-transfer.test.js`.

## Label
Setup step 3 cards: "Select all" is now "Select this group".

## Categories screen (`#categories`, link on the Budget screen)
- `ui/categories.js`; `mergeCategories`, `splitCategory`, `changeOf`, `revertChange` in `categorymanage.js`. No new storage.
- Merge is `deleteCategory` for each, in one write. Split moves only the parts in the source category; budget amounts only as typed; per month the two lines' total is kept.
- "Later imports" uses the payee group's category (alias). Unticked, a payee is held on the source only if moving would otherwise change where it goes.
- Undo: a button on the screen (held in memory, gone on reload). In the unsaved list a merge is one family; a move is per line, but moved budget amounts are linked.
- Open on a listed entry: ordinary entries only; a transfer's charge can be moved but not opened from here.

Checked at 320 px in headless Chromium, with budget amounts present: no sideways scroll. Not tried on a phone. A full sweep was run once after the budget-transfer work (1487 pass, 1 todo), before the Categories screen.
- Fixed before hand-back: Undo now deletes again what a split brought back; the change undone is taken from the data the command ran on; only true moves of budget amounts are linked in the unsaved list.

Tests: `tests/budget-transfer.test.js`, `tests/categories.test.js`.
