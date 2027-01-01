# Persona walk-through: budget builder and usability (2026-12-31)

**Status:** findings only; no code changed. Run on invented data (a household over four simulated months, plus invented files in each real export layout). Real data was not opened in the browser.

## Reconciliation difference (resolved, not an app bug)
- The difference moved from 0 to −122,706 cents between runs. The app computes the difference as the bank's ending balance minus reconciled and ticked rows only (`app/js/reconcile.js`).
- The test passed the current balance as the January statement balance, so it included a later-dated rent entry that was accepted afterwards.
- With the January statement balance, the difference is 0 and the reconciliation finishes with no adjustment.
- Ask: make the reconcile screen's ending-balance label say "balance on the statement date" so people don't type today's balance.

## Budget builder (Set up a budget)
1. **Unbudgeted money (red text, no action):** "Not in this budget, having no category: … out and … in." Add "Show them" or "Categorise them".
2. **Budget step heading:** "From January 2026 to May 2026" while the data ends in April. Probably the test clock; confirm.
3. **Less than a full year:** the legend is unclear. Suggest "Scale to twelve months?" with plainer option text.
4. **Step numbering:** step 1 is not numbered; steps 2 to 5 are.

## Transfers step
5. Each card offers "Categorise" next to the transfer actions, which is confusing for a transfer.
6. The summary "0 likely, 0 to check, 1 unmatched" is terse.

## Categories step
7. Two panels appear in a row: "Bank categories", then "3. Categorise by payee". Merge them or label the order.
8. Ordinary purchases offer "Transfer to…" or "Transfer from…" (e.g. a pharmacy purchase).
9. A money-in transfer appears as a categorisable income item, so it could be categorised as income by mistake.
10. Two write behaviours are explained in one footnote: Categorise on a card, and "Set category…" for ticked entries. Make the difference visible where the choice is made.
11. "Categorise 0 entries (0 payees)" is shown as an enabled-looking action with nothing to do.

## Repeating step
12. Every item says "Seems to have stopped". That is right for these dates, but the copy should say what it is measured against (the last payment seen and today's date).
13. "Set up 0 repeating items" is enabled with nothing selected. Disable it.

## Layout (390 px)
- The budget step fits the width, with no sideways scrolling. The step buttons wrap to two rows. The table and the "Write" button are readable.
- The setup nav takes three rows at 390 px. Acceptable, but worth a look with the step numbering fix.

## Import layouts (invented files, real shapes)
- All four layouts imported: a bank CSV, a credit union CSV with a preamble above the header, a payment app CSV with "$" amounts, and a credit union-style OFX.
- Re-importing the same OFX added nothing.
- Open question: a CSV row matching an OFX row from the same account was added, not matched, and no possible duplicate was reported. Needs a check with the a credit union CSV and OFX that are both in the exports folder.

## Not covered
- Undo after reconciliation reports "nothing to undo".
- Recurring and reconciliation on the phone.
- The real-data browser pass.
