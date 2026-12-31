# Phone layout check from owner screenshots, 2026-12-31

Status: fixes made on branch `phone-layout` (worktree `.claude/worktrees/phone-layout`, built by Codex Sol, medium). Not committed to main, not merged, not reviewed by a second model. Browser check on the changed screens not done (see Verification).

Source: the owner's phone screenshots (kept in `private/Screenshots/`, git-ignored, not quoted here). Seven PNGs, dated 2026-12-29 and 2026-12-30, shown at phone width in a browser on static.burnclouds.net. Layout only; no figures recorded.

## Fixes made

- Import, New account fieldset (`app/js/ui/newaccount.js`): the `.fields` class from the New account dialog, so the focus ring clears the next label.
- Emergency savings goal label (`app/js/calculators.js`): now `Goal: N months of expenses`, no nested brackets. The test line in `tests/calculators-screens.test.js` is updated. The manual had no matching text.
- Header (`app/css/app.css`): under 380 px, smaller gaps and padding on the header buttons.
- `app/js/build.js` and `app/sw.js` regenerated with `node tools/sw-version.mjs` (build e6032d5441ec).

Tests: `account-import-screens` and `calculators-screens` each pass (39 assertions across both). Full sweep not run.

Verification: the headless Chromium in the sandbox runs, but the screens with the import form and an open register need data to reach, and I did not set that up. Only the Welcome screen was screenshot at 320 and 390 px. Check the import form and the header with a register open on a real phone.

## Layout issues seen (original notes)

1. **Focus ring covers the next field's label.** On the bank-import screen, the new-account form (Name, then Type) shows the purple focus outline on Name cutting across the top of the "Type" label. The label is partly hidden. Also, the Type label sits almost on the bottom edge of the Name field with little gap. Check the spacing between a field and the label under it in the nested "New account" box.
2. **Header is crowded on the import screen.** "Calculators", "File" and "Quick Save" sit beside the "Finance Register" title at about 390 px. The title fits on one line in the screenshot, but there is little room; check at 320 px.
3. **Emergency savings panel: the goal label wraps awkwardly.** "Goal (12 months (1 year) of expenses)" wraps over three lines beside a short value, and the two-column grid leaves a gap under "Monthly expenses". Consider a shorter label or a full-width row.
4. **Native account dropdown covers the file field.** With "Add an account first" selected, the phone's native picker sits over the Bank file row. Expected for a native select; noted in case the dropdown needs a visible hint when there are no accounts.

## Copy checked and left alone

- "income less that spending" in the emergency savings help is correct English (income minus that spending). Do not change it.
- "2 unsaved changes" and "Not yet saved" are different states in `app/js/savewording.js`. Do not change them.
- The native account dropdown needs no fix; the later screenshot shows the New account option first.

## Not a fault

- The browser's bottom tab bar covers the lower part of some screens. That is browser UI, not the app.
- A scrolled emergency savings panel is cut at the bottom edge, as expected for a scroll area.

## Next

Owner: check the import form and the header on a real phone with a register open. Then decide whether to commit `phone-layout` to main and run the full sweep (needs the owner's OK).
