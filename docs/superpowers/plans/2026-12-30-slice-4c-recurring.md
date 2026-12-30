# Plan: Slice 4C, recurring queue

**Status:** Owner approved, 2026-12-30. Built after 4B. Sonnet builds. No commits; reviews paused.

**Read:** design spec (`recurringRules`, Recurring queue); `app/js/schema.js` (`validateRule`, `recurringEntryId`); 1B handoff items 9, 16, 22; earlier slice-4 handoffs.

## Patterns (owner)
- Weekly: one or more weekdays. Monthly by date: one or more days, or last day. Monthly by weekday: first, second, third, fourth or last. Yearly: one or more month-and-day pairs. Every N days.
- "Every N" (weeks, months, years) on each. Optional chosen months (for example April to October).
- Ends: never, on a date, or after a number of times (skips count).
- Per rule, a date on a weekend: keep, Friday before, or Monday after. No holidays.
- A day a month lacks falls on its last day. Two dates that land on one day from one rule make one item.

## Behaviour
- A rule makes an entry or a transfer (charge allowed). Settle 1B item 22: refuse a template with one account on both sides, a negative amount or a charge above the amount. A rule can be started from an existing entry.
- **Due / Upcoming** list: overdue and the next 30 days. Accept (amount, date editable), or skip. Nothing posts by itself. A rule whose account is closed or category gone says so and does not post silently.
- Entry ID `rec:<ruleId>:<scheduled date before any weekend shift>`; skipping is a deletion mark under it. A skipped item can be brought back.
- **Merge safety:** two devices accepting, skipping or editing must never duplicate or lose an occurrence. 1B item 16: the single change time must not let one device's advancing drop another's template edit (separate groups, or derive what is due from the anchor and existing IDs).
- Editing a rule's schedule never re-creates past occurrences. Removing a rule keeps its entries.
- Unaccepted items do not count in balances or budget.
- Schema: older files must still open, merge and save with nothing lost. If a schemaVersion or kit change is needed, stop and report.

## Tests
Written first: each pattern, every-N, short months and leap years, weekend shifts across month and year ends, chosen months, each end rule, two-device merges; screen tests. Named files only. `node tools/sw-version.mjs` last; new files in the precache list. 320 px. Manual `docs/manual/recurring.md`, handoff `docs/handoff/slice-4c-2026-12-30.md`, index it; update the design spec.
