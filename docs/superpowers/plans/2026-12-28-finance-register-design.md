# Finance Register — Design Spec (v1)

**Date:** 2026-12-28  
**Status:** Approved by the owner 2026-12-29.

## 1. Goals & Non-Negotiables
- Local-first personal/household finance register and category budget.
- Plain HTML, CSS, and vanilla ES modules (`app/`). No npm packages, no build step, no application server.
- Works offline via Service Worker (`app/sw.js`) with Flightlog-style "Update ready" prompt.
- **Money is integer whole cents** (`amountCents`), never floating point. Splits must sum exactly to the parent entry.
- User text reaches the DOM only through `textContent` or `value`. Relative paths only. No external requests except configured sync targets (Google Drive in v1; Nextcloud in Phase 2).
- **Opening, importing, restoring or syncing never overwrites data without a warning.** The rules and merge table in `gonkulator-kit/docs/sync-and-merge.md` apply in full.
- Real financial data (`private/`, bank exports, JSON data files, account numbers) is never committed and never passed to implementer subagents.

## 2. Hosting & Scope
- **Publishing:** Code in a private GitHub repository; hosted on owner's static server and GitHub Pages (matching `gonkulator` and Flightlog). Pages from a private repository needs a paid plan, the site is public, and apps sharing one origin can read each other's storage: give this app its own origin for real data, and name its databases, keys and caches per app and folder.
- **v1 scope:** Accounts (including cash, loan/debt, closing), single-record transfers, quick-entry registers, splits, payee/category search & autofill, monthly/yearly-authored budget with per-category rollover, reconciliation & statement checkpoints, recurring Due/Upcoming queue, CSV/OFX/QFX staging import with deduplication, Flightlog-style IndexedDB + JSON merge-on-open + Google Drive sync, History/Analytics drill-downs (Sunday-start weeks), persisted pop-up calculators (loan, extra payments, amortization, comparison, compound savings, emergency-savings predictor) with "Create Account" handoff.
- **Phase 2 (deferred):** Encryption at rest (password-protected JSON), direct Nextcloud WebDAV sync.

## 3. Data Model (`schemaVersion: 1`)
One JSON data file (portable copy), mirrored in IndexedDB. The file carries `app: 'finance-register'`, `fileId` (random, set when the register is created), `schemaVersion` and `kitVersion`. Every record carries `id`, `createdAt`, `updatedAt` and optional `deletedAt`.

**Field groups:** a record's fields share `updatedAt` unless listed in another group. Each group merges on its own change time.

- **`accounts[]`**
  - `id`, `name`, `type` (`'checking' | 'savings' | 'credit' | 'cash' | 'loan'`)
  - **Opening group** (`openingUpdatedAt`): `openingBalanceCents`, `openingDate` (`YYYY-MM-DD`). A rename cannot undo a balance correction.
  - Loan and credit debts are stored negative: the form asks for "amount owed", so a payment always reduces it.
  - Entries dated before `openingDate` still count in the balance; entry and import warn about them.
  - Optional: `creditLimitCents`, `aprBps`, `termMonths`, `statementCloseDay`, `dueDay`, `targetCents`, `apyBps`
  - **Status group** (`statusUpdatedAt`): `status` (`'active' | 'closed'`), `closedDate`, `closedReason`, `closedAt`. A rename elsewhere cannot reopen a closed account; a deliberate reopen can.
- **`categories[]`**
  - `id`, `name`, `parentId`, `kind` (`'expense' | 'income'`), `rollover` (default `false`), `archived` (default `false`)
