# Handoff: five fixes from review (leaving, new entry, transfers)

**Date:** 2026-12-29
**Status:** Fixed test-first; all test files pass. Not checked in a real browser. Not committed. Touches money and data safety: review due.

## Fixes
1. **A known file now holding another register** (`leaving.js`, `ui/leave.js`): marked (Quick Save yellow) at the first look and on the re-read at confirm, also if then cancelled. The second question uses `another.now`, a status taken after the mark, not the earlier plan. `confirm` now enters `busy()` only for the swap, or that status read "writing".
2. **Transfer into a closed account** (`ui/newentry.js` `ifOpen`, `ui/entryform.js`, `ui/failed.js`): the write checks `accountId`, `fromAccountId` and `toAccountId`. A closed or removed other account is taken off a new transfer with a note by the payee box, and nothing is added until a payee or account is chosen (otherwise it would be recorded as spending). The charge text is kept and the note says it applies only to a transfer. **Put it back** is refused while either account is closed. A write refused for either account now names it.
3. **Lost account over a reload:** kept in the form as `lostAccount` / `lostOther` (in the draft and the "Not added" list), replacing the window's `lost` flag. The default account applies to an empty form, or to one that never had an account.
4. **Picked payee named like an account** (`accountNamed`): the pick is honoured before the name match.
5. **Unreadable data** (`leaving.js`): the old target is let go before every swap; if that fails, nothing is replaced.

## Changed behaviour
- One test changed: "a swap of unreadable data that fails changes nothing for Start new" now expects the data unchanged but the known files cleared (follows from fix 5).
- Manual `register.md` updated (New entry, Open another, Transfers).

## Tests (one file at a time, all pass)
`close-scroll` 7, `leave-register-screens` 27, `leave-register` 42, `new-entry` 20, `slice-1` 88, `slice-2-screens` 18, `slice-2` 18, `slice-3a2` 19, `slice-3b1-screens` 20, `slice-3b1` 96, `transfer-category` 8, `transfer-search` 20.
New tests were seen failing first. The last one (set aside and put back) was written after the fix and caught that **Put it back** wiped the notice.

## Open
- A picked payee is still not remembered over a reload or **Put it back** (as before): a restored "Transfer: …" is read as typed. A restored payee that is exactly an account name is added as a payee, unless it is left or the account changed first, which makes it a transfer.
- `lostAccount` / `lostOther` hold the sentence, not the account ID: after a reopen, the window still says it is closed until an account or payee is chosen. Nothing is lost or wrongly written.
- If the other account closes while the user is typing in a charge box, the box goes and the focus with it.
- Not checked: real browser, phone, screen reader.

## Next step
Review.
