# Slice 9: review fixes for recurring, history, accounts and calculator screens (2026-12-30)

**Status:** built; not committed, not reviewed. `tools/sw-version.mjs` not run. Full sweep not run. Not indexed in `docs/handoff.md` yet.

## Fixed
From [budget and recurring](../reviews/2026-12-30-budget-recurring.md):
- **H3** (`recurringcommands.js` `saveRule`): every unhandled old date from today that falls before the new start is listed and asked about. `used` counts only dates before today or dealt with.
- **M3** (same): a typed "applies from" that differs from the stored one is a schedule change, so it also waits for what is due, and dates it leaves out are asked about. A blank box still means unchanged.
- Following M3 (`ui/recurring.js`): the window of a paused rule now shows the date it resumes, edits keep it, and emptying the box resumes it from today. Before, the box was blank and a schedule change silently ended the pause. If a later date is already dealt with, emptying is refused and the earliest date is named.

From [history and calculators](../reviews/2026-12-30-history-calculators.md):
1. A transfer charge in History opens in the paying account (`history.js`). This reverses the slice 6 task 1 choice; the account named on the History row changes too. `tests/history.test.js` updated for it.
2. A week across New Year charts the twelve months ending with the month it ends in (`ui/history.js`).
3. Browser Back into History focuses the Edit button used (`ui/history.js` `shown()`, called from `ui/start.js`), only if the focus is nowhere.
4. Edit account and Close account give the focus back to their button, or the one redrawn in its place (`ui/accounts.js`; `ui/register.js` unchanged).
5. The last "Show more" moves the focus to the row count (`ui/calculators.js`).
6. An untouched First date keeps today's day of the month in the rule (`ui/accounts.js`, `addAccountWithRule` takes `days`). No new stored field.

Manual: `history.md`, `recurring.md`, `calculators.md`.

## Tests
New: `tests/schedule-change.test.js`; added cases in `history-screens`, `calculators-screens` and `recurring-screens`. Each was seen failing without its fix (the three history screen cases and the paused-rule case on a copy with the fix undone).

Run: `schedule-change`, `history`, `history-screens`, `calculators-screens`, `recurring`, `recurring-screens`, `closed-accounts`, `slice-2-screens`, `close-scroll`, `setup-screens`: 140 of 140 pass.

`sw.test.js` fails on a stale version (not rerun after the last edits); rerun after `tools/sw-version.mjs`.

Headless Chromium, invented data: findings 3, 4 (Escape on both windows) and 5 checked with real key events.

## Next
Run `tools/sw-version.mjs` once all the parallel tasks are in, then `sw.test.js`.
