# Slice 16: paychecks, and payers that are never transfers

Owner, 2026-12-30: "I'd like a way to mark certain types as never being a transfer. Also I want to have a split
transaction for my paychecks where I can track gross pay, and all my taxes and pretax payments." On the balance: "there
should be nothing left, allocations should cover it. Any positive or negative 'balance' should get a warning." On the
budget: "budget should default to 'take home' but allow for gross and budgeting of taxes HSA etc."

## Paycheck
- One paycheck: date, employer, **gross pay** (one or more earnings lines), then **allocations**: taxes, pre-tax
  deductions, post-tax deductions, TSP or 401(k) (own contribution and, separately, employer match, which is not part
  of gross), allotments and deposits to named accounts, each a line with an amount.
- **Gross less all allocations must be 0.00.** The screen shows the difference live. A non-zero difference warns with
  the amount and direction; saving anyway keeps it as a visible **Unallocated** line, flagged on the paycheck and in a
  list, until fixed. Nothing is absorbed or rounded.
- Deposit lines: choose the account; match an imported or typed entry already there (never add a second), or add it.
  A later import of that account must match the line, not double it. TSP or HSA lines go to that account if one
  exists (not spending from the bank), else are recorded on the paycheck only.
- **Template:** the last paycheck of an employer pre-fills the next; edit what changed. Works with recurring rules for
  the pay dates if that needs no invention. Typed by hand; no PDF reading.
- Balances: only deposit, contribution and account lines move money, and each exactly once. Editing or deleting a
  paycheck treats all its parts together; Undo and two-device merge never leave half a paycheck silently.

## Budget
- Setting per register, default **Take-home**: income is what reaches the accounts; gross, taxes and deductions are
  recorded and reported but not budgeted, and the budget screens read as today.
- **Gross**: income is gross, and tax and deduction lines are spending in their own categories (suggest a starter set:
  Federal tax, State tax, Local tax, Social Security, Medicare, Health, Dental, Vision, HSA, FSA), which can be
  budgeted. Retirement contributions stay out of spending in both. Changing the setting changes what is shown, never
  what is stored; both readings are tested to add up.
- A paycheck report by year: gross, each tax and deduction, contributions, take-home; CSV and print.

## Never a transfer
- On a matching card, the unmatched list and an entry: **Never a transfer** for this payer. Entries from it are never
  suggested or auto-paired, now or after later imports; shown in a list where it can be removed. Stored in the
  register so it syncs. Payers are compared as recurring payees are (reference numbers ignored); show what it will
  cover before saving.

## Format
New stored data raises `schemaVersion` to 4 with a deterministic upgrade that changes no existing figure, per the kit's
rule. Fixtures from the committed build first; that build must refuse a version 4 file.

## Tests
Made-up data only: exact zero, over, under; both budget modes; matching before and after import; employer match; year
report; undo; merge; 320 px.

---

# Design

**Status:** design, 2026-12-30. No code changed. Section 10 has the one
question for the owner. **It is needed before task 2**; task 1 can start, but version 4 is not final until it is answered.
Written against behaviour, not line numbers. Read each file again before starting.

## 1. Decisions

| # | Decision | Reason |
|---|---|---|
| D1 | **A paycheck never moves money.** It records gross pay and what was held back. Money moves only in ordinary entries, which say which paycheck they belong to (`paycheckId` on the entry). | Balances, register, reconcile and import keep working unchanged, and money cannot count twice. |
| D2 | **A deposit's amount is held once, on its entry.** The paycheck does not repeat it. | The two cannot disagree. If an import corrects the amount, the paycheck shows a difference at once. |
| D3 | **Unallocated is worked out, never stored:** gross − held back − linked entries. | One check finds a typing mistake, a deleted deposit and a half-merged paycheck. |
| D4 | The link is on the entry, in a merge group of its own that no mark covers and that never restores a deleted record. | An entry can be in only one paycheck. Linking a reconciled entry keeps its mark. Nothing has to be followed through conversions. |
| D5 | Take-home is the code as it is now. Gross replaces linked deposits with the paycheck's own lines, in one helper that every report uses. | Take-home cannot drift, and the two always add up (section 4). |
| D6 | A category can have its budget count in one reading only (`onlyIn`). | Without it, a tax budget typed in Gross would show in Take-home as budgeted with nothing spent. |
| D7 | The template is the employer's latest paycheck. Nothing is stored for it. | Nothing more to edit or merge. |

