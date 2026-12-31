# Debt payoff balance chart

Purpose: show how Snowball and Avalanche reduce the total owed, month by month, so the owner can see where the two lines cross and when each plan finishes. This is the first chart in the app.

## Where
- One chart in app/js/ui/payoff.js, placed above the two plan cards inside `results`, after the starter-fund line. Drawn only when both plans compute (no `reason` on either). Otherwise draw nothing extra.

## Data (pure, in app/js/payoff.js or a new small module app/js/chart.js)
- Series A "Snowball" and series B "Avalanche", from the existing `payoff()` rows. Each series is points `{month, owed}` in whole cents.
- Month 0 point = opening total owed (sum of the debt balances). Then one point per row: `month` = row.month, `owed` = row.balance. Start both series at month 0 so they share an origin.
- A plan's line ends at its last row (balance 0). Do not extend it flat.
- Keep the calculation integer-only; no floating point for money. Convert to pixels only in the drawing code.
- Export a pure function `payoffSeries(snowballRows, avalancheRows, opening)` that returns the two point lists, and test it.

## Drawing (plain SVG built with createElementNS; no innerHTML, no libraries)
- One y-axis: total owed in dollars, from 0 to the opening total, rounded up to a clean step. Four horizontal gridlines in the rule colour (`--rule`), labels in `--ink-soft`.
- One x-axis: month, labelled every 12 months (0, 12, 24, …). Axis line in `--rule`.
- Series lines: Snowball in `var(--series-a)`, solid 2px. Avalanche in `var(--series-b)`, dashed (stroke-dasharray 6 4), 2px. The dash is the secondary encoding, so identity never rests on colour alone.
- Direct labels at each line's last point: "Snowball" and "Avalanche", in `--ink`, with the finish month beside them (e.g. "Snowball · month 27"). Put them where they do not collide; if the two ends are close, offset the label vertically.
- Hover: an invisible wider hit rectangle per point (at least 16px wide on screen) with a `<title>` giving "Month N: Snowball $x, Avalanche $y". No new tooltip library.
- Container: `<figure>` with `role="img"` on the svg and an `aria-label` summarising: "Total owed by month. Snowball is debt-free in month N. Avalanche in month M." A visible `<figcaption>` says the same in one sentence.
- Use viewBox and width 100% so it scales down to 320 px. Minimum readable text size 12px in the viewBox scale.
- Colours from CSS variables only (`--series-a`, `--series-b`, `--rule`, `--ink`, `--ink-soft`), so dark mode follows the existing theme. Do not hard-code hex values.
- The existing "Monthly schedule" table stays the table view. Do not remove it.

## Acceptance
- tests/payoff.test.js (or a new tests/payoff-chart.test.js): `payoffSeries` returns month 0 with the opening total, ends each series at 0, keeps integer cents, and handles a single debt.
- A screen test in the existing calculator screen test file that checks: after Compare plans with two invented debts, one `svg` with `role="img"` and two `path` elements exist; no chart appears when a debt has a reason error.
- Manual: docs/manual/debt-payoff.md gets one short paragraph on reading the chart. Rebuild app/js/helpdata.js with `node app/kit/help-build.mjs docs/manual app/js/helpdata.js`.
- Run `node tools/sw-version.mjs` after the last change to app/.
- Closest test files only. Do not run the full suite. Do not commit.
- Palette: validated already. Light surface #ffffff: ΔE 26.6 CVD, normal 30.9, contrast ≥3:1. Dark surface #19221e: ΔE 26.8, normal 31.8. Using the existing --series-a and --series-b.

## Round 2 fixes (from screenshots at 390 and 1280 px, one debt)
1. Desktop scale: at 1280 px the SVG text grows to about 36 px, far larger than the body text. Cap the figure's width (about 36rem) and set the axis and label text size in CSS px, so the chart scales only down on phones, not up on desktops.
2. End labels: put "Snowball · month N" and "Avalanche · month M" beside each line's last point, inside the plot, not stacked below the axis. If the two ends are within about 16px vertically, offset one label up and the other down. Keep them in `--ink`.
3. Origin collision: the "$0" y-label and the "0" x-label overlap at the bottom left. Move the x-axis labels below the plot with enough margin, or drop the month-0 label and keep "12, 24, …".
4. Tests and the check: add a screen test with two debts at different rates so the two lines differ. Confirm the two paths have different `d` values when the plans differ, and that the labels are present.
Keep everything else as in the spec.

## Round 3 (screenshot at 1280 px after round 2)
The end labels now sit inside the plot and cross the descending line. Move them into a right-hand margin: reserve about 9rem to the right of the plot, and place each label there, level with its line's end point (a short leader line from the endpoint to the label is fine). Keep the vertical offset rule for near-equal ends. Nothing crosses the lines. Keep the 36rem cap; the margin counts inside it. Test: both labels exist and each label's y is within 16px of its line's end.
