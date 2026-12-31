# Stop the page scrolling behind a pop-up

Problem (owner, 2026-12-31): with a pop-up open, the page behind it still scrolls, with the wheel, a trackpad, or a finger on a phone.

Cause: five places open a dialog with `box.showModal()`: app/js/ui/dom.js (the shared `dialog()` helper), app/js/ui/newentry.js, app/js/ui/calculators.js, app/js/ui/bankcategories.js and app/js/ui/entrywindow.js. `showModal()` makes the rest of the page inert but does not stop it scrolling. The gonkulator kit (app/kit) opens no popups of its own, so the fix is in the app.

## Change
1. In app/js/ui/dom.js, add and export `openDialog(box)`:
   - call `box.showModal()`;
   - add the class `dialog-open` to `box.ownerDocument.documentElement`;
   - on the dialog's `close` event, remove the class only if no other `dialog[open]` is left in the document.
   It must work when another dialog is still open (two pop-ups stacked).
2. Replace each `box.showModal()` at the five sites with `openDialog(box)` and import it. Keep focus handling and the `scrollTop` line in dom.js unchanged.
3. In app/css/app.css, add:
   `html.dialog-open, html.dialog-open body { overflow: hidden; overscroll-behavior: contain; }`
   and `dialog { overscroll-behavior: contain; }` so scrolling inside a long pop-up does not chain to the page.
   Keep the existing `dialog` rules; do not change the `max-height` or the `dialog-body` scroll.
4. Do not add a library. Do not move or restyle the pop-ups.

## Tests
- tests/dom-dialog.test.js (new): with a fake dialog object `{ ownerDocument, showModal(){}, addEventListener(name, fn) }` and a fake document with a `documentElement.classList` and `querySelector`, check: `openDialog` calls showModal, adds `dialog-open`, and removes it on close; with two dialogs, closing one keeps the class while the other is open; closing the last removes it.
- A CSS check in an existing stylesheet test: app.css contains `html.dialog-open` with `overflow: hidden`.
- Run only the closest test files (the new one, plus the screen tests for entry, calculators and bank categories, found by grep in tests/). Do not run the full suite. Run `node tools/sw-version.mjs` after your last change to app/.
- Do not commit. Do not push. Do not touch private/.

## Acceptance (manual, owner's phone and desktop)
- With an entry pop-up open, the wheel, trackpad and touch on the page behind do not move it.
- Scrolling inside a long pop-up still works.
- Closing the pop-up restores the page scroll position.
