# Review: budget, reconcile, recurring, budget setup (2026-12-30)

Working tree as found. No code or tests changed. Reproductions are scripts with invented data (in the session scratchpad, not kept); "confirmed" means the module code was run and showed it. Existing tests were not run.

## High

### H1. Rules made by the setup guide do not recognise the next import, so the payment is entered twice
`app/js/recurring.js:224-226,243-246`, `app/js/importing.js:206,234`, against `app/js/setup.js:154,411` (grouping)
Confirmed.
The guide groups history by `payeeGroupKey` (reference and store numbers ignored) and puts the *last raw payee* in the rule. The queue's match and the import's "repeating" match compare the whole normalised payee.
Steps: four monthly entries `NETFLIX.COM 4471029`, `… 5518820`, … ; set up the repeating item in the guide; import next month's `NETFLIX.COM 8812290`. The row is `new`; the due item has no "Already in the register?"; Accept adds a second entry and `doubleCounted` does not see it. Reverse order: accept, then import the row 4 days later: `new`, default `add`.
Fix: in both matchers treat payees with equal `payeeGroupKey(name(payee))` as the same (the key already falls back to the whole payee where too little is left). Aliases do not help, since the number changes every month. `payeeGroupKey` would have to move out of `setup.js` (which already imports `recurring.js`).

### H2. Two covers made on two devices do not merge: budget appears or vanishes
`app/js/register.js:335-374`, `app/js/schema.js:379-380`
Confirmed.
A cover writes absolute amounts to two `budgetMonths` records; merging is latest-wins per record, while both `budgetCovers` records are kept.
- Same source (Food 500): A covers Fun by 100, B covers Car by 200. Merged: Food 300, Fun 110, Car 210; month total 520 → 620.
- Same target: A covers Fun from Food, B covers Fun from Rent, 100 each. Merged: both sources down, Fun up once; total 1,020 → 920.
- Same cover on both: amounts right, but Year review shows 200 covered for 100 moved (`app/js/budget.js:319-325`).
The review does flag differing amounts ("Amounts that are not kept", a one-line summary when there is no earlier synced copy, and older or changed values), but never ties them to the covers or says the month's total changed.
Fix: after a merge, check each month's records against the live covers they lack (`covers` marks) and either apply the missing amounts or warn by name. Deriving the amount as own amount plus covers would remove the problem but changes the file format (owner decision).

### H3. Changing a schedule can drop upcoming dates without saying so
`app/js/recurringcommands.js:71-104`
Confirmed.
The "due first" guard ignores future dates, `earliest` moves past the latest *handled* date, and the `dropped` list only holds `key >= earliest`.
Steps (today 01-01): weekly Monday rule, upcoming 01-05, 01-12, 01-19. Skip (or accept) only 01-12. Change to Tuesday. No confirmation; next is 01-13; 01-05 is gone. `used` is 2, so on an "N times" rule the unoffered 01-05 is also spent.
Fix: list every unhandled old date from `today` (not from `earliest`) that the new schedule will not offer, and count in `used` only those handled or before today.

## Medium

### M1. A reconciled mark is lost in a merge with no warning
`app/js/schema.js:327-346,395` (status group; `warnEntry` compares only the main group)
Confirmed.
A ticks and presses Done. B, not yet synced, ticks the same entry later. Merge: the entry reads `cleared`, the statement line stays, `warnings` and `conflicts` are empty. It shows only as an ordinary change or "older value not taken".
Fix: warn when a side that reads `reconciled` merges to something weaker, or let `reconciled` (with a matching basis) beat a later `cleared`. An explicit Unreconcile must still win.

### M2. With fewer than 8 months of history, a monthly bill is budgeted at a fraction
`app/js/setup.js:537,611,622`, `app/js/setupguide.js:53-57`
Confirmed. Noted as intended in the slice-7 task-1 handoff ("Under 8 covered months everything is yearly"), but the plan and manual say "paid in most months".
Steps: rent 1,000 on the 1st, January to June. Proposal: `year`, 6,000.00 (the card beside it says 12,000 a year repeats). Switching to "A month" gives 500.00. This is the default mode: choosing "Scale every line to twelve months" on the same screen gives 12,000 a year, and then "A month" gives 1,000.
Fix: judge "most months" against covered months (for example at least two thirds, minimum 3) and scale those lines. Owner to decide.

### M3. "A changed schedule applies from" is ignored when nothing else changed
`app/js/recurringcommands.js:41,67-68`; the field is at `app/js/ui/recurring.js` (`scheduleFields`)
Confirmed.
Edit a rule, type only a later "applies from" date (to pause it). The preview shows later dates; Update succeeds; the old dates are still due.
Fix: treat a given `from` that differs from the stored one as a schedule change.

## Low

### L1. The same reconciliation adjustment on two devices counts twice, silently
`app/js/register.js:639-654`. Confirmed: both adjustments survive the merge, the counted balance is off by the difference again, no warning. Fix: a fixed ID from account, statement date and amount, or a merge warning.

### L2. Category settings merge as one group
`app/js/schema.js:377`. Confirmed for Carry over: set it on A, rename later on B, merge: Carry over is off, with no warning or conflict. "Archived" is in the same group. Fix: separate merge groups for `rollover` and `archived`.

### L3. Undoing a schedule change after accepting under it brings the old date back, unflagged
`app/js/unsaved.js` (rule undo), `app/js/recurring.js:235`
Confirmed. Monthly on the 1st; change to the 3rd; accept 02-03; undo only the rule change. 02-01 is upcoming again with no "Already in the register?" (the accepted entry belongs to the same live rule, so it is not offered). Accept would pay February twice. Fix: refuse or join that undo while entries accepted under the new dates are unsaved, or offer the rule's own entries whose date matches no scheduled date.

### L4. Emptying one side of a covered month changes the month's total, and the cover stays on record
`app/js/register.js:283-300`
Confirmed. Food yearly 6,000, Fun 10; cover Fun by 100 from Food; then empty Food's month amount. Food returns to its 500 share, Fun stays at 110: total 520 → 620, and Year review still shows the cover. The manual describes emptying the box, not this effect. Fix: say so in the window when the month has a cover, or offer to take the cover back on both sides.

### L5. The same reconciliation finished on two devices leaves two statement lines
`app/js/register.js:602-620`. Confirmed. Sums are unaffected; one line can be deleted.

## Checked, no defect found
- Budget fuzz, 300 random registers over 2.5 years (parent cycles, yearly and month amounts, carry over, splits, refunds, transfer charges): budgeted, spent, carried in, parent totals, grand totals and `yearReview` spent matched independent sums. Covers and copy-budget were not included.
- Undo against a saved copy: one cover, two covers sharing a source, a Done, and a Done followed by an edit of its entry (marks return to cleared, line gone, the edit stays).
- Recurrence dates: 20,000 random patterns (all frequencies, every-N, 29/30/31/last, Feb 29, weekend shifts, chosen months, count and date ends) matched a day-by-day reference. `from`/`used` were not randomised.
- No `innerHTML`, `insertAdjacentHTML`, `eval` or similar in `app/js`; text goes in as text nodes.

## Not covered
- No browser run; UI screens were read, not exercised. `ui/setup.js`, `ui/budget.js` only for logic, not layout or focus.
- `yearReview` covered figures (beyond the cases above) and copy-budget: read, not fuzzed.
- Undo of imports and transfer pairing; `convertPairToTransfer`; repeating-payment detection on irregular histories: read only or not at all.
- Bank file parsing, Drive and save paths, history and calculators.
