# Quick wins (backlog items 18-25)

Source: docs/BACKLOG.md and docs/handoff/usability-onscreen-2027-01-01.md. Wording and behaviour changes only. No new stored settings, no data-format change.

## 18. Reconcile: statement date in the bank-balance label
- The reconcile screen's "Balance the bank shows" field becomes "Balance the bank shows on <statement date, as dd/mm/yyyy>", updated when the statement date changes. Screen: Reconcile (app/js/ui/reconcile*.js or where "Balance the bank shows" is written).

## 19. Reconcile: reason beside a disabled "Done"
- When "Done" is disabled, a short line sits beside it saying why: "Type the balance the bank shows." when no bank balance is typed, or "The difference is not zero." when the difference is not zero. Use the existing reasons if the code already has them; do not invent new rules.

## 20. Budget: unbudgeted line shows "No amount set"
- A budget line with no amount set (Budgeted "Not set") shows "No amount set" in place of a red Remaining figure. Remaining shows only when an amount is set. Keep Spent as it is.

## 21. Category box: a hint before the first category
- In the entry dialog's Category box, when no categories exist, the hint under the box reads "Pick or add a category. Choose New… to add one." Do not change the refusal message.

## 22. Uncategorised block: "Show them" button
- On the budget screen, the Uncategorised block gets a "Show them" button when it has money out or money in. It opens the register filtered to uncategorised entries, using the existing filter if there is one. If there is no such filter, the button is not added and you say so in the report.

## 23. Sidebar group label
- A Checking account is grouped under "Cash". Make the group label match the account type: checking and savings under "Bank accounts" or the existing equivalent, credit cards under "Debts" (already). Check the existing group names in app/js/ui/accounts.js and pick one label per type. Report the mapping you used.

## 24. "Delete rule" and "Remove"
- In Recurring: the Due list's "Delete rule" and the Rules list's "Remove" do the same thing. Use one word, "Delete rule", in both places, with danger styling (the existing danger class) on both.

## 25. Debt payoff: APR prefill, calendar dates, and a clear note
- When a debt account has an interest rate, prefill the APR field with it.
- Results show a calendar month and year (for example "March 2027"), not "month 14". Keep the month count as secondary text.
- Under the form, a short line: "Changing a value clears the results. Press Compare again." (or the existing button name).

## Tests
- Add or update tests in the closest files for each item (reconcile screen, budget screen, accounts, recurring, debt payoff). Use invented data only.
- Run only those closest test files. Do not run the full suite.
- Run `node tools/sw-version.mjs` after your last change to app/.
- Do not commit. Do not push. Do not touch private/. Do not edit the kit repo.
- The sandbox blocks some shell calls (EPERM). If a test fails that way, say so; do not change the test.

## Report
Per item: done, or not done and why. Files changed. Tests run with pass or fail counts. Keep it short.
