# Add account offers import

**Status:** built; affected test files pass; headless Chromium at 320 px. Not committed, not reviewed.

## Changes
- `ui/accounts.js`: **Import from a bank file instead** at the top of the new-account window (not for Edit or calculator Create Account); `carriedToImport`.
- `ui/start.js`, `ui/importing.js`: `startImport(accountId, carried)`; typed values survive the first file and first statement choice.
- `ui/newaccount.js`: "Not carried over" note. `ui/setup.js`: stays on the import, guide bar on.
- Manual: register, import, budget-setup.

## Next
Review.
