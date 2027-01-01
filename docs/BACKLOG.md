# Finance Register backlog

Status as of 2027-01-01. Numbers are stable, so cite them in handoffs and commits. Sources are in `docs/handoff/`.

Key: **[ ]** open, **[~]** partly done, **[x]** done, **(D)** needs an owner decision, **(T)** needs a browser or phone check, **(B)** build work.

## Done (for reference)
- [x] 1. Kit 0.9.0 (one-step undo, colour choice) pushed to GitHub (`a42d0d3`).
- [x] 2. App on GitHub: `main` at `0817ba8`, including step undo and the colour choice.
- [x] 3. GitHub Pages refreshed to build `a00da962b242`, matching local.
- [x] 4. Full sweep on the step-undo change: 1,603 tests, 0 failures.
- [x] 5. Budget-chart test no longer depends on the current year.

## Needs your decision (D)
- [ ] 6. (D) Mortgage as an account type. Changes the data file format. The snowball cannot exclude a mortgage by type until this is decided. (`docs/handoff/debt-payoff-2026-12-31.md`) *Decided: A. Plan revised (mortgage-type). Waits on item 42 and the kit change.*
- [x] 7. (D) Where money data lives: `static.burnclouds.net` or `burnclouds.github.io`. They do not share saved data. (`docs/handoff/system-review-2026-12-31.md`) *Decided: A. Keep both origins. static.burnclouds.net is the owner test site only.*
- [x] 8. (D) Keep `reference/flightlog` (Flightlog source) public in the finance repo, or remove it from the public history. (`docs/handoff/persona-walkthrough-2026-12-31.md`) *Decided: C. Removed from the tree (flightlog-out). Public history still holds it; owner decides on a history rewrite.*
- [x] 9. (D) Remember the Quick Save warning's Dismiss on the device. Needs a small stored setting. (`docs/handoff/phone-fixes.md`) *Decided: A. Done on dismiss-memory, corrected so Dismiss stays hidden.*
- [x] 10. (D) Step undo: should it also undo after a save, as a new edit? Decided no (option A). Confirm it stays that way. (`docs/superpowers/plans/step-undo.md`) *Decided: A.*
- [x] 11. (D) Static site copy of the current build: copy only when asked. Current static build predates step undo and the colour choice. *Decided: stop using static.burnclouds.net except for testing unpushed features. GitHub Pages is the public site.*

## Needs a browser or phone check (T)
- [ ] 12. (T) Step undo in a browser: change, undo, change and save, undo refused. Check the File menu wording, which now covers every change.
- [ ] 13. (T) Colour choice in a browser, including whether the page flashes on startup. (`docs/handoff/theme-menu.md`)
- [ ] 14. (T) Setup write messages (transfers, bank categories, budget) at 390 px. Headless runs could not show the write result. (`docs/handoff/phone-layout-2026-12-31.md`)
- [ ] 15. (T) Register, reconcile, debt payoff, recurring and dialogs at 390 px. Only Budget, Accounts and Set up a budget have been checked. (`docs/handoff/usability-phone-2027-01-01.md`)
- [ ] 16. (T) Real devices: file pickers, Firefox, Safari, screen readers, and real Google Drive. (`docs/handoff/system-review-2026-12-31.md`)
- [ ] 17. (T) Owner's real-data browser pass, using a checklist from the persona run. Not done by any subagent.

## Quick wins from the on-screen check (B)
- [x] 18. (B) Reconcile: label the bank-balance box with the statement date ("Balance the bank shows on 01/01/2027"). (`docs/handoff/usability-onscreen-2027-01-01.md`)
- [x] 19. (B) Reconcile: say why "Done" is disabled, beside the button.
- [x] 20. (B) Budget: an unbudgeted line shows "No amount set" instead of a red Remaining figure.
- [x] 21. (B) Category box: a hint such as "Pick or add a category" before the first category exists.
- [x] 22. (B) Uncategorised block: a "Show them" button. (`docs/handoff/persona-walkthrough-2026-12-31.md`, item 1 and 11)
- [x] 23. (B) Sidebar group label: a Checking account is grouped under "Cash". Check the group names against account types.
- [x] 24. (B) Recurring: one word for "Delete rule" (Due list) and "Remove" (Rules list), and danger styling for delete.
- [x] 25. (B) Debt payoff: prefill APR from the account's rate, show calendar dates in results, and say that editing a field clears the results.

