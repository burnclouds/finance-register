# Handoff: quick search for transfers in the payee box

**Date:** 2026-12-29
**Status:** Built test-first, checked in headless Chromium at 390 px. Not reviewed (it decides what is written as money: review due). Not committed. No index line in `docs/handoff.md` yet.

## Changes (new entries only)
- `suggest.js`: `transferText` ("Transfer", "Transfer:", "transfer sav"; not "Transferwise"), `transferSuggestions`, `isPastPayee`.
- `forms.js`: `namedAccount`, `payeeProblem`.
- `ui/entryform.js`: Transfer rows above payees once something is typed; full "Transfer: name" selects the account on leave, Tab, Enter and account change; refusal shown by the payee box. A restored "Transfer: …" is shown as a transfer (press Add again) or refused.
- `ui/combo.js`: `always` rows are not counted in the 12-row cap.
- Reopening the list with "Transfer:…" left in the box shows the accounts.
- Manual: Transfers paragraph. `newentry.js` unchanged.

## Tests (one at a time)
`transfer-search` 19/19 (new; 13 of the first 16 failed before the change, the last 3 before their fixes), `new-entry` 15/15, `transfer-category` 8/8, `slice-2` 18/18, `slice-2-screens` 18/18 (`slice-2`, `slice-3b1-screens` and `close-scroll` were run before the last three small fixes), `slice-3a2` 19/19, `slice-3b1-screens` 20/20, `close-scroll` 7/7. Not run: `slice-1`, `slice-3b1`, `leave-register`.

## Judgment calls
- Refused only with the colon. "Transfer to Bob" or "transfer savingz" is an ordinary payee.
- "Transfer: <open account>" typed in full is the account even if it is also a past payee; picking the past payee's row keeps the payee (not remembered over a reload).
- Empty box unchanged: up to 10 payees, then accounts, cut at 12 rows. It already offered accounts, but with many payees few or none show.
- Accounts are not limited to 12 once something is typed; the list scrolls.

## Not in scope
- Edit of an ordinary entry: unchanged.
- Convert-to-transfer (`ui/register.js`) and close-account (`ui/accounts.js`) account choosers are native selects with type-ahead by first letter. The same search is not recommended there unless the account list grows long.

## Not checked
Real phone and on-screen keyboard, Firefox, Safari, screen reader.

## Next step
Review, then full sweep before commit.
