# Accounts and register

## Where your entries are
Entries are kept in this browser on this device, and the browser can discard them: clearing its data does, and so may a shortage of space. The app asks the browser to keep them and says so if it will not promise. **Save them to a file** to keep them outside the browser, and to use them on another device.

## Start
The first screen offers two things:

- **Start a new register**, then **Add account**.
- **Open a file**: use this if you already have a saved file or a register on another device. Open the newest file. A register started afresh is separate, and the two can never be merged; one can only take the other's place (see **Leaving a register**).

## Saving
**Quick Save** and **File** are at the top of the page. The line under them says where Quick Save writes.

| Button | Means |
|---|---|
| Blue | What is here is what was saved. |
| Yellow | Something is not saved yet; a label says how many changes, or **Not yet saved**. |
| Green | A save is being written. |

The button also turns yellow when the app finds that the file Quick Save writes does not hold what is on this device: it is empty, damaged, unreadable, a saved copy, another register, or has lost something it had (an older version was put back, or a deletion is gone). This applies when you Quick Save and when you open that file, even if you then press **Cancel**. It stays yellow until a save to it succeeds, or you open a good version of it.

A red outline is added after 20 unsaved changes, or 15 minutes with anything unsaved.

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
- A file that has lost a deletion is told apart: what you deleted stays deleted, and saving deletes it in the file again.
- A file from a different register is refused, naming both, with **Open another register** offered.

### Save a copy
**File, Save a copy** downloads a dated copy and changes nothing about saving. A copy can be opened like any file, but Quick Save never writes to it.

## Leaving a register
The last three items of the **File** menu put this register aside. Opening a file normally **merges**; these do not.

| Item | Result |
|---|---|
| **Start a new register** | An empty register takes its place. Quick Save has no file until you use Save as. |
| **Open another register** | A file takes its place, with nothing merged. Quick Save then writes to that file. |
| **Remove data from this device** | Everything this app keeps in this browser is removed, and the first screen follows. |

None of them touches a file. Each first says what would be lost: how many changes are unsaved, and whether a file holds the rest, as far as the app has seen. From there you can:

- **Cancel:** nothing changes.
- **Save first:** saves as Quick Save does, and stops. Choose the item again afterwards.
- **Download a copy:** a dated copy, and the question stays open.

Half-typed entries and entries listed as not added are discarded, in every tab. Other open tabs follow. If the data changed after you were asked (in another tab, say), nothing is done and you are told to choose again.

**Open another register** asks for the file, checks it, then asks again, naming it and what it holds. A file that is empty, damaged, from another app or from a newer version changes nothing. A file of the register already here is not "another": use **Open a file**. A saved copy can take the register's place, but Quick Save will not write to it. In a browser that cannot write files, Quick Save downloads a copy, as always. If the file you choose is one you saved to before and it now holds another register, Quick Save's button turns yellow, even if you then cancel.

If **Open a file** refuses a file because it is another register, the message offers **Open another register** with that file.

**Only Remove clears everything.** After Start new or Open another, the browser still holds the replaced register out of sight (a copy kept for undo, which the app cannot show yet). Use **Remove data from this device** to clear it, for instance on a shared computer. Remove cannot reach files you saved or downloaded.

If the stored data cannot be read, the same three are on the screen that says so, and the copy is the stored text as it is.

There is no undo or restore yet.

## Accounts
- Types: checking, savings, credit card, cash and loan.
- For a credit card or loan you type the **amount owed**. For the others you type the **opening balance**, which may be negative. Type 0 if there is none.
- The other boxes (limit, interest rate, due day and so on) are optional.
- **Edit account** changes any of these.
- Two accounts cannot have the same name, closed ones included; capitals and spaces at either end do not count. The same holds for two categories inside the same parent. If two devices each added one, a warning lists the pair.
- **Close account** hides an account and keeps its history. Tick **Show closed** to see closed accounts, and **Reopen** to use one again.
- Go to the list or another account and back, and each account is scrolled where you left it, with the rows you had shown. Filters apply to every account and are kept over a reload; rows added with **Show more** are not.

### Closing an account with a balance
You are asked what to do, and nothing is changed until you press **Close account**:

- **Move it by transfer:** money left in the account goes to the open account you choose; a debt is paid from it.
- **Record an adjustment entry:** an uncategorised entry, payee *Balance adjustment*, brings the account to zero.
- **Close anyway:** the balance stays, and a warning says so.

**Cancel** leaves everything as it was. The transfer or entry is dated the closing date, and is saved together with the closing: you never get one without the other. Reopening does not remove it; delete it from the register if you want the balance back. If the balance changed while the question was open, whichever you chose (**Close anyway** too), nothing is closed: the new figure is shown and you are asked again.

