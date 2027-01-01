# Phone fixes (390 px)

Source: docs/handoff/usability-phone-2027-01-01.md, findings 1 and 2. Layout only. No new stored settings, no behaviour change, no wording change.

## 1. Quick Save warning, compact on phones
- File: app/css/app.css (the `.warnings` rules near line 75, and the `#app > .warnings` rule near line 123).
- Under 600 px wide only: make the notice text smaller (about 0.85 rem) with tighter padding, and put the Dismiss button inline at the end of the text instead of on its own line.
- Do not change the warning text or the dismiss behaviour in app/js/ui/keeping.js.

## 2. Floating "+ New entry" / "+ New budget line" button, smaller on phones
- File: app/css/app.css (the `.new-entry` rule near line 224).
- Under 600 px wide only: reduce its padding and font size so it covers less of the screen. Keep it tappable: at least 44 px tall.
- Do not change its position or the label text.

## Tests
- Run only the closest tests: any test file that reads app.css or checks the layout or notice (grep tests/ for "warnings", "new-entry" or "keeping"). If none exist, run tests/keeping*.test.js and tests/setup-screens.test.js.
- Run `node tools/sw-version.mjs` after the last change to app/.
- Do not run the full suite. Do not commit. Do not push. Do not touch private/.

## Report
Files changed, tests run with pass or fail counts, anything not verified. Keep it short.
