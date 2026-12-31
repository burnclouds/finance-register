# Handoffs

## Open

- [System review and quality-of-life recommendations](handoff/system-review-2026-12-31.md) (2026-12-31; first pass by the main session, not yet reviewed by Sonnet or Opus; no code changed, not committed). Top items: the origin of the static copy, calculator rounding, and the unreviewed backlog. The owner set the schema and untested-platform items aside.
- [Review: import, budget setup, layout and quality of life](handoff/review-import-setup-2026-12-31.md) (2026-12-31; review only, no code changed, not committed). Top item: changing one import column throws away the row choices.
- [Header help moved into File, Tools](handoff/help-screen-2026-12-31.md) (2026-12-31; built in worktree `help-menu`, help and import-screen tests pass; not committed, not merged, phone check not done). The per-screen `?` link is gone.
- [Phone layout check from owner screenshots](handoff/phone-layout-2026-12-31.md) (2026-12-31; fixes committed in 59d2d7f and on main; full sweep 1547 pass; copied to the static site as e6032d5441ec. Browser check on the import form and header with a register open not done).
- [Debt payoff](handoff/debt-payoff-2026-12-31.md) covers calculator comparisons, device inputs and verification.
- [Slice 17 owner feedback](handoff/slice-17-feedback-2026-12-31.md) covers repeating dates, transfer review and Accounts navigation.

- [Slice 17 suggestions and budget summary](handoff/slice-17-summary-2026-12-31.md) covers device precedence, register votes, proposed totals and remaining checks.

- [Slice 17 tasks 1 and 2](handoff/slice-17-task1-2-2026-12-31.md) covers bank categories in the guide and single-file import, device choices, grouped Undo, tests and browser limits.
- [Release 2 merge checks](handoff/release-2-merge-2026-12-31.md) covers import matching, card reversal, manual and help.
- [Card signs the wrong way round](handoff/flip-card-signs-2026-12-31.md): **Money in and out are reversed** on cards and loans, and Invert chosen by itself for card CSVs; built in a worktree, 68 related test files pass (full sweep not run), headless Chromium at 320 px. Not committed, not reviewed.
- [categories-budget-transfer-2026-12-31](handoff/categories-budget-transfer-2026-12-31.md): budget transfers, Categories screen (merge, split, undo), "Select this group". Not committed or reviewed; one import-matching line still to add.
- [Show me: choose a category and open an entry; Transfer to… from setup step 3 and ticked entries](handoff/popup-edit-2026-12-31.md): built, affected tests pass, headless Chromium at 320 px. Not committed, not reviewed.
- [Help screen](handoff/help-screen-2026-12-31.md): searchable help made from the manual, kit 0.7.0 help module; all tests pass, headless Chromium at 320 px. Not committed, not reviewed.
- [Learned category suggestions](handoff/category-suggestions-2026-12-31.md): learned from the owner’s choices by bank category; apply-to-all on setup step 3 and Payees. all tests pass, headless Chromium at 320 px. Not committed, not reviewed.
- [One category for many ticked entries](handoff/bulk-category-2026-12-31.md): Payees, setup step 3 and register; all tests pass, headless Chromium at 320 px. Not committed, not reviewed.
- [Category names, budget-line button, Edit and Delete](handoff/category-names-budget-lines-2026-12-31.md): built, all tests pass, headless Chromium at 320 px. Not committed, not reviewed.
- [Budget lines and payee groups](handoff/payees-budget-lines-2026-12-31.md): move and delete lines, payee screen with names, categories and rules; built in a worktree, all tests pass, headless Chromium at 320 px. Not committed, not reviewed.
- [Slice 15 transfer matching](handoff/slice-15-2026-12-30.md): matching screen, mark/unmark, other half not here; built, 1178 tests pass; not committed, not reviewed.
- [Bitcoin in satoshis or BTC](handoff/bitcoin-units-2026-12-30.md): built; all test files pass; headless Chromium at 320 px. Not committed, not reviewed.
- [Add account offers import](handoff/add-account-import-2026-12-30.md): built; affected tests pass; headless Chromium at 320 px. Not committed, not reviewed.
- [Slice 13, opening or current balance, payment-app accounts, schema 3](handoff/slice-13-2026-12-30.md): built; all tests pass; headless Chromium at 320 and 1200 px. Not committed, not reviewed. No way back to version 2: save copies first.
- [Slice 12, the register is this tax year](handoff/slice-12-2026-12-30.md): built; all tests pass; headless Chromium at 320 and 1200 px. Not committed, not reviewed.
- [Slice 11, account made while importing, payment-app export](handoff/slice-11-2026-12-30.md): built; all 981 tests pass; headless Chromium at 320 and 1200 px. Not committed, not reviewed.

