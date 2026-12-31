# Version and build line

**Status:** built; test files pass one by one; headless Chromium at 320 px. Not committed, not reviewed.

## Changes
- `app/js/version.js`: `APP_VERSION = '0.0.1'` (owner: until public) and the line, `Version 0.0.1.<build>`.
- `app/js/build.js`: written by `tools/sw-version.mjs`; don't edit. It is listed in `sw.js` but left out of the hash (it names the hash); `sw.js` compares it whole at install instead.
- Shown at the bottom of the File menu, and on the first, unreadable-data and storage-error screens.
- `tests/version.test.js` (new), `tests/sw.test.js`, `docs/manual/saving.md`. `package.json` has no version, so it is unchanged.

## Next
Review. Run `node tools/sw-version.mjs` after any change in `app/`.
