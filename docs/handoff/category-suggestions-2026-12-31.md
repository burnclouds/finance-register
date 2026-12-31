# Learned category suggestions (2026-12-31, uncommitted, not reviewed)

Owner request: after many payees of one bank category go to another category, suggest that one.

- `app/js/learned.js`: the precedence (payee's own history or group category; learned; bank name) and the reason text. Derived from stored entries; no schema change.
- Learned: one vote per payee (`payeeGroupKey`), its latest single category; money in and out apart; needs 3 other payees and two thirds of them (`MIN_PAYEES`, `agrees`). Both thresholds are a choice for the owner to confirm.
- Setup step 3 also counts choices made on cards and not yet written.
- `app/js/ui/suggestions.js`: the chip with its reason, and the apply-to-all window (writes with `applyCategory`: only uncategorised, unreconciled entries).
- Shown on setup step 3, Payees, import preview, entry form, Set category window. Never applied without a press. Payee history still prefills import and new entry as before.
- `named` and `choosable` moved from `setup.js` to `learned.js`.

**Tests:** new `tests/category-learning.test.js` (13) and `category-learning-screens.test.js` (8). Every `tests/*.test.js` run one by one on the final code after `node tools/sw-version.mjs`; all pass.

**Browser:** headless Chromium at 320 px, 1,500 made-up entries: Payees card, apply window, setup card and entry edit have no sideways overflow. A Payees refresh took 14 ms. Real devices and screen readers untried.

**Open:** not reviewed. Choices made in an import preview do not count until imported.