- **`annualBudgets[]`** (`id`: `ab:YYYY:categoryId`): `annualCents`, `remainderMonth` (1-12, default 1). Each month is `floor(annualCents / 12)`; all of `annualCents % 12` goes in `remainderMonth`.
- **`budgetMonths[]`** (`id`: `bm:YYYY-MM:categoryId`): `budgetedCents`. Monthly amounts and overrides only; yearly shares are computed, not stored. A month record overrides the yearly share for as long as it exists. Editing the yearly amount lists the overrides and asks whether to clear them; clearing stores deletion marks.
- **`entries[]`**
  - Entry (`type: 'entry'`): `accountId`, `date`, `payee`, `memo`, `amountCents` (negative = outflow), `splits[]` (`{ categoryId, amountCents, memo }`), `enteredBy`. Amount and splits are in one group, so a merge cannot break the sum.
    - **Bank ID groups**, optional, each kept with what the bank said: `fitid`, `fitidCents`, `fitidAccountId` (`fitidUpdatedAt`) and `txId`, `txIdCents`, `txIdAccountId` (`txIdUpdatedAt`). All three fields of a group or none. The cents are signed as they change that account (negative = outflow). Adding a bank ID is not a change, so it never un-reconciles (owner, 2026-12-29).
    - **Status group** (`statusUpdatedAt`): `status` (`'unreconciled' | 'cleared' | 'reconciled'`), `statusBasis`
    - **Posted group** (`postedUpdatedAt`): `postedDate`. **Order group** (`orderUpdatedAt`): `sortOrder`
  - Transfer (`type: 'transfer'`, **Option A**), one record in three groups:
    - **Shared** (`updatedAt`): `fromAccountId`, `toAccountId`, `amountCents` (positive), `date`, `memo`, `enteredBy`, `chargeCents` (default 0), `chargeCategoryId`
    - **From side** (`fromUpdatedAt`): `fromStatus`, `fromStatusBasis`; posted date and sort order each in their own group, as for entries
    - **To side** (`toUpdatedAt`): `toStatus`, `toStatusBasis`; `toPostedDate` and `toSortOrder` likewise
  - **Loan interest and fees:** `amountCents` leaves the paying account; the other account receives `amountCents - chargeCents`. Only `chargeCents` counts as spending, in `chargeCategoryId` (required when above 0). `0 <= chargeCents <= amountCents`.
- **`statementCheckpoints[]`**: `id`, `accountId`, `statementDate`, `endingBalanceCents`, `reconciledAt`
- **`recurringRules[]`**: `id`, `frequency`, `interval`, `anchorDate`, `endRule`, `template`, `nextDueDate`, `active`
  - A materialized entry's `id` is `rec:<ruleId>:<dueDate>`, so two devices cannot create the same bill twice. Skipping stores a deletion mark under that ID.
- **`importProfiles[]`**: `institution`, and the CSV column mapping (`dateCol`, `payeeCol`, `amountCol` or `outflowCol`/`inflowCol`, `memoCol`, `invertSign`, `dateFormat`)
- **`aliases[]`** (`id`: `alias:payee:<normalized name>`): `name`, `sameAs`. Payee names that count as one payee. Entries keep what was typed; an alias can be undone.
- **`settings`**: file-level options, one record with `updatedAt`, including `weekStart` (default `'sunday'`)
- **`calculatorState`**: device only, never in the JSON file

Transfers keep the same bank ID groups per side, also outside the mark: `fromFitid`, `fromTxId`, `toFitid` and `toTxId`, each with its own `<field>Cents`, `<field>AccountId` and `<field>UpdatedAt`.

**Link group** (`linkUpdatedAt`): `convertedTo`, `convertedFrom`, `reimportedFrom`.

**Bank IDs** (amended 2026-12-29): one ID cannot erase the other, as each has its own group. Bank ID, posted and order groups never restore a deleted record. The bank's cents and account are not the entry's own, which the user may correct; an entry that a merge adds for a deleted one (`reimportedFrom`) takes its amount and account from them.

**For Slice 5:** imported rows with a bank ID get a fixed record ID from account and bank ID, so two devices importing one file do not double it; the `duplicateBankIds` check covers matched rows; a bank ID counts as the entry's ID only while the entry is on the account that reported it (owner, 2026-12-29): after a move the old one is kept as history, not shown as current, and if that account's file lists the transaction again the app asks rather than adding it; an import's own `cleared` mark must not restore a deleted entry.

