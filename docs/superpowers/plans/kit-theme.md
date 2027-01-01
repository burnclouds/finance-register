# Use the kit's colour choice (kit 0.8.0)

Goal: the app's colour choice uses the kit's theme module instead of its own copy. Same behaviour, same menu, same storage key (`finance-register:theme`).

## Steps
1. DONE: kit 0.8.0 is already vendored into app/kit (written by the vendor script; do not re-run it).
2. Replace app/js/theme.js with a thin module that imports from `../kit/ui/theme.js` and passes the key `finance-register:theme` to each call. Keep the same exported names (`themeChoice`, `setThemeChoice`, `applyTheme`) so app/js/ui/menu.js and app/js/main.js need no changes. `applyTheme(choice)` takes no root argument from the app.
3. Update the app's pins to 0.8.0: every test that checks the kit version or the kit file list (grep tests/ for "0.7.0" and for the kit file names; tests/slice-1, slice-9-format, slice-16-format and sw tests are the known ones).
4. Update app/sw.js via `node tools/sw-version.mjs`, so the new kit files are in the offline list. Do not hand-edit app/js/build.js or app/sw.js.
5. Run only the closest tests: tests/theme.test.js, the kit-vendor pin tests named above, and the menu and help tests. Do not run the full suite.

## Constraints
- Do not commit. Do not push. Do not touch private/.
- The kit repo is local; do not change it.
- The sandbox blocks some shell calls (EPERM). If a test fails that way, say so; do not change the test.

## Report
Files changed, tests run with pass or fail counts, anything not verified. Keep it short.
