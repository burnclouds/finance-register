# Slice 9: bank file review findings 3, 5, 6, 7, 8

**Status:** Built, named tests pass (89). Not committed, not reviewed. Full sweep not run. No browser check.
Source: `docs/reviews/2026-12-30-model-import.md`. Made-up data only.

## Changes
- 3: a zero beside an amount in the money out/in pair is an unused column.
- 6: a negative in the money out column is held only when positive values there strictly outnumber negative ones.
  Otherwise unchanged (money out). The "layout B" fixture mixes signs and its balance column shows both are money out.
- 7: an OFX `CURRENCY` row is held only if `CURSYM` is missing or differs from `CURDEF` (case ignored).
- 5: refused (not warned) when no amount is negative and a debit/credit column (told by its values, any name)
  contradicts the signs after Invert. One-kind files still import with Invert set right. No new stored or profile field.
- 8: held rows are listed 100 at a time, with **Show more held rows**; the count stays the total.
- `docs/manual/import.md` updated.

## Limits
- Owner decision if wanted: the review's two-row example (`12.00`, `-5.00`) is a tie and still imports as money out;
  by sign alone it cannot be told apart from layout B. So does a reversal in a file with no other money out.
- The unsigned-amount check (5) is skipped if any amount is negative, so one negative reversal lets such a file through.
- A file with both debits and credits, unsigned, in one amount column cannot be imported (no indicator mapping).
- `app/sw.js` not restamped (`tools/sw-version.mjs` not run, as instructed).

## Tests
`node --test tests/bankfile.test.js tests/importing.test.js tests/import-screens.test.js`: 89 pass.

## Follow-up: `reused-id` rows
- **Match all suggested** and **Add all as new** (and their buttons) now leave `reused-id` rows alone, as they do
  `repeating`. One screen test added (seen failing first); `docs/manual/import.md` corrected.
- Same three test files: 102 pass (the count includes tests added by the matching work).
