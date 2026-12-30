# Slice 7: guided first-time budget setup

Owner request (2026-12-30): build next year's template budget from last year's imported bank files (2026 exports to a 2027 budget).

## Steps the guide walks through

1. **Import** each account's files for the year (the existing import; come back to the guide after each).
2. **Pair transfers:** opposite amounts in two of the user's accounts, a few days apart, offered as one transfer. Confirmed by the user, never silent. A transfer with a charge (loan payment) is left to the register.
3. **Categorise by payee:** uncategorised entries grouped by payee, with store numbers and reference noise ignored for grouping only; one choice covers the group. Biggest amounts first. The bank's own category column, where a CSV has one, is offered as a suggestion. A starter category list is offered to an empty register.
3a. **Repeating payments** (owner, 2026-12-30): subscriptions, bills and regular income found in the history, by payee group across accounts: weekly, every two weeks, twice a month, monthly, quarterly or yearly; steady, price changed or varying; at least three times (two for yearly, less certain); said where it seems to have stopped. Transfers are left out. Rules are made only for the ones confirmed, from the first date after the last imported one, and not where a rule already covers it.
4. **Review the proposed budget:** per category, last year's actual, month by month. Paid in most months: a monthly amount (the average). Otherwise: a yearly amount. Each can be changed, switched or left out. Fewer than twelve months of data is said, with the choice to scale up or use as is. Each category shows what of it repeats and its yearly cost; a yearly charge is flagged and not scaled up.
5. **Write** the year's budget with the existing year-writing code. Nothing before this step writes a budget; existing amounts are never replaced without asking.

The guide can be left and resumed; steps 2 to 4 can be skipped. Counting follows the budget's rules.

## Tasks

1. Pure logic (`app/js/setup.js`): transfer pairs, payee groups, proposals; keep the bank's category with an imported entry.
2. Screens. 3. Manual.
