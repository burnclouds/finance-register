# Slice 14: Bitcoin balance

Owner, 2026-12-30: "a payment app also tracks Bitcoin (btc) balance we should be able to do the same." Build after slice 13.
Replaces slice 11's "held at dollar cost".

## Model
- Account type `bitcoin`. Its balance is a quantity of BTC, kept as whole satoshis (integers; 1 BTC = 100,000,000).
  Never floating point. Show up to 8 decimals.
- An entry or transfer side on such an account carries its satoshis beside the dollar amount of the trade. A movement
  with no dollars (BTC sent or received) is allowed: quantity only.
- Opening (or current, per slice 13) balance is typed as BTC, with an optional dollar cost.
- If slice 13's schema version 3 is unreleased (not published or pushed), these fields join version 3; otherwise 4.

## What the account shows
- BTC held; dollars put in (buys less sells; say it is not a tax cost basis); estimated value at a price per BTC, with
  that price's date; difference.
- The price is the latest of: one the user types, or the one on the latest imported trade. **No price is fetched**; the
  app makes no new external request. With no price, value is unknown, not zero.
- In totals, the estimated value is labelled as an estimate. Spending, budget and history in dollars are unchanged:
  buying and selling Bitcoin is not spending or income.

## Import (payment-app export)
- Bitcoin Buy and Sell: transfer between the cash balance and the Bitcoin account, with `Asset Amount` as quantity and
  `Asset Price` as that trade's price.
- Bitcoin Withdrawal, deposit or a row in currency BTC: quantity in or out of the Bitcoin account, not held back.
- A network or trade fee is shown, never silently dropped. Re-import must not double.
- An existing dollar-cost Bitcoin account from slice 11 (test data only) may stay a savings account; do not convert.

## Tests
Made-up data only: satoshi arithmetic, sign, transfers, a withdrawal, unknown price, merge, undo, re-import, upgrade, an
older build refusing the file, CSV export and print showing BTC, 320 px.

## Retirement and investment accounts
Owner, 2026-12-30: "add accounts like 401k and TSPs IRAs, and investments." Build with the Bitcoin work.
- Account types: `401k`, `tsp`, `ira` (with traditional or Roth), `investment` (brokerage and the like). Loan and
  other types unchanged. They join the same schema version as Bitcoin.
- Balance based: no holdings, shares or price lookups. Opening or current value in dollars.
- **Update value:** type what the statement shows and a date; the app records the difference as a dated *value change*
  line (gain or loss). A value change is **not income and not spending**, in budget, history, emergency savings and
  reports, and is editable and deletable. A later edit of earlier entries does not rewrite it.
- **Contributions:** a transfer from a bank account is not spending. A payroll contribution (employee or employer
  match) that never passed through a bank account is recorded on the account as a *contribution*, also outside budget
  income and spending; say which of the two it was.
- The account shows value, contributed, and change in value, for this year and in all.
- Totals group cash, debts, and retirement and investments separately. Retirement money is not counted as emergency
  savings.
- Say plainly that this is a record of balances, not tax or cost-basis tracking.

## Tests (investments)
Value change up, down and to zero; excluded from every income and spending figure; contribution totals; groupings;
undo, merge, export, print; 320 px.
