Initial inspection found a zero guard in reversible. Test the lower-level turn too. Tests pending. Inbox absent.
Codex usage, 2026-12-31 10:22 EST: missing both windows and resets.

The zero bank row returned maybe before the import fix. The card command already excluded zero entries, but a direct turn inverted both splits. Both regressions now pass in the 13 budget transfer tests. Checked form and merge labels against UI code, consolidated directions and added help searches. Rebuilt help then service worker. Full suite running. Browser pending.
Codex usage, 2026-12-31 10:23 EST: missing both windows and resets.

All 78 test files ran. 75 passed outright. The worker tests exposed nested conflict markers around VERSION. Removed them and regenerated the stamp (8e8c20ed8ae0). On rerun 13 worker tests passed. Three checks still need a host allowing child processes. Run node --test tests/*.test.js there. slice-14 and slice-16-format could not launch sh for historical builds and sw could not launch Node for stamp repeatability (EPERM). git diff --check passed. No browser check or open design decisions. Uncommitted.
Codex usage, 2026-12-31 10:23 EST: missing both windows and resets.