Not chosen: gross pay and taxes as splits of the deposit entry. Pay can go to several accounts, a split must equal its
entry exactly (so no visible Unallocated), and taxes would then count in Take-home.

## 2. Records, `schemaVersion` 4

**New collection `paychecks`**, one merge group, so a merge takes one whole version:

| Field | |
|---|---|
| `id` | `pay:<date>:<normalizePayee(employer)>:<n>` with `freeId`: the same paycheck typed on two devices is one record. Never read back. |
| `date` | pay date |
| `employer` | name, not blank |
| `memo` | optional text |
| `lines` | list of `{kind, label, amountCents, categoryId?}` in the order typed |

| `kind` | Part of gross | `categoryId` |
|---|---|---|
| `earning` | is the gross | an income category |
| `tax`, `pretax`, `posttax` | held back | an expense category |
| `retirement` | held back: own TSP or 401(k) with no account here | none |
| `employer` | **no**: match with no account here | none |

- `amountCents` is whole cents. Below zero is allowed (a tax refunded, pay taken back). Zero is allowed, so that a
  template keeps the line.
- The validator is loose, because it runs on every read: date, employer, a list, known kinds, whole cents, label a text,
  a category only where the table has one. "At least one earning, gross above zero" is the command's rule.

**`entries`:** new field `paycheckId`, `pay: minorGroup('payUpdatedAt', 'paycheckId')`. Used on `type: 'entry'` only.
An entry the paycheck adds has the ID `paydep:<paycheckId>:<accountId>:<d|e|m>:<cents>:<n>` with `freeId`
(deposit, own contribution, employer match). Below, **made** means an entry with this ID. **Bank-confirmed** means it has
a bank fact or a remembered row, or is cleared or reconciled.

| Linked entry | Counts as |
|---|---|
| ordinary entry, any everyday account (HSA savings and allotments too) | deposit |
| `flow: 'employee'` on a retirement or investment account | own contribution |
| `flow: 'match'` | employer match, not part of gross |

**`categories`:** new optional `onlyIn: 'gross' | 'takeHome'`, group `onlyIn` (`onlyInUpdatedAt`). Absent: both.

**`settings`:** new optional `budgetReading: 'takeHome' | 'gross'`, group `reading` (`budgetReadingUpdatedAt`). Absent:
Take-home. Its own group, so that another settings change does not undo it.

**New collection `notTransfers`:** `{id: 'nottransfer:<normalizePayee(name)>', name}`. `name` is the payee text as seen.
It is compared at read time by `payeeGroupKey(namer(data)(…))`. The group key is not stored, as its word list may change.
Adding one that was removed uses `putRecord`.

