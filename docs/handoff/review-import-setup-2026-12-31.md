# Review: import, budget setup, layout and quality of life, 2026-12-31

Status: review only, read in `main` (c974b4a). No code changed. Not committed. Covers the import column step, the setup steps, and the layout notes from the phone screenshots. The budget screen (`app/js/ui/budget.js`) and the phone check are not covered; a browser check at phone width is still needed.

## Import (`app/js/ui/importing.js`)

1. **Changing one column throws away every row choice.** `startOver()` (around line 300) clears `state.choices`, `state.seen` and `state.include`. Changing the date format or any column in the Columns box calls it (`change()`, around line 452). A user who has already categorised or ticked rows loses that work when they fix one column. Proposed: keep choices and re-plan, dropping only the choices whose rows now mean something else. This is data entry, not stored data, but it is a real way to lose work.
2. **The plan comes after the Columns box, which is closed when remembered.** A remembered file opens with the columns folded away, so the user can't see at a glance that the mapping is right before the plan appears. Proposed: a one-line summary above the plan ("Date: col 1, dd/mm/yyyy · Amount: col 4 · Invert: off · Change"), always visible.
3. **Problems sit above the controls that fix them.** The date problem line appears inside the open Columns box, but the matching picker can be off screen on a phone after a file is chosen. Proposed: put the problem directly under the field it concerns.
4. **Invert is easy to miss.** It only appears after an amount column is chosen, and the sample rows say "check that money in and money out are the right way round" without a way to flip it from the list. Proposed: show the invert checkbox beside the sample rows, next to the sign note.
5. **One big form before any output.** Institution, account, file, new-account fields, columns and sample rows all stack before the plan. On a phone that is several screens of forms. Proposed: a short step indicator (file, account, columns, check, import), with each step shown in turn.
6. **Account picker after file choice.** "Add an account first" is the only option on a fresh install, so the picker looks disabled. Proposed: when there are no accounts, say so in the picker's own label and offer New account as the first choice.

## Budget setup (`app/js/ui/setup.js`)

7. **Five steps, one nav bar.** Step names are "Import, Transfers, Categories, Repeating, Budget" (`STEPS`, line 27). That is a good structure, but step 1 mixes the year choice and the file imports under one heading ("1. Choose the year and import its files").
   Proposed: split into "1. Year" and "2. Import files", with the nav keeping five steps.
8. **Messages are at the top, actions at the bottom.** `notice` and `problem` sit above `body`. On a phone, pressing a button at the bottom of a long step leaves the message off screen. `write()` already scrolls the notice into view, but `problem` from other paths doesn't. Proposed: show the message next to the button that caused it, or scroll both into view.
9. **Paging limit of 30 with "Show more".** `PAGE = 30` (line 26) is fine for a list, but the Categories step groups payees and the "Show more" control sits under each group. Proposed: one "Show more" per step, not per group, if the groups are long.
10. **No progress memory across the five steps beyond the step number.** The screen keeps the year and the step (`goTo`), but nothing says which steps are done. Proposed: a tick on each nav item when its step has nothing left to decide.

## Phone layout notes that still apply (from the screenshots)

- Focus ring and label spacing in the new-account form: fixed on `main` (59d2d7f).
- Header crowding under 380 px: fixed on `main` (59d2d7f); not yet seen with a register open.
- The "?" in the header is gone (help-menu branch, not committed). Its per-screen link (`help.html#t/<screen>`) went with it, so Help now opens the whole help, not the page for the screen. Tell the owner, since it is a loss of function.

## Quick wins (small, no design question)

- Keep row choices across a column change (item 1).
- Put the problem line under the field it concerns (item 3).
- Show the invert checkbox beside the samples (item 4).
- Split setup step 1 into year and import (item 7).

## Needs the owner's decision

- Item 5: a stepped import, or keep the single form with a summary bar (item 2)?
- Item 10: whether step ticks should be written to the saved file or kept on the device.