- [Slice 10, budget chart, CSV export, printing](handoff/slice-10-2026-12-30.md): built; all tests pass; headless Chromium at 320 and 1200 px. Not committed, not reviewed.

- [Slice 9 task 2, file format 2](handoff/slice-9-format-2026-12-30.md): built; two named tests wait for task 3. Not committed, not reviewed. **Do not deploy before task 3.** Next: task 3.

- [Slice 7 task 3, budget setup screens](handoff/slice-7-task3-2026-12-30.md): built; named tests pass; headless Chromium at 320 px. Not committed, not reviewed.

- [Slice 7 task 2, no double counting between repeating items and imports](handoff/slice-7-task2-2026-12-30.md): built; its covering tests pass; no browser check. Not committed, not reviewed.

- [Slice 7 task 1, budget setup logic](handoff/slice-7-task1-2026-12-30.md): built; named tests pass. Not committed, not reviewed.

- [Slice 4C, recurring queue](handoff/slice-4c-2026-12-30.md): built, named tests pass, headless Chromium at 320 px. Not committed, not reviewed. Full sweep not run.

- [Slice 4B, reconciliation](handoff/slice-4b-2026-12-30.md): simplified to the chequebook method with dated statement lines; named tests pass. Not committed, not reviewed. Full sweep not run.

- [Slice 4A, budget](handoff/slice-4a-2026-12-30.md): built, named tests pass, headless Chromium at 320, 390 and 1200 px. Not committed, not reviewed. Full sweep not run.

- [Session 2026-12-29](handoff/session-2026-12-29.md): current state, the static copy, and next steps.

- [Closed accounts set apart and tagged](handoff/closed-accounts-2026-12-29.md): built and checked (tests, headless Chromium at 390 and 1200 px). Not committed, not reviewed.

- [Slice 3 finish, task 1: replace in one step](handoff/slice-3-task1-2026-12-29.md): built, named tests pass. Not committed, not reviewed, not tried in a browser. Start new, Open another and Remove now clear in one transaction.
- [Slice 3 finish, task 2: unsaved list and Undo](handoff/slice-3-task2-2026-12-29.md): built, tests pass, headless Chromium at 390 and 1200 px. Not committed, not reviewed.
- [Slice 3 finish, task 3: Restore and Replace all data](handoff/slice-3-task3-2026-12-29.md): built, named tests pass, headless Chromium at 390 and 1200 px. Not committed, not reviewed. Full sweep not run.
- [Slice 3 finish, task 4: offline use and Update ready](handoff/slice-3-task4-2026-12-29.md): built, named tests pass, headless Chromium. Not committed, not reviewed. Full sweep not run.
- [Slice 3 finish, task 5: Google Drive against a fake](handoff/slice-3-task5-2026-12-29.md): built, named tests pass. Never tried against real Google. Not committed, not reviewed. Full sweep not run.
- [Slice 3 finish plan](superpowers/plans/2026-12-29-slice-3-finish.md): the plan for tasks 1 to 5 above.

- **Review status (owner, 2026-12-29):** none of Slice 3 tasks 1 to 5 or the closed-accounts change has been reviewed. The owner paused reviews until the implementation is solid. The full test sweep has not been run on the final tree; it is run only before a commit, and only after asking. After any change in `app/`, run `node tools/sw-version.mjs`. Real file pickers and real Google are untried.

- [Start new, Open another, Remove data](handoff/leave-register-2026-12-29.md): committed in bc6a00f; independently reviewed, findings fixed (see review fixes below).
- [New-entry window and locked Transfer category](handoff/new-entry-popup-2026-12-29.md): committed in bc6a00f; independently reviewed, findings fixed (see review fixes below). Open for the owner: an existing "Transfer" category can still be used on ordinary entries (not on charges); Slice 4 must decide how to budget it.

- [Transfer quick search](handoff/transfer-search-2026-12-29.md): committed in bc6a00f; independently reviewed, findings fixed (see review fixes below).

