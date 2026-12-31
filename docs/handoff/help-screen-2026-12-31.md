# Help screen (2026-12-31)

Built in a worktree; not committed, not reviewed.

## What there is
- `app/help.html` with `app/js/help.js`: a page of its own, opened in a new tab, so it needs no register and disturbs nothing typed. Kept offline.
- Ways in: **Help** on the first screen (and the unreadable and storage-error screens) and in **File**; **?** beside the title opens the topic for the screen on show (`app/js/helplinks.js`).
- `app/js/helpdata.js` is made from `docs/manual/*.md` and `docs/manual/help.json`.
- New manual files: `getting-started.md`, `transfers.md` (with cash withdrawals), `budget-moves.md` (budget-only transfer). Added "How to merge two categories" to `budget.md`. Task-based headings in `budget`, `calculators`, `history`, `paychecks`, `reconcile`, `recurring`, `saving`.

## After any manual change
`node app/kit/help-build.mjs docs/manual app/js/helpdata.js && node tools/sw-version.mjs`. `tests/help.test.js` fails until both are done.

In a divided file (`register.md`), a **new** `##` section builds into the "Entries in the register" topic and fails the test until it is named in `help.json`; a **renamed** one that `help.json` names stops the build. A new manual file must be added to `help.json`. A link to a renamed heading stops the build.

## Kit
`app/kit` stays at kit 0.5.0 with three files copied by hand from the uncommitted kit 0.7.0 (`helptext.js`, `helpview.js`, `help-build.mjs`), and `KIT_HASH` recomputed. `records.js` and `KIT_VERSION` are untouched. A full `vendor.mjs` run needs the kit committed, and would change the version pinned by the format tests and add the kit's update and offline files, which the app does not use.

## Budget-only transfer
A transfer from an account to itself is refused (`schema.js`: two different accounts). What works, tested and tried in the browser: a $0.00 entry split in two, `-50` on the line to charge and `50` on the line to relieve. That is what the manual gives.

## Manual still to reword (files being edited elsewhere)
- `register.md`: headings are not "How to"; **Start** says the first screen offers two things, but it also has **Import a bank file** and, when set up, Google Drive; **Changing and deleting** says there is no undo yet, while **Unsaved changes and Undo** describes one (check); **Transfers** could point to `transfers.md` and `budget-moves.md`; it links `budget.md#categories`, so that heading kept its name.
- `budget-setup.md`, `import.md`: headings are not task-based.

## Checked
Kit: 247 tests pass. App: all pass. Headless Chromium at 320 px: every topic, search, deep link, Back, offline help page, File menu, header, and the budget-only entry. The only console error is the `drive-config.json` 404.

Not tried: a real phone, Firefox, Safari, a screen reader. The manual's existing facts were not re-checked against the code.

## File menu update
Removed header shortcut and style, grouped Help with Import, preserved start Help, rebuilt manual data and worker version. Help and import-screens passed after removing a stale header reference. Full suite excluded by request. Chromium unavailable for 390 px. No open decisions. Next step is narrow browser review.
Codex usage, 2026-12-31 14:15 EST: missing reading, windows and reset times unavailable.
