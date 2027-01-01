# Restore setting next year's budget (regression from backlog 30)

Problem: on copy-layout, Year review lost its next-year writer, and Set up a budget (step 5) can only REMOVE next year's amounts ("Remove next year's existing amount"). Nothing can set them. The owner decided: one place to set amounts (the budget builder); Year review read-only; mid-year line edits unchanged.

Fix: port the next-year writer into Set up a budget, step 5.
- Source of the deleted code: `git show main:app/js/ui/budget.js`. See `writeYear` (around line 354), the picks handling, the copy / per-month / remainder choices, the `unclear` and `wrong` messages, `letGo` (around line 497) and `copyLabel` (around line 729).
- Step 5 must let the user, for each category: copy this year's budget, enter a yearly amount, or enter per-month amounts, with the remainder month; and show the same unclear and wrong messages as before.
- Year review stays read-only with its link "Set amounts in budget setup". Do not restore editing there.
- Mid-year budget line editing (Set amount, By month, Edit) must stay unchanged.
- Keep the existing "Remove next year's existing amount" action.

Tests (invented data only): copy this year's amounts into next year; a yearly amount spread by month with a remainder; a per-month entry; a category with no budget to copy shows the "wrong" message; removal still works. Add these to the setup screen tests.

Rules: do not open private/. Do not commit or push. Do not edit the kit repo. Run only the closest test files (setup-screens, budget-screens, budget-line-button, and the year-review tests if any). Do not run the full suite. Run `node tools/sw-version.mjs` after your last app change. Report per item: done or not done, files changed, tests run with pass or fail counts. Keep it short.