- [Review fixes: leaving, new entry, transfers](handoff/fix-review-c-2026-12-29.md): five fixes, committed in bc6a00f; the fixes themselves are not re-reviewed, and real pickers are untried. Open: a picked payee is not remembered over a reload or **Put it back**; the lost-account notes hold the sentence, not the account, so after a reopen the window still says it is closed until an account or payee is chosen; if the other account closes while a charge box is being typed in, the box and focus go.

- [Reviews of 3B-1, 3A2, Slice 2](handoff/review-3b1-3a2-slice2-2026-12-29.md): the must-fix and should-fix items are fixed (committed in bc6a00f; fixes not re-reviewed by a subagent). Minor items still open: account names differing only in inner spaces are not matched as the same name in `view.js` (`nameKey`), so a payee is not made a transfer (`forms.js` does collapse them); Update does nothing, silently, while a save is queued (`ui/entryform.js`). A third, the stale "is closed" reason in `ui/failed.js`, looks fixed in the code but has no test; check it.

- [Slice 3 task 3B-1](handoff/slice-3b1-2026-12-29.md): Open, Quick Save, Save as and Save a copy built and reviewed (the review is above); committed. Real file pickers are untried.

- [Slice 3 files, save and sync](superpowers/plans/2026-12-29-slice-3-files-save-sync.md): 3A and 3A2 done. Google Drive is 3D, after the device-file work.

- Own web address not chosen (owner). The design spec says to settle it before publishing and before registering a Google Drive client. The static copy in the session note shares its address with other apps.

- Future kit pattern (owner, 2026-12-29, not scheduled): gonkulator-kit should anticipate malformed CSV and imported files. Start from the [redaction quote notes](handoff/redact-quotes-2026-12-29.md); apply in Slice 5 (bank import) first.

- [Slice 5 task 1, bank file readers](handoff/slice-5-task1-2026-12-30.md): built and tested on invented data; not reviewed or committed. Next: Task 2, matching.

- [Slice 5 task 2, matching and applying](handoff/slice-5-task2-2026-12-30.md): built and tested on invented data; not reviewed or committed. Next: Task 3, screens.

- [Slice 5 task 3, import screens](handoff/slice-5-task3-2026-12-30.md): built; named tests pass; headless Chromium at 320 px. Not committed, not reviewed. Undo of an import needs a saved file. Next: Task 4, manual.

- [Slice 5 task 4, one bank ID in CSV and OFX](handoff/slice-5-task4-2026-12-30.md): built; named tests pass. Not committed, not reviewed. Next: manual.

- [Slice 5 task 5, row IDs for rows without a bank ID](handoff/slice-5-task5-2026-12-30.md): built; named tests pass. Not committed, not reviewed. Data-safety judgement calls inside.

- [Redaction tool: `.qbo`](handoff/redact-qbo-2026-12-30.md): built; its tests pass; not tried on a real export. Not committed, not reviewed.

- [Slice 6 task 1, history](handoff/slice-6-task1-2026-12-30.md): built; named tests pass; headless Chromium at 320 px. Not committed, not reviewed. Rerun `tools/sw-version.mjs` after task 2.

- [Slice 6 task 2, calculator math](handoff/slice-6-task2-2026-12-30.md): built; its tests pass. Not committed, not reviewed.

- [Slice 6 task 3, calculator windows](handoff/slice-6-task3-2026-12-30.md): built; named tests pass; headless Chromium at 320 px. `tools/sw-version.mjs` run. Not committed, not reviewed. Recurring payment rule from a calculator deferred (done in Slice 8 task 2). Next: Task 4, manual.

- [Slice 8 task 1, history charts and trends](handoff/slice-8-task1-2026-12-30.md): built; named tests pass; headless Chromium at 320, 390 and 1200 px. Not committed, not reviewed.

- [Slice 8 task 2, payment rule from a calculator](handoff/slice-8-task2-2026-12-30.md): built; named tests pass; no browser check. Loan balance is too low until the interest is recorded. Not committed, not reviewed.

- [Slice 8 task 3, loan interest at Accept and emergency-savings averaging](handoff/slice-8-task3-2026-12-30.md): built; named tests pass; no browser check. Closes task 2's open question. Not committed, not reviewed.

