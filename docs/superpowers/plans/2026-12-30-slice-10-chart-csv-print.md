# Slice 10: budget chart, CSV export, printing

Owner asked for all three (2026-12-30). Build after slice 9.

## 1. Budget against spending, by month
- Opened from a budget line (category or parent total): the twelve months of a year, budgeted beside spent, with a
  year picker. Each month opens its entries.
- Values come from `budget.js`, so the chart agrees with the Budget screen. A parent shows its total. A table of the
  same figures sits with the chart. Reuse `ui/charts.js` and follow the slice 8 chart rules.

## 2. CSV export
- **Register:** one account, or all accounts, with the current search and filters: date, account, payee, category,
  memo, outflow, inflow, status, and balance for one unfiltered-by-text account. A split is one row per part, so
  category totals add up. A transfer shows the other account; its charge is its own part.
- **Reports:** for a chosen year, category by month (spending and income) with totals, for taxes and spreadsheets; and
  the Budget screen's year view (budgeted, spent, difference).
- Plain UTF-8, CRLF, quoted per RFC 4180, amounts as `-1234.56` with no symbol or thousands separator, ISO dates.
- In a text cell, `'` is put before an `=`, `+`, `-` or `@` at the start or after `;`, tab, `|`, comma, CR or LF
  (spaces and double quotes between allowed), and before a leading tab or CR, so a spreadsheet cannot run it as a formula. A text cell
  holding `;`, tab or `|` is quoted. Amount cells are unchanged.
- A download made on the device; nothing is sent anywhere. It is not a backup and does not change the save state.

## 3. Printing
- A **Print** button on the register, budget month, budget year and History report, using the browser's print dialog
  (which also saves PDF).
- A print style: black on white, no buttons or menus, table headings repeat on each page, rows do not split, the title
  says what and which dates and filters.
- The register prints every row that matches the filters, not only those shown on screen.

## Rules
Money stays whole cents. Text reaches the page only through `textContent`/`value`. No libraries, relative paths, no
external requests. Tests use made-up data. Manual pages updated.
