# Handoff: save button state fixes from the 3B-1 review

**Date:** 2026-12-29
**Status:** M1, M2, S1, the 3B-1 parts of S4 and the Save as minor fixed test-first. Not reviewed, not committed, not tried with real pickers or in a browser. [Review](review-3b1-3a2-slice2-2026-12-29.md).

## Changes
- `app/js/saving.js`
  - M1: confirming an Open review reads the file again inside the lock. Different text gives a new review (`changed`), merging nothing; empty or unreadable is refused (`empty-file`, `unreadable`). This also covers a file not saved to before, so a stale reading never becomes the baseline or target.
  - M2: Open marks a known file pending with Quick Save's test (copy, another register, behind the last synced text) or when it is refused or unreadable, then calls `changed()`.
  - Save as onto a known file: it is found before the first read, so a failed read marks it. A non-empty known file is also tested, and marked if it lacks the data.
- `app/js/review.js`, S1: `fileLacks` items get `deleted: true` when the file lost a deletion (`missing` says whether the record is absent altogether). A record edited after its deletion is not one.
- `app/js/savewording.js`: a "Deletions the file has lost" list and intro line.
- `docs/manual/register.md`: when the button turns yellow; the file changing under Open; lost deletions.
- `ui/` files unchanged.

## Tests
- `tests/slice-3b1.test.js`: new tests at the end (seen failing first, apart from three that already passed: "only holds more, then cancel, stays blue", "rolled back, then confirm, leaves it yellow" and "changed again after its deletion"). 96/96.
- `slice-3b1-screens` 20/20, `slice-3a2` 19/19, `slice-2` 18/18, `slice-2-screens` 18/18, `slice-1` 88/88. That is every file in `tests/`, run one at a time (more than the closest tests asked for). Another task was editing meanwhile, so results for its files are a snapshot.
- The review's reproductions now show yellow. The original `repro.mjs` stops at R2 with an assertion, because confirm now returns a new review instead of `done`; R2 and R3 were checked with a copy that accepts that (`fix-save/repro2.mjs` in the session scratchpad).
- Not tried in a browser.

## Open points
- A marked file stays yellow until a verified write, or a confirmed Open of a good version, even if the file is put right by other means.
- Start-up does not read the target, so a file spoiled while the app was closed is noticed only at the next Open, Quick Save or Save as.
- The app still cannot see a change made to the file between those reads.

## Lessons for the shared kit
- Text read for a review is a snapshot: read the source again inside the lock before merging it or recording it as a baseline.
- Every path that reads a known target (open, save, save as, refusals and failed reads too) must run the same "does it still hold the data" test and mark it.
- Identify a known file before the first read that can fail.
- A deletion mark is content: a "what did the file lose" check must compare `deletedAt`, not only the change times.

## Next step
A Sonnet review of these fixes with the other fix task, then real pickers.
