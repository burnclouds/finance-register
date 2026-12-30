# Google Drive (optional)

Flightlog can open one logbook file from Google Drive and save back into it. It is off until the one setting below, the client ID, is filled in. While it is off there is no Drive choice or button and nothing is asked of Google.

**Not yet tried against the real Google.** All tests use a pretend one. Try it first with a made-up logbook (see "First real try"), never a copy of your own.

## What it does

- **Open** (when it uses Drive) opens the file used last. **Open from Drive** on the start screen, **Choose another Drive file** under Files and tools on the Summary, or Open with no file remembered, show: a list of the logbook (JSON) files Flightlog can see in your Drive, newest first. What is already on the device is merged with the one you choose, after the usual review.
- **Which files it can see:** only files Flightlog saved to Drive. A file you uploaded or copied there yourself does not appear. To use such a file, get it onto the device, open it with **Open a file from this device**, then press **Save** with Drive in use; that makes a new file, which is the one to keep.
- **Save** (to Drive): rereads the Drive file, merges your changes in, and writes the same file. If someone saves at the same moment, it rereads and merges again. After writing it checks the file's list of versions. If it did go over someone's save, that version is kept in Drive and merged back, at the next save if need be. If it cannot check, or cannot merge, it says so. It does not write into a file that is not this logbook. With no file remembered on the device, such as a second device, it first looks through the files it can see for one holding this logbook, by what is in the file and not its name. One is saved into; with several you choose. With none, it asks before making `logbook.json` in My Drive. It looks again after you agree and again after making the file, in case another device was saving for the first time too. If two files then hold the logbook, it says so and asks which to use; choose the same one on every device. Neither is deleted. If Drive is slow to list a new file, a second one can still be missed.
- **Open <name> from Drive:** the last file, in one click. Only its ID, name and the ID of the logbook it held are kept in the browser, shared by the sheet, Classic and Strict versions. A file remembered for another logbook is passed over. Removing the logbook from the device forgets it. Signing out does not.
- **Old versions:** Google drops old versions of a file after about 30 days. Flightlog tells it to keep one for good at least every 30 days that you save. In Drive: right-click the file, then Manage versions.
- **Sign out of Google (all devices)** asks Google to withdraw the app's access for your whole account, so your other devices have to sign in again too. Removing the logbook from a device only forgets the sign-in there. Closing or reloading the page also forgets the sign-in, which lasts about an hour.
- **Save** and **Open** still work on local files as before.

The app asks only for the `drive.file` permission: files it makes. It cannot see the rest of your Drive.

## Setup (once)

Google renames these pages now and then; the names here may differ a little.

1. Go to <https://console.cloud.google.com/> and create a project, for example "Flightlog".
2. **APIs & Services, Library:** enable **Google Drive API**. No other API is needed.
3. **OAuth consent screen** (Google Auth Platform): user type *External*, app name, your email. Add the scope `https://www.googleapis.com/auth/drive.file`. While the app is in *Testing*, add each pilot's Google account under *Test users*.
4. **Credentials, Create credentials, OAuth client ID:** type *Web application*. Under *Authorized JavaScript origins* add both of these, exactly as written, with no path, no slash at the end and no `*`:

   - `https://static.burnclouds.net`
   - `https://burnclouds.github.io`

   No redirect address is needed. This gives the `clientId`. No API key and no project number are needed.
5. In each published version's folder (`sheet/` and `faa/`), on each of the two sites, edit `drive-config.json`. `classic/` holds only the redirect to `sheet/`, which has no app and needs no setting:

   ```json
   {
     "clientId": "….apps.googleusercontent.com"
   }
   ```

6. Open the app's page and a version. A device that already has the app may first need **Update ready**. The Drive buttons appear when the page is next opened or reloaded.

If the value is blank, Drive is off. If the file is missing or is not valid JSON (a missing quote, say), Drive is off too, but a device that has used Drive says that Drive cannot be used now, and offers another try or a file on the device. Other entries in the file, such as ones left from an earlier setup, are ignored. The client ID is public by design: anyone can read it in the page, and the list of origins in step 4 limits where it works. An origin is a whole site, so any other page published under the same one could ask you to sign in with this client ID. There is no client secret in this app; never put one in the file.

The two sites keep separate browser storage. To the app the second one is like a second device: open your logbook there first. **Save** to Drive then finds the same Drive file.

## Keeping the settings when publishing

The app ships an empty `drive-config.json`, so copying `app/` over the server **turns Drive off**. Either:

- leave that file out of the copy, for example `rsync -a --exclude drive-config.json app/ <server>/flightlog/sheet/`; with `--delete` too, the excluded file is still kept; or
- keep a filled copy outside this repository and copy it back into all three folders after each publish.

On GitHub Pages the filled file has to be part of what is published. Put it only in the published copy or branch, never in this repository's `app/`, which the tests require to be empty. Publishing the client ID is safe.

The file is not part of the app's version, so editing it needs no new `VERSION`. The app asks the server for it each time it is opened, and uses the last one it got when offline.

## With Drive off, the page's rules still name Google

The content security policy in `app/index.html` is fixed, so it allows the Google addresses below even while Drive is off. Nothing is asked of them then: no Google script is loaded and there is no button. This is accepted.

