# Card signs the wrong way round (2026-12-31, uncommitted, not reviewed)

Owner request: a flip button for card accounts imported with purchases as money in, and an import that notices it.

**Turning an account round**
- `app/js/reversal.js`: `reversible` (what there is, by import) and `reverseAccount` (one write). `app/js/ui/reverse.js` is the window, opened from the register of a card or loan.
- Turns amounts, splits, and the CSV facts (`txId` made by the app, `txIdCents`), so the same file read with Invert is already imported. OFX facts stay. Reconciled marks are set again.
- Each entry gets a note `{id, made: false, at, flip: {accountId, fact, money}}` in `imports`. Older notes are not rewritten, as `imports` is a union in a merge; `turnedSince` in `schema.js` reads them through the later signs (`rememberedFacts`, balance pins, Undo).
- An imported entry whose amount was corrected by hand has only its facts turned.
- Refused while a transfer holds a row of a chosen import, or of one that cannot be told. Paycheck entries, other transfers, deleted entries and checkpoints are not touched.
- A pinned balance (`balanceDate`) is kept and the opening worked out again; an amount typed in the window is pinned to today. Owed is stored negative.
- Undo: `unsaved.js` joins the entries, the account's opening and the rules in one family, and keeps later edits such as categories. What a turned entry was made into since (half of a transfer) is in the same family, so one Undo gives back exactly the saved data; Unmark takes back a transfer alone. Undoing an older deletion of an entry on the account is refused (`turned-since`).
- `doubles` in the result: entries left alone that have the same amount within 5 days of a turned one (a payment already there as a transfer, a purchase typed the right way). The window lists them; it removes nothing.
- An import not saved yet goes with the Undo, as it is one family; the window says so.

**Import**
- `app/js/carddirection.js`: `cardLook` (payments and purchases; silent if they disagree) and `csvDirection`. Order: rows already held, the file's look, the account's `csvReversed`, the remembered columns.
- `csvReversed` is a new optional account field; the schema stays 4. **Differs from the request:** the direction is kept on the account, not in the import profile, because one bank's checking and card files can share a header and so a profile.
- A reversed file for a card not turned round yet blocks Import, as it would double the account; so does a card whose older entries look reversed but have no row IDs. A tick overrides this.

**Tests:** new `tests/reverse-card.test.js` (24) and `reverse-card-screens.test.js` (12). On the final code 68 related test files were run one by one: 1,409 pass, 0 fail. The full sweep was not run; left out: budget-line-button, calc, calculators-screens, category-names, close-scroll, matching.

**Browser:** headless Chromium at 320 px: register, blocked import, window, copy tick, turned, import again. No sideways overflow or page errors. 800 entries among 6,800: preview about 0.4 s, Undo about 1 s on a desktop.

**Open**
- Not reviewed. It touches money and data safety, so AGENTS.md calls for a look before it is published. Real phones untried.
- An entry edited on another device's old copy after the turn wins the merge with its old sign.
- A repeating item edited after the turn keeps its own Undo line.
- Loans can be turned round, but their files are not judged.
