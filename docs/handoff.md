# Handoffs

## Open

- [Redaction `--repair-quotes` fix](handoff/redact-quotes-2026-12-29.md): quote bugs and edge cases fixed, 79 tests, reviewed, no must-fix; not committed.
- [Redaction script](../tools/redact/README.md): built and leak-tested 2026-12-29 (48 tests); owner to run on own exports, outside the Nextcloud folder. Samples feed Slice 5 (bank import).
- 3B-1: yellow-button must-fix done (73 + 20 tests). Left: opening a rolled-back target then cancelling leaves blue. Next: 3B-2.
- [Slice 3 task 3B-1](handoff/slice-3b1-2026-12-29.md): Open, Quick Save, Save as, Save a copy logic and screens built, tested and checked in headless Chromium; review next, then real pickers.
- [Slice 3 files, save and sync](superpowers/plans/2026-12-29-slice-3-files-save-sync.md): 3A and 3A2 done and reviewed 2026-12-29; 3B-1 kit work built (kit 0.3.0, copied into app; kit 136/136, app 143/143), Sonnet review: one must-fix (Remove could erase another tab's entry), fixed; kit 139/139. Include the fix in the 3B-1 review. Three choices decided; app logic and screens built. Owner choices recorded in `superpowers/plans/2026-12-29-slice-3b-open-merge-save.md`.
- [Slice 3 task 3A2](handoff/slice-3a2-2026-12-29.md): register follow-ups built and tested; not reviewed.
- [Slice 2 accounts and register](handoff/slice-2-2026-12-29.md): tasks 2A and 2B built and reviewed; six must-fix items fixed, fixes not re-reviewed. [Plan](superpowers/plans/2026-12-29-slice-2-accounts-and-register.md).
- [Slice 1 task 1B](handoff/slice-1b-2026-12-29.md): money, schema and vendored kit built, 88/88 tests with fixes from two reviews and owner changes; all fixes reviewed, closed 2026-12-29. Holds requirements for Slices 3 and 5.
- [Design and decisions](handoff/design-2026-12-28.md): v1 decisions finalized; Slice 1 closed 2026-12-29; Slice 2 next.

- Future kit pattern (owner, 2026-12-29, not scheduled): gonkulator-kit should anticipate malformed CSV and imported files. Start from the [redaction quote notes](handoff/redact-quotes-2026-12-29.md); apply in Slice 5 (bank import) first.

## Closed

- [Project set up](handoff/setup-2026-12-27.md): superseded by design handoff (2026-12-28).
