# Handoff: Start new, Open another, Remove data

**Date:** 2026-12-29
**Status:** Built and checked in headless Chromium at 390 and 1200 px. Data destruction: review due. Not committed; not tried with real pickers. Moves this part of [3B-3](../superpowers/plans/2026-12-29-slice-3b-open-merge-save.md) ahead of 3B-2.

## Changes
- New: `app/js/leaving.js` (the three actions), `app/js/ui/leave.js` (the two questions, its own file box), `tests/leave-register.test.js`, `tests/leave-register-screens.test.js`.
- `saving.js`: `leaving()`, options `forget`/`left`, `offerAnother` on Open's `different-file`, the outline's clock tagged with its register.
- `drafts.js`: `clearKept`, `claimKept`; `retire()` on drafts, the failed list, the last account and `filters.js`, used before anything is cleared.
- `ui/start.js`: another register rebuilds the screens; a `left` message from another tab; the three on the unreadable screen. `ui/gateway.js`: a write is refused if the stored register is not the one on show. `ui/menu.js`, `ui/savebar.js`, `savewording.js`, `css/app.css`, `docs/manual/register.md`.
- `app/kit/` unchanged.

## How it works
- `saving.leaving()` returns a plan bound to the stored text (`mark`). `startNew`, `chooseAnother`/`anotherFrom` then `confirm`, and `remove` all take the save lock and refuse (`stale`) if the text is no longer `mark`.
- Unreadable data and Open another: the known files are cleared before `replace` (the file may have the same fileId). If `replace` then fails, the data is untouched but no target is remembered.
- Swap: `previewReplace` + `replace`, data and undo copy in one transaction. Then, in separate steps: browser keys, device values cleared, baseline, target. A failure there leaves the new register with **no** target, and says so.
- Remove: `deleteDatabase({backup: mark})`, then this folder's `localStorage`/`sessionStorage` keys, under the lock. Other tabs clear their own on `left`; a tab that missed it drops them at next start (register marker) and cannot write into another register.

## Kit gaps (not patched)
1. **Not one transaction:** `replace` cannot write the target and baseline, or clear device values, with the data.
2. **Start new and Open another leave old data in the browser:** the undo copy holds the whole replaced register, and old `lastSaved` texts (also `preUpgrade`, `beforeRepair`) cannot be deleted. Nothing reads them for the new register; only Remove clears them. The tests pin which keys remain.
3. `replace` returns `changed` forever for stored data that is not text; the app then offers only Remove.

Proposed: a `replace` option that clears and writes in one transaction, including given device values and baseline. It must be decided before 3B-2, because Undo would otherwise offer to bring back the old register with no target.

## Judgment calls
1. A file of the **same** register is refused by Open another (that is Replace, 3B-3). Allowed when the stored data cannot be read.
2. Save first saves and stops; the action is chosen again.
3. From Open's refusal, the file already picked is used (the button reads **Continue**).
4. A saved copy may take the register's place, with no target (yellow with pickers).
5. Every leave also discards filters and the last-used account.
6. Start new has one confirmation; Open another has two (before the picker, and naming the file).
7. After a swap, bank re-imports are added when the screens start, as on any load; the second question lists them.
8. A copy is offered, not forced: the kit's `backup` argument gets the stored text even if the user downloads nothing.

## Tests
- Order: `leave-register` (logic) was written and seen failing before the code. `leave-register-screens` was written with the screens and passed at once, so each guard was then removed one at a time in a scratch copy (13: stored-register check in the gateway, `claimKept`, rebuild for another register, session clear on `left`, `retire`, drafts, failed list, the `left` message, stale check, same-register refusal, re-read at confirm, clock tag, device values). Each removal now fails a test; tests were added for the four that at first did not.
- Found that way and in review of my own work, fixed: old drafts could be written back between the clearing and the rebuild; two checks for another register called each other.
- Last run, one file at a time, all pass: `leave-register` 38, `leave-register-screens` 26, `close-scroll` 7, `new-entry` 15, `transfer-category` 8, `transfer-search` 19, `slice-1` 88, `slice-2` 18, `slice-2-screens` 18, `slice-3a2` 19, `slice-3b1` 96, `slice-3b1-screens` 20.
- **A snapshot:** another task was editing `forms.js`, `suggest.js`, `ui/combo.js`, `ui/entryform.js` and `tests/transfer-search.test.js` meanwhile. Those are not part of this work.

## Browser
Headless Chromium, invented data, port 8823: menu, questions, cancel, Save first, bad file, refusal offer, swap, Quick Save after it, Start new, Remove, reload, unreadable data, the no-picker path with a real file chooser, and two real tabs. Pickers returned private-storage files. No console or CSP errors.

## Not checked
Real file pickers and permission prompts, a synced folder, Firefox, Safari, a phone, dark mode, 320 px, a screen reader, large registers.

## Next step
Review (data safety), then the owner's decision on the kit change.
