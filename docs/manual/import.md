# Importing a bank file

**Import bank file** brings the transactions from a bank's export into an account. It is in the **File** menu, and as a button on an open account. With no account yet, **Import a bank file** is also on the first screen (it starts a new register, and cancelling leaves that register empty) and stays in the **Accounts** list after you add accounts. The file picker takes CSV, OFX, QFX and QBO files. A file over 20 MB is refused.

Nothing is written until you press **Import**.

## From Add account
**Add account** offers **Import from a bank file instead** at the top of its window. It opens the import with **New account** chosen. What you had typed goes with it: institution, name, type, and the balance with its date. Boxes you left alone are filled from the file. A credit limit, rate, term, statement or due day and target have no box there; the screen names them under **Not carried over**, and you can add them with **Edit account** afterwards. A bank file cannot make a Bitcoin, retirement or investment account: what you typed for one is named the same way, and you add it by hand with **Add account**. If an import is already under way and you have typed something, the window stays open and says so.

## File, institution, account
There is no need to make an institution or an account first. Work down the screen:

1. **Bank file.** It fills in what it can.
2. **Institution**, the bank or company the file is from. Type it, or pick one used before. An OFX, QFX or QBO file often names it; a CSV layout remembered for one institution fills in that one. What you type for this file is not replaced.
3. **Account.** An open account is chosen for you only when the file's rows are already in it (or you came from its button). Where an account is merely named for this institution (and type), the screen names it and you choose it or **New account**: a name does not show whose file it is. With nothing like it, **New account** is chosen.

## New account
The fields appear on the same screen. **Import**, **Cancel import**, the note on Undo and the reason **Import** is not yet available are above the list of rows; **Go to it** beside the reason takes you to what it is about. **Show more** is at the end of the list. The account is written only when you press **Import**, together with its rows. **Cancel import** leaves no account, and no account is made if no row is being added.

