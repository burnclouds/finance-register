# Show me for suggestions, typed-category flags, card payments (2026-12-31)

Built, uncommitted, not reviewed.

## Changes
- Batch buttons read "<category>: N payees · Show me". The window shows each payee's total and its entries (date, amount, stored payee text, account). Nothing is written before Apply. Same window on the Payees screen.
- Red flag (`categoryFlag`, ui/category.js) on setup step 3 cards and import rows: quotes the text; choose, Create (existing New category window; not offered for "Transfer" or a name two categories share), Clear the box.
- Warning reworded, with Show me / Show all (setup); import footer has Show me.
- Typed text that now matches a category is selected, with a notice. It used to stay counted as unmatched.
- Fixed: import "Go to it" for undecided rows could land on a bad-category row and then fail to show it.
- Card payments (new `app/js/cardpayments.js`): step 3 offers Mark as transfer (existing `applyPairs` window, with both sides listed), Import the card, "This isn't a card payment". Left out of batches (setup and Payees) and Select all shown.

## Findings
- How text got into the boxes: typing only. The app puts in a box either a chosen category's name or what was typed. Partial search text left without picking a line stays there.
- Payees screen: no typed category boxes and no such count; nothing to flag.
- Import preview had a per-row message but no quoted text, actions or filtered list; now it has them.

## Decisions to check
- A pair is offered only where no other money out claims the card entry, and not one refused or set aside on Transfers.
- A card named only with common words ("Visa") is not matched by name, and Apple/Google/Samsung/Amazon Pay is not a payment word.
- A payee's own "Use …" button on the Payees screen still appears for card payments.
- Card detection needs a payment or transfer word besides the card's name, so a store-named card does not catch purchases. A payee that is only the card's name, with no bank category, is not detected.
- "This isn't a card payment" is kept for the tab (setup state). The Payees screen does not read it: it still leaves that payee out of batches.
- Money IN on a card ("payment thank you") is still offered a category (requirement was money out).
- Other places (register entry, import preview, Set category) do not detect card payments.

## Tests
`tests/show-me-screens.test.js`, `tests/card-payments.test.js`, additions in import and category-learning screen tests. Related files run and passing; full sweep not run. Headless Chromium at 320 px: no sideways scroll on step 3, the suggestion window or the mark window. Not tried on a phone; Payees and import screens not looked at in a browser.

## Next
Review.