**Status marks:** a mark stores a fingerprint of the transaction fields (the entry's main group, or a transfer's shared group). After any change to them, by edit or merge, a `reconciled` mark reads as `cleared` and the change is shown. Posted date and sort order do not count.

**Type never changes:** turning an entry into a transfer, or back, deletes the record and creates a new one. The app does this itself after a warning; the bank transaction ID carries over and status marks start over. The new record's ID is `conv:<oldId>`, so two devices converting the same record make one. The old record stores `convertedTo` and the new one `convertedFrom`. When both are live (the old one was edited elsewhere), or a converted and a re-imported record of one original are, the review and register warn that the money is counted twice.

**Money-safety in merges:** when two copies differ in a transfer's amount or accounts and either has a side cleared or reconciled, or a merge would change a reconciled entry, the review lists it as a warning. The review also lists an amount that the merge does not keep, where it differs from the last synced copy; with no earlier copy it gives one summary. Deletion marks keep the full record; accounts and categories still referenced by live records are treated as live.

## 4. Key Workflows & UX
- **Quick-Add window** (changed 2026-12-29, owner; was an always-visible inline bar): a **New entry** button on the accounts screen and every account opens a dialog with a required Account field (default: the account on screen, else the last one added to on this device). It stays open after an add. (Date with `+/-` day stepping, Payee/Transfer selector, Category search, Memo, Outflow/Inflow with simple inline `+`/`-` math, `Enter` to commit and focus next row). Mobile uses large tap targets and `inputmode="decimal"`.
- **Transfers:** Typing/selecting another account in the Payee field switches the row to `type: 'transfer'`. Rule (2026-12-29, owner): a transfer's payee is the other account and its category reads **Transfer**, locked. "Transfer" is a display of the record type, never a stored category; no category or subcategory may be created or renamed to it (a file already holding one still loads unchanged). Transfers never count against any budget, so **Slice 4 budget work excludes transfer amounts**; a transfer **charge** keeps its own real category and does count there. **Slice 5 import must not create a "Transfer" category.**
- **Inline Splits:** Expand child rows beneath the entry with live whole-cent **"Remaining: $X.XX"** counter and **"Assign remainder"** button.
- **Payee autofill:** Defaults to the most-recent entry's category/splits for that payee; shows a compact pill/menu for the most frequent alternative split when history varies.
- **Account closing:** Warn on non-zero balance (offering closing transfer/adjustment or explicit override). Closed accounts are hidden from active dropdowns and shown via a "Show closed" toggle with full history preserved.
- **Budget setup:** Dual monthly / `×12` yearly view; editing either updates the other.
- **Reconciliation:** Tri-state marks (`unreconciled` -> `cleared` -> `reconciled`). Editing/deleting a `reconciled` entry requires confirmation and records an undoable change.
- **Recurring queue:** Rules materialize into a reviewable **Due / Upcoming** queue (accept, edit amount, or skip).
- **Open / Drive:** merge with a review before anything is written.
- **Restore:** compare an older backup and bring back selected records, or Replace. Replace is a separate action with a backup and confirmation. A file of a different register is not merged.
- **CSV/OFX/QFX import:** Client-side staging preview before commit. A match is exact only on the same account, bank transaction ID (`fitid`/`txId`) and cents. The same ID with a different amount is flagged for the user. Without an ID, the same account and cents, a date within 3 days and the same normalized payee is a "possible duplicate" for the user to skip or keep. A match with a deleted entry is added as a new entry, and the preview says so; the deleted one is not restored (owner, 2026-12-29). The same holds when a device that missed the deletion imported: at the merge the old entry stays deleted and the bank transaction becomes a new entry, listed in the review. Bank ID, posted date and row order changes never restore a deleted entry.
- **Choose the source first (owner, 2026-12-29):** every import starts by choosing the institution and the account. The column layout is remembered per institution, and matching looks only at that account.
- **Import never reconciles (owner, 2026-12-29):** no import marks anything `reconciled`; only the user does, against a statement. A new imported row is at most `cleared`; a matched entry can move from unreconciled to `cleared`, and a `reconciled` entry's mark is not set by the import.
- **Header** (`gonkulator-kit/docs/file-menu-pattern.md`): app name · Help · Calculators · File · **Quick Save**. No header Open. The line by Quick Save names where it writes, and the unsaved chip opens the list.
- **File menu, in order:**
  1. Open: from Google Drive · a file on this device · choose another Drive file.
  2. Save: Save as to Google Drive · Save a copy to Google Drive · save a copy to this device.
  3. Quick Save goes to: Google Drive or this device, the current one marked. A setting; it saves nothing.
  4. App tools (import bank file, restore from backup, replace data) and sign out.
  5. Remove data from this device, set apart, with confirmation.
