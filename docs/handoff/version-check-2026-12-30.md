# Tap the version to check for an update

**Status:** built; every test file passes one by one; headless Chromium at 320 px against a local server. Not committed, not reviewed. Real phones and an installed home-screen app untried.

## Changes
- `app/js/update.js`: `check()`, `checked()`, `forget()`. A check calls `registration.update()` (registered with `updateViaCache: 'none'`), registers again if registration had failed, and says "latest" only when the server answered with nothing newer.
- `app/js/ui/update.js`: `versionBox`, one node moved between the File menu, first screen and error screens. **Update ready** / **Reload** there use the same `apply()` as the top notice.
- `ui/start.js`, `ui/menu.js`, `ui/savebar.js`, `css/app.css`: wiring and style. `app/sw.js` changed only by `tools/sw-version.mjs`.
- Tests in `tests/update.test.js`, `tests/version.test.js`; manual in `saving.md`, `register.md`.

## Checked in Chromium
A page the old worker controls, with a server sending a one-year `Cache-Control` on everything: unchanged build, Enter key in the menu, build failing the install check, server stopped, browser offline, changed build found on tap and applied. A plain-http host name says no check can be made. No sideways scroll.

## Next
Review.