- Slice 9, merge, undo and file format (2026-12-30; built, uncommitted, not reviewed): [kit 0.5.0](handoff/slice-9-kit-2026-12-30.md), [format and budget](handoff/slice-9-format-2026-12-30.md), [Undo and saving](handoff/slice-9-undo-2026-12-30.md). Next: review and browser check.
- [Slice 14](handoff/slice-14-2026-12-30.md), Bitcoin, retirement and investment accounts, default names, preview balances (2026-12-30; built, uncommitted, not reviewed). Next: review.
- [Tap the version to check for an update](handoff/version-check-2026-12-30.md) (2026-12-30; built, uncommitted, not reviewed). Next: review.
- [Version and build line](handoff/version-line-2026-12-30.md) (2026-12-30; built, uncommitted, not reviewed). Next: review.
- [Slice 16 task 1, paycheck format](handoff/slice-16-task1-2026-12-30.md) (2026-12-30; built, uncommitted, not reviewed). Do not deploy. [Plan](superpowers/plans/2026-12-30-slice-16-paychecks.md). Next: the HSA question, then task 2.
- [Slice 16 task 2, the two readings and Saved](handoff/slice-16-task2-2026-12-31.md) (2026-12-31; built, uncommitted, not reviewed). One new stored field. Next: task 2b or 3.
- [Slice 16 task 2b, HSA, FSA, TSP and limit helpers](handoff/slice-16-task2b-2026-12-31.md) (2026-12-31; logic only, built, uncommitted, not reviewed). Next: task 3.
- [Slice 16 task 3, commands, Undo and review](handoff/slice-16-task3-2026-12-31.md) (2026-12-31; built, uncommitted, not reviewed). One new stored field, `limitYear`. Next: task 4, then 5.
- [Slice 16 task 4: import and matching, never a transfer](handoff/slice-16-task4-2026-12-31.md): built, not reviewed.
- [Slice 16 task 5: screens and manual](handoff/slice-16-task5-2026-12-31.md) (2026-12-31; built, uncommitted, not reviewed). Next: review, a real phone.
- [Show me, category flags, card payments](handoff/show-me-suggestions-2026-12-31.md) (2026-12-31; built, uncommitted, not reviewed). Next: review, a real phone.

## Closed

- [Redaction `--repair-quotes` fix](handoff/redact-quotes-2026-12-29.md): quote bugs and edge cases fixed, 79 tests, reviewed, no must-fix; committed in 7fb0abe. Samples made with the old `--repair-quotes` should be remade (owner).
- [Redaction script](../tools/redact/README.md): built and leak-tested 2026-12-29 (48 tests); CSV redaction done. The owner runs it on their own exports, outside the Nextcloud folder.
- [Slice 2 accounts and register](handoff/slice-2-2026-12-29.md): tasks 2A and 2B built and reviewed; six must-fix items fixed and confirmed in the review above. [Plan](superpowers/plans/2026-12-29-slice-2-accounts-and-register.md).
- [Slice 3 task 3A2](handoff/slice-3a2-2026-12-29.md): register follow-ups built and tested; reviewed by Opus (one must-fix, the failed entry, fixed and confirmed by Sonnet review).
- [Save-state and close-and-scroll fixes](handoff/fix-save-state-2026-12-29.md), [close and scroll](handoff/fix-close-scroll-2026-12-29.md): fixes from the 3B-1 review, committed in bc6a00f. Not tried with real pickers.
- [Slice 1 task 1B](handoff/slice-1b-2026-12-29.md): money, schema and vendored kit built, 88/88 tests with fixes from two reviews and owner changes; closed 2026-12-29. Holds requirements for Slices 3 and 5.
- [Design and decisions](handoff/design-2026-12-28.md): v1 decisions finalized; Slice 1 closed 2026-12-29.

- [Project set up](handoff/setup-2026-12-27.md): superseded by design handoff (2026-12-28).
- Slice 9, review fixes (2026-12-30; uncommitted, not re-reviewed): [bank file readers](handoff/slice-9-bankfile-2026-12-30.md), [matching and setup](handoff/slice-9-matching-2026-12-30.md), [schedules and screens](handoff/slice-9-screens-2026-12-30.md), [Drive saving](handoff/slice-9-drive-2026-12-30.md). Findings are in `docs/reviews/`.

### Baby Steps on the debt payoff page, 2026-12-31
- Starter fund and retirement-pause cost are on `main` (`9b37899`). Minimums and interest run during the starter-fund months; only the extra waits. Full sweep passed (1587); payoff page checked headless at 390 and 1920 px. Static site serves `af6a044af7a8`.
- Open: setup write messages at phone width; mortgage type (data-format change, owner decision); TSP match figure is typed, not read from pay records; Ramsey wording not checked against his source.
- Spec: [baby-steps plan](superpowers/plans/baby-steps.md).
