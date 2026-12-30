# Slice 5: bank import (CSV, OFX, QFX)

Rules: design spec sections 3 and 4; 1B handoff "Requirements for Slice 5 (import)" and items 19, 30, 39. Both CSV and OFX/QFX are in (owner, 2026-12-30). The redaction script already covers all three.

## Tasks, in order

1. **Readers** (`app/js/bankfile.js`, pure): file bytes to rows. CSV with a column profile; OFX SGML and XML.
2. **Matching** (pure): rows plus register data to an import plan.
3. **Screens:** choose institution and account first, preview, Import, one Undo for the whole import.
4. **Docs**, then `node tools/sw-version.mjs` last.

## Reader rules

- Amounts to integer cents without floats. A bad or missing amount or date holds the row back with a reason; never 0.
- OFX date is the first 8 digits of `DTPOSTED`, no time zone conversion. Pending lists are left out. Several statements in one file: the user picks one.
- CSV: lines above the header are skipped. Rows marked pending are flagged. Day/month order is confirmed by the user when the file does not settle it.
- CSV profile: date, payee, memo, amount or outflow and inflow, optional transaction ID and status columns, sign flip, date format.

## To settle in Task 2

- **Owner:** an entry typed by hand has a different payee from the bank's text, so the spec's same-payee rule misses it. Proposed: same account and cents within 3 days, payee different, shown as "may be this entry" for the user to confirm.
- Fixed record IDs from account, ID kind and bank ID; deterministic fallback for a repeated or reused ID. Reuse the `reimports` scheme.
- An import's `cleared` mark must not revive a deleted record.
- Transfers match by signed effect on the chosen account and by that side's bank IDs. Each entry absorbs at most one row. Use aliases; follow `convertedTo` and `reimportedFrom`.
- `importProfiles`: one fixed ID per institution and layout; OFX needs no column profile.
- The four reviewer requirements of 1B: each built or deferred by name.

## Owner decisions (2026-12-30)

- "May be this entry" (different payee) is offered: match or add as new, neither preselected.
- **Accepted risk, document in the manual:** two unsynced devices import the same file and one undoes it; syncing removes the import, and edits to those entries, from both. Saving or syncing right after an import avoids it.

## Follow-up after the screens

- A bank ID matches across kinds (`fitid` or `txId`) with the same account and cents; record IDs for imported rows must not depend on the kind. (The owner's bank uses one ID in CSV, OFX, QFX and QBO.)
- Accept `.qbo` in the file picker and in the redaction script.
- Manual page for import.