**References:** add `paychecks → categories` (the lines' `categoryId`). **Never `entries → paychecks`**: a live deposit
would bring a deleted paycheck back.

**`AMOUNTS`/`SPLITS`:** `droppedAmounts` must read `paychecks.lines` by kind, label, category and cents, or an amount lost
in a merge goes unsaid. **`reimported()`** carries `paycheckId`, so a deposit the bank lists again stays on its paycheck.

**Upgrade 3 to 4:** `upgrades[3]` adds `paychecks: []` and `notTransfers: []` where missing. Nothing else: no setting, no
category flag, no record touched. Without the empty lists every older file would show a "no list of" warning. Upgrades 1
and 2 are not edited.

## 3. The arithmetic

`paycheckFigures(data, paycheck)` in the new `app/js/paychecks.js` (pure; it must not import `register.js`, which imports
`budget.js`). Sums are BigInt, null where not exact.

- `gross` = earnings. `withheld` = tax + pretax + posttax.
- `contributed` = `retirement` lines + linked `employee` entries.
- `deposited` = linked ordinary entries.
- `unallocated` = gross − withheld − contributed − deposited. Above zero: not all of it is accounted for. Below: too much is.
- `employer` = `employer` lines + linked `match` entries. In none of the sums above.
- `missing` = deleted, unconverted entries that still name this paycheck, to say what was lost ("Savings 500.00, deleted").
  One the user took off is not among them: its link was cleared.

Only **live** entries count as linked. A link to a paycheck that is not live has no effect on any figure: the entry is an ordinary one.

**Unbalanced.** The window shows the difference on every keystroke. Saving with a difference is refused with
`unbalanced` and the figure. "Save anyway" sends that figure back, and if it is another by then, the question is asked
again (as closing an account with a balance does). `paycheckProblems(data)` gives `{off: [{paycheckId, cents}],
loose: [{entryId, paycheckId}]}`: paychecks that do not come to zero, and deposits whose paycheck is deleted. Both are
listed at the top of the Paychecks screen, and the Accounts screen has one line with the count.

## 4. Take-home and Gross

One helper in `budget.js`, `countedRecords(data, live, reading)`, gives `[{record, parts}]`:
- **Take-home:** every live entry with `countedParts`, as now. Paychecks give nothing.
- **Gross:** the same, less entries linked to a live paycheck. Then one item for each live paycheck, dated its pay date:
  - each earning, to its category;
  - each tax, pretax and posttax line as money out, to its category;
  - `unallocated` turned round, in no category (above zero is money out), so it is visible in the budget as well.

  Retirement and employer lines give nothing.

**They add up, always.** Over all dates, unbalanced paychecks included:
`Gross net = Take-home net + own contributions`. For one month or year this can differ where a pay date and its deposit
fall on two sides of the boundary (pay on 2 January, deposited on 31 December). That is correct and goes in the manual.

`onlyIn` decides whose **budget** counts, never whose money. In `budgets()`, a category of the other reading has no
amounts and no carry-over, and a cover counts only where both its categories do. Its row shows only if real money is in it.

| Consumer | Take-home | Gross |
|---|---|---|
| `budgetView`, `carried`, `yearReview`, `categoryYear` | as now | through `countedRecords`; the reading is named on the screen |
| `monthAmounts`, `coversOf`, `coverSources`, `overCovered`, year copy | budgets of this reading | the same. Year copy says that budgets of the other reading are not copied |
| `historyRecords`, all of the history screen and charts | as now | paychecks are records with `paycheckId`, the employer as payee and no account |
| Budget chart's "entries behind" (`monthEntries`) | as now | the same records, so it still agrees with the budget. **Edit** opens the paycheck |
| `monthlyCsv`, `budgetYearCsv`, print | as now | as the screens; the reading is in the file name and the print heading, not a new column |
| `proposals` | as now | through `budgetView`. Its two direct reads need care: months present include pay dates, and yearly charges leave out linked entries. A category of the other reading is left out, with the reason |
| Emergency savings (`predictorHistory`) | as now | **always Take-home**: payroll tax is not an expense to save for. Its note says so |
| `payeeGroups`, `applyCategory`, `autofill`, `latestSplits`, `recurringPayments` | as now | the same: they are about entries |
| Balances, accounts list, register, `registerCsv`, reconcile, tax year, `investmentFigures` | as now | the same: they are about accounts |

`historyRecords(data, reading = readingOf(data))`; the calculator passes `'takeHome'`.

**Changing the reading** writes only the setting. The first change to Gross also offers, as separate choices:
- to mark the income categories of linked deposits as "Take-home only" (their expected amount is net pay);
- the starter set, where any is missing.

**Starter set**, all `onlyIn: 'gross'`: Gross pay (income); Federal tax, State tax, Local tax, Social Security, Medicare,
Health, Dental, Vision, HSA, FSA. It is also offered in the first paycheck, where it changes nothing in Take-home. A live
category that already has the name is used as it is. The category window gets "Budget counts in: both, Gross only,
Take-home only".

**An HSA** with an account here is a deposit, not spending; paying a doctor from it is the spending. Without an account it
is a `pretax` line in the category HSA and can be budgeted in Gross. See section 10.

## 5. Commands (`app/js/paycheckcommands.js`)

All are `(data, input, now)` through `run`: one change, all or nothing.

- **`savePaycheck`** `{id?, shown?, date, employer, memo, lines, deposits, unallocatedCents?, anyway?}`. A deposit is
  `{entryId}` (link it), `{entryId, amountCents, categoryId}` (a made one, changed) or
  `{accountId, part: 'deposit' | 'employee' | 'match', amountCents, categoryId?, payee}` (add it). Linked entries not in
  the list are taken off, by the rule below.
  - Adding is refused with `may-be-there` and the records where that account already has the same amount within 10 days,
    unless `anyway` names them. It looks at unlinked entries **and at transfer sides in that account** (a "to" side less
    its charge): pay that was wrongly marked as a transfer would otherwise be added a second time. For such a transfer the
    window offers **Unmark** where matching made it, else "Change it in the register".
  - An added deposit takes the pay date. Changing the pay date moves made deposits that are not bank-confirmed, and no
    others.
  - Only a made entry that is not bank-confirmed can have its amount changed here. Any other shows its amount as text and
    "Change it in the register".
  - A link needs a live, ordinary entry above zero, or an `employee` or `match` one, that is in no other live paycheck.
    Contributions go to retirement and investment accounts only, deposits to everyday ones, neither to Bitcoin. Closed
    accounts are refused.
  - `shown` is a fingerprint of the paycheck and its linked entries as opened; else `changed-elsewhere`. A new one with the
    same employer and date asks first.
- **Taking a deposit off** (a line removed, or the paycheck deleted): made and not bank-confirmed, the entry is deleted.
  Any other entry stays and only loses the link. In `savePaycheck` the link is cleared on the deleted one too, in the same
  step, so that it is not later reported as missing. `deletePaycheck` and a deletion in the register leave it. The window lists which is which before confirming.
- **`deletePaycheck`** `{id, shown}`: that rule for every deposit, and the paycheck deleted.
- **`unlinkEntry`** `{entryId}`: for deposits whose paycheck is gone.
- **Added deposit's payee:** that of the last paycheck's deposit in that account, else the employer. From the second
  paycheck on it is the bank's own wording, so imports and repeating items match by payee.
- **`paycheckTemplate(data, employer)`** (here, not in `paychecks.js`, which `view.js` will import): the latest paycheck by `payeeGroupKey` of the employer: its lines and amounts,
  and its deposits as new ones. Closed accounts and archived categories are left out, and the window says so.

**In the register**, a linked entry shows "Paycheck, <date>", which opens it.
- Changing its amount is allowed; a notice then says what the paycheck is off by.
- Deleting it asks first.
- Turning it into a transfer or pairing it is refused (`in-paycheck`: "Take it off the paycheck first."). This check is in
  the shared `convertToTransfer`, `convertPairToTransfer` and `joinEntryToTransfer`, and goes by the link alone, live
  paycheck or not: `applyPairs` converts on a cut-down copy that holds no paychecks. `ends()` leaves entries with a link
  out in the same way, so none is suggested.

## 6. Import, repeating items, Undo, merge

**Import after the paycheck.** An added deposit is an ordinary entry, so `planImport` already offers it, but only within 3
days or by payee. One change, for entries with `paycheckId`, within `NEAR` (10 days):
- same payee group: as a repeating entry (rank 1);
- equal amount, other payee: as an amount-only match (rank 2) with the wider window, so that it never beats a same-day or
  same-payee match of another entry.

The wording says "a deposit of the paycheck of …", not "repeating". So:
- same amount, other payee, up to 10 days: asked about, not added;
- same payee group, other amount: "use the bank's amount" is offered. Taking it puts the paycheck off by the difference,
  which is shown.

Accepted limit: the first time, a row with both another amount and another payee is added as new. The made deposit then
stays unticked, and the import result says "A paycheck deposit in this account is still not matched".

**Import before the paycheck.** The window lists unlinked entries of that account within 10 days with the same amount or
the employer's payee group, and transfers into it of the same amount, as above. One that fits exactly is offered first,
not chosen.

**Repeating items.** Nothing new. A rule for net pay posts its entry and the paycheck links it. If the paycheck was typed
first, the due item already offers an entry of that payee as "this is it".

**Undo of one unsaved line.** A paycheck and the entries linked to it, now or in the saved copy, are handled as one:
- the paycheck goes back to the saved copy, or is removed;
- a made entry that is not bank-confirmed goes back or is removed with it;
- of any other entry only the link goes back (`asSaved`).
- An entry whose only change is the link is listed under its paycheck's line. **If the paycheck itself has no line** (a
  deposit linked to, or taken off, a paycheck already saved), the entry keeps its own: "linked to the paycheck of …". Its
  Undo puts back the link alone.
