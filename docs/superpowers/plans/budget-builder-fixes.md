# Budget builder: two usability fixes

Source: docs/handoff/persona-walkthrough-2026-12-31.md, items 1 and 7.

## 1. Unbudgeted money has an action
- In app/js/ui/setup.js, the red line on the proposed-budget step ("Not in this budget, having no category: … out and … in.") gets a button beside it: "Categorise them".
- The button moves the setup to the Categories step (the step whose heading is "3. Categorise by payee"). Use the same step-change function the nav buttons use. Do not reset any choices.
- Keep the line's text exactly as it is. Keep it in the problem style. The button is a normal `button`, not a link.
- Do not show the button when both amounts are zero (the line is not shown then either).

## 2. One Categories section
- In app/js/ui/setup.js, the heading "3. Categorise by payee" comes first in the Categories step, above the bank panel.
- In app/js/ui/bankcategories.js, the panel heading "Bank categories" becomes a sub-heading (`h4`) reading "Bank labels", under the "3." heading.
- The order of content stays: bank panel, then the starter part, then the payee groups, as now. Only the headings change.
- Do not change any behaviour, counts or wording elsewhere. Do not change the footnote text about Categorise and Set category (that is item 10, not this change).

## Tests
- Add to the closest setup screen test file: after the proposed-budget step is shown with an uncategorised amount, the problem line has a button "Categorise them"; pressing it shows the Categories step. Use invented data.
- Add or update a test that the Categories step's first heading is "3. Categorise by payee" and the bank sub-heading is "Bank labels".
- Run only the closest test files (setup screens, bank categories). Do not run the full suite.
- Run `node tools/sw-version.mjs` after the last change to app/.
- Do not commit. Do not push. Do not touch private/.
