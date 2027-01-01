# Decided usability changes (backlog 26-30)

Source: docs/handoff/usability-decisions-2027-01-01.md (owner-approved recommendations). Keep the wording plain. No data-format change.

## 26. Budget screen: floating button becomes "+ Add entry"
- On the Budget screen, the floating button ("+ New budget line") reads "+ Add entry". It opens the New entry dialog (a purchase).
- Inside the New entry dialog, add a "New budget line" button beside "Enter a paycheck" and "Budget transfer…". It opens the existing new budget line form.
- If no account exists yet, "+ Add entry" opens the New budget line form instead (an entry needs an account). Say so in the report.
- The register's "+ New entry" button is unchanged.

## 27. Accounts: Import and budget lists always visible
- The Accounts column always shows "Import a bank file" (even after the first account exists), beside "Add account".
- Under it, links to "Payees" and "Categories" (the same screens as on the Budget header).

## 28. "Find in all accounts"
- On the register's "Search and filter" section, add "Find in all accounts". It searches every open account's entries by payee, memo and category text, and lists matches with the account name, date and amount. Clicking a match opens that account's register at that entry.
- Read-only. No new stored setting.
- If the existing search can only work on one account, build the smallest version that works across accounts, and say what it searches.

## 29. Category Delete leaves the budget builder
- Step 5 of Set up a budget does not offer "Delete" for a category. "Leave this out" stays.
- Category deletion remains on the Categories screen with danger styling and its confirmation.

## 30. Next year's budget in one place; mid-year edits kept
- Set next year's amounts in the budget builder only. Year review shows next year read-only, with a link "Set amounts in budget setup".
- Budget lines stay editable mid-year on the Budget screen: per line (Edit / Set amount) and per month (By month). Do not remove or change these.

## Tests
- Add or update tests in the closest files: budget screens, accounts, register/search, setup screens (step 5), Year review, and the entry dialog.
- Invented data only.
- Run only those test files. Do not run the full suite.
- Run `node tools/sw-version.mjs` after your last change to app/.
- Do not commit. Do not push. Do not touch private/. Do not edit the kit repo.
- The sandbox blocks some shell calls (EPERM). If a test fails that way, say so; do not change the test.

## Report
Per item: done, or not done and why. Files changed. Tests run with pass or fail counts. Keep it short.
