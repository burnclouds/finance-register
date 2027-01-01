# Remember Quick Save's Dismiss on this device (backlog 9)

Owner decision: option A.

Now: Dismiss on the Quick Save warning (app/js/ui/keeping.js) hides it only until reload.

Change:
1. Save the choice as a device value, the same way the calculators save theirs: store.setDevice with a key tied to the file (see openCalculatorState in app/js/calculators.js for the pattern). Do NOT use localStorage and do NOT write anything into the register data. No data-format change.
2. On load, read the value; if dismissed, do not show the warning.
3. Show the warning again when it matters: when the register has unsaved changes for the first time after a save, or when the file changes. Choose the simplest rule that does this and say which one you chose.
4. Remove data from this device must clear the value. The Remove path (app/js/leaving.js, the "remove" action) deletes the store database, which should include device values. Write a test that proves it: dismiss, remove data, check the value is gone.

Tests (invented data only): dismissed stays hidden across a reload; the warning returns under the rule you chose; Remove data clears the dismissal; the register data is unchanged by dismissing.

Rules: do not open private/. Do not commit or push. Do not edit the kit repo. Run only the closest test files (the keeping and leave tests, and the save-state tests). Do not run the full suite. Run `node tools/sw-version.mjs` after your last app change.
Report per item: done or not done, files changed, tests with pass or fail counts. Keep it short.
