# Fixes from the Sonnet review of the stack (invented data only)

Each item names the file and line from the review. Confirm each on the current code first, then fix.

## Confirmed (fix these)
1. By month (app/js/ui/nextbudget.js line ~37, and app/js/register.js line ~534): a typed month amount is dropped when the choice is "Keep". Example: March 2027 is 50.00; type 90.00 and keep "Keep"; the write says ok and March stays 50.00. Fix: a typed amount always wins; or refuse and name the months kept. Pick one and test it.
2. Stale row (app/js/ui/nextbudget.js lines ~154-159): change a yearly amount elsewhere while the 2027 preview is open, then "Write these" refuses, and Cancel then Review amount refuses again. Fix: recompute the year review inside writeYear, so the preview does not go stale.
3. Link target (app/js/ui/budget.js line ~625): "Set amounts in budget setup" is a bare "#setup". It opens step 1, not step 5, and ignores the year being reviewed. Fix: pass the year and the step in the link, and make the builder open on step 5 for that year. Budget-only years must be selectable.
4. Dismiss after save (app/js/ui/keeping.js line ~22): Dismiss while unsaved, then save, and the notice reappears with no new change. Fix: a null saved period is not a new change. Dismissing while clean keeps the notice hidden for later clean periods too. Test both.
5. Select all shown (app/js/ui/bulkcategory.js lines ~189 and 229): after a range selection, "Select all shown" keeps range mode, so unticking one row can change the opposite set. Fix: reset the range and the anchor in selectShown. Test it.

## Suspicions (check each; fix only if the check confirms it)
6. Import note (app/js/ui/importing.js lines ~602-606): the import date uses imports[0], which can be a match mark or the other side of a transfer, and the date is cut with slice(0,10) in UTC. Example: 9 pm on 1 January in Ohio shows 2 January. Fix: use the date in local time, and use the import record that made the entry (not a match mark). If the record is not there, show no date.
7. Show them (app/js/ui/budget.js lines ~596-599): it clears the other filters and leaves "Show closed" on. Fix: do not change showClosed globally; keep the user's other filters.
8. No category and Gross (app/js/view.js line ~227): a paycheck-linked deposit with no category is listed, though the Gross figure excludes it. Check, then make the filter match the Gross figure.
9. No category and $0 (app/js/view.js line ~227): a $0.00 entry with no category is hidden. Check; fix so a zero entry with no category is listed.
10. Suggested match (app/js/ui/importing.js line ~597): "Suggested: match" also shows when both payees are empty, on date and amount alone. Fix: require a payee on at least one side, or say it is a date-and-amount match.

## Rules
- Invented data only. Do not open private/. Do not commit or push. Do not edit the kit repo.
- Default choices in importing must stay null for every class that was null. Check this in a test.
- Run only the closest test files (nextbudget, budget, keeping, bulk category, importing, view, and the register tests). Do not run the full suite.
- Run `node tools/sw-version.mjs` after your last app change.
- Report per item: confirmed or not, done or not done, files changed, tests with pass or fail counts. Keep it short.
