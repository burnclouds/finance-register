# Import: suggest match, show where a possible match came from (backlog 40)

Data safety. Matching rules do not change. The default stays undecided: nothing is pre-selected and nothing is added silently.

Current (app/js/importing.js, around lines 403 and 451): a row that may already be in the register is classed 'possible' or 'maybe' and offers ['match', 'add'] with default null.

Change:
1. For an EXACT match (same date, amount and payee, from the rules already in the code), show a visible line "Suggested: match". Do not set the default. The user still picks.
2. On a 'possible' or 'maybe' row, show the existing entry's account name and the date it was imported. The import date is the stored time of its import record (`imports[0].at`, set in newEntry and newTransfer). Use it only if present; otherwise show the existing wording. Do NOT add any new stored field, because that changes the data format.
3. Format any dates the same way the register already shows dates. Check the register's own date display first and match it.

Tests (invented data only): an exact match shows "Suggested: match" and the default stays null; a near match shows no suggestion; a possible match shows the account name and import date when the import record exists, and the old wording when it does not. Assert that no row's default becomes 'match' and that the stored data format is unchanged.

Rules: do not open private/. Do not commit or push. Do not edit the kit repo. Run only the closest test files (import-screens, account-import-screens, and the import-matching tests). Do not run the full suite. Run `node tools/sw-version.mjs` after your last app change. Report per item: done or not done, files changed, tests with pass or fail counts. Keep it short.
