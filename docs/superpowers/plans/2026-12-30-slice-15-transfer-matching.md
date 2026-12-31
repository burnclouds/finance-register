# Slice 15: transfer matching with options, suggestions and context

Owner, 2026-12-30, on the setup guide's transfer pairs: "Needs options, suggestions and more context for matching."
Seen: two equal amounts on one day from two savings accounts to one checking account, marked "Another entry could be the
other half" with no way to see or choose the other.

## Each card
- Both sides in full: account, date, payee as the bank wrote it, memo, amount, and that account's balance after it.
- **Why it is suggested**, in words: same amount, days apart, both descriptions say transfer, a description names the
  other bank or account, this route seen N times. A confidence of **Likely** or **Check this**, never a number.
- **Options:** every candidate for either half, listed with the same context, to choose from; **Not a transfer**;
  **Other half is not here**, choosing which account it went to or came from (say plainly that this adds the missing
  side to that account and changes its balance; a later import of that account must match it, not double it).
- Choosing an entry for one card takes it from the others, which update. Nothing ambiguous is chosen in advance.

## The list
- **Check this** cards first. Counts of likely, to check and unmatched. **Accept all likely**.
- A list of rows that look like transfers and have no candidate, with the same options.
- Pick any two entries by hand (search by amount, date, account).
- Better suggestions: words and reference numbers shared by the two descriptions, the other bank's name, and the routes
  the owner has already confirmed.
- The same screen is reachable after setup, from the accounts screen, for later imports.
- The floating **New entry** button does not cover the setup or matching screens.

## Rules
No new stored format unless unavoidable (say so). Money in whole cents; a pairing never changes a balance except the
"not here" option, and Undo takes each back. Made-up data only in tests; 320 px.

## Built to move into the kit
The owner: the same issue came up with people in Flightlog; "something to be learned for the kit". Keep candidate
ranking, one-use-only selection and list states in a module with no finance terms (the app passes items, reasons and
descriptions), and the card screen as separate from the transfer specifics as is simple. Do not edit the kit in this
slice. See docs/reviews/2026-12-30-lessons-learned.md.
