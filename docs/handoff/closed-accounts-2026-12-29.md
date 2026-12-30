# Closed accounts set apart and tagged (2026-12-29)

Owner: "Closed accounts should appear below a hr or similar and be tagged readily as closed." Not committed, not reviewed.

## Changed
- `app/js/ui/accounts.js`: open accounts first; with "Show closed" ticked and closed accounts present, a rule, a "Closed" heading and the closed ones, each with a "Closed" tag, closed date and type. `closedTag()` exported.
- `app/js/ui/register.js`: the tag beside the name in the register heading (replaces "· closed").
- `app/js/ui/entryform.js`: "(closed)" on a closed account in the two edit choosers that can hold one.
- `app/css/app.css`, `docs/manual/register.md`, `tests/closed-accounts.test.js` (new).

Toggle, default, order within each group and totals are unchanged.

## Choosers checked
New entry, payee transfer suggestions, settle-on-close and "Make it a transfer" list open accounts only. There is no account filter. Only the edit form's Account and Other account lists can show a closed one (the entry's own), now labelled.

## Checks
- Run one at a time, all passing: closed-accounts 4, slice-2 18, slice-2-screens 18, slice-3a2 19, close-scroll 7, new-entry 20, transfer-category 8, transfer-search 20, leave-register-screens 27. Full suite not run.
- Headless Chromium at 390 and 1200 px, invented data, port 8831: no sideways scroll, no console errors. Screenshot: `/tmp/claude-1000/s/720731477082/scratchpad/closed/register-1200.png`.
