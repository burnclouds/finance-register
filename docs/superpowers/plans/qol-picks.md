# Quality-of-life picks: import and budget setup

Approved by the owner on 2026-12-31. Source: docs/handoff/system-review-2026-12-31.md and docs/handoff/review-import-setup-2026-12-31.md.

## Scope: four picks, nothing else

1. **Remember the last account per bank.** When a bank file is chosen, the account picker starts on the account last imported from that institution (matched on the institution name as typed, case-insensitively). If that account is closed or gone, start on "New account" or the first choice, as today. Stored on this device only, never in the data file, so the schema does not change. Use the same device-storage approach as the existing remembered column profile (`state.remembered`); if none exists, use localStorage keyed by institution, and say which in the report.
2. **One-line column summary above the plan.** In the import screen, show one line that restates the chosen mapping, for example: "Date: column 1 (dd/mm/yyyy) · Amount: column 4 · Invert: off · Change". It sits directly above the plan and updates when a column changes. Text is built from the mapping, never from file contents, and goes in with textContent.
3. **Split setup step 1.** Setup step 1 is currently "1. Choose the year and import its files". Make it two headings: "1. Choose the year" and "2. Import its files", and renumber the later steps' headings (2 to 5 become 3 to 6) only if the step numbers appear in the text; the nav keeps five steps: Import, Transfers, Categories, Repeating, Budget. Check the tests that quote the old heading and update them.
4. **Setup messages next to the button that caused them.** In setup, `notice` and `problem` currently sit above the step body. When a step action fails or succeeds, show the message directly under the button group that triggered it, and keep scrolling it into view. The top-of-screen notice may stay for messages that have no button.

## Not in scope

- Keeping row choices across a column change (a data-safety item; it needs its own plan).
- Anything in the bulk-category branch, which is set aside until after this work.
- Schema changes, changes to stored data, and changes to the File menu.
- The Accounts header position, which is decided separately.

## Acceptance

- Each pick has at least one test in the closest existing test file, using invented data.
- No new user text is built with innerHTML.
- The manual gets one sentence per user-visible change (docs/manual/budget-setup.md and the import section of docs/manual/register.md).
- Generated files rebuilt with `node app/kit/help-build.mjs docs/manual app/js/helpdata.js` if the manual changes, then `node tools/sw-version.mjs`.

### Import preference cleanup

Use folder-scoped local storage in drafts.js and retire the helper in start.js.
Delete obsolete preferences on opening. In importing.js preserve the inferred
choice for stale IDs. Exercise open and closed accounts, cleanup, migration,
storage failure and late writes in import-screens and slice-3a2.
