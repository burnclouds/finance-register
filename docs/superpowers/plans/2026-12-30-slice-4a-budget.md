# Plan: Slice 4A, budget

**Status:** Owner said build the next part, 2026-12-30. Sonnet builds. No commits; reviews paused.

**Read:** design spec sections 3 and 4; `docs/brief.md`; `app/js/schema.js` (`annualBudgets`, `budgetMonths`, `splitAnnualCents`); slice-3 handoffs for Undo, service worker and tests.

## Build
- A **Budget** screen, reached from the accounts screen: one month at a time, previous/next, categories with subcategories. Per category: budgeted, carried in (rollover only), spent, remaining. Parent and grand totals.
- Setup: set a month amount or a yearly amount, shown both ways (month and ×12). Yearly shares use `splitAnnualCents`; a month record overrides. Changing a yearly amount lists that year's overrides and asks whether to clear them (deletion marks).
- A rollover switch per category. Add, rename and archive categories if no screen does this yet.
- Writes go through the same queue as entry writes; they appear in the unsaved list and can be undone.
- Works at 320 px; keeps month and scroll position after editing.

## Money rules (defaults chosen 2026-12-30; say them in the manual)
- Whole cents only. Spending is the splits of live entries in that category, by entry date, plus transfer charges. Transfer amounts never count. Refunds reduce spending.
- Income categories show expected and received, apart from expense totals.
- **Uncategorised** money is its own line, so nothing is left out of the month's totals. Archived or deleted-but-referenced categories with money still show.
- A category literally named "Transfer" on an ordinary entry counts like any other.
- Every category, parent or sub, is independent (owner, 2026-12-30, replacing "a parent covers its subcategories"): its own budgeted, carried in, spent, remaining and rollover, from its own money only. A parent also shows a total of its line and all descendants, column by column. Grand totals count each line once. Same for expected income.
- Rollover: carried in = sum of (budgeted - spent) on that line for every earlier month from its first budget. Overspending carries as a negative. Without rollover nothing carries.
- Cover (owner, 2026-12-30): an overspent expense line can take this month's budget from any other expense category, prefilled with the shortfall, as month records in one write. No more than the source's budgeted or remaining. Each cover is a `budgetCovers` record written in the same write; the three share a mark (`budgetMonths[].covers`), so Undo takes them together.
- Year review (owner, 2026-12-30): per line and parent total, a year's budgeted, spent, difference (no rollover), covered by others and for others. For the next year, per line: leave, copy budget, use actual or type; preview before writing; never over an existing amount unseen; use actual and type are written as yearly amounts, so twelve months add up exactly (copy: see below).
- Copy budget (owner, 2026-12-30) keeps the shape a line was set up in (yearly with its remainder month and typed month amounts, or month by month), with covers taken out; a month where that would be a guess is shown for the user to choose.
- No schema version or kit change: a file without `budgetCovers` reads it as empty, and that one warning is not shown.
- A category parent cycle (possible after a merge) must not hang or double count.

## Tests
Written first: month and yearly arithmetic (remainder month), overrides and clearing, rollover across a year boundary, negatives, charges, refunds, uncategorised, totals add up, parent cycle; screen tests. Run named files only, never the full suite. Run `node tools/sw-version.mjs` last and add new files to the precache list.

## Later
4B reconciliation and statement checkpoints. 4C recurring queue (needs owner decisions first: rule frequencies, end rule, one change time per rule).
