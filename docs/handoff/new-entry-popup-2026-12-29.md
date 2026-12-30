# Handoff: new entry in a pop-up window; transfers locked to "Transfer"

**Date:** 2026-12-29
**Status:** Both built test-first and checked in headless Chromium. Not reviewed (writes and money: review due), nothing committed.

## 1. New-entry window (owner request)
- The inline row is gone. `app/js/ui/newentry.js`: a fixed **+ New entry** button and one dialog, made once per screens, holding one `entryForm`. Close/Escape hide it; the form, date and a running write outlive it.
- `entryform.js` has the Account field for new entries (refusals shown beside it). `drafts.js`: one draft per tab (`NEW_ENTRY`), last-used account in `localStorage`. `gateway.js`: the window stays usable during its own write. `register.js` UI: `noteAdded`. `failed.js`: "Put it back" opens the window.
- The add is refused at write time if the account is closed or gone (`addEntry` itself does not check).
- The window's "Not added" line is worked out from the list, so it lasts as long as an entry is listed.
- Per-account drafts of the old row are moved to the "Not added" list at start.

## 2. Transfer category (owner addition)
- `view.js`: `TRANSFER_CATEGORY`, `isReservedCategoryName` (NFKC, invisible characters removed, trimmed, any case). Row `category` is "Transfer"; nothing stored, `schema.js` unchanged.
- `register.js`: `addCategory` refuses the name (`reserved-name`); a charge cannot take such a category (`bad-category`) unless already stored. There is no rename command: **a future one must call the same check**, as must Slice 5 import.
- Screens: read-only payee/category in the window, edit form and convert window; rows show the other account as payee.

## Tests (one file at a time)
`new-entry` 15/15, `transfer-category` 8/8 (new; seen failing first, but for the legacy-load one). `slice-3a2` 19/19 (now drives the window), `slice-2` 18/18, `slice-2-screens` 18/18, `slice-3b1` 96/96, `slice-3b1-screens` 20/20, `close-scroll` 7/7, `slice-1` 88/88.

## Browser
Headless Chromium, 390 and 1200 px, 2,000 invented entries: open/close, focus return, Escape with a list open, scroll unchanged, typing through a write, close mid-write, charge and split lists low in the window, nested New category, no console or CSP errors. It found one bug the DOM stub cannot (`NodeList.map`), now fixed. Screenshots and driver in the session scratchpad (`popup/`).

## Not checked
Firefox, Safari, a real phone or on-screen keyboard (does it cover the window's lower boxes?), screen reader, dark mode, 320 px.

## Open for the owner
- A half-typed entry keeps its account when the window is reopened elsewhere (the default applies to an empty one).
- One half-typed entry per tab now, not one per account.
- Rows of a transfer read the other account's name with Out or In (was "Transfer to …").
- The button can lie over a row's buttons until you scroll, and is hidden with no open account.
- Searching "transfer" finds every transfer; the Category filter does not offer Transfer.
- A file that already has a "Transfer" category can still use it on ordinary entries (not on charges). Slice 4 must decide how to budget it.

## Next step
Review, then full sweep before commit.
