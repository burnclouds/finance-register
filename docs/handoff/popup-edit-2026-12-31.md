# Show me window: choose and open; transfers from the categorise step (2026-12-31)

Built, uncommitted, not reviewed. Built in a worktree while another agent changed imports and an account "money in and out are reversed" action elsewhere; neither was touched here.

## Show me window (`ui/suggestions.js`)
- Per payee: **Category: …** opens the category box (New category included). Another category ticks the row. Unmatched or emptied text is flagged and Apply refuses while such a row is ticked. Title and summary give counts per category, reconciled left out. One write (`applyChoices`, moved to `js/setup.js`).
- Per entry: **Open** shows it in a window over this one (`ui/entrywindow.js`, the register's entry form). No Delete or Make a transfer there; `ui/entryform.js` now draws those only when given a handler.
- Rows stay listed when an edit changes what is learned; one that appears later starts unticked.

## Transfer to… (`js/transferto.js`, `ui/transferto.js`)
- On step 3 cards (and card-payment cards) and as **Transfer…** on the ticked-entries bar. Per entry: link, join, add the other side, or leave alone with a reason. One command, one Undo ID; refused if the plan changed since it was shown.
- `applyPairs` and `addOtherHalf` take an optional `noteId`.

## Import finding (checked in `tests/transfer-to.test.js`)
A side added this way is offered as **Match** (class `maybe`, no default) for a bank row of that account dated within 5 days (`PAIR_DAYS`). Further off the row is `new`, ticked to add, so the money would be counted twice. The window warns for every account that gets a new side, except a cash account with no imports. A link with another possible match says so on its row (the card flow would call it unsure). Widening that is an import change, not made here.

## Decisions to check
- An amount 6 to 10 days off in the other account is left alone, not linked and not added; link it by hand on Transfers.
- A hand-typed transfer of the same amount within 10 days counts as already recorded, so that entry is left alone.
- Making a new account is its own write (the Add account window); Undo of the transfers does not remove it.
- After the Add account window, which goes to the new account, the address is set back.
- Sides are made on slim data: 60 adds among 8,000 invented entries took 5.9 s before, 155 ms after.

## Tests
`tests/show-me-screens.test.js`, `tests/transfer-to.test.js`, and the files touching changed code (69 of 73 test files, 1345 tests): all pass. Full sweep not run. `tools/sw-version.mjs` run. Headless Chromium at 320 px: no sideways scroll in the Show me window, its picker and flag, the entry window over it, the cards, the transfer and new-account windows; Escape on a changed entry window asks first and leaves both windows open; a transfer was written to a new account. Not tried: a real phone (nor its back gesture), the register's and Payees' bulk bar in a browser.

## Next
Review.
