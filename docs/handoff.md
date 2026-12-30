# Handoffs

## Open

- [Review fixes: leave register and new entry](handoff/fix-review-c-2026-12-29.md): one must-fix, three should-fix, one minor fixed; committed 2026-12-29. Not yet tried with real pickers.

- [Start new, Open another, Remove data](handoff/leave-register-2026-12-29.md): built, main-session read, not independently reviewed, not committed. Open: old data stays in the browser after Start new or Open another; kit has no one-transaction swap (settle before 3B-2 Undo).

- [Transfer quick search](handoff/transfer-search-2026-12-29.md): built, main-session spot check only, not committed.

- [New-entry pop-up and locked Transfer category](handoff/new-entry-popup-2026-12-29.md): built, main-session check done (diff partly read, tests pass), not committed. Open for owner: block an existing "Transfer" category on ordinary entries, or leave to Slice 4.

- [Reviews of 3B-1, 3A2, Slice 2 fixes](handoff/review-3b1-3a2-slice2-2026-12-29.md): must-fix and should-fix items fixed and reviewed by the main session, not committed ([save state](handoff/fix-save-state-2026-12-29.md), [close and scroll](handoff/fix-close-scroll-2026-12-29.md)); four minor items open. Next: real file pickers, then 3B-2. Supersedes "review next" and "not reviewed" notes below.

- [Redaction `--repair-quotes` fix](handoff/redact-quotes-2026-12-29.md): quote bugs and edge cases fixed, 79 tests, reviewed, no must-fix; committed in 7fb0abe.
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
