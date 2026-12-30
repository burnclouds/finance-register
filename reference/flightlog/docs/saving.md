# Saving, opening and merging

[Contents](index.md) · [Previous: Two versions](versions.md) · [Next: Google Drive](drive.md)

Your logbook lives in this browser, and in the file you save. This chapter covers moving it between the two, and between devices.

## Open and Save

The header has two file buttons, **Open** and **Save**. Each works either with **Google Drive** or with **a file on this device**:

- Where Google Drive is not set up for the site, they always use this device.
- Where it is set up and this device has used a Drive file before, they use Google Drive.
- Where it is set up and nothing is remembered, the press asks **Google Drive** or **A file on this device** (or **Cancel**). The answer is remembered on this device, for both versions.

The header says where **Save** will write, such as **Saves to logbook.json in Google Drive** or **Save downloads logbook.json**. If another tab or version changes this, the header follows. To change between Drive and this device, use **Use Google Drive for Open and Save** or **Use this device for Open and Save** under **Files and tools** on the Summary page.

With Drive, **Open** opens the file you used last (or lists the files if there is none), and **Save** rereads that file, merges and writes it. See [Google Drive](drive.md).

## Files and tools

The **Files and tools** section on the Summary page has:

- **Open a file from this device** and **Save to a file on this device**, whatever the header buttons use. The save button names the file it writes, or says that it downloads `logbook.json` or asks which file.
- **Choose another Drive file**, and **Sign out of Google (all devices)** when signed in (only where Drive is set up). Once a Drive file has been opened or saved, **Open** and **Save** use Google Drive.
- The two buttons that change what **Open** and **Save** use (only where Drive is set up).
- In the modern version, **Import, export and convert**, **Three-file converter** and [**Flight calculator**](calculator.md).

## Saving to a file on this device

- **In a browser that can save over a file** (such as Chrome or Edge on a computer), choose the file once. After that, **Save** writes straight into it. The header says **Saves to** that file's name.
- **Elsewhere**, **Save** downloads `logbook.json`. Your downloaded copy holds only what this device has. If the file may have changed elsewhere, open it first, then save. To make a download replace your original, turn on **Ask where to save each file** in your browser's download settings.
- If the browser can save over files but you have not chosen one yet, Flightlog asks: **Open my file** (choose the file you already have, and merge it in) or **Download a copy**.

After a download, Flightlog asks you to confirm **Check the download**. Press **Yes, the file is saved** once it is. Until you do, the logbook counts as not saved.

