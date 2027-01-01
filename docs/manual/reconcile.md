# Reconcile

Reconciling checks an account's register against what the bank or card company shows, as with a chequebook.

## How to reconcile an account

1. Open the account and press **Reconcile**.
2. Give the **Balance the bank shows** on the date in the label (day/month/year). Changing the statement date updates the label. A note beside **Done** explains why it is disabled. For a credit card or loan this box reads **Amount owed the bank shows**. The **Statement date** starts as today; change it if you like.
3. Tick each entry that has appeared at the bank. A tick is saved at once, so you can leave and come back.
4. Watch the three figures: **Bank balance**, **Reconciled and ticked** (the opening balance with everything reconciled or ticked), and **Difference**.
5. When the difference is $0.00, press **Done**. The ticked entries become reconciled.

A transfer is ticked in each account on its own.

## How to tick everything through a date
To reconcile many entries at once, such as a year you imported, set **Statement date** (for a year, 31 December) and give the bank's balance on that date. Press **Tick all through** and the date. It ticks every entry not yet reconciled that is dated on or before it. An entry with a posted date goes by that date, so one dated 30 December and posted 2 January is left for January's statement, and its year stays open until then. Entries already ticked are left ticked, whatever their date. **Done** still needs a difference of $0.00; untick or correct entries until it is.

When every entry of an earlier year is reconciled, that year leaves the register; see **Years** under [Accounts and register](register.md).

## What to do when there is a difference
Look for a missing or mistyped entry first. You can leave it unfinished. **Add adjustment…** adds an entry for the difference, after showing the amount and asking for a reason. It is added ticked, in no category; you still press **Done**. It is not offered for a closed account.

## How to use statement lines
**Done** also leaves a line in the register, **Statement reconciled**, under the statement date, with the day you reconciled. It has no amount and changes no balance, budget or total. **Edit date** moves it to any date. **Delete** removes the line only; its entries stay reconciled. Searching by text, category or mark hides these lines.

## On two devices
The same adjustment (account, date and amount) or the same **Done** (account, statement date and balance) made on two devices before syncing becomes one entry or one line. Made twice on one device, it stays two.

## Marks in the register
**✓ cleared** is ticked. **✓✓ reconciled** was finished with Done. Editing or deleting a reconciled entry asks first, and **Unreconcile** takes the mark off, also after asking.

## Undo
In the list of unsaved changes, undoing a new statement line removes it and puts the entries that Done reconciled back to ticked. Entries you added stay.

A **Bitcoin** account is reconciled in Bitcoin: type the quantity the statement shows, in [satoshis or BTC](register.md#bitcoin-accounts). An adjustment is a quantity with no dollars. On a retirement or investment account an adjustment is recorded as a value change. See [accounts](register.md#bitcoin-accounts).