- Going back can leave the paycheck short, where a former deposit was since deleted or turned into a transfer. That is
  allowed, and the question says by how much.
- `seen` covers all of these, so a change since is noticed. The question lists what goes and what stays.
- Undoing something else, such as an import, that would take a linked entry away from a live paycheck is refused:
  "Undo the paycheck of … first." The reverse is never refused, so the two cannot block each other.

**Two devices.** Nothing is repaired without the user. The merge review (`newProblems`) gains `paychecks`, which is
`paycheckProblems` compared before and after.

| Case | Result |
|---|---|
| The same paycheck typed on both | one record, one set of deposits |
| The same, with lines that differ | the later version whole; the amounts not kept are listed |
| Deposit linked on A, added on B | both linked: over by that amount, named. This also catches the doubled balance |
| Paycheck edited on A, a deposit deleted on B | short by it, named, with the deleted deposit shown |
| Deleted on A, edited later on B | the paycheck is back without its deposits: short, named |
| Deleted on A, its deposit changed on B | an ordinary entry; listed as "its paycheck was deleted" |
| One entry linked to two paychecks | the later link wins; the other paycheck is short, named |

## 7. Never a transfer

- `neverTransfer(data)` returns a test of an entry: its payee's group (the memo where there is no payee, as in setup) is on
  the list. It applies in both directions.