- **Type:** from an OFX, QFX or QBO file. A CSV does not say, so you choose; a payment app's export suggests **Payment app or store balance**. A bank file cannot go into a Bitcoin, retirement or investment account, so those types are not offered.
- **Name:** the institution and type, such as *Example Bank - Savings*, with a 2 added if taken. It follows those two until you edit it. It is never left blank: a cleared box shows the default greyed, fills with it when you leave it, and saves as it.
- **Balance typed is:** an [opening or current balance](register.md#opening-or-current-balance). For a current balance, type the figure and its **Balance date**; the screen shows the starting balance worked out from the rows being added. Where the file's balance is settled, its figure and date are filled in. The rest of this list is about an opening balance.
- **Opening balance** (**Amount owed** for a credit card or loan), before the first imported row. It is filled in only when the file's figures settle it: an OFX balance dated no later than the end of its listed transactions, or a CSV running balance that adds up row by row. The bank's figure and its date are shown. Check it.
- Otherwise the screen says why, and you enter it from your statement. Type 0 if there was none; a blank box is not taken as zero. This is so when the file gives no balance, the balance does not add up, rows are held back, the listed transactions stop before the balance date, or a card's balance is positive (banks differ on what that means).
- **Opening date:** the first imported row's date, unless you change it.

If unticked, pending or held rows, or a figure you typed, make the account disagree with the bank's balance on its date, the screen shows both and the difference. A balance you typed is never replaced.

The file and your choices are kept on the import screen until you press **Import** or **Cancel import**. If this browser cannot keep the preview across a reload, the screen says so. Finish the import before you leave the page.

After the import, **Import another file** keeps the institution, unless the next file names another.

## The balance after each row
Each row in the preview says **Balance after:** the account's balance once that transaction is in, with your current choices. A card or loan reads **Owed**. A row that moves Bitcoin says **Bitcoin after:** as well, or alone.

- It counts the account's entries already there, the rows to be added (those below **Show more** too) and any amount the import is to change. A matched or already imported row shows the balance after the entry it is.
- **Not in the balance:** an unticked or skipped row. **Not counted until you choose:** an undecided one. Held rows have no balance.
- Rows of one day are taken in the file's order, after entries of that day already in the register; the register then shows them in that order.
- Nothing is shown until the starting figure is known: the opening or current balance of a new account, or your answer about [rows before the balance you typed](#rows-from-before-the-balance-you-typed).

## Rows from before the balance you typed
When rows to be added to an account you already have are dated on or before its balance date, the screen asks above **Import** whether the balance already includes them. **Import** waits for an answer. An existing Bitcoin account that takes the other side of a transfer is asked about too. See [Importing history later](register.md#opening-or-current-balance). Only rows being added count: an amount you let the import change on a matched entry is not part of the question.

## A payment app's export
It is recognised by its column headings and needs no column choices. The type **Payment app or store balance** is suggested; you can change it. The file gives no balance, so enter the opening or current balance. For other payment apps and stores, including PayPal and Amazon, type entries by hand or choose the CSV columns yourself.

- The amount is **Net Amount**. The date is taken as written, whatever the time zone.
- The payee is the sender or receiver, else the notes, else the transaction type.
- Held back, with the reason: a status other than COMPLETE, a zero amount, a currency other than USD (Bitcoin rows are [recorded by quantity](#a-payment-apps-export) instead).
- A row whose **Account** column names a card or bank, not the app's balance ("Cash", "Your Cash" or a name with "Balance"), is left unticked: that account's own file should have it. Tick it to import it anyway. Deposits and cash-outs are always ticked, as they move money in or out of the balance.
- **Bitcoin** is recorded by quantity on a [Bitcoin account](register.md#bitcoin-accounts), *<Institution> - Bitcoin*, made with the import and offered ticked. A later file uses the same account.
  - A **buy** or **sell** paid from the balance is a transfer with it: the *Asset Amount* is the quantity, the *Asset Price* the trade's price.
  - A **withdrawal**, **deposit** or any row in the currency BTC moves quantity only, no dollars.
  - A buy paid by card or bank is left out unless you tick it; ticked, its quantity and dollar cost go on the Bitcoin account.
  - A **fee** is written in the row's memo. It is not recorded as a separate charge: the row's *Net Amount* is what moves. A network fee taken in Bitcoin that the file's quantity does not include is not counted; check the quantity held against the app.
  - A Bitcoin row whose quantity, or direction, cannot be read is held back and listed with the reason.
  - A movement you already typed by hand (same quantity, within 3 days) is asked about.
  - Enter the Bitcoin already held (0 if none), before the first of these rows or as of a date, and what it cost in dollars if you know. It is typed in [satoshis unless you choose BTC](register.md#bitcoin-accounts). The file's own *Asset Amount* is read as BTC.
  - Untick the offer to import buys and sells as ordinary rows. Rows that move only Bitcoin are then left out, and the result says how many.
  - None of this is spending or income.

## CSV columns
A CSV file needs its columns matched to the register. The screen shows **Columns (as remembered)** when this institution and layout were used before, and **Columns (check these)** when they were not. The columns are **Date**, **Payee**, **Memo**, either **Amount (one column)** or both **Money out column** and **Money in column**, and optionally **Bank ID**, **Status** and **Category**.

**Balance after each row** is a running balance column, used only to work out a new account's opening balance. It is chosen from the heading and not remembered.

**Category** is the bank's own category for the row. It is kept on the entry. Check any remembered choice before importing; a row with none is offered a [suggested category](register.md#suggested-categories) learned from it, to press if you want it. If the file has a column called "Category" or "Transaction Category" it is picked for you, even if you chose **None** last time.

**Bank ID** is for a transaction ID that is unique to each row, not a cheque number. If the same value appears on rows with different dates or amounts, the column is not used or remembered, and the screen says so. A column of numbers that only repeat in a later file cannot be detected, so choose it with care.

## Rows without a bank ID
Some banks give no transaction ID. For each such posted row (no **Bank ID** column, or an empty cell) the app makes an ID from the date, amount, payee, memo, and which one it is among identical rows in the file. The same row in a later file, or on another device, gets the same ID, so it reads **Already imported**, even after you edit the entry's date, payee or amount. Two identical rows stay two, and a later file with one more of them adds only that one.

Such an ID says less than a bank's:

- If the bank changes a description, or a later file has the bank's own ID (OFX, or a CSV **Bank ID** column), the row is offered against the entry as **Possible duplicate** or **May be this entry**. Choose **Match** and it is not asked again. A bank's ID takes the place of the app's.
- Two separate purchases that are identical in date, amount, payee and memo, listed in two different files that each show only one of them, read as one. Check a row marked **Already imported** if you downloaded part of a day.
- Choosing a different **Payee** or **Memo** column for the same bank changes the IDs, so old rows are offered again.

With a money out and a money in column, a zero in the column a row does not use is ignored. Money out may be written with or without a minus sign. When most values in the money out column are positive, a negative one is held back, because it may be money coming back. Otherwise every value is read as money out, so a reversal can be read that way too: check the preview.

Some banks write every amount without a sign, and say **Debit** or **Credit** (or **DR**, **CR**) in another column. With **Amount (one column)**, the file is refused if the amounts would contradict that column. If every row is a debit, tick **Invert**. A file with both kinds cannot be read this way; export it with separate money out and money in columns.

If the dates could be read two ways, choose the **Date format**. If money in and money out are the wrong way round, tick **Invert**. The choices are remembered for the next file from the same institution and layout. For a credit card or loan, **Invert** is remembered with the account instead, because the same bank's checking file can have the same columns.

### Credit card files with the signs the wrong way round
Some banks write card purchases as positive and payments to the card as negative. In this app a purchase is money out and a payment to the card is money in. For a CSV with one amount column going into a **credit card** account, the app looks at the purchases and at the rows the bank calls card payments, and turns **Invert** on by itself if they are the wrong way round. A box above the rows says so, with a button to turn it off. For a new account this happens once you choose **Credit card** as its type.

- If your choice looks wrong either way, the box says so. Check the rows before you import.
- If the rows do not show which way the file is (few rows, or mixed signs), the way this account was read before is used.
- If rows of the file are already in the account the wrong way round, or the account's older entries look that way, **Import** waits: importing now would put them there twice. Press **Turn round what is in** (the account), then go on. If the account is right after all, tick the box under the message.
- Checking, savings and other accounts are not judged, and neither are OFX, QFX and QBO files.

OFX, QFX and QBO files need no column choices. If a file holds several statements, the screen asks **This file holds several statements. Which one?**

## Bank categories

When the bank supplies labels, check **Bank categories** above the rows. Tap a label to see its picker and **Show me**. Each choice covers the label across accounts and both signs. **Choose by account** makes an exception. Remembered choices start selected. Otherwise check the suggestion from register payees or a name match. Each payee counts once and at least two thirds must agree for a payee suggestion. Check the source before confirming the import. A missing or archived category needs another choice. **Show me** gives the signed amount, original label and proposed result for each row. See [Bank categories](budget-setup.md#bank-labels) for the choices and how to forget one.

Only rows being added can receive a category. A match keeps the existing splits. A choice on an individual row, including clearing its category, wins. Where a payee's earlier split would be replaced, check it in **Show me**. Check refunds and reversals too. Money in against spending reduces spending. Money out against income reduces income. Change a row that is ordinary income or spending before accepting. **Decide per payee** clears an inherited category for that label. Payments and transfers wait for transfer review in the guide.

**Import** writes the rows and any new categories together. Cancelling drops those new categories. Undo the import before removing a new category it used. Device choices are saved separately after import succeeds. If saving them fails, use **Retry saving choices** on the receipt. You only need to import once.

## Rows and their choices
If you moved an imported entry to another account, the bank ID it keeps from the first account does not stop the second account's file from offering it. Choose **Match** there, so it is not counted twice.

Each row shows its date, payee and amount, and a label:

- **Already imported**: the same bank ID and amount are already on an entry in this account, whatever file format they came from, or this row without a bank ID was imported or matched before. It is skipped; there is nothing to choose.
- **Same bank ID, different date**: an entry has this bank ID and amount, but its date and the day the bank posted it are both more than 3 days from the row's. Some banks use an ID again for a later payment. Choose **Skip** (the same transaction) or **Add as new** (another one); neither is chosen for you. **Match all suggested** and **Add all as new** leave these alone. Entries with one ID more than 3 days apart are taken to be two payments, and are not reported. If you had already typed the later payment, the row is offered against that entry instead, with **Skip** as well. IDs the app made itself are not judged this way.
- **New**: not in the register. **Import this row** is ticked, so it is added unless you untick it. If the bank uses the same ID more than once in the file, there is no default; choose one.
- **Possible duplicate**: looks like an entry already there. Choose **Match** or **Add as new**. Neither is chosen for you.
- **May be this entry**: same account, same amount within 3 days, but a different payee, which is common when you typed the payee by hand. Payee names that differ only in reference or store numbers count as the same payee here and in the two labels around this one. Choose **Match** or **Add as new**.
- **The other side you added.** A transfer side added with **Other half is not here** has no bank row yet. A row of its amount within five days is offered as **May be this entry**; **Match** it, so the money is not counted twice. **Add all as new** leaves it.
- **May be this repeating entry**: an entry accepted from **Recurring** (or one you said was a repeating item), with no bank ID yet, in this account, with the same payee and money going the same way, within 10 days, but with another amount or more than 3 days off. A transfer is offered only for the same amount. Neither **Match** nor **Add as new** is chosen for you, and the two buttons for all rows leave these alone. Where the amounts differ, choose **Match and change the amount from … to …** (the bank's amount, which is what really moved), **Match and keep …**, or **Add as new**. A reconciled entry, or one with several splits, can only keep its amount. With one split, the split changes with the amount.
- **Same bank ID, different amount**: choose **Skip** or **Add as new**.
- **Already on an entry in another account**: choose **Skip** or **Add as new**.

For either kind of possible match, the account and local date appear when an import created the entry on that account. **Suggested: match** means the date, amount and payee agree. You still choose.

**Match** puts the row's ID and posted date on the existing entry. It is marked **✓ cleared** if it was not already reconciled. **Add as new** adds the row as an entry. Added rows can have a category; press the category button on the row. A category box whose text matches none of your categories blocks **Import**. The row shows a red flag quoting the text, with a list to choose from, **Create** and **Clear the box**; **Show me** by the Import button lists only those rows.

A row can also carry flags, such as **Pending at the bank**, a date more than 3 days from the matching entry's, or a date before the account's opening date. Read them before you choose.

**Pending** rows are unticked by default. A pending row is added with no bank ID and no posted date, and it is not reconciled. It cannot be matched. When the posted version comes in a later file, the import offers it against that entry.

A row with a missing or unreadable amount or date is held back, with the reason shown. So is an OFX, QFX or QBO row whose amount is in a currency other than the statement's. Held rows are not imported. The first 100 are listed; press **Show more held rows** for the rest.

**Match all suggested** and **Add all as new** apply to every undecided row, including rows you cannot see, except **May be this repeating entry** and **Same bank ID, different date**. **Show only undecided** limits the list. The list shows 100 rows at a time; press **Show more** for the rest. The counts line shows how many rows are to add, match, skip and still undecided.

## The same export on two devices
Importing one export on two devices before syncing makes one set of entries, also where one device read the CSV and the other the OFX, as long as both give a transaction the same date. Where the two formats date it 1 to 3 days apart, it becomes two entries. The sync review names them as one bank transaction; delete one. Rows more than 3 days apart are taken to be two payments.

Sync every device after updating the app, before importing on two of them. The same row imported once by the old version and once by the new one is also two entries, named in the same way.

## Paychecks and payers that are never a transfer
A paycheck's deposit is matched up to 10 days away, and the row says which paycheck. **Never a transfer** (on Match transfers, or when editing an entry) stops new transfer suggestions for that payer. A transfer you typed, or one a repeating item posted, is still offered to an imported row, so that the money is not counted twice.

## Import
**Import** writes all the choices at once. It is refused while a row is undecided, and it says how many rows still need a choice. If the register changed after the preview, nothing is written and the screen asks you to look at the rows again.

An import never reconciles. Its entries are marked **✓ cleared** at most. **✓✓ reconciled** is only set by **Reconcile**.

After the import, **Import another file** starts the next one.

## Undo
One **Undo** in the list of unsaved changes takes back the whole import, with any account made for it (refused while something entered since uses that account). A starting balance the import moved goes back too, and the question says so; if you have typed an opening balance since, that one stays. The account's own line cannot be undone while such an import is unsaved: undo the import first. The remembered column layout is listed on its own. Matched entries lose the ID, posted date and status the import gave them (an app-made ID that a bank's ID replaced comes back), and keep any other edits. An amount the import changed goes back, unless you have since changed it again, reconciled the entry or split it; a category chosen since is kept. Entries the import added are taken out, with any edits made to them since, so the same file imported again treats those rows as new. See [Undo](saving.md).

Undo needs a file that **Quick Save** writes to. A register that was never saved, or a browser where Quick Save only downloads, has no Undo for an import. The screen says so before and after **Import**.

## Two devices
If two devices that have not synced import the same transactions and one of them undoes its import before saving, the other device's import stays. Once an import has been saved or synced, it can no longer be undone from the list: delete the entries instead.

For a new payment-app account, look below the cash balance in **New account** for the Bitcoin checkbox, quantity, unit and opening cost. For an existing cash account, look below the account choice.
