# Slice 8: History charts and trends

The brief ("Also wanted": history and analytics) asks that every figure and chart taps open into its detail, and for
patterns over time including trends. Slice 6 built the figures; there are no charts and no trends. This adds them.

For technique only (never copy flight content): `../flightlog/code-sheet/docs/superpowers/plans/2026-12-27-history-drilldown.md`
and Flightlog's chart code beside it. Load the `dataviz` skill before writing chart code.

## Charts
- Year: spending and income by month. Month: by week (Sunday start). All years: by year.
- This year against last year: cumulative spending by month, up to the same date.
- A category or payee opened from History: its amount by month.

## Trends
- Rolling 12-month spending and income, one point per month, only where 12 complete months of records exist. With fewer,
  say there is not enough yet.
- Typical year: average spending by month of the year, over complete years only. The first year of records and the
  current year are left out and the page says so. With no complete year, say so.

## Rules
- Every value comes from the `history.js` rollups, so a chart cannot disagree with the table beside it. New rollups are
  pure functions there.
- SVG built with `createElementNS` and `textContent`. No libraries, no external requests, relative paths.
- Every bar or point opens the same detail as its figure, is reachable by keyboard and has a text label with period and
  amount. Figures stay available as text; colour is never the only difference between series.
- A period with no records is empty, not zero. A negative value (net refunds) is drawn below the axis. The unfinished
  current month and part weeks are marked as such.
- Fits at 320 px without sideways scrolling; works in the app's light and dark colours.
- Money stays whole cents; floating point only for pixel positions.

## Tests
Made-up data only, nothing from `private/`. Chart totals equal their tables; empty, negative and partial periods;
too little history; keyboard opening. Browser check at 320, 390 and 1200 px.

Do not add budget-against-spending charts; they were not asked for.
