# Slice 13: opening or current balance, and payment-app accounts

Owner, 2026-12-30: "This field should be a selector, opening or current balance. Also we need to be able to support
applications like Amazon, PayPal, a payment app, that have their own type of balance."

## Opening or current balance
- Wherever an account's balance is typed (Add account, Edit account, new account on the import screen): a choice,
  **Opening balance** (before the first transaction on the date) or **Current balance** (now, with that day's
  transactions in it).
- Current balance: the stored opening balance is what makes the account come to that figure on that date, worked out
  from the entries up to it. Show the worked-out starting figure before saving. Entries dated later are not in it.
- Current balance typed before the history is imported: when an import adds rows dated on or before an account's
  balance date (including rows before its opening date), ask whether the typed balance already includes them
  (default yes for a current balance when that can be told, otherwise no default). If it does, move the starting figure
  and date back in the same write so the balance stays put, showing old and new; Undo takes both back. Without a stored
  marker this question is put for any such import.

## Payment-app and store balances
- A new account type **Payment app or store balance** (`wallet`): PayPal, a payment app, Venmo, Amazon gift card balance and
  the like. It counts like cash or savings: money you hold, may go to zero, has transfers to and from banks.
- A new type value is a data format change: raise `schemaVersion` to 3 with an upgrade that changes nothing else, per
  the kit's rule, so an older copy refuses the file rather than failing on it.
- The payment-export import suggests this type. Payments funded by a linked card stay unticked as now.
- Accounts of this type can be typed by hand; CSV import with column choices works for any export. A reader that needs
  no choices for PayPal or Amazon waits for the owner's own export; do not guess a layout.

## Tests
Made-up data only: both choices; backdated import keeping the balance; a card or loan (amount owed) with each choice;
upgrade 2 to 3 and 1 to 3; the committed build refusing version 3; 320 px.
