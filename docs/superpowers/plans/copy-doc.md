# Dates, Baby Steps source, and two checks (backlog 18, 31, 34, 35)

## 18. Reconcile: statement date label, in the register's own format
- The reconcile bank-balance label reads "Balance the bank shows on <date>". The earlier spec said dd/mm/yyyy. That is WRONG for this app. Show the date in the same format the register uses for entry dates (YYYY-MM-DD). Check the register's own date display and match it exactly.
- Update the label and its test.

## 31. Baby Steps: cite the method in the manual (not on the page)
- The payoff page stays neutral: describe the two plans by what they do, and do not name Ramsey or suggest pausing retirement investing. Keep the retirement pause input and the match figure.
- In docs/manual/debt-payoff.md, name the method (Dave Ramsey's Baby Steps, Step 2: the debt snowball) and cite its official page: https://www.ramseysolutions.com/dave-ramsey-7-baby-steps/step-2 . Say plainly that Ramsey's method pauses retirement contributions during Step 2, including the employer match, and that other commentators keep the match. Give both views. Do not recommend either.
- Write the manual text yourself in plain words. Do not quote more than a few words from the page.

## 34 and 35. Check only (do not change unless broken)
- 34: a user can still mark an entry as a transfer by hand when no rule matches it. Confirm the path exists in the Transfers step or the register, and report where.
- 35: a user can still categorise an entry that was wrongly offered as a transfer. Confirm where, and report.
- If either path is missing, do NOT build it. Report it as a gap.

## Tests and rules
- Invented data only. Do not open private/. Do not commit or push. Do not edit the kit repo.
- Run only the closest test files: reconcile-screens, and any test that checks the manual or help text. Do not run the full suite.
- Run `node tools/sw-version.mjs` after your last app change. Run the help-data build if docs/manual changed: `node app/kit/help-build.mjs docs/manual app/js/helpdata.js`.
- Report per item: done, checked, or gap. Files changed. Tests with pass or fail counts. Keep it short.