The header counts the changes that are not yet saved (see [Unsaved changes](#unsaved-changes)). It counts for the place where **Save** writes:

- **With Google Drive**, a change counts as saved once it is in the Drive file. Opening or saving a file on this device does not change the count, so press **Save** as well.
- **With a file on this device**, a change counts as saved once it is in a file you opened or saved here. A save to Google Drive does not change that count.

If Flightlog does not know what the Drive file holds, the header says how many entries are **not known to be in Google Drive**. This happens before the first save or open with Drive, and once after updating from an earlier version, which did not keep this record. Nothing is wrong: press **Save** once.

The same can happen when you change to **Use this device for Open and Save** after an earlier version saved to Google Drive: every entry then counts as unsaved until you save or open a file on this device once.

## Unsaved changes

The **Save** button shows how things stand:

- **Blue:** nothing is unsaved. The header says **All changes saved**.
- **Yellow:** something is not saved yet. An orange button beside it says how many changes, such as **3 unsaved changes**, or **Undone or removed, not saved yet** (see [below](#undoing-a-change)).
- **Green with a floppy disk:** a save is under way. After a save to Google Drive the button stays green and fades back to blue in 18 seconds.
- **With an outline:** a save is overdue, after 20 unsaved changes or 15 minutes. On a phone a bar at the foot of the page says so too, with **Save** and **Later**. **Later** starts both counts again. When **Save** uses Google Drive, saving a file on this device does not end the wait.

When **Save** uses Google Drive and the device is offline, the header says that saving to Drive needs a connection. Your changes stay on the device until then.

Press the orange button to see **Changes since your last save**, the latest first. Each line says **Added**, **Changed** or **Deleted**, and what it is. A changed entry shows each field as it was at the last save and as it is now. Flights, aircraft, airports, people, prior experience and your pilot details are listed, whether you made the change, or it came from an import or from opening another copy. Entries marked or restored with **Not mine** on the import page share one line. A long list shows 50 at a time, and has a box to find a change by date, airport, tail number or words such as "deleted".

### Undoing a change

Press **Undo** on a line:

- **Added** flight or prior experience: the entry is taken out of the logbook. A window first shows all that it holds. Press **Take it out**, or **Keep it**. It goes from your other copies too when you merge them.
- **Changed:** the entry gets back all the values it had at the last save. A window first shows both. Press **Put it back**, or **Keep it**. The values under **Now** are then gone, also from your other copies when you merge them. If no pilot details were in your last save, undoing them leaves them blank.
- **Deleted:** the entry comes back as it was at the last save.

If the undo of a change or a deletion may leave a flight in the logbook twice, for example because you typed it again, a window says so first and names the other flight.

A new aircraft, airport or person has no **Undo**, and its line says why. Another device may have added the same one and logged a flight with it, and taking it out here would take it from that flight too. One that nothing uses does no harm.

An undo stays undone when you later open or save to a copy that still has the change. If the same entry was edited again in another copy after the change you undid, that later edit counts, as with any merge. An undo cannot itself be undone.

An undo is refused, with the reason, when it cannot be done completely:

- An airport's new other code that a new flight uses stays until that flight is undone. The message names the flight. If the flight was already in your last save, the code stays.
- A flight comes back only when its aircraft, people and airports are in the logbook. Undo their deletion first.
- An airport comes back only while no other airport has one of its codes.
- If the entry was changed or saved in another tab after the list was shown, nothing is undone, and the list is drawn again.
- If you have begun to edit the flight, save or cancel that first.

A renamed airport is listed without **Undo**, since a rename changes two airports. It links to [the steps that undo a rename](airports.md#renamed-airports).

If Flightlog has no record of your last save, the list says how many entries there are and offers no **Undo**: it cannot tell a new flight from one that is safely in your file.

An undo has to be saved too. The file, or another copy, may still have what you undid, for example if a save got there but its answer was lost. So when nothing else is left to save, the header says **Undone or removed, not saved yet**, and the list says that there is nothing left to undo. The same goes for an entry you added and deleted again before saving. Press **Save**, and your other devices follow it.

## Opening files

Opening a file merges it with what this device holds. Nothing is lost by opening a file:

- If anything would change, a **Review changes before merging** list appears first. Press **Cancel** to leave everything as it was, or **Merge**.
- A record changed in both places is kept from the newer change. The merge report lists what was replaced, removed or changed. If this device's change is the newer one and the file holds something else than at your last save, the report shows what was **Not taken from the file**.
- Where two changes were made at the same moment, this device keeps its own version, and the file is not changed. The report lists them so you can edit the entry.

With a logbook already on this device, you can choose several files at once:

- **One logbook file** becomes the file that **Save** to this device writes to.
- **Several files** are all merged after one review. The file that **Save** writes to stays as it was. A file that cannot be merged (not a logbook, or a different logbook) is named under **Refused files**; the others are merged. If the files do not have the same [options](hours.md) in them, an option somebody has set is kept over one left as it comes, and the report says which.

## Moving flights between devices

The easiest way is Google Drive, where it is set up: press **Save** on one device and **Open** on the other.

Without it, press **Save** on the phone and move the downloaded file to the computer. A file downloaded by a phone is usually named `logbook.json`, like your main file, so give it another name. On the computer, open your main file and the phone's file **together** (select both at once), or open the phone's file first and your main file last. Then press **Save**. Opening the phone's file on its own makes it the file that **Save** writes to; open your main file afterwards to set that right.

Copies that an earlier version made with **Share**, named `logbook-phone-…`, can still be opened. Such a copy is never the file to save over.

## Merge reports

After opening files, a save over a file, or a Google Drive action, the app may show any of these sections:

- **Replaced by a newer change**: a record was updated, with the old and new values side by side.
- **Removed**: a record was deleted in the other copy and is gone now.
- **Not taken from the file** (after opening files): the file held something else than when you last saved or opened your logbook here, and this device's change is newer. It shows what the file has and what is kept here, what stays out because you deleted it here, and what was deleted in the file but stays because you changed it here later. The next save into that file writes over what it has. If you want what the file has, enter it again. An older copy of your logbook can list your own earlier values, and so can a file for which Flightlog has no record of your last save.
- **Written over in the file** (after a save): the file held something else than at your last save, because another device changed it or an earlier save got there without an answer, and this device's change or undo was newer. It shows what the file held and what it holds now, what was taken out of it, and what another device had deleted in it but you changed here later, so it was put back. If you want the other values, enter them again. If an entry should stay deleted, delete it again. If Flightlog has no record of your last save, your own changes may be listed too.
- **Changed differently in two places at the same moment**: both copies changed the same record. This device keeps its version, or the file keeps its version after a save; the report names which.
- **Taken out again**: a value you had taken out, and which a copy you merged still had, has been taken out again. Put it back if you want it.
- **Not kept from an airport**: an airport was taken out because it was renamed, and these values of it are not on the airport it is now. It also names any code that flights use and no airport has any more, with the number of flights. Note what you still need and enter it again (see [Airports](airports.md#renamed-airports)).
- **One code for two airports**: two airports now hold the same code. Both are kept. To settle it, edit the first airport under **Summary** and take the code out of **Other codes** (see [Airports](airports.md)).
- **Possible duplicates**: flights that a merge may have made two of, so that every total counts them twice. Nothing is removed. If one is a duplicate, delete the extra copy under **Flights**. In the modern version the list appears after opening files, a save over a file, and a Google Drive save. The Strict version shows it only after opening several files at once.
- **One imported entry on two flights**: two flights came from the same Garmin or ForeFlight entry. Both are kept. If they are one flight, delete the extra copy. If they are two, undo the wrong match on the import page (see [Import and export](import-export.md)).

Merging the same file twice changes nothing.

## Removing the logbook from this device

**Remove logbook from this device…** is on the Summary page. It removes this device's copy, any half-typed flight, and the record of the last Google Drive file. Both versions share that copy, so it goes for both.

Before removing, the dialog says how many changes are not in any saved file and will be lost. It also says how many are in another saved file but not where **Save** writes. It offers **Save first**. Close other Flightlog tabs of either version first: saving in one of them can put the logbook back. Files you have saved are not touched. Google Drive sign-in is not signed out, so your other devices are not affected.

## Other tabs and windows

Flightlog checks for changes when you come back to its tab. If another tab has saved or merged, the page is drawn again with the newer logbook. A flight form you are typing in is not replaced: it keeps what you typed, and the save tells you if the flight changed under it.
