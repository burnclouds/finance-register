# Undo
On a device without a register, check the account names, entry dates and counts of entries, categories and transfers, then press **Open**. In a merge or replacement review, expand **Paired into transfers** to see both accounts, the date and amount. The two bank rows now form one transfer. The file keeps their history. Expand the separate deletion list to check actual deletions.

There are two kinds of Undo. Neither changes a file: save afterwards with **Quick Save**.

## How to undo one change
Press the yellow count beside **Quick Save**. Each change not yet in the saved file is listed, with an **Undo** where it can be undone. Undo needs a file that **Quick Save** writes to.

**Undone means as if never done.**
- A record goes back exactly as the saved file has it. Something added since your last save is taken out altogether, not kept as a deleted record.
- So what another device did stands. If you and another device both accepted the same bill, typed the same month's budget or imported the same bank row, and you undo yours, theirs stays.
- If another file, or a downloaded copy, already holds what you undid, merging it brings it back, and the review shows it.

Particular cases:
- A repeating item you accepted, or said an entry was, since your last save is **due again**, not listed under **Skipped**. The question says so when that will happen. A skipped item that you brought back since your last save goes back to **Skipped**.
- An import is taken back as one step. Entries it added are removed, so importing the same file again treats those rows as new. An entry it added again after you had deleted it is marked deleted instead, so that it is not added a third time.
- An account or category you added is taken out. It is kept as a deleted record if a deleted entry still names it, and the Undo is refused while a live one does.
- An import that moved an account's starting balance moves it back. Undo the import before undoing the account's own change.
- A cover you added is removed, and both categories are as before.
- A changed schedule cannot be undone while an unsaved entry stands for a date only the new schedule has. Undo that entry first; the message names its date.

## How to undo the last step
**Undo** in the **File** menu puts the data back as it was just before the last register change, **Open a file**, Quick Save merge, restore or **Replace all data**, until the next change or save. Bank entries added again in the same step go too.

- After undoing a merge, the file still holds what was merged, so the next save or opening offers it again.
- Undoing **Replace all data**, or opening a file over an empty register, also puts back where **Quick Save** writes.
- Undoing the opening of a file on a device that had no register leaves none. Everything the app keeps in this browser for it goes, including anything half typed, in every tab. The question says so first.

## Version and build
The last line of the **File** menu reads like "Version 0.0.1.3fa8df43269d". The first screen, which has no File menu, shows it too.

- **0.0.1** is the app's version. It stays there until the app is public.
- The part after it is the **build**. It changes whenever any file of the app changes, so it tells you which copy this device is running. Quote it when reporting a fault.
- After an update is put on the server, the old build is shown until you choose to take the new one.

### Check for a new version
Tap the version line (or move to it and press Enter). The app asks the server now, and says below the line what happened:

| It says | What it means |
|---|---|
| **Checking for a new version…** / **Downloading it…** | Wait. |
| **This is the latest version.** | The server answered and had nothing newer. |
| **A new version is ready.** | Press **Update ready**. It refuses under the same rules as the button at the top of the screen ([Offline use and updates](register.md#offline-use-and-updates)). |
| **A new version of the app is now in use.** | This page is the old one. Press **Reload**. |
| **…could not be downloaded whole.** | The server’s files are incomplete or changing. You keep what you have; try again later. |
| **You are offline** / **The check failed** | Nothing was learned about the server. |
| **No check can be made** | There is no offline copy here (a plain http address, or a browser that does not allow one). Reload the page. |
