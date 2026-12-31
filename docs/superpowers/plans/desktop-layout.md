# Desktop layout: default screen and a wider accounts column

Owner's report (2026-12-31, Firefox on a 1920 px window, live build 219ab0c6f4e9 before the update): with no screen selected, the accounts sit in a narrow left column and the right side is empty, so the page looks stuck in a phone layout.

## 1. Show the budget on wide screens when no screen is selected
- On a wide window (at least 1024 CSS px, the same breakpoint the two-column layout uses, or the nearest existing one) with a register open and no screen selected (empty hash), the right pane shows the Budget screen. Do not change the address bar's hash; render the budget into the pane.
- On narrow windows keep the current behaviour (accounts only, the screen is chosen by the user).
- Selecting an account or another screen still works exactly as now. Going back to the empty hash on a wide window shows the budget again.
- Find the code that decides which screen is drawn (app/js/ui/start.js, the `screens`/screen-key logic around the `#budget` checks) and the existing wide-layout rule in app/css/app.css (the two-column `.layout` rule and its media query).

## 2. Widen the accounts column on wide screens
- On the same wide breakpoint, make the accounts column wider (about 18 to 22 rem) so account names and the navigation buttons do not wrap into many rows. Keep the right pane flexible.
- Keep the layout's overall maximum width. The narrow screen layout must not change.

## Acceptance
- Closest tests: the start screen and layout tests (grep tests/ for "layout", "#budget", "screenKey", "two-column"). Add or update a test that the wide default shows the budget with an empty hash, and that a narrow window does not.
- Headless Chromium at 390 and 1280 and 1920 CSS px: 390 unchanged; 1280 and 1920 show two columns with the budget in the right pane and a wider accounts column.
- No change to stored data or the schema.