- Used in `transferPairs` and `transferBoard` (candidates, lonely ones and hand picks): new pairs only. **Changed
  (2026-12-31):** `planImport` and possible doubles ignore the list, so a transfer the owner typed or a repeating item
  posted is still offered, and the money is not counted twice.
- `addNotTransfer` `{name, shownKey}` and `removeNotTransfer` `{name}`, which removes every record of that group.
- The button is on each side of a matching card, in the unmatched list and on a register entry. The window first shows the
  payees and number of entries covered, and warns where the text is too general to tell payers apart.
- Transfers already marked from that payer are not changed. They are counted, with a link to **Unmark**.
- The matching screen lists **Never a transfer** payers, each with Remove.

## 8. Year report

`payYear(data, year)` in `paychecks.js`, by **pay date**, one column for each paycheck and a total:
- gross, by earning label;
- each tax and deduction, by category, else by label;
- own contributions, by account, else by label;
- deposits, **by account**, so that an HSA account or an allotment is seen and not lost in "take-home";
- unallocated, always shown;
- employer match, apart, below the sum.

The parts above the match add up to gross in every column. CSV: one row for each paycheck and part: `Pay date, Employer,
Part, Name, Amount`, with the unallocated and match rows, so that a spreadsheet can total it either way. Print shows the
yearly totals and then the paychecks.

## 9. Tasks

In order, a fresh implementer for each. Source files do not overlap, but for `app/sw.js`: each task that adds a module
adds it there, and only task 6 restamps, so `sw.test.js` fails until then. Named tests only. Made-up data; never open
`private/`.

### Task 1: format
**Files:** `schema.js`, `tests/fixtures/`, new `tests/slice-16-format.test.js`, the pins in `slice-1`, `slice-9-format`,
`slice-13`, and the data model in the design spec.
**First**, before any change: version 3 fixtures and expected figures written by the committed build (HEAD in a temporary
folder): one file and two diverged copies, with budgets, covers, carry-over, transfers, contributions, Bitcoin and
reconciled entries.
Tests:
1. Fixtures open as 4 with every figure and mark the same, no warnings, and the same result twice. Two upgraded copies
   merge without a new conflict.
2. The committed build refuses a version 4 file (`newer-version`) on open, preview and load.
3. Version and shape pinned. Malformed files keep their refusal codes.
4. Linking a reconciled entry keeps the mark. Linking never restores a deleted entry. A live deposit does not revive a
   deleted paycheck.
5. A dropped line amount is reported by `droppedAmounts`. A re-imported deposit keeps its link.
6. The three conversions refuse a linked entry.

### Task 2: the two readings
**Files:** new `paychecks.js` (figures, problems, year report; it imports only the schema, money and kit), `budget.js`, `history.js`, `csv.js`,
`calculators.js`, new `tests/slice-16-readings.test.js`.
`yearReview` reads `budgetCovers` itself for "covered by" and "covered for", and `copyPlan` reads budget records directly:
neither goes through `budgets()`, so each needs the `onlyIn` rule too.
Tests:
1. Zero, over and under; lines below zero; an employer match changes no sum but its own.
2. Take-home with paychecks equals the same data without them, for every month, category, year review, history and CSV.
3. Random data: Gross net = Take-home net + own contributions, unbalanced ones included. Budget, history and monthly CSV
   agree in both readings.
4. A pay date and deposit in two years.
5. `onlyIn`: a tax budget with carry-over changes nothing in Take-home; real money in such a category still shows; a cover
   between a Gross-only and an ordinary category.
6. Emergency savings are the same in both readings.
7. Year report: each row and the totals add up: gross = taxes + deductions + contributions + take-home + unallocated.

### Task 3: commands, Undo, review
**Files:** new `paycheckcommands.js`, `register.js` (delete asks; category `onlyIn`; the setting), `unsaved.js`, `review.js`,
`savewording.js`, `view.js` (warnings; `paycheckId` on rows), new `tests/slice-16-paychecks.test.js`.
Tests:
1. Each deposit moves its account once. Edit, take off and delete, with made, linked, bank-confirmed and reconciled entries.
2. `unbalanced` is asked again when the figure changes. `may-be-there`, for an entry and for a transfer into the account.
   `changed-elsewhere`. A changed pay date.
