# Accounts and register

## Where your entries are
Entries are kept in this browser on this device, and the browser can discard them: clearing its data does, and so may a shortage of space. The app asks the browser to keep them and says so if it will not promise. **Save them to a file** to keep them outside the browser, and to use them on another device.

## Start
The Accounts column always offers **Import a bank file**, **Payees** and **Categories**.
The first screen offers two things:

- **Start a new register**, then **Add account**.
- **Open a file**: use this if you already have a saved file or a register on another device. Open the newest file. A register started afresh is separate, and the two can never be merged; one can only take the other's place (see **Leaving a register**).

## Saving
**Quick Save** and **File** are at the top of the page. The line under them says where Quick Save writes. The **File** menu has **Open a file**, **Save as** (only in a browser that can write files), **Save a copy**, **Undo**, **Restore from a backup**, the Google Drive items (only when the site is set up for Google Drive; see **Google Drive**), and **Remove data from this device**. On the first screen, choose **Start a new register** or **Open a file**. If stored data cannot be read, that screen offers **Open another register** and **Replace all data** as well as **Start a new register**.

| Button | Means |
|---|---|
| Blue | What is here is what was saved. |
| Yellow | Something is not saved yet; a label says how many changes, or **Not yet saved**. |
| Green | A save is being written. |

If the browser may discard your entries, **Dismiss** hides the warning on this device across reloads. It returns when you open another register or use **Remove data from this device**.

The button also turns yellow when the app finds that the file Quick Save writes does not hold what is on this device: it is empty, damaged, unreadable, a saved copy, another register, or has lost something it had (an older version was put back, or a deletion is gone). This applies when you Quick Save and when you open that file, even if you then press **Cancel**. It stays yellow until a save to it succeeds, or you open a good version of it.

A red outline is added after 20 unsaved changes, or 15 minutes with anything unsaved. The yellow count, such as **3 unsaved changes**, opens the list described under **Unsaved changes and Undo**.

### With a browser that can write files (Chrome, Edge)
- **File, Save as** makes a new file, which Quick Save uses from then on. It warns first: **choose a new name**. To use a file that already exists, use **Open a file** instead, because the browser empties a file you pick in Save as before the app can look at it. The old file is left as it is, and other devices go on using it until you open the new one there.
- **Quick Save** reads the file, merges it with your data and writes it. It asks nothing if only your own changes are involved. If the file holds anything you have not seen, you are shown a list first. With no file yet, it takes you to Save as.
- The browser may ask you to allow writing to the file.
- If the file cannot be read, is not this register, or changes while being written, it is not written over, and the app says so. A sync program (Nextcloud, Drive) can still write the file in the very last instant, so let it finish syncing before you save, and save on one device at a time.

### With a browser that cannot (Firefox, Safari, phones)
- **Quick Save** downloads a dated file. The button stays yellow until you press **Got it**, once you know you have the file.
- On another device, or after working elsewhere, **open the newest file first**.

### Opening a file
**File, Open a file** merges a file into what is on this device. Nothing changes until you have seen the list and pressed **Open**; **Cancel** leaves everything as it was. The list shows what is in the file and not here, what the file changes or removes or brings back, older values that are not taken, and anything that needs a look (money that may be counted twice, for example). Long lists show their total and **Show more**.

- If both copies changed the same thing at the same moment, choose which to keep for each, press **Use these choices**, then **Open** or **Save**.
- Opening your first file sets where Quick Save writes. Opening another one later asks whether Quick Save should use it instead.
- If the file changes while the list is open, nothing is merged and you are shown the new list.
- A deletion the file has lost is listed under **Deletions the file has lost**. What you deleted stays deleted, and saving deletes it in the file again.
- A file from a different register is refused, naming both, with **Open another register** offered.

### Save a copy
**File, Save a copy** downloads a dated copy and changes nothing about saving. A copy can be opened like any file, but Quick Save never writes to it.

## Leaving a register
These choices put this register aside without merging.

