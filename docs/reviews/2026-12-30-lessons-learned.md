# Lessons learned, for the next app (2026-12-30)

From the handoffs, plans, brief, patterns, `AGENTS.md`, git log and today's reviews in this folder.

## What worked
- **Examples first.** The kit, Flightlog's code under `reference/` and `docs/patterns.md` settled saving, merging and offline use before they were built. Slices 4 to 7 were built in the 18 hours between commits `e459dfe` and `4738db7`. Reviews and the full test run were paused over the same stretch, so that speed is not all the kit's doing.
- **A short plan per slice, one implementer per task, one handoff per task.** The slice 4 to 8 plans are 1.4 to 3.8 KB each, and the handoffs record the judgement calls, which made later checking possible.
- **Pure logic apart from screens.** Money, matching and recurrence could be tested and reviewed with scripts.
- **Merge rules written and tested before any screen.** The kit review found no loss by merge itself between copies of one version, apart from a reconciled mark replaced without a warning. The trouble is mostly in rules that span several records, in Undo, and between app versions.
- **Real exports, redacted, early.** They showed stray quotes that a strict CSV reader refuses, and led to the header-checked repair rules.

## What to do differently

### Ask what the owner does by hand first
Several designs started heavier than needed and were cut back:
- Statement checkpoints with ending balances became chequebook reconciliation with a dated line, after it was built. Unused checks and a required `endingBalanceCents` remain.
- "A parent budget covers its subcategories" became independent lines, parent totals and Cover.
- An always-visible quick-add bar became a New entry window.

### Settle what money means before building
What counts as spending (transfer charges, refunds, uncategorised), rollover, and whether a budget is yearly or monthly in shape were set as defaults or changed by the owner along the way (Copy budget keeps the shape; Year review and History treat uncategorised money differently). Write one page of counting rules with examples and have the owner mark it up.

### Get real files before designing import
- Some CSV exports had no transaction ID, so the app makes row IDs, with limits the manual has to state.
- The owner's bank uses one ID across CSV, OFX, QFX and QBO, so record IDs could not depend on the format. This was settled after matching was built and needed a rework (slice 5 task 4).
- Redaction keeps equal IDs equal only within one run. Tried with invented data: CSV and OFX redacted together keep the same ID; redacted separately they get different ones. Redact all formats of one period in one run.

### List every way the same money can arrive
Manual entry, recurring rules, import, transfers and conversion all meet:
- A recurring item accepted or imported could double count; fixed in slice 7 task 2, with gaps left (unsynced devices, differing payees).
- Today's review found that rules made by the setup guide still miss the next import where the bank's payee carries a changing number, and that a moved entry can be imported twice.
- Two halves of a transfer imported from two accounts stay two entries until paired, so the outgoing half counts as spending and the incoming half as income; budget setup needed a pairing step.

Make a table of source against source before the second source is built.

### Design for two devices beyond single records
A rule over several records (a cover moving budget between two months' lines, an adjustment at reconciliation) does not survive a record-by-record merge. Use fixed IDs or derive the total from the records that describe the changes.

Fixed IDs have their own trap: undoing a never-saved record deletes the other device's copy with the same ID (saving and sync review, finding 1). Decide what Undo means across devices when choosing IDs.

### Treat every schema addition as a version change
Everything stayed at `schemaVersion` 1 while collections and groups were added, leaving "update every copy together" as the only guard. That is unsafe (kit review, H1).

### Use what data there is, and say what was used
The emergency predictor first answered "unknown" with fewer months than asked. It now averages the complete months there are and names them; "unknown" is left for none at all. This still fits the kit's "unknown is not zero": a missing figure is never shown as zero.

The same applies to budget setup: with under 8 months, a monthly bill is proposed as a fraction of its yearly cost (today's review, M2).

### Reviews and tests: do not leave them all to the end
- **Cost, from evidence.** The one earlier review of the save code (2026-12-29) found two false "saved" states the tests had passed over. Today's four reviews (model and import; budget and recurring; history and calculators; saving and sync) found 5 high, 10 medium and 11 low items, mostly confirmed, several in code that later slices had already built on. Implementers also met faults late: an import froze the page for about 5 s, and imported record IDs broke focus restoring.
- **Saved.** Fewer interruptions while the owner was still changing the design; some code reviewed early would have been thrown away (reconciliation). The sources give no measure of the time saved.
- **Full test run.** Postponing it saved little: single tasks were already running up to 741 tests across 33 files. `4738db7` was committed unreviewed with the full run not done.
- **Next time:** review money, merge and save code at the end of its slice, before anything is built on it; screens can wait. Run the whole suite at each commit.

### Keep publishing and editing apart
Reported by the main session, not recorded in a handoff: publishing while an agent was editing `app/` meant publishing the committed version instead. Related: the service-worker version step was once run while another task was in progress (slice 6 task 1). Publish from an export of a commit (`git archive HEAD app`), never from the working tree.

### Other habits worth keeping
- Write save and import tests first, from the failure cases, and check a test by breaking the guard it covers.
- Read a file again just before trusting what a review said about it.
- Check new screens in a real browser; the DOM stub can hide a crash.
- Still untried after all this: real file pickers, real Google, real devices. Try the platform parts in the first slice.
- Choose the app's own web address before real data or a Google client depends on a shared one.

## Put in the kit
1. A schema-change rule with a test that enforces it.
2. Git, a vendoring script and an exported version.
3. Offline update with its version tool and test.
4. Saving and sync with its lock, file list, baselines and leaving a dataset, after its review's fixes and a try with real pickers and Drive.
5. `applyMerge` with device values, baseline and a follow-up edit in one step.
6. Undo per change.
7. Tolerant CSV reading, then OFX as an optional module.
8. A redaction tool that handles all formats in one run.
9. A new-app starter: `CLAUDE.md`, `AGENTS.md`, handoff index, plan template, and the checklists above (counting rules, sources of the same money, two devices).

Details and file names are in [the kit review](2026-12-30-gonkulator-kit.md).

## Matching needs a review screen, not a tick box (owner, 2026-12-30)
The same problem came up twice: people matching in Flightlog and transfer pairing here. The first version proposed one
pair and, where another could fit, only said so. A reader needs, for each side, enough to recognise it; why it was
suggested; every other candidate to pick from; "not a match"; and manual choice. Uncertain ones come first, confident
ones can be accepted together, and choosing one takes it from the others.

**For the kit:** a match-review component. The app supplies the items, a candidate finder that returns reasons and a
confidence, and how to describe an item; the kit owns ranking, one-use-only choices, the list states and the screen.
Build it in this app first (slice 15) with the logic free of finance terms, then move it.
