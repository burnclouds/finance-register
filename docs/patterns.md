# Patterns carried over from Flightlog

The Flightlog code was copied here on 2026-12-27 and has since been removed from this repository. It was written for logbook entries: reuse the technique, not the fields.

## Storage and saving
- The device copy lives in IndexedDB and every change is stored at once (`js/store.js`).
- A JSON file the owner keeps is the portable copy (`js/main.js`, `js/files.js`). Open always merges, never replaces. Header and menus follow `gonkulator-kit/docs/file-menu-pattern.md` (amended 2026-12-29): **Quick Save** in the header, Open and Save as in the File menu.
- Save goes to Google Drive or to a file on this device; the choice is remembered (`js/where.js`).
- Merge is by record ID and change time, with deletion marks so deleted entries stay deleted (`js/merge.js`, `js/keep.js`).
- **Extension for Finance Register (amended 2026-12-29):** merge is by field group (transfer sides, account status), in the Gonkulator Kit. See `gonkulator-kit/docs/sync-and-merge.md`, which also covers file identity, review before commit, and Replace.

## Showing what is saved and synced
- **Save** button: blue when saved, yellow with unsaved changes, green with a disk icon while saving, then fading green to blue after a Drive save (`css/app.css`).
- An orange "N unsaved changes" chip opens the list, with **Undo** per change (`js/undo.js`, `js/ui/unsaved.js`).
- A separate "last saved" record for each destination, so "All changes saved" is true for the place Save goes (`js/store.js`).
- Overdue outline and phone bar after 20 changes or 15 minutes (`js/nudge.js`); offline chip when Save goes to Drive.
- Save and Open name anything written over, left out or put back (`js/overwritten.js`).
- Offline app and "Update ready" (`app/sw.js`, `js/update.js`).

## Google Drive
`docs/GOOGLE-DRIVE.md`, `js/drive.js`, `js/drivebook.js`, `js/ui/drivefiles.js`, `tests/fakedrive.js`. Permission `drive.file` only; client ID in `drive-config.json` (public, never a secret; blank in the repository); `If-Match` writes and a revision check catch two devices saving at once. A new app needs its own Google Cloud client and origins. Flightlog's own note says Drive had not been tried against real Google when written.

## Nextcloud
**Status: Phase 2 (out of scope for v1).**
**Flightlog has no Nextcloud API code.** It only works with files in a folder the Nextcloud client syncs, and on the owner's Android phone the browser could open such a file but not save over it (tested 2026-12-24). A direct connection would be new work:
- WebDAV at `https://<host>/remote.php/dav/files/<user>/<path>`: `GET`, `PUT` with `If-Match` on the ETag, `PROPFIND` to list.
- Sign-in with an app password, which would be stored on the device: decide how.
- A browser app on another origin is normally blocked by CORS. Serving the app from the Nextcloud's own origin, a reverse-proxy header rule, or a Nextcloud app are the choices.
These points are from general knowledge: check them against the Nextcloud developer documentation and the owner's server before designing.