| Item | Result |
|---|---|
| **Start a new register** | An empty register takes its place. The register here is permanently removed; this cannot be undone. Quick Save has no file until you use Save as. |
| **Open another register** | A file takes its place, with nothing merged. The register here is permanently removed; this cannot be undone. Quick Save then writes to that file. |
| **Replace all data** | On the screen shown when stored data cannot be read, data on this device is replaced with a file's contents. Undo can put it back; see **Restore and Replace all data**. |
| **Remove data from this device** | Everything this app keeps in this browser is removed, and the first screen follows. |

None of them touches a file. Each first says what would be lost: how many changes are unsaved, and whether a file holds the rest, as far as the app has seen. From there you can:

- **Cancel:** nothing changes.
- **Save first:** saves as Quick Save does, and stops. Choose the item again afterwards.
- **Download a copy:** a dated copy, and the question stays open.

Half-typed entries and entries listed as not added are discarded, in every tab. Other open tabs follow. If the data changed after you were asked (in another tab, say), nothing is done and you are told to choose again.

**Open another register** asks for the file, checks it, then asks again, naming it and what it holds. A file that is empty, damaged, from another app or from a newer version changes nothing. A file of the register already here is not "another": use **Open a file**. A saved copy can take the register's place, but Quick Save will not write to it. In a browser that cannot write files, Quick Save downloads a copy, as always. If the file you choose is one you saved to before and it now holds another register, Quick Save's button turns yellow, even if you then cancel.

If **Open a file** refuses a file because it is another register, the message offers **Open another register** with that file.

On the first screen for unreadable data, **Start a new register** and **Open another register** permanently remove the register that was here, and the browser no longer keeps it. Neither can be undone, so save first unless a file already holds everything. **Remove data from this device** clears what the app keeps in this browser, for instance on a shared computer. Remove cannot reach files you saved or downloaded.

If the stored data cannot be read, the same choices are on the screen that says so, with **Replace all data** as well, and the copy is the stored text as it is.

Undo and Restore are described under **Unsaved changes and Undo** and **Restore and Replace all data**. Neither brings back a register removed by Start new or Open another.

## Unsaved changes and Undo
Press the yellow count on Quick Save to open **Unsaved changes**. It lists each change that is not yet in the saved file, as **Added**, **Changed**, **Deleted**, or **In the saved file** (a change that came from the file). Where a line can be undone, it has an **Undo** button. The app asks **Undo this change?** and shows what will change; **Keep it** leaves things as they are. **Done** closes the list.

- An account or category that a live entry still uses is not removed by an Undo: the app refuses and says why.
- If an account was closed since the last save, Undo of the entries and transfers touching it is refused. An account added and closed since the last save must be reopened first, as the message says.
- Undo puts the record back exactly as the saved file has it, and takes out one the file does not have. See [Undo](saving.md) for what follows from that.
- With nothing to list and a written-over Drive save waiting, the list points to **Merge written-over save** when Quick Save goes to this device.
- A deleted line is named by its saved values. If it was edited before it was deleted, the question says that edit is not kept.
- Undo is refused if the saved file's text or the target changed since the list was drawn. Open the list again.
- If Quick Save has no saved file, the list says there is no Undo.

The **Undo** item in the **File** menu reverses one step, either your last register change or a file action such as opening, merging, restoring or replacing data. Saving ends that step. If another tab changes the data after you open the confirmation, Undo refuses. The unsaved count follows the restored register. Its label names what it undoes, such as **Undo opening** a file or **Undo the Quick Save merge**, and it asks first. Undoing an open on a device that had no register leaves nothing of it in this browser. See [Undo](saving.md).

## Restore and Replace all data
**Restore from a backup** (File menu) puts records from a backup file on this device back as the backup has them. Choose the file, then **Review**, and tick what you want back; **Tick all** and **Untick all** help. Restore never removes anything. Records deleted in the backup are listed with no tick box, and records not in the backup are left alone (and counted). No file is changed. Restore picks files from this device only. Bank entries added again with the restore are undone with it. A review names any reconciled mark that a later mark takes the place of, and any category covered beyond what it had.