3. Contributions and match on a TSP account, and with no account. The template with a closed account.
4. Undo: new, edited and deleted paychecks; an entry imported since the save, then linked; a made entry then matched by an
   import; both orders of undoing. No case where both are refused. Linking and taking off on a saved paycheck that is
   otherwise unchanged has a line and an Undo. A deposit taken off is not reported as missing.
5. Every row of the merge table, merged both ways, each named in the review.

### Task 4: import and matching
**Files:** `importing.js`, `setup.js`, `transfers.js`, new `nottransfers.js`, new `tests/slice-16-matching.test.js`.
Tests:
1. Import after: same amount 0, 3, 9 and 11 days apart; another amount with "use the bank's"; another payee.
2. The same file twice, and the same file on two devices. A same-day entry of the same amount beside a paycheck deposit 9
   days off: the row is offered the same-day one.
3. A repeating rule before and after the paycheck.
4. Linked entries are in no pair, board or hand pick.
5. Never a transfer: suggested before, not after; reference numbers ignored; memo only; a later import; removed again;
   added on both devices.
6. `proposals` in both readings.

### Task 5: screens
**Files:** new `ui/paychecks.js` (`#paychecks`: list, to put right, year report with CSV and print) and
`ui/paycheckform.js`; `ui/start.js`, `ui/accounts.js`, `ui/register.js`, `ui/entryform.js`, `ui/budget.js`,
`ui/budgetchart.js`, `ui/history.js`, `ui/category.js`, `ui/matching.js`, `ui/importing.js`, `ui/review.js`, `ui/records.js`
(the new warnings), `ui/setup.js` (proposals name the reading), `css/app.css`,
new `tests/slice-16-screens.test.js`. If it is too large for one implementer, do the paycheck screens first, then the
reading switch and Never a transfer.
Tests:
1. The difference updates while typing, and its message gives amount and direction.
2. Closing with something typed asks first.
3. Edit from history and the budget chart opens the paycheck.
4. The switch changes only the setting.
5. The Never window shows what it covers.
6. Headless Chromium at 320 and 1200 px: no sideways scroll.

### Task 6: manual and stamp
**Files:** new `docs/manual/paychecks.md`; `budget.md`, `import.md`, `register.md`, `history.md`, `calculators.md`; restamp
`sw.js`; `docs/handoff.md`. Say in the manual that every device must be updated before the file is next saved, since an
older copy will refuse it, and that an employer's own HSA money is an ordinary entry in the HSA account.

## 10. For the owner

**An HSA that has its own account: is the money going in budgeted as spending in Gross?**
Recommended: no. It is your money moved to another account, and it is spent when a doctor is paid from it; counting both
would count it twice. An HSA with no account here is budgeted as its own category. If you want to budget the money going in all the same, each deposit needs a category in Gross as well, which changes
the counting and perhaps the format. That is why the answer is needed before task 2.

Decided here, change if wrong: emergency savings always use Take-home; a changed deposit is never absorbed, only shown.

## Owner decision, 2026-12-31: HSA, TSP and savings in the budget
Money into an HSA (or TSP, IRA, savings) account is **not spending** in either reading. The budget gets a **Saved**
section: planned against actual contributions per account, outside spending totals. Medical and other bills are spending
when paid, from whatever account. This is task 2 (figures) and task 5 (screens); it changes nothing in task 1 unless a
planned contribution needs a stored field, which task 2 must say before adding.

## Owner approved, 2026-12-31: TSP and limit helpers
- One TSP account; own contributions tagged traditional or Roth; agency money (automatic 1% and match) on its own lines,
  never counted as paid by the owner.
- **Match warning:** a paycheck with own contribution under 5% of base pay (needs a base pay line to be marked). The 5%
  is a per-employer setting, default 5.
- **Annual limit tracker** (TSP/401k, IRA, HSA including employer money): the owner types each year's limit; none is
  built in. Show progress, and warn if the pace reaches it before the last pay period.
- **TSP loan:** a loan account paid by a paycheck deduction line that reduces what is owed.
- **FSA:** a balance with a spend-by date.
- Stored fields these need: say which before adding; keep them in schema version 4 while it is unpublished.
Task 1 does not change for these; they are a task 2b after the readings, with their own tests.
- **Counts toward year** (added 2026-12-31, task 3): an IRA or HSA contribution may count toward the year before it was made
  (`limitYear`, still schema version 4).
