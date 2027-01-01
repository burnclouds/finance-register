# Bitcoin typed in satoshis or BTC

**Status:** built; not committed, not reviewed, not published. `sw.js` restamped. No format change. Invented data only.

**Bug:** a payment app's "₿233,179" is satoshis; the box took it as 233,179 BTC.

## Built
- `btc.js`: `readQuantity` (satoshis by default, 21,000,000 BTC cap on typed input only), `formatSats` now shows both units, `formatBtc` is the old form.
- `ui/quantity.js`: Unit choice and live line, in Add and Edit account, the import's Bitcoin held, Record/Edit Bitcoin, reconcile. Ordinary entry and transfer forms refuse Bitcoin accounts, so have no quantity box.
- A unit choice converts only a figure the app filled and nothing has been typed over (the figure saved stays the same).
- A reconcile or import figure kept in the tab by the old build (no unit) is read as BTC.
- Account list and register rows keep at least 8rem for the name (`app.css`), so a long quantity wraps instead.
- Print columns: Bitcoin, Bitcoin balance. CSV unchanged: plain BTC decimals under BTC, BTC balance.
- Imported row memos keep the BTC-only wording: rows without a bank ID are identified partly by memo.
- A stored quantity over the cap still opens, and saves again if not changed.

## Tests
- New `tests/bitcoin-units.test.js` (written first), covering the Edit correction with and without trades, one on an account made by an import (file again adds nothing), and Asset Amount in BTC decimals.
- `slice-14`, `slice-14-screens`: both-unit wording; choose BTC where BTC is typed.
- Every test file run one by one: all pass. Headless Chromium at 320 px: list, register, record, edit, add, reconcile, import; no sideways scroll; names stay readable beside the long figure.

## Not checked
Real devices, Firefox, Safari, screen readers, 1200 px.

## Next
Review. The owner corrects the account through Edit account after publishing.