**Replace all data** on the screen for stored data that cannot be read replaces everything on this device with what a file holds. Nothing is merged.

- Press **Download the current data** first. It is a marked copy of what will be replaced; if the stored data cannot be read, it is the raw text. Then tick **I have the downloaded file** and press **Replace it all**.
- Replacing with a file that holds the same data is refused, so nothing is lost for nothing.
- Quick Save has no file afterwards: the next save is **Save as**, or open a file.
- **Undo** in the File menu can put back the data, and where Quick Save writes, until the data is changed again.
- Other copies on other devices or in files still hold what is removed here, and can bring it back when they are merged.

## Offline use and updates
The app works offline after its first visit. When a new version of the app has been put on the server and loaded, **Update ready** appears above the screen. Nothing reloads by itself: press **Update ready** when you are ready, and the page reloads with your typed entry kept. The button refuses, and says why, while something is being opened or saved, a window is open, an edit has changes, or the browser cannot keep your typed entries. Another open tab shows **Reload** instead. A tab left open looks for a new version when a page of the app is next loaded, or when you tap the version line ([Check for a new version](saving.md#check-for-a-new-version)).

## Google Drive
Google Drive can hold the register in place of a file on this device. **It is untried with real Google.** It has only been run against a stand-in, so expect surprises at the first sign-in.

- Under **Quick Save goes to** in the File menu, choose **Google Drive** or **This device**. The choice survives Start new, Open another and Replace all data.
- **Open from Google Drive** (also on the first screen, for a second device), **Save as to Drive** (always a new file with a dated name) and **Save a copy to Drive** are in the File menu. If the answer to a copy is lost, choosing **Save a copy to Drive** again finds the file the first try made. If your data changed in between, a second copy is made and the app says the older one is there too. If the site is not set up for Google Drive, these items are not shown.
- Google does not document a condition that refuses an outdated write, so the app checks before and after each save. If it finds that another save was written over, that version is kept in Google's revision list and is offered to **Merge** before Quick Save writes to Drive again, or Save as to Drive makes a new file.
- While a written-over save is not merged, the Quick Save button stays yellow and **Merge written-over save** is shown beside the line under it, also when Quick Save goes to **This device**. Quick Save, Save as and Save a copy on this device still work, but do not merge it.
- After a merge, save as usual. The written-over save stays listed while **Undo** could still take the merge out, until a save to Google Drive is checked.
- **Start a new register**, **Open another register**, **Replace all data** and **Remove data from this device** name any written-over save still waiting, or a save not yet checked, before you confirm. The app forgets it then; look in Google Drive under the file's **Manage versions**.
- **Gap:** if Google ignores that check, a save made elsewhere at the same moment can be written over for a moment. The content is recovered only through the revision list. Save on one device at a time, and check the register after saving from two devices.

## Accounts
- **Add account** asks for an **Institution** (optional, with those you have used offered), then **Type**, then **Name**. The name follows the two as *Institution - Type* (the type alone with no institution), with a 2 added if taken, until you type your own. In default names **Payment app or store balance** reads *Payment app* and **Investment or brokerage** reads *Investment*. A name is never left blank: clear the box and it shows the default greyed, fills with it when you leave the box, and saves as it. To make the account from the bank's file instead, press **Import from a bank file instead** at the top of the window ([Importing](import.md#from-add-account)).

When importing a bank file, this browser remembers the last account used for each institution, regardless of capitalisation, and offers it again if it is open. Remove data from this device clears these choices for this folder.
The line above the import plan shows the date and amount columns, date format and inversion setting as you change them.

- Types: [Bitcoin](#bitcoin-accounts) and the [retirement and investment](#retirement-and-investment-accounts) types, described below; checking, savings, credit card, cash, loan, and **payment app or store balance**: PayPal, Payment App, Venmo, an Amazon gift card balance and the like. That last one is money you hold, like cash or savings: it may go to zero, and you move money to and from a bank with a transfer. A payment you made with a linked card belongs to the card's account, not here.
- **Balance typed is** says what the figure means. See [Opening or current balance](#opening-or-current-balance). For a credit card or loan you type the **amount owed**; for the others the balance, which may be negative. Type 0 if there is none.
- The other boxes (limit, interest rate, due day and so on) are optional.
- **Edit account** changes any of these (Name is under Type). A change to or from Bitcoin is refused, and so is one between everyday and retirement or investment types once the account has entries.
- The **Accounts** list groups open accounts as **Bank accounts**, **Debts**, and **Retirement and investments** (with Bitcoin), each with a total. A total with Bitcoin in it is marked an estimate; an account whose value is unknown is named as not counted, never taken as zero.
- Two accounts cannot have the same name, closed ones included; capitals and spaces at either end do not count. The same holds for two categories inside the same parent. If two devices each added one, a warning lists the pair.
- **Close account** hides an account and keeps its history. Tick **Show closed** to see closed accounts: they are listed below the open ones, under a line and a **Closed** heading, each tagged **Closed** with the date it was closed. The tag is also beside the name at the top of its register. Where a closed account appears among the account choices while you edit one of its entries, it reads **(closed)**. Use **Reopen** to use it again.
- Go to the list or another account and back, and each account is scrolled where you left it, with the rows you had shown. Filters apply to every account and are kept over a reload; rows added with **Show more** are not.

### Opening or current balance
- **Opening balance:** what the account held before the first transaction on the **Opening date**.
- **Current balance:** what it holds at the end of the **Balance date**, with that day's transactions in it. The app works out the starting balance that makes the account come to that figure, from the entries dated up to that day, and shows it before you save. Entries dated later are not in the figure you type. If the balance date is earlier than the opening date, the opening date moves back to it.

With a current balance, **Edit account** shows the balance on that date as the register has it now, and choosing the other kind changes no balance by itself. Typing an opening balance replaces the current one.

**Importing history later.** When an import adds rows dated on or before the account's balance date, the app asks whether the balance you typed already includes them. For a current balance **Yes** is chosen: the starting balance and opening date move back, and the balance on your date stays. For an opening balance nothing is chosen. You can say that it includes the rows before the opening date, or those on that day too, or none. **No** adds the rows on top. Old and new figures are shown beside each answer, and **Undo** of the import takes the move back with the rows.

If the account has a finished reconcile statement, moving the starting balance leaves it short until you tick the imported rows (see **Tick all through** under [Reconcile](reconcile.md)).

### Money in and out are reversed
On a credit card or loan, purchases should be **money out** and payments to it **money in**. If a bank's CSV had them the other way and was imported like that, open the account and press **Money in and out are reversed**.

The window lists each import, what it looks like, and ticks those that look reversed. It shows examples before and after, and the balance before and after. Nothing changes until **Turn them round**.

- **Kept:** categories, payees, splits, memos and cleared or reconciled marks. The same bank file is still known as already imported.
- **Entries typed by hand** are left alone unless you tick them. So is the amount of an imported entry you had already corrected yourself.
- **Repeating items** on the account are listed, and ticked where they match the reversed entries.
- **Not changed:** entries that are part of a paycheck, transfers with other accounts, deleted entries, and past statements. If a row of these imports is in a transfer, the window lists it and nothing can be turned round until you unmark it on **Match transfers**.
- **Amount owed today:** check it with your bank. Type what you owe as a plain number; put a minus before it if the card owes you. If you had given the balance for a day, that balance is kept and the starting balance is worked out again.
- **The same money twice:** a payment you had already entered as a transfer, or a purchase you typed yourself, may turn out to be the same as an entry from the file. The window lists these. Afterwards look at each and delete the extra one; nothing is deleted for you.
- **Undo:** one **Undo** in **Unsaved changes** takes all of it back, until the next save. That includes transfers you have marked with these entries since. If the import itself is not saved yet, it goes too, so Quick Save first. Where Quick Save only downloads (phones, Firefox, Safari) there is no Undo, so the window asks for a saved copy first. Turning the same imports round again also puts them back; the window says when they were last turned.
- **Another device:** save, and open that file there, before changing this account on it. An entry changed there afterwards, on the old copy, can bring its old amount back.

### Closing an account with a balance
You are asked what to do, and nothing is changed until you press **Close account**:

- **Move it by transfer:** money left in the account goes to the open account you choose; a debt is paid from it.
- **Record an adjustment entry:** an uncategorised entry, payee *Balance adjustment*, brings the account to zero.
- **Close anyway:** the balance stays, and a warning says so.

**Cancel** leaves everything as it was. The transfer or entry is dated the closing date, and is saved together with the closing: you never get one without the other. Reopening does not remove it; delete it from the register if you want the balance back. If the balance changed while the question was open, whichever you chose (**Close anyway** too), nothing is closed: the new figure is shown and you are asked again.

## Retirement and investment accounts
Types **401(k)**, **TSP**, **IRA** (traditional or Roth, if you say) and **Investment or brokerage**. They are a record of balances: no holdings, shares or prices, and **not tax or cost-basis tracking**. None of what follows is income or spending, in the budget, History, the calculators or the guided budget setup, and this money is not counted as emergency savings.

- Give the value as an **opening** or **current value**.
- **Update value:** type the value your statement shows and its date. The difference from what the register had on that date is recorded as a dated **Value change** (a gain or a loss). It keeps that amount even if you later add or change something dated earlier, so check the value again after such a change. It can be edited and deleted.
- **Contributions:** money moved from a bank account is an ordinary **transfer** (New entry, on the bank account), not spending. Pay that never passed through a bank account is recorded with **Add contribution**, as **yours** or the **employer's**.
- The register shows the value, what you started with, what was put in (transfers, yours, employer) and the change in value, this year and in all.
- These accounts take no ordinary entry and no bank file import. A repeating item into one must be a transfer. An adjustment at reconcile or closing is recorded as a value change.

## Bitcoin accounts
The balance is a quantity of Bitcoin, held in satoshis (100,000,000 to one BTC). Dollars appear beside it.

**Typing a quantity.** Every box for one has a **Unit**: **Satoshis (₿ in Payment App)**, the usual choice, or **BTC**. Payment App's "₿233,179" means 233,179 satoshis, which is 0.00233179 BTC. The line under the box says what you typed in the other unit; check it before saving. Satoshis are whole numbers. Choosing a unit does not convert what you typed; only a figure the app filled in itself is rewritten in the new unit. More than 21,000,000 BTC is refused.

**Seeing a quantity.** It is written both ways: **₿233,179 · 0.00233179 BTC**.

**A wrong balance** (satoshis typed as BTC, say): open **Edit account**, check **Unit**, type the right figure in the balance box, and press **Update**. Imported trades stay as they are; the starting figure is worked out again.

- **Record Bitcoin:** **Buy** and **Sell** move dollars from or to another account as a transfer, with the quantity. **Received** and **Sent** move quantity only. A price per Bitcoin is optional. To change one, press **Edit** on the row, on either account.
- **Set price:** a price you type, with its date. The estimate uses the latest price: the one typed, or one on a later trade. **No price is looked up.** With no price the value reads **unknown**, not zero.
- The register shows the Bitcoin held; **dollars put in** (buys less sells, **not a tax cost basis**); the price and its date; the **estimated value**; and the difference. The opening dollar cost is optional; where it was not given, the difference reads unknown.
- Buying, selling, sending and receiving are not spending or income.
- Reconcile is in Bitcoin. Closing goes by the Bitcoin held: record it as sold or sent first, or close and keep it.
- A Bitcoin account takes no ordinary entry, repeating item or bank file of its own. A payment app's file records its Bitcoin rows here (see [Import](import.md#a-payment-apps-export)).

## Adding an entry
Press **+ New entry**, at the bottom right of the accounts screen and of every account or **+ Add entry** on Budget. A window opens over the page. You can scroll inside the window while the page behind it stays in place.

- **Account** is required. It starts as the account on screen. With none on screen (or a closed one) it is the account you last added to on this device, if that is still open; otherwise choose one. Only open accounts are listed.
- **Date:** type it, or step a day with − and +. It stays for the next entry.
- **Payee:** matching earlier payees are offered. Choosing one fills in the category or split you last used for it, unless you have chosen your own. If you have also used another, it is offered as **Or: …**.
- **Category:** type any part of the name, or choose **New…**. **Parent: Child** typed there means **Child** under that parent; if it is already there, it is chosen rather than made again.
- **Outflow** or **Inflow:** one of them. Simple sums work, such as `20-0.5+3`.
- Press **Enter** or **Add entry**. The window stays open, empties and puts you back at the date, keeping the account, so you can type the next entry without waiting. It says what was added and where, and if your filters hide it. Pressing Enter on the empty form does nothing more.
- **Close** or **Escape** closes the window (if a list of suggestions is open, the first **Escape** closes only the list). What you have typed is kept, with its account, and is there when you open it again, even from another account: check **Account** before you add. An empty window starts from the account on screen.
- If the chosen account is closed or removed while you are typing (in another tab, say), the window takes it off and says so; what you typed stays. It stays off, even after a reload, until you choose one. The same goes for the other account of a transfer you have not added yet: it is taken off, and nothing is added until you choose a payee or another account (a charge is added only with a transfer).
- Closing and adding leave the page as it was: the same filters, search, rows shown and place in the list.
- If an entry could not be added, it is listed at the top of the page with its account and the reason, whatever you are looking at; if you have already typed on, the window says so too. **Put it back** opens the window with it (anything you had typed there takes its place in the list); a closed account must be reopened first. **Discard** asks, then drops it. The list is kept over a reload of the same tab but not after the tab is closed, so the browser asks before you leave.

What you have typed and not yet added is still there after a reload of the same tab. Each tab has its own, one at a time.

A year before 1900 is refused, so type all four digits.

### Budget transfer
**Budget transfer…** in the New entry window moves what counts as spent from one category to another with no money moving. See [Moving spending between categories](budget.md#moving-spending-between-categories-budget-transfer).

### Splits
Choose **New…** under Category to add your first category. Press **Split** to divide an entry between categories. **Remaining** shows what is still to be given a category, and **Assign remainder** puts it in the first empty line, or else the last. In an outflow, type split amounts as money out; a minus means money back. A split with a memo is shown as a split even when it is the only one.

### Transfers
In a new entry, type **Transfer** (or **Transfer:**) in the payee box to list your other open accounts, and type on to narrow them, as in **Transfer: sav**. Typing part of an account's name also lists it, above earlier payees. Choose **Transfer: (account)** from the list, or type it or the account's name in full and move on. Text starting **Transfer:** that names no such account is refused, unless an earlier entry has exactly that payee. Outflow sends money to that account; inflow brings money from it. A payee you pick from the list stays a payee, even if an account has the same name. **Not a transfer** goes back.

The payee of a transfer is the other account, and its category is always **Transfer**: it cannot be changed or split while it is a transfer, and it is not spending or income, so no budget counts it. In a register, **Out** or **In** says which way the money went. Searching for "transfer" finds every transfer (and anything else with that word); the **Category** filter does not list Transfer. No category can be named **Transfer**, in any capitals. A file that already has one keeps it.

Transfers between entries you already have are marked on the **Match transfers** screen, which can also unmark them ([Budget setup](budget-setup.md#2-transfers)).

A charge (a fee or loan interest taken out of what arrives) goes under **Transfer charge**. It needs a real category of its own, and counts as spending there.

## Changing and deleting
- **Edit** opens the row where it is; **Update** keeps the change. You can also move an entry to another account here.
- **Make it a transfer…** and **Make it an ordinary entry…** list what the new record will not keep before you agree.
- **Delete** asks first. A transfer is taken out of both accounts. Use **File → Undo** before saving to reverse the deletion.
- A reconciled entry asks again before it is changed or deleted.
- If the same entry was changed in another tab meanwhile, what you did not touch is kept as it now is. Where your change cannot be laid over the other one, the app says it was **changed elsewhere**: press **Cancel**, then **Edit** again. A delete or conversion asks again with the current values.

## Paychecks, and never a transfer
A row that is part of a paycheck has **Paycheck, date**, which opens it. Changing or deleting it says what the paycheck is then off by. While editing an entry, **Never a transfer** lists its payer: the window shows what it covers, and Match transfers has the list with **Remove**. See [Paychecks](paychecks.md).

**HSA** and **FSA** accounts take ordinary entries and bank files.

## Suggested categories
A suggestion is chosen in this order:

1. What you chose for this payee before, or for its group.
2. What you have put **other payees with the same bank category** in. It takes at least three payees, and at least two thirds of them, agreeing. Payees are counted, not entries, so one busy payee cannot decide it; names that differ only in store numbers count once; each payee counts its latest choice. Money in and money out are counted apart. The reason is shown, for example **You put 10 other Restaurants payees in Dining out.**
3. A category named like the bank's category.

It is worked out from your entries each time, so it changes as you categorise. Nothing is stored for it, and a suggestion is never applied until you press it. The bank's category comes from imported files (see [Importing](import.md)), so entries typed by hand have none of their own.

It is offered as a **Use …** button on setup step 3, the **Payees** screen, the import preview, a new or edited entry, and **Set category…** (when all the ticked entries with no category have the same suggestion). On setup step 3 and **Payees**, a button such as **Dining out: 5 payees · Show me** lists every payee with that suggestion, its total and, under **Show entries**, each entry. Untick any you do not want, then press **Apply**. Card payments are left out of these buttons. Only entries with no category that are not reconciled are changed.

### Changing a suggestion in the Show me window
- **Category: …** under a payee chooses a different category for that payee only, or a new one. An unticked payee is ticked when you do. The line at the top counts what each category will get, and Apply writes them all at once. Text that matches no category is flagged; Apply waits until you choose one, create it, clear the box or untick the payee.
- **Open** beside an entry shows it over the window, to look at or change (to delete it or make it a transfer, use the register). Your ticks and choices are still there when you come back. An entry that now has a category leaves the list.

## Setting one category on many entries
On a computer, tick the first entry and Shift-click the last to select both and every shown row between them. After **Select all shown**, untick any single entry to leave it out. Press Escape to clear the range or click a box to select just that entry.

Press **Select entries**, tick rows (or **Select all shown**, which takes only the rows on screen, after any search or filter), then **Set category…**. Press **Done selecting** to stop. The **Payees** screen and budget setup step 3 have the same **Set category…**. Beside it, **Transfer…** makes the ticked entries [transfers to or from another account](budget-setup.md#money-moved-to-another-account-transfer-to).

The window says how many entries will get the category. If some already have another, or are reconciled, you are asked before anything is written. Reconciled entries stay reconciled. Split entries, transfers, and value or Bitcoin records are left as they are, and counted. Retirement, investment and Bitcoin accounts have no **Select entries**.

**Undo.** Use **File → Undo** immediately to reverse the batch. In the unsaved list, each entry has its own line under **Unsaved changes**. Undo goes back to the saved file, so for an entry added or imported since the last save it removes the entry, or the whole import, not only the category. A Quick Save empties the list.

## Years
The register shows this calendar year, which is also the tax year. Everything stays in the one register file: nothing is deleted or moved at New Year, and balances do not change. Entries dated after this year also stay in the register.

- It starts from a line **Starting balance, 1 January** and the year. It is worked out, not an entry. An account opened during that year reads **Opening balance** and its opening date.
- An earlier year is **closed** for an account when every entry of that year on the account is **reconciled** (a transfer counts by its own side in each account). A closed year leaves the register.
- Until then its entries stay, under a heading such as **2026: 3 left to reconcile**. A tick alone (**cleared**) is not reconciled. If that heading is below **Show more**, the same words are above the list. Where an older year is still open and a later one is closed, the starting balance line sits above the older year's entries.
- **Previous years** appears once a year is closed. Choose a year to see it with its starting and ending balance. Entries there can be edited, with the usual question for a reconciled one. **All years** shows everything together.
- **Unreconcile**, a change to an entry, an import or a merge that leaves something in a closed year unreconciled brings the whole year back into the register. If you were looking at that year, the app says so.
- Opening an entry from History or the budget opens its year.

To close a year of imported entries, see **Tick all through** under [Reconcile](reconcile.md). History, the budget, the calculators, **Export CSV** and **Print** always cover every year.

## Finding entries

Type in **Search and filter** and press **Find in all accounts** to search payees, memos, categories and amounts across all years in open accounts. Press a result to open the entry in its register.
Choose **No category** in the category filter to find entries without a category, including zero amounts. In Gross, deposits linked to a paycheck are excluded from this filter.

**Search and filter** narrows by text, category, mark and dates, among the years shown. When earlier years are not included, the app says so and how many more entries pass there; press **Search all years** to include them (**Clear** ends that). Filters stay, through editing and reloading, until you press **Clear**. If something you just added is hidden by them, the app says so. The balance beside each row is always that of the whole account.

Rows are listed newest first, 200 at a time (**Show more**). Each row shows the account's **Balance** after it, in the year view too.

## Export CSV
**Export CSV**, at the top of a register, makes a file for a spreadsheet or for tax time. Choose this account or **All accounts** (closed ones too), then **Download**. The search and filters on the register apply, and the window says which they are. The file is made on your device and sent nowhere. It is not a backup, cannot be opened as a register, and does not change what Quick Save shows as saved.

- Columns: Date, Account, Payee, Category, Memo, Outflow, Inflow, Status. **Balance** is added for one account with no text in the search; it is on the last row of each entry. Rows are oldest first.
- A split has one row for each part, so that category totals add up. If a filter matches one part, all of the entry's parts are included. An entry memo and a part memo are joined with " / ".
- A transfer shows the other account as its payee and **Transfer** as its category. A charge is a row of its own in the paying account, in the charge's category. In the receiving account there is no charge row, even if a category filter matched the charge.
- Amounts have no symbol or thousands separator, such as `-1234.56`; dates are like `2026-03-09`. An amount too large to work out reads `unknown`.
- So that a spreadsheet does not run a text as a formula, a `'` is put before an `=`, `+`, `-` or `@` at the start of a text, or after a semicolon, tab, `|`, comma or line break within it (even with spaces or double quotes between). A text that starts with a tab gets one in front too. Amounts are not changed.
- Where a Bitcoin account is in the export, a **BTC** column holds the quantity as a plain decimal number of BTC, and for that account alone **BTC balance** takes the place of **Balance**.
- The file is UTF-8 with no byte-order mark. If accented letters look wrong in a spreadsheet, choose UTF-8 when you import it.

Yearly reports are on **History** (a year) and in the budget's **Year review**.

## Print
A Bitcoin register prints **Bitcoin** and **Bitcoin balance** columns. **Print**, at the top of a register, prints every entry of every year that passes the filters, not only those shown, newest first, with statement lines when nothing is searched. The heading says the account, dates and filters. Your browser's print window can save it as a PDF. **Print** is also on the budget and History. The browser's own Print command gives the same page, unless a window is open over it.

## Warnings
A yellow box says when something needs a look: a closed account with a balance, entries dated before the account opened, money that may be counted twice, or a record pointing at something that is not there.

## Large registers
With several thousand entries, adding or changing one takes a moment, and the page says what it is doing. While an entry is being added you can go on typing in the new-entry window, and finish the next one with Enter; the rest of the page waits. While anything else is saved, the whole page waits and what you type then is not taken. If you try to close or reload the tab before a save has finished, the browser asks first.