- **Quick Save:** merge into the current file and write it; no question unless there is something to tell (anything merged in from elsewhere is shown before writing).
- **Save as:** a new file that Quick Save uses from then on. The old file is left as it is, with a note that other devices still use it.
- **Save a copy:** a new file; where Quick Save writes does not change. The copy is marked so no device picks it up by itself. (The marker is a kit envelope field, to be added in Slice 3.)
- Neither overwrites an existing file. A failure or lost answer changes nothing and makes no duplicate. Labels say whether an item is a setting or an action.
- **Save state (from Flightlog):** Quick Save blue/yellow/green, orange "N unsaved changes" chip with per-change Undo, per-destination "last saved", reminder after 20 changes or 15 minutes, offline chip, and notices for anything overwritten, skipped or restored.
- **Calculators & Emergency Savings:** Pop-up buttons for Loan Payment/Payoff, Extra Payments, Amortization Table, Loan Comparison, Compound Savings/Goal, and Emergency-Savings Predictor (months × trailing 3/6/12-mo register expenses or typed override; ETA from trailing net savings or typed deposit). Loan and savings calculators include a **"Create Account"** button that pre-fills a new tracked account draft (plus optional recurring payment rule).

**Owner display preferences (2026-12-29):** filters and searches stay until cleared, including after an edit. No card or message says "saved"; the button colour and the unsaved chip show it.

**Kit baseline:** the approved `gonkulator-kit/docs/requirements.md` section 3 applies to this app, including type-to-search with "New…", drafts that survive a reload or update, sortable and filterable tables, a visible Add on every list, 320 px layouts, built-in help, and "unknown is not zero".

**Web address:** money data gets its own origin, not one shared with other apps. Settle the address with the owner before publishing and before registering the Google Drive client.

## 5. Planned Vertical Slices
1. **Slice 1 — Core Store & Merge Engine:** kit `merge`, `envelopes` and `store` first (`gonkulator-kit/`), then a stamped copy in `app/kit/`; integer-cent helpers, schema manifest, JSON read/write logic, unit tests (`node --test`).
2. **Slice 2 — Accounts & Register Quick-Add:** Account CRUD (incl. `cash`, `loan`, close/archive), inline quick-add, transfers, inline splits with remaining-cents counter, payee/category search & autofill.
3. **Slice 3 — Save/Sync UI & Google Drive:** header, File menu, Quick Save, Save as and Save a copy (check against Flightlog's code first), save button states, unsaved/undo drawer, offline SW, `drive.file` sync (`If-Match`).
4. **Slice 4 — Budget, Reconciliation & Recurring Queue:** Monthly/yearly-authored budget with rollover, statement checkpoints, Due/Upcoming queue.
5. **Slice 5 — CSV/OFX/QFX Import & Dedup:** Staging table, saved CSV profiles, OFX/QFX parser, duplicate flagging.
6. **Slice 6 — History/Analytics Drill-Downs & Calculators:** Sunday-start week rollups, year→month→entry drill-down, YoY comparison, persisted pop-up calculators with "Create Account" handoff.
