# Draft Task Spec — Slice 1: Core Store & Merge Engine

**Status:** Approved by the owner 2026-12-29.
**Models (per `AGENTS.md`):** Sonnet implements. **Opus review is required** before the slice closes (money and data safety).

## Objective
The pure-logic foundation: the kit's merge, file and store modules, with Finance Register as their first user, plus whole-cent money and the schema. Invented fixtures only.

**Read first:** the design spec (`2026-12-28-finance-register-design.md`), `gonkulator-kit/docs/sync-and-merge.md`, and `reference/flightlog/js/merge.js` and `store.js` for technique.

## Task 1A — Kit core (`gonkulator-kit/`)
1. **`kit/core/merge.js`**: the merge contract (sync-and-merge section 3), driven by a manifest of collections, field groups and references. Pure: inputs unchanged. Returns `{ result, report }`; the report has `added`, `changed`, `removed`, `restored`, `conflicts`, `warnings`. Conflicts must be resolved before a result can be committed.
2. **`kit/core/envelopes.js`**: parse and serialize; identity and version checks (section 2); duplicate-ID and validation refusal; upgrade on a copy, abort on failure.
3. **`kit/core/store.js`**: injected backend with an atomic read-modify-write. `previewMerge` writes nothing and returns a mark of the stored data it read; conflict choices and their new times are fixed at review; `applyMerge` commits that reviewed result only if the stored data still matches the mark; a restore call brings back selected records from a backup with new change times; keeps the earlier data for undo; `replace` is a separate call that requires that backup. Unreadable data gives a read-only state with the raw text, never a blank. Per-destination `lastSaved`; device-only `calculatorState`. Database name includes app and folder.
4. **`KIT_VERSION`** and `tests/*.test.js`.

## Task 1B — Finance Register (`finance-register/`, after 1A passes)
1. **`app/kit/`**: copy of the kit core, with `KIT_VERSION` and a content hash.
2. **`app/js/money.js`**: `parseCents` (with simple `+`/`-`, rejecting invalid input, no silent rounding), `formatCents`, `splitAnnualCents(annualCents, remainderMonth = 1)` (month 1-12, as stored), `validateSplits`. Values outside the safe integer range are refused.
3. **`app/js/schema.js`**: `SCHEMA_VERSION = 1`, factories and validators for every collection in design section 3 (including `aliases` and `settings.weekStart`), the merge manifest with groups, marks, immutable `type` and references, `canCloseAccount`, a helper that converts entry to transfer and back (`conv:<oldId>`, links), and the `warn` hook (design section 3). Follow the rules in `gonkulator-kit/docs/handoff.md` and `manifest-contract.md`.
4. **`tests/slice-1.test.js`**.

## Tests must cover
- Merge gives the same result in either order, and repeating it changes nothing.
- Each row of the merge table.
- Concurrent clearing on the two sides of a transfer; amount change against a cleared side (warning).
- Rename against close; deliberate reopen.
- Entry amount and splits never mixed between copies.
- Different `fileId` or `app` refused; newer version refused; blank adopts.
- Preview, cancel and a failed apply change nothing; unreadable stored data is not overwritten.
- A slow clock does not lose an edit.
- Restoring a selected older or deleted record brings it back and survives the next merge.
- A deleted but referenced record is treated as live, in either merge order.
- A budget override survives a yearly edit made on another device.
- Converting on one device while editing on another warns; converting on both makes one record.
- Reordering a row neither restores nor drops a reconciled mark.
- Money: parsing, exact split sums, annual split sums, transfer charge bounds.
- The vendored copy matches its hash.

The real IndexedDB backend has no Node test. Keep it thin and check it in a browser before the slice closes; record the result in the handoff.

## Out of Scope (Later Slices)
DOM, CSS, review screen, Service Worker, Google Drive calls, CSV/OFX/QFX parsing, History/Analytics, calculators, and changes to any other app.

## Acceptance Criteria
- `node --test tests/slice-1.test.js` and the kit tests pass with no npm packages.
- No floating-point arithmetic on stored money.
- No real financial data or `private/` files touched.
- No DOM dependencies in `merge.js`, `envelopes.js`, `money.js`, `schema.js`.
- Handoff updated with changes, tests run and skipped, and next step.