## Adding an entry
Press **+ New entry**, at the bottom right of the accounts screen and of every account. A window opens over the page.

- **Account** is required. It starts as the account on screen. With none on screen (or a closed one) it is the account you last added to on this device, if that is still open; otherwise choose one. Only open accounts are listed.
- **Date:** type it, or step a day with − and +. It stays for the next entry.
- **Payee:** matching earlier payees are offered. Choosing one fills in the category or split you last used for it, unless you have chosen your own. If you have also used another, it is offered as **Or: …**.
- **Category:** type any part of the name, or choose **New…**.
- **Outflow** or **Inflow:** one of them. Simple sums work, such as `20-0.5+3`.
- Press **Enter** or **Add entry**. The window stays open, empties and puts you back at the date, keeping the account, so you can type the next entry without waiting. It says what was added and where, and if your filters hide it. Pressing Enter on the empty form does nothing more.
- **Close** or **Escape** closes the window (if a list of suggestions is open, the first **Escape** closes only the list). What you have typed is kept, with its account, and is there when you open it again, even from another account: check **Account** before you add. An empty window starts from the account on screen.
- If the chosen account is closed or removed while you are typing (in another tab, say), the window takes it off and says so; what you typed stays. It stays off, even after a reload, until you choose one. The same goes for the other account of a transfer you have not added yet: it is taken off, and nothing is added until you choose a payee or another account (a charge is added only with a transfer).
- Closing and adding leave the page as it was: the same filters, search, rows shown and place in the list.
- If an entry could not be added, it is listed at the top of the page with its account and the reason, whatever you are looking at; if you have already typed on, the window says so too. **Put it back** opens the window with it (anything you had typed there takes its place in the list); a closed account must be reopened first. **Discard** asks, then drops it. The list is kept over a reload of the same tab but not after the tab is closed, so the browser asks before you leave.

What you have typed and not yet added is still there after a reload of the same tab. Each tab has its own, one at a time.

A year before 1900 is refused, so type all four digits.

### Splits
Press **Split** to divide an entry between categories. **Remaining** shows what is still to be given a category, and **Assign remainder** puts it in the first empty line, or else the last. In an outflow, type split amounts as money out; a minus means money back. A split with a memo is shown as a split even when it is the only one.

### Transfers
In a new entry, type **Transfer** (or **Transfer:**) in the payee box to list your other open accounts, and type on to narrow them, as in **Transfer: sav**. Typing part of an account's name also lists it, above earlier payees. Choose **Transfer: (account)** from the list, or type it or the account's name in full and move on. Text starting **Transfer:** that names no such account is refused, unless an earlier entry has exactly that payee. Outflow sends money to that account; inflow brings money from it. A payee you pick from the list stays a payee, even if an account has the same name. **Not a transfer** goes back.

The payee of a transfer is the other account, and its category is always **Transfer**: it cannot be changed or split while it is a transfer, and it is not spending or income, so no budget counts it. In a register, **Out** or **In** says which way the money went. Searching for "transfer" finds every transfer (and anything else with that word); the **Category** filter does not list Transfer. No category can be named **Transfer**, in any capitals. A file that already has one keeps it.

A charge (a fee or loan interest taken out of what arrives) goes under **Transfer charge**. It needs a real category of its own, and counts as spending there.

## Changing and deleting
- **Edit** opens the row where it is; **Update** keeps the change. You can also move an entry to another account here.
- **Make it a transfer…** and **Make it an ordinary entry…** list what the new record will not keep before you agree.
- **Delete** asks first. A transfer is taken out of both accounts. There is no undo yet.
- A reconciled entry asks again before it is changed or deleted.
- If the same entry was changed in another tab meanwhile, what you did not touch is kept as it now is. Where your change cannot be laid over the other one, the app says it was **changed elsewhere**: press **Cancel**, then **Edit** again. A delete or conversion asks again with the current values.

## Finding entries
**Search and filter** narrows by text, category, mark and dates. Filters stay, through editing and reloading, until you press **Clear**. If something you just added is hidden by them, the app says so. The balance beside each row is always that of the whole account.

Rows are listed newest first, 200 at a time (**Show more**).

## Warnings
A yellow box says when something needs a look: a closed account with a balance, entries dated before the account opened, money that may be counted twice, or a record pointing at something that is not there.

## Large registers
With several thousand entries, adding or changing one takes a moment, and the page says what it is doing. While an entry is being added you can go on typing in the new-entry window, and finish the next one with Enter; the rest of the page waits. While anything else is saved, the whole page waits and what you type then is not taken. If you try to close or reload the tab before a save has finished, the browser asks first.
