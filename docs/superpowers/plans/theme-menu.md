# Light / dark mode choice in the File menu

Owner request: the File menu has an option to choose light or dark mode.

## Behaviour
- Three choices: "Match the system" (the default), "Light", "Dark". Shown in the File menu's Tools group, as a labelled select: "Colour: match system / light / dark" (the visible label is "Colour", with the three options).
- The choice takes effect at once, without a reload, and is kept on this device for next time.
- The choice is a display preference only. It is not part of the register data, not in the data file, and not affected by Remove data from this device.

## Storage
- Use localStorage key `finance-register:theme` with values `system`, `light` or `dark`. Any other or missing value means `system`.
- Read and write it inside a try/catch, so a browser that blocks storage still works (fall back to `system` for the session).
- Never put the choice in the register data or the file.

## CSS (app/css/app.css)
- Today the dark colours sit in `@media (prefers-color-scheme: dark) { :root { ... } }` (around lines 22-44).
- Keep the system rule, but select only when no explicit choice is set: `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ... } }`.
- Add the same dark custom properties under `:root[data-theme="dark"] { ... }`. Copy the list exactly; do not change any colour value.
- Light values stay on `:root` as now. `:root[data-theme="light"]` needs no separate block, because the light values are already the default.
- Check `color-scheme` is set for both: `dark` for the dark selector, `light` for the light one.

## JavaScript
- New module app/js/theme.js with exported `themeChoice()`, `setThemeChoice(choice)` and `applyTheme(choice)`. `applyTheme` sets `document.documentElement.dataset.theme` to `light` or `dark`, or removes the attribute for `system`.
- Apply the saved choice when the app starts (app/js/main.js, before the first render, so there is no flash).
- In app/js/ui/menu.js, add the select to the Tools group (beside Help). Use a plain `<select>` with a visible label, as the Accounts dialogs do. Changing it calls setThemeChoice and applyTheme.
- Follow the existing code style: el() helpers, no innerHTML, no new dependencies.

## Manual
- docs/manual: add one sentence to the File menu section (or the getting-started page) saying where the colour choice is and that it only changes how the app looks.

## Tests
- New test file tests/theme.test.js: default is system; invalid stored values read as system; setThemeChoice stores the choice; applyTheme sets and removes the attribute; a blocked storage still returns system.
- Run tests/theme.test.js, the menu test files and the closest help/manual test files. Do not run the full suite.
- Run `node tools/sw-version.mjs` after the last change to app/.
- Do not commit. Do not push. Do not touch private/.

## Report
Files changed, tests run with pass or fail counts, anything not verified. Say whether the dark colours match the system dark colours exactly. Keep it short.
