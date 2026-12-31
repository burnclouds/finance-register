# Review: history, charts, calculators and screens (2026-12-30, working tree)

No critical or high findings in what was checked. Reproductions used invented data.

## Findings

### 1. Medium, confirmed: History's Edit on a loan's interest leads to changing the payment
`app/js/history.js:47-48` (a transfer charge's `accountId` is the receiving account first), used by `app/js/ui/history.js:434` (Edit).

Steps:
1. Checking pays a loan $400.00, charge $50.00.
2. History, then the month, then the "Transfer charges" entry, then **Edit**. The register that opens is the loan's, showing In $350.00, Charge $50.00.
3. Correct the charge to $60.00 and Update.

Actual: the payment from checking becomes $410.00 and the checking balance drops by another $10.00. Expected when correcting interest: payment stays $400.00 and $340.00 reaches the loan. `docs/manual/calculators.md:37` warns to edit from the paying account only, but History sends the user to the other one. Reproduced with `formFromRow` and `editCommand` from the loan side.

Opening in the receiving account was a stated choice (slice 6 task 1 handoff); slice 8's loan interest is what makes it harmful. Fix: open a transfer charge from `fromAccountId` when it is live (then `toAccountId`), at least for a loan.

### 2. Low, confirmed: by-month chart drops entries for a week that crosses New Year
`app/js/ui/history.js:212`.

Steps:
1. Enter Food spending of $10.00 on 2025-12-30 and $50.00 on 2026-01-02 (and $7.00 in June 2025).
2. History, 2025, Weeks, the week 2025-12-28 to 2026-01-03, then the Food line.

Actual: the list says 2 entries, spending $60.00; the chart beside it is "Food by month, 2025" and shows June $7.00 and December $10.00. The $50.00 is nowhere in the chart or its list. Payee lines take the same path. Reproduced in headless Chromium.

Fix: when the short range spans two years, chart from January of `at.from`'s year to December of `at.to`'s year, or the 12 months ending at `at.to`.

### 3. Low, confirmed: browser Back into History loses keyboard focus
`app/js/ui/start.js` (`mine.refresh`, screen swap) with `app/js/ui/history.js:448`.

Steps: History entries list, **Edit**, then browser Back. The same History step returns, but focus is on `<body>`, so a keyboard user starts again from the top of the page. The in-page "‹" back button does restore focus.

Fix: remember the control that opened the register and focus it when the screen is shown again.

### 4. Low, confirmed: cancelling Edit account or Close account loses keyboard focus
`app/js/ui/accounts.js:130` and `:156` (`accountDialog` and `closeDialog` always end with `app.refresh()`), with `drawHeader` in `app/js/ui/register.js`, which replaces the header buttons.

Steps: open a register, **Edit account** (or **Close account**), press Escape. Actual: focus is on `<body>`. Expected: back on the button. **Add account** on the accounts list keeps focus. Confirmed in Chromium.

Fix: refresh only when something was written, or refocus the matching new button.

### 5. Low, confirmed: the last "Show more" in the amortization table loses focus
`app/js/ui/calculators.js` (`tableNodes`, `more.hidden = shown >= count`).

Steps: a 200-month table, focus **Show more**, press Enter. The focused button is hidden and focus goes to `<body>`, behind the modal window. Fix: when hiding it, focus the status line (`tabindex="-1"`).

### 6. Low, confirmed: the default first payment date can change the rule's day for good
`app/js/ui/accounts.js:39` (keeps only `nextMonthly(...).anchorDate`), `app/js/recurringcommands.js` (`addAccountWithRule`, `days: [day of date]`).

Steps: on 31 January, Create Account, tick **Add a monthly payment**, keep the first date. It shows 28 February and the rule repeats on the 28th every month. `nextMonthly` also returns `days: [31]`, which **Repeat** on an entry keeps and this path drops. The date is shown, and the slice 8 task 2 handoff says the rule uses its day, so this matters only to someone who expected "monthly from today". Reproduced in Node.

Fix: while the date box is untouched, pass the `days` from `nextMonthly`.

## Checked, no defect found
- Loan schedules over a grid of amounts, rates and terms: principal parts sum to the loan, final balance zero, last payment at most twice the others, no slow cases.
- 320 px: no sideways scroll or clipped elements on accounts, register, open edit, History years/year/month, File menu, new loan account, amortization, comparison and predictor windows, close-account windows.
- Speed: 5,000 and 12,000 entries; accounts load (about 0.17 s warm at 5,000; one cold first reload took 1.5 s), register, History and drill-downs otherwise under 0.3 s on this desktop (not a phone).
- Chart keyboard: one tab stop, arrows, Enter, in-page Back returns focus. Escape closes calculator and account windows (focus: see 4).
- History against raw entries summed independently, 40 random registers (splits, refunds, uncategorised, charges, future dates): year, month, part week, whole week, year to date, rolling, category and payee lines. No mismatch.
- Savings: $1,000 at 5% APY for 12 months gives $1,049.99 (monthly cent rounding); the worked-out goal deposit reaches the goal and one cent less does not.
- Emergency predictor: no records, only this month, 1 month from the 1st, first record mid-month, 2 months, a quiet month, stale records, 15 months. Averages match.
- Create Account end to end at 6.25%: account and rule added; first payment accepted with $104.17 interest; checking, amount owed and History agree.
- `today()` follows the local date in UTC, New York and Auckland.
- No requests off the local server; `ui/charts.js` is in `app/sw.js`; no `innerHTML` or similar in app code outside the kit.
- `tests/sw.test.js`, `tests/history.test.js`, `tests/calc.test.js`: 44 pass.

## Not covered
- Full test sweep, real phones, screen readers, dark theme, 390 and 1200 px.
- Real Google Drive, service worker behaviour, offline use.
- The new-entry window, comboboxes and the register's split entry (keyboard traps there were not tried).
- Recurring, budget, reconcile and import logic, except where Create Account and loan interest pass through them.
- DST changes; chart pixel heights against their values.
- Kit code (`app/kit/`).
