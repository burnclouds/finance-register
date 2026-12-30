# Handoff: review fixes S2, S3 and two S4 test gaps

**Date:** 2026-12-29
**Status:** Done and tested; not reviewed, nothing committed. From [the review](review-3b1-3a2-slice2-2026-12-29.md).

## Changes
- **S2** `app/js/register.js`: `closeAccount` with `override: true` now needs `balanceCents` equal to the current balance, else `balance-changed` (also when it has become zero). A missing balance is refused. `ui/accounts.js` sends the balance shown; the window says it changed and asks again.
- **S3** `app/js/ui/start.js`: the scroll position of each account is recorded on `window.onscroll`, only while the address shows that account (the `#` link jumps to the top before `hashchange`), and restored when the account is shown again. A first visit starts at the top; the first draw after loading is left to the browser. Filters, search and "Show more" already survived.
- `docs/manual/register.md`: both behaviours.
- Tests: new `tests/close-scroll.test.js`; `slice-2.test.js` and `slice-3a2.test.js` give `balanceCents` with `override`.

## Tests
- `close-scroll` 7/7, `slice-3a2` 19/19, `slice-2` 18/18, `slice-2-screens` 18/18, `slice-3b1-screens` 20/20. `slice-1`, `slice-3b1` not run.
- The S2 and S3 tests failed before the change, except the first-draw test: it passed at once, was rewritten, and was then proved by breaking its guard.
- Broken on purpose in a scratch copy, each made its test fail: edit writing the screen-built command; storage notice not mounted; no balance check on "anyway"; scroll recorded without the address guard; first draw restoring the scroll.
- Headless Chromium, 1200 and 390 px, invented data (260 entries): account to Accounts and back, A to B to A, `history.back()`, "Show more" and search kept, positions restored.

## Not checked
Firefox, Safari, a real phone or touch. Position is in pixels, so entries added elsewhere while away shift what is under it. There is no column sorting yet, so none to keep.

## Next step
Review with the other fixes; full sweep before commit.