## Usability decisions to build (B, decided 2027-01-01)
- [x] 26. (B) Desktop landing: the floating button reads "+ Add entry" (a purchase, with a budget line as an option). (`docs/handoff/usability-decisions-2027-01-01.md`, item 1)
- [x] 27. (B) Import: a permanent button on Accounts, even after the first account exists. Payees and Categories get a link from Accounts.
- [x] 28. (B) Search across all accounts, as "Find in all accounts" beside the per-register search.
- [x] 29. (B) Move category Delete out of the budget builder; keep it on the Categories screen with danger styling and confirmation.
- [x] 30. (B) Next year's budget set in the builder, with Year review read-only. Users must still change budget lines mid-year, by line and by month.
- [x] 31. (B) Baby Steps page: describe the two plans neutrally; name the method and cite its source in the manual. Do not suggest pausing retirement investing; keep the pause input and the match figure.
- [x] 32. (B) Keyboard shortcuts, after the usability pass. Shift-click range selection first.

## Walk-through findings still open (B)
- [x] 33. (B) Budget builder: clearer "less than a full year" option text. (`docs/handoff/persona-walkthrough-2026-12-31.md`, item 3)
- [x] 34. (B) Transfers step: remove "Categorise" from transfer cards; replace "0 likely, 0 to check, 1 unmatched" with plain words.
- [x] 35. (B) Categories step: stop offering transfer actions on ordinary purchases; explain Categorise vs "Set category…" in one place.
- [x] 36. (B) Repeating step: say what "Seems to have stopped" is measured against; disable "Set up 0 repeating items".
- [x] 37. (B) Phone: the Quick Save warning's Dismiss sits on its own line. (`docs/handoff/phone-fixes.md`)
- [x] 38. (B) Phone: the floating button covers Total expenses while scrolling on Budget. Add bottom padding.
- [x] 39. (B) Desktop: budget lines with "Not set" shown as an overspend (Remaining in red).

## Money and data safety
- [x] 40. (B) a credit union: a CSV that duplicates a row already imported from the OFX is left undecided, but the app doesn't say which file it came from. Mark rows from a second format and suggest "match" for exact matches. (`docs/handoff/money-checks-2027-01-01.md`)
- [~] 41. (B) Second-model review of rounding in `app/js/calc.js` (money arithmetic), by Sonnet, with Opus for any disputed case. *(reviewed, no cent-loss bug; one optional rounding fix)*
- [ ] 42. (B) Backup before a schema upgrade. Owner set this aside; revisit before real data changes version. (`docs/handoff/system-review-2026-12-31.md`) *Plan written (mortgage-type, step 1). Needs owner go-ahead for a kit change (0.10.0).*
- [~] 43. (B) Step undo: check the storage size of the saved undo copy against the browser's limit, on a register of real size. *(size measured, timing not done)*

## Platform and housekeeping
- [ ] 44. (B) Gonkulator kit update box (`updatebox.js`) is vendored but not wired into the app. Decide whether to switch from the app's own update code.
- [ ] 45. (B) Check the GitHub Actions run for the Pages workflow now that the workflow file is on `main`. Pages still serves from `gh-pages`.
- [ ] 46. (B) Confirm the Awana directors' tool public repo holds only invented roster data. (Owner to confirm.)
- [ ] 47. (B) Baby Steps: check Ramsey's exact wording on the retirement pause before the page quotes it. The page is paraphrased now.
- [ ] 48. (B) Bulk-category branch is archived at tag `archive/bulk-category-a3d`. Revisit only if the usability pass shows the need.
