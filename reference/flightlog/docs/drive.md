# Google Drive (optional)

[Contents](index.md) · [Previous: Saving, opening and merging](saving.md) · [Next: Flights and the new flight form](flights.md)

Flightlog can keep one logbook file in your Google Drive and save into it from any device. This is optional. Until it is set up, there are no Drive choices or buttons and the app asks nothing of Google. Setting it up needs a Google account and some one-time steps, done by whoever hosts the app.

## What it does

- When **Open** and **Save** use Google Drive (see [Saving, opening and merging](saving.md)), **Open** opens the Drive file you used last, and **Save** writes to it. With no file remembered, **Open** shows a list of the logbook files Flightlog can see in your Drive, newest first. Choose one. What is already on the device is merged with it, after the same review as for a file on the device.
- **Save** to Drive rereads the Drive file, merges your changes into it, and writes the file. If someone saves at the same moment, it reads and merges again before writing. Flightlog does not write into a file that is not this logbook.
- **Choose another Drive file**, under **Files and tools** on the Summary page, shows the list again.
- The first screen, before there is a logbook, has **Open from Drive**.
- After a save to Drive the **Save** button is green for a moment. Offline, the header says that saving to Drive needs a connection.
- **Stop** appears while Flightlog waits for Google. Pressing it stops the wait.
- **Sign out of Google (all devices)**, under **Files and tools**, asks Google to withdraw Flightlog's access to your Drive for your whole account. Your other devices then have to sign in again too. Removing the logbook from one device does not sign out.

## When Google Drive cannot be used

If this device saves to Google Drive and Flightlog cannot read its Drive settings from the site, for example with a poor connection, the header says **Google Drive cannot be used now**. **Open** and **Save** then do nothing by themselves: they offer **Try again**, or a file on this device. A file saved on this device does not change Google Drive, and the header goes on counting what Drive lacks. Press **Save** again when Drive can be used.

If you use Drive in one version and it is not set up in the other, that other version uses this device, and its header says so.

## Which files it can see

Flightlog asks Google for access only to files it makes. It cannot see the rest of your Drive. A logbook file you copied into Drive yourself does not appear in the list. To use such a file, open it with **Open a file from this device**, then press **Save** with Google Drive in use: that makes a new file in Drive, which is the one to keep.

## When there is no file yet

With no file remembered on this device, **Save** to Drive first looks through the files it can see for one that holds this logbook. It looks inside the files, not at their names. If one is found, it is used. If more than one is found, you choose one. If none is found, Flightlog asks before it makes a new `logbook.json` in My Drive.

If two files end up holding the same logbook, for example because two devices saved for the first time at once, Flightlog says so and asks which to use. Use the same file on every device. Neither file is deleted, and nothing is removed for you.

## Old versions

Google keeps old versions of a file for about 30 days. Flightlog asks Google to keep the version it has just saved, at least once in every 30 days that you save. If a Drive save went over a save someone else had just made, that other version stays in Drive and is merged back at the next save. To see versions, right-click the file in Google Drive and choose **Manage versions**.

If Flightlog cannot check whether another save happened, or cannot merge, it says so and tells you where to look.

## The two versions

The modern and Strict versions both work with Drive, and remember the same file and the same choice between Drive and this device. Each version's folder has its own copy of the setting that turns Drive on.

## Your data

Your logbook is in your Drive file, and in this browser. Drive is one more place it is kept. Anyone who can open that Google account can open the file, as with any file in Drive.
