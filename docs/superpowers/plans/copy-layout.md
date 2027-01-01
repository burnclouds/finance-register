# Copy and layout (backlog 31, 33-38)

Wording and layout only. No behaviour or data change. Keep plain words.

## 31. Baby Steps page: neutral wording
- On the debt payoff page, describe the two plans by what they do: "smallest balance first" and "highest rate first". Keep "Snowball" and "Avalanche" only as the short names on the results, with the plain description beside them.
- The starter-fund step stays. The retirement-pause input and the match figure stay; do not suggest pausing investing.
- Do not cite a source on the page. The manual may say the plans come from common debt-payoff methods; do not invent a link.

## 33. Budget setup: clearer scaling choice
- The legend "Less than a full year" becomes "Scale to twelve months?".
- Options, plainly: "Yes: scale every line to twelve months (yearly charges found are counted once)"; "No: use the amounts as they are"; "As proposed: monthly amounts scaled, yearly ones as they were" (keep the existing semantics exactly; only the wording changes).

## 34. Transfers step
- Remove "Categorise" from transfer cards.
- Replace "0 likely, 0 to check, 1 unmatched" with a plain sentence, for example "No transfers to check. 1 unmatched transfer." Keep the counts and their meaning.

## 35. Categories step
- Do not offer "Transfer to…" or "Transfer from…" on ordinary purchases (for example a pharmacy). Offer them only on entries that look like transfers (matched by the existing transfer rules). If no rule exists in the code, leave the offer as it is and say so.
- Explain "Categorise" (a card's choice, written when you press Categorise) versus "Set category…" (ticked entries, written at once) in one short note at the top of the step.

## 36. Repeating step
- Say what "Seems to have stopped" is measured against: "No payment since <last date>, more than the usual gap ago."
- Disable "Set up 0 repeating items" when nothing is selected.

## 37. Quick Save warning: Dismiss inline on phones
- Under 600 px only, the Dismiss button sits on the same line as the warning text (inline), as the plan for phone-fixes intended. Do not change the warning text or its dismiss behaviour.

## 38. Floating button covers totals on Budget
- On narrow screens, the Budget page leaves enough space at the bottom for the last totals to clear the floating button. Use a bottom padding (for example 6rem) on the Budget screen only, under 600 px.

## Tests
- Add or update tests in the closest files: payoff screens, setup screens (step 3, step 5 and the scaling legend), transfers and categories screens, the budget screen, and the CSS layout checks if any exist.
- Invented data only. Run only those test files; do not run the full suite.
- Run `node tools/sw-version.mjs` after your last change to app/.
- Do not commit. Do not push. Do not touch private/. Do not edit the kit repo.
- The sandbox blocks some shell calls (EPERM). If a test fails that way, say so; do not change the test.

## Report
Per item: done, or not done and why. Files changed. Tests run with pass or fail counts. Keep it short.
