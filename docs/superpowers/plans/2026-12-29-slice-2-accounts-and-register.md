# Task Spec — Slice 2: Accounts and Register

**Status:** Started on the owner's word, 2026-12-29. Sonnet implements, one fresh subagent per task; Opus reviews before the slice closes.

**Read first:** `AGENTS.md`; the design spec sections 3 and 4; `docs/handoff/slice-1b-2026-12-29.md` (call table); `../gonkulator-kit/docs/manifest-contract.md`.

## Owner preferences (2026-12-29)
- Filters and searches stay until cleared: through adding, editing, deleting, switching pages and reload. One Clear button resets them.
- No "saved" card or message. The Save state shows only as the button colour and the unsaved chip (Slice 3). Nothing pops up to say a change was kept.

## Task 2A — Logic (no DOM): `app/js/register.js` and siblings, `tests/slice-2.test.js`
- Commands that build the next data from the current: add, edit, close and reopen account; add, edit, delete entry and transfer; add category and subcategory. All writes go through the kit store's `change`, `putRecord` and `deleteRecord`; marks through `setMark`.
- Register view for one account: rows in date then row order, running balance, balance. Work out all balances in one pass.
- Payee suggestions (matching any part, recent first), autofill from the latest entry, and the most frequent other split. What the user typed is never replaced.
- Category search, any part of name or parent.
- Amount input: outflow and inflow with `+`/`-` through `money.js`; split remainder and "assign remainder".
- Entry to transfer and back through the schema conversion, returning the `dropped` list to confirm.
- Warnings for the screen: `beforeOpening`, `closedWithBalance`, `doubleCounted`, `duplicateBankIds`, `missingReferences`.
- A write is refused, with the reason, if it would leave a missing account or category.
- Editing or deleting a reconciled entry reports that it needs confirmation.
- Filter state: held, saved per device, cleared only on request.

## Task 2B — Screens: `app/index.html`, `app/css/`, `app/js/main.js`, `app/js/ui/`
- First run: new register. Accounts list with balances, add and edit, close (warns on a balance), "Show closed". Loan and credit ask "amount owed".
- Register: always-visible quick-add (date with +/- steps, payee or transfer, category with "New…", memo, outflow or inflow, Enter commits and returns to date), inline splits with "Remaining" and "Assign remainder", edit and delete in place.
- "Save a copy to this device" (the whole data file as a download) in a small File menu, so entries are not only in the browser before Slice 3.
- Warnings from 2A shown where they apply.
- Data through the kit store (IndexedDB); pass `folder` explicitly. Unreadable data: read-only screen with a raw download.
- 320 px up, large touch targets, `inputmode="decimal"`, light and dark, a strict content security policy, text only through `textContent` or `value`, relative paths, no packages, no build.
- Add `docs/manual/register.md` for what a user can do.
- Check in a headless browser at 320, 390 and 1200 px with invented data.

## Out of scope
Open and merge from a file, Drive, service worker, undo list, budget, reconciliation screen, recurring, import, history, calculators.