## If the web server sends its own Content-Security-Policy

Both that policy and the one in `app/index.html` must allow:

| For | Addresses |
|---|---|
| Scripts | `https://accounts.google.com/gsi/client` |
| Requests | `https://www.googleapis.com`, `https://oauth2.googleapis.com`, `https://accounts.google.com/gsi/` |
| Frames | `https://accounts.google.com/gsi/` |

A `Cross-Origin-Opener-Policy: same-origin` header would break the sign-in window; `same-origin-allow-popups` does not.

## First real try: what to look at

Run the whole trial with the **sample logbook**, not yours or a copy of it: in a private window or a separate browser profile, press **Try it with sample data** on the start screen. The button is there only while that browser has no logbook. Every device that presses it gets the same invented logbook. Open the browser's console (F12) while doing this.

1. On each of the two sites, the sign-in window opens and finishes. A message from Google about the *origin* points to step 4; a new origin can take a while to count.
2. With nothing in Drive yet, **Open from Drive** shows an empty list. Then **Save**, choosing **Google Drive** if asked, asks before making `logbook.json`.
3. Save, then look at the file and its Manage versions in Drive.
4. **The list and the second device.** **Open from Drive** on the start screen lists the file. On the other device or site, again in a browser with no logbook, press **Try it with sample data**, then **Save**, choosing **Google Drive** if asked: it must say the logbook was already in Drive, and Drive must still hold one file. If it asks to make a new file instead, cancel.
5. **After signing out.** Press **Sign out of Google**, sign in again, and check that the file is still listed. If it is not, do not make a new one: tell whoever maintains the app. There is no other way to give the app access to a file again.
6. **Two devices at once.** Open the same file on a computer and a phone and add a different flight on each. On the computer, developer tools, Network, set the speed to *Slow 3G* or *3G*. Press **Save** (to Drive) there, and while it says "Waiting for Google Drive", save on the phone. Then check:
   - in the computer's Network list, a `412` on the `PUT` followed by a second `PUT` shows that they did overlap; without one, try again with another flight on each;
   - open the file once more: both flights are in it;
   - in Drive, Manage versions lists a version for each save.
7. Watch for the message that a save could not be checked. If it comes with every save, Google's version list does not work as the app expects.
8. Sign out, and check the console for a blocked address.
9. **Does Google refuse an outdated write?** The app relies on this. Use the sample logbook's Drive file, and do this last: it overwrites the file. In the browser's developer tools (F12), Network tab, find a request to `www.googleapis.com/drive/v2/files/…`. Its address holds the file's ID, and its request headers an `Authorization` value. Paste this in the Console with those two filled in:

   ```js
   const auth = 'Bearer …', id = '…';
   const file = `drive/v2/files/${id}`, site = 'https://www.googleapis.com/';
   const { etag } = await (await fetch(`${site}${file}?fields=etag`, { cache: 'no-store', headers: { Authorization: auth } })).json();
   const put = async text => (await fetch(`${site}upload/${file}?uploadType=multipart`, {
     method: 'PUT', headers: { Authorization: auth, 'If-Match': etag, 'Content-Type': 'multipart/related; boundary=x' },
     body: `--x\r\nContent-Type: application/json\r\n\r\n{}\r\n--x\r\nContent-Type: application/json\r\n\r\n${text}\r\n--x--`,
   })).status;
   [await put('first'), await put('second')];
   ```

   The answer must be `[200, 412]`: the second write uses an outdated ETag. `[200, 200]` means Google ignores it, and only the check after each save protects you: tell whoever maintains the app. Do not share the `Authorization` value; it works for about an hour.
10. **Clean up before using your real logbook:** move every test file in Drive to the trash, empty the trash, press **Remove sample data…** in each browser that loaded it, and close the test windows. A test file made from your own logbook would be taken for it and merged into it; that is why the trial uses the sample.

## Messages

| Message | What to do |
|---|---|
| Sign-in window blocked | Try again; allow pop-ups for the site |
| Google could not be reached | Check the connection, or a blocker extension |
| Google Drive is busy | Wait a moment, try again |
| This account may not do that | Ask the file's owner for edit access, or use another file |
| No logbook file was found | Only files Flightlog saved to Drive are listed; open a local copy, then **Save** to Drive. Check the Google account |
| Could not be checked whether someone else saved | Your changes are in the file. If somebody may have saved at the same time, look in Manage versions |
| Written over a version, or "went over" one | It is kept under the revision named; the next save merges it, unless it is a different logbook |
| File not found, or in the trash | Restore it, choose another, or make a new one |
| The file is a different logbook | Choose another, or **Make a new file**, which first looks for this logbook's own file |
| More than one file for this logbook | Use the same one on every device. If one holds entries the other lacks, open the unwanted one with **Choose another Drive file** (under Files and tools on the Summary), then the one to keep the same way, then press **Save** (it writes to the last one opened). Only then move the unwanted one to the trash |
| Could not be checked whether another device made a file | Your save was made. If another device may have saved for the first time just then, look in Drive for a second `logbook.json` |
| Google Drive cannot be used now | `drive-config.json` could not be read. Check the connection and try again; if it stays, check the file on the server |

After any failure the changes are still on the device and still count as not saved. Trying again is safe, and a local save is offered.
