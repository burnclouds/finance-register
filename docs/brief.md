# Brief (owner, 2026-12-27; decisions locked 2026-12-28)

## Wanted
A personal finance tool, primarily a register for each account, plus budget tracking.

- **Accounts:** savings, checking, credit card, cash, and loan/debt accounts, more than one of each. Ability to mark any account as closed.
- **Register:** one per account.
- **Budget:** categories, each with subcategories.
- **Splits:** an entry can be split across categories.
- **Category search:** while entering, the tool searches the budget for existing categories.
- **Payee search:** while entering a payee, it searches history, and picking one fills in the categories last used for that payee.
- **From Flightlog:** the workload split between models, Google Drive and Nextcloud, the way saving works, and how the app shows what is saved and synced.

## Also wanted (owner, 2026-12-27)
- **History and analytics** like Flightlog's History page: every figure and chart taps open into its detail (year, then month, then entries), and patterns over time (busiest or costliest months and weeks every year, this year against the same date last year, trends). Weeks start Sunday. See `../flightlog/code-sheet/docs/superpowers/plans/2026-12-27-history-drilldown.md`.
- **Calculators** like Flightlog's flight calculator (a button and pop-up for each, entries kept until cleared): loan calculators and emergency-savings predictions, among others.

## Decisions on Open Questions (Locked 2026-12-28)

| # | Topic | Decision | Phase |
| :--- | :--- | :--- | :--- |
| 1 | Transfers & CC payments | **Option A — single canonical transfer record** (`type: 'transfer'`, `fromAccountId`, `toAccountId`, positive `amountCents`, plus per-side `fromStatus`/`toStatus`, optional posted date and sort order, one change time per side, and an optional interest or fee amount with its category; amended 2026-12-29). Excluded from budget spending by default. | v1 |
| 2 | Budget period, rollover, income | Monthly (`YYYY-MM`); per-category `rollover` boolean (default `false`); separate `income` vs. `expense` categories; **yearly-authored budget items** split across 12 months (`floor(annualCents / 12)` + remainder in the renewal month so sum equals `annualCents`) with dual monthly / `×12` yearly setup view. | v1 |
| 3 | Reconciliation | Tri-state (`unreconciled`, `cleared`, `reconciled`). Chequebook method (owner, 2026-12-30): tick what the bank shows until the difference is zero, then Done. Done adds an editable, deletable dated "Reconciled" line to the register, with no amount, stored as `statementCheckpoints[]` (`accountId`, `statementDate`, `reconciledAt`, `entryIds`; `endingBalanceCents` is stored by the format, never shown or checked). No statement checkpoints with ending balances and no ordering rules. Editing/deleting a `reconciled` row requires confirmation and logs an undoable change. | v1 |
| 4 | Recurring & scheduled | Rule templates (`recurringRules[]`) materialized into a reviewable **Due / Upcoming queue** (accept, edit amount, skip). Entry IDs come from rule and due date so merges do not duplicate bills (amended 2026-12-29). | v1 |
| 5 | Bank imports & dedup | Client-side CSV/OFX/QFX staging preview; saved per-bank CSV column mappings (`importProfiles[]`). Exact dedup only on account + bank transaction ID; otherwise an entry in the same account with the same amount within 3 days is a possible duplicate, whatever the payee (amended 2026-12-29, 2026-12-30). The preview offers Match or Add as new, with neither preselected. | v1 |
| 6 | Users & devices | Single-owner or small household taking turns with single-JSON merge-on-open; optional `enteredBy` label. | v1 |
| 7 | Payee autofill | Defaults to most-recent entry's category/splits for that payee, plus a compact pill/menu for the most frequent alternative split. | v1 |
| 8 | Encryption at rest | Deferred (password-protected JSON via WebCrypto). | **Phase 2** |
| 9 | Publishing | Code in a **private GitHub repo**, hosted on owner's static server and GitHub Pages (matching `gonkulator` and Flightlog). `private/` and all data files excluded from git. | v1 |
| 10 | Loan & finance calculators | Persisted pop-up calculators (IndexedDB until cleared): Loan Payment & Payoff, Extra Payments, Amortization Table, Loan Comparison, and Compound Savings/Goal. Loan and savings calculators include a **"Create Account"** button that pre-fills a new tracked account draft (plus optional recurring payment rule). | v1 |
| 11 | Emergency-savings predictor | Target = `months × monthly baseline expenses` (trailing 3/6/12 months of expense categories excluding transfers, or manual override). ETA uses trailing average monthly net savings contribution or typed deposit. | v1 |

## Additional Requirements
- **Accounts:** Add `cash` (`type: 'cash'`) and `loan` (`type: 'loan'`) alongside `checking`, `savings`, and `credit` (multiple of each).
- **Account Closing:** Add `status: 'active' | 'closed'`, `closedDate`, `closedReason`, and `closedAt`, with their own change time so a merge cannot reopen by accident (amended 2026-12-29). Warn when closing an account with a non-zero balance (offer closing transfer/adjustment or explicit override). Hide closed accounts from active dropdowns; preserve full history behind a "Show closed" toggle.
- **Quick Data Entry UX:** Always-visible inline quick-add bar (date `+/-` stepping, unified payee/transfer selector, category search, memo, outflow/inflow with simple inline `+`/`-` math, `Enter` to commit & focus next row); inline splits with live whole-cent **"Remaining: $X.XX"** counter and **"Assign remainder"** button; mobile-friendly touch targets and `inputmode="decimal"`.
- **Merge and no silent overwrite (owner, 2026-12-29):** every Gonkulator app and the kit can merge data; opening or importing never overwrites without a warning or a proper merge. See `gonkulator-kit/docs/sync-and-merge.md`.
- **Schema Versioning:** Top-level `schemaVersion: 1` in JSON and IndexedDB metadata for future migrations.
