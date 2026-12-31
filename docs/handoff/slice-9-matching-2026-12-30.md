# Slice 9: matching fixes (2026-12-30)

Fixes findings 1, 2, 4 of `docs/reviews/2026-12-30-model-import.md` and H1, M2 of `docs/reviews/2026-12-30-budget-recurring.md`. Not committed, not reviewed, no browser check.

## Changes
- **1, moved entry counted twice:** `importing.js` honours a held bank ID only for the account that reported it (both matching passes). Matching remembers the new account's ID in the import note (`rowId`, `cents`, `accountId`; no new field), keeping the old one.
- **2, reused bank ID:** new class `reused-id` ("Same bank ID, different date"): `skip` / `add`, no default, when the entry's date and posted date are both more than 3 days from the row's. App-made row IDs and pending rows are not judged. A row that also matches another entry keeps that class, with `skip` added. Exact IDs are now shared out over all rows, nearest date first.
- **4, slow preview:** records indexed by cents, payee keys cached. 10,000 entries by 3,000 rows: 9.4 s to 0.33 s here.
- **H1:** `payeeGroupKey` moved to new `app/js/payees.js` (added to `sw.js` FILES by hand); import and recurring matching use it, the payee as written first.
- **M2:** monthly where paid in at least two thirds of covered months, and at least 3 (`setup.js`).

## Tests
`importing`, `setup`, `recurring`, `import-screens`, `setup-screens`, `recurring-screens` pass. `sw.test.js` fails in the working tree only because the version is stale; it passes (12/12) on a scratch copy after `tools/sw-version.mjs`. Old and new plans were identical over 1,500 random registers with plain payee names (no moved accounts, no reused IDs). Full sweep not run.

## Open (other files)
- `ui/importing.js` `bulk` (and its two button conditions) should leave `reused-id` rows alone, as it does `repeating`. **Add all as new** adds them now.
- The comment above `rememberedFacts` in `schema.js` says "Row IDs"; it now holds bank IDs too.
- Reused IDs: the new record's ID is made from account, ID and cents, not the date. A device that lacks the older entry and imports the later file makes the same record ID, so a merge would join the two. Present before this change (two unsynced imports); changing the ID scheme is an owner decision.
- Two entries with one reused ID are reported by `duplicateBankIds` for good; there is no way to say they differ without a new field.
- The Slice 7 plan still says "Paid in most months".

## Next
Run `node tools/sw-version.mjs` once all agents are done; review.
