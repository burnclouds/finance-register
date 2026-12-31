# Slice 12: the active register is this tax year

Owner, 2026-12-30: "I'd like to have all history, but active registers are this tax year. So a seemingly 'fresh'
register, with a starting balance at the beginning of the year, each year. And a method to view the previous years
history once that year is completely reconciled."

## Rules
- One register file holds everything. Nothing is deleted, moved to another file or rewritten at a new year: this is a
  view. No stored format change. Tax year = calendar year.
- An account's active register starts with **Starting balance, 1 January <year>** (computed, not an entry) and shows
  that year's entries. Running balances and account totals are unchanged.
- An earlier year is **closed** for an account when every entry of it on that account (a transfer: that account's side)
  is reconciled. Until then its entries stay in the active register, under a heading with "<year>: N left to
  reconcile", so nothing unreconciled is ever out of sight. The starting balance line sits after the last closed year.
- Closed years are opened from a **Previous years** choice on the register: that year, with its starting and ending
  balance. Entries can still be edited, with the reconciled confirmation; unticking one brings the year back into the
  active register.
- A year's entries arriving later (import, merge) reopen it the same way.
- Search and filters work on what is shown; say when earlier years are not included, with a way to search them.
- History, budget review, calculators, export and printing keep seeing everything.
- Reconcile gets **Tick all through <date>**, so a year of imported entries can be reconciled against the bank's
  balance without ticking each one. It still finishes only when the difference is zero.

## Tests
Made-up data: year boundary, transfers across years and accounts, an account opened mid-year, a late import into a
closed year, a closed account, 320 px.
