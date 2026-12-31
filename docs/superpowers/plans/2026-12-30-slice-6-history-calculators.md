# Slice 6: history and calculators

Design spec sections 1, 4 and 5; brief lines 15, 16, items 10 and 11. No chart libraries or external requests.

## Tasks

1. **History:** pure rollups (`app/js/history.js`) and the screen. Year, then month (and Sunday-start week), then entries; this year against the same date last year; costliest and busiest months and weeks. Every figure opens its detail.
2. **Calculator math** (`app/js/calc.js`, pure): runs beside Task 1.
3. **Calculator pop-ups** with entries kept on this device until cleared, and Create Account.
4. Docs; `node tools/sw-version.mjs` last.

## Money rules

- History counts money as the budget does: transfers out of spending and income, transfer charges in, refunds reduce spending, uncategorised shown on its own line. Reuse the budget logic.
- Calculators: whole cents, monthly periods, monthly rate = APR / 12, interest rounded to the cent each period, last payment takes the remainder. Savings use APY, compounded monthly. A payment that does not cover the interest is said plainly, never a made-up payoff date.
- Emergency predictor: months × average monthly expenses over the last 3, 6 or 12 complete months, or a typed figure; time to reach it from average net savings or a typed deposit. Averages use the complete months there are within the window (at least one), and say how many, which, and how many were asked; "unknown" only with no complete month (owner, 2026-12-30).
