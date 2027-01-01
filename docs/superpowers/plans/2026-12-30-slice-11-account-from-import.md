# Slice 11: add the account while importing

Owner, 2026-12-30 (phone, empty register): the import screen said "Add an account first". "I want to be able to add an
account from an import. Default account name should be [Institution] -[Account Type]. And I shouldn't have to create an
institution, then an account, then import, and the app should offer a clear pathway for all of this."

## Pathway
- One screen, in this order: **file**, institution, account. Choosing the file comes first and fills in what it can.
- Account list: existing accounts, plus **New account**, which is chosen already when there is no account or the file
  matches none. New account shows its fields in place; no separate window and no leaving the screen.
- Institution is typed (or picked from earlier ones) on the same screen; there is no separate step to create it. Fill it
  from the file (OFX `<FI><ORG>`) when it is there.
- Ways in: the first screen and the empty Accounts screen offer **Import a bank file** beside Add account.

## New account fields
- **Name:** `<Institution> - <Type>` (for example `Example Bank - Savings`), following the two until the user edits it.
  If taken, add ` 2`.
- **Type:** from the file where it says (OFX account type or card statement); otherwise the user picks. Never guessed
  from a CSV's contents.
- **Opening balance and date:** where the file gives a balance (OFX ledger balance with its date, or a CSV running
  balance column), work out the balance before the first imported row, show it with the bank's figure it came from, and
  let the user change it. Otherwise ask, and say what to type; blank is not taken as zero. Amount owed for a credit card
  or loan, as elsewhere. Opening date: the first imported row's date. Pending rows and unticked rows must not make the
  account's balance disagree without saying so.
- The account is written together with the import, never alone: cancelling leaves nothing, and Undo takes both back.

## Also
- The next file: after an import, offer **Import another file**, keeping the institution.
- Budget setup's import step uses the same screen, so it gets this too.

## Tests
Made-up data only: empty register with OFX, QFX and CSV; with and without a balance; credit card sign; name clash;
cancel; Undo; 320 px browser check.

## Payment-app export (must load without manual column choices)
Header: `Date, Transaction ID, Transaction Type, Currency, Amount, Fee, Net Amount, Asset Type, Asset Price,
Asset Amount, Status, Notes, Name of sender/receiver, Account`. Test with invented rows only.
- Date is `YYYY-MM-DD HH:MM:SS <zone>`: take the date as written.
- Payee: sender/receiver, else Notes, else Transaction Type; keep Notes as the memo where it is not the payee.
- Amount: `Net Amount` (what moves the balance); amounts look like `-$1,234.56`.
- Not money in this account, left out of the preview's additions and listed with the reason: a status other than
  `COMPLETE`; a zero amount; a currency other than USD; `Account` naming a card or bank rather than the app's balance
  (the other bank's file already has it; the user may still tick it).
- Types seen: Deposits (a transfer from a bank, pairable), a payment app Pay Payment and P2P (ordinary), Bitcoin Buy and
  Sell (money moved to or from Bitcoin, **not spending or income**).
- Bitcoin: offer on the preview, chosen by default, to record buys and sells as transfers with a second new account,
  `<Institution> - Bitcoin`, type savings, held at dollar cost (say that its market value is not tracked). Both
  accounts and the rows are written together and undone together. Unticking it imports them as ordinary rows.
