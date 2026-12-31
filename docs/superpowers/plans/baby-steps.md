# Baby Steps on the debt payoff page

Owner's direction (2026-12-31): Ramsey's Baby Steps. Step 1 is a $1,000 starter emergency fund. Step 2 is the debt snowball, smallest balance first, mortgage excluded. Ramsey advises pausing retirement investing during step 2. For a TSP, stopping contributions gives up the employer match, so the page must show that cost before the user follows the advice. The page compares snowball with highest interest first.

Constraints chosen for this change:
- No change to stored data or the schema. Everything new is either computed from the accounts or typed on the page and kept on this device (the same place the page's current inputs are kept).
- The mortgage is left out by the existing per-debt "leave out" box for this run. Do not add a mortgage type.

## 1. Starter fund (Baby Step 1)
- A starter-fund target input, default 1000.00 dollars, kept with the page's other inputs.
- The amount already saved is the sum of the balances of the cash-type and savings-type accounts that are open and not retirement or investment accounts (use the existing account types; look at app/js/view.js and app/js/schema.js for the type list). Show it.
- If the saved amount is below the target, the shortfall is paid first from the monthly extra, before any debt payment. The page shows: the shortfall, the month the starter fund is full, and that the debt plan starts after it. If the saved amount already meets the target, show "Starter fund: met" and start the debt plan at month 1.
- The payoff engine stays a pure function (app/js/payoff.js). Add the starter-fund shortfall as a parameter, or compute the delay in the page and pass the reduced extra; keep the engine tests passing.

## 2. Retirement pause (the cost of Ramsey's advice)
- Two typed inputs: monthly employee retirement contribution (dollars) and the monthly employer match that the contribution earns now (dollars), both from the owner's own pay record. Empty means zero.
- Show, for the chosen method: months to debt-free, and the total employer match that would be given up over the payoff months if contributions are paused (match per month times the months to debt-free). Show it as a plain sentence, and say that the match is lost, not saved.
- Do not recommend or decide; the page shows the figures, the owner decides.

## 3. Comparison
- Keep the snowball and highest-interest columns. Show the starter-fund delay in both, so the comparison stays like for like.

## Acceptance
- Pure functions in app/js/payoff.js or a new small module, with tests in tests/payoff.test.js using invented amounts. The starter-fund and match arithmetic is whole cents (no floating point).
- Page changes tested in the closest existing payoff screen test. Manual: docs/manual/debt-payoff.md gets one short section per new item; rebuild app/js/helpdata.js with `node app/kit/help-build.mjs docs/manual app/js/helpdata.js`.
- Closest tests only; the full suite is run later by the owner's go-ahead.

## Correction (review of the first pass)
During the starter-fund delay months, the engine must still run the debts: each debt accrues its monthly interest and its minimum payment is still paid. Only the monthly extra goes to the starter fund in those months. The first pass started the loop after the delay, so no interest accrued and no minimums were paid, which understated interest and total cost. Fix this in app/js/payoff.js: for months 1 to delay, available money is the sum of the minimums only; the extra is not applied to debts; from month delay+1 the engine runs as now. Bonuses are counted from the first debt month, as the page already says. Add a test: a debt with a known balance and rate, a delay of two months, and the interest for those two months included in the total.
