# Importing a bank file

**Import bank file** brings the transactions from a bank's export into an account. It is in the **File** menu, and as a button on an open account. The file picker takes CSV, OFX, QFX and QBO files. A file over 20 MB is refused.

Nothing is written until you press **Import**.

## Institution and account
Choose the **Institution**, or choose **New…**, type a name and press **Use this name**. Then choose the **Account**; only open accounts are listed. Then choose the **Bank file**.

The file and your choices are kept on the import screen until you press **Import** or **Cancel import**. If this browser cannot keep the preview across a reload, the screen says so. Finish the import before you leave the page.

## CSV columns
A CSV file needs its columns matched to the register. The screen shows **Columns (as remembered)** when this institution and layout were used before, and **Columns (check these)** when they were not. The columns are **Date**, **Payee**, **Memo**, either **Amount (one column)** or both **Money out column** and **Money in column**, and optionally **Bank ID**, **Status** and **Category**.

**Category** is the bank's own category for the row. It is kept on the entry as a hint and does not choose your category. If the file has a column called "Category" or "Transaction Category" it is picked for you, even if you chose **None** last time.

**Bank ID** is for a transaction ID that is unique to each row, not a cheque number. If the same value appears on rows with different dates or amounts, the column is not used or remembered, and the screen says so. A column of numbers that only repeat in a later file cannot be detected, so choose it with care.

## Rows without a bank ID
Some banks give no transaction ID. For each such posted row (no **Bank ID** column, or an empty cell) the app makes an ID from the date, amount, payee, memo, and which one it is among identical rows in the file. The same row in a later file, or on another device, gets the same ID, so it reads **Already imported**, even after you edit the entry's date, payee or amount. Two identical rows stay two, and a later file with one more of them adds only that one.

Such an ID says less than a bank's:

- If the bank changes a description, or a later file has the bank's own ID (OFX, or a CSV **Bank ID** column), the row is offered against the entry as **Possible duplicate** or **May be this entry**. Choose **Match** and it is not asked again. A bank's ID takes the place of the app's.
- Two separate purchases that are identical in date, amount, payee and memo, listed in two different files that each show only one of them, read as one. Check a row marked **Already imported** if you downloaded part of a day.
- Choosing a different **Payee** or **Memo** column for the same bank changes the IDs, so old rows are offered again.

If the dates could be read two ways, choose the **Date format**. If money in and money out are the wrong way round, tick **Invert**. The choices are remembered for the next file from the same institution and layout.

OFX, QFX and QBO files need no column choices. If a file holds several statements, the screen asks **This file holds several statements. Which one?**

## Rows and their choices
Each row shows its date, payee and amount, and a label:

- **Already imported**: the same bank ID and amount are already on an entry in this account, whatever file format they came from, or this row without a bank ID was imported or matched before. It is skipped; there is nothing to choose.
- **New**: not in the register. **Import this row** is ticked, so it is added unless you untick it. If the bank uses the same ID more than once in the file, there is no default; choose one.
- **Possible duplicate**: looks like an entry already there. Choose **Match** or **Add as new**. Neither is chosen for you.
- **May be this entry**: same account, same amount within 3 days, but a different payee, which is common when you typed the payee by hand. Choose **Match** or **Add as new**.
- **May be this repeating entry**: an entry accepted from **Recurring** (or one you said was a repeating item), with no bank ID yet, in this account, with the same payee and money going the same way, within 10 days, but with another amount or more than 3 days off. A transfer is offered only for the same amount. Neither **Match** nor **Add as new** is chosen for you, and the two buttons for all rows leave these alone. Where the amounts differ, choose **Match and change the amount from … to …** (the bank's amount, which is what really moved), **Match and keep …**, or **Add as new**. A reconciled entry, or one with several splits, can only keep its amount. With one split, the split changes with the amount.
- **Same bank ID, different amount**: choose **Skip** or **Add as new**.
- **Already on an entry in another account**: choose **Skip** or **Add as new**.

**Match** puts the row's ID and posted date on the existing entry. It is marked **✓ cleared** if it was not already reconciled. **Add as new** adds the row as an entry. Added rows can have a category; press the category button on the row. A category box that names no category blocks **Import** until you pick one or clear it.

A row can also carry flags, such as **Pending at the bank**, a date more than 3 days from the matching entry's, or a date before the account's opening date. Read them before you choose.

**Pending** rows are unticked by default. A pending row is added with no bank ID and no posted date, and it is not reconciled. It cannot be matched. When the posted version comes in a later file, the import offers it against that entry.

A row with a missing or unreadable amount or date is held back, with the reason shown. It is not imported.

**Match all suggested** and **Add all as new** apply to every undecided row, including rows you cannot see. **Show only undecided** limits the list. The list shows 100 rows at a time; press **Show more** for the rest. The counts line shows how many rows are to add, match, skip and still undecided.

## Import
**Import** writes all the choices at once. It is refused while a row is undecided, and it says how many rows still need a choice. If the register changed after the preview, nothing is written and the screen asks you to look at the rows again.

An import never reconciles. Its entries are marked **✓ cleared** at most. **✓✓ reconciled** is only set by **Reconcile**.

After the import, **Import another file** starts again.

## Undo
One **Undo** in the list of unsaved changes takes back the whole import. Matched entries lose the ID, posted date and status the import gave them (an app-made ID that a bank's ID replaced comes back), and keep any other edits. An amount the import changed goes back, unless you have since changed it again, reconciled the entry or split it; a category chosen since is kept. Entries the import added are deleted, with any edits made to them since.

Undo needs a file that **Quick Save** writes to. A register that was never saved, or a browser where Quick Save only downloads, has no Undo for an import. The screen says so before and after **Import**.

## Two devices (accepted risk)
If two devices that have not synced import the same transactions, even from different file formats, and one of them undoes its import, syncing removes that import from both devices. Edits made to those entries on either device are removed too. To avoid this, save or sync right after an import, before the other device imports the same file.
