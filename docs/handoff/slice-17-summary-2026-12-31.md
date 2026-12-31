# Slice 17 · Suggestions and budget summary

## Decisions and failing tests

Added decisions 6 and 7 to the setup plan over the existing uncommitted mapping work. BACKLOG-add.md was absent. The new payee vote and spending total assertions failed as expected when run directly with Node. Full suite deferred until implementation. Next step was to connect both previews. No model switch or independent review.

Codex usage, 2026-12-31 12:42 EST: missing /status, both windows and resets unknown.

## Implementation and checks

Device exceptions win over shared choices. The latest usable single category per payee votes across both signs. Two thirds wins even with fewer than three votes. Name matching uses existing categories only. The import preview test now checks the suggested category before confirmation and both saved rows after it.

Step five uses actual cents and the existing draft and write calculations. Root group and spending and income totals include each proposed line once. Kept and omitted lines contribute only to the historical column. Names expand inline. The small-screen grid puts the two figures below the name. Manual, help and worker version rebuilt.

Ran all 79 files directly with Node. After reruns 76 passed. slice-14.test.js and slice-16-format.test.js cannot spawn sh for historical archives. sw.test.js cannot spawn Node for its temporary build. All three report EPERM. Help, import, learning, bank and setup checks passed. Diff whitespace checked. No commit or push. Next check actual 320 px wrapping, focus and draft reload in a browser and rerun the three blocked files outside the sandbox. No open owner decision.

Codex usage, 2026-12-31 12:43 EST: missing /status, both windows and resets unknown.

## Phone layout and File Help

Setup and Help regression tests failed before implementation. Compact buttons open a label editor in setup and import. Unresolved groups come first by count. Confirmation requires revealing all labels. File Help follows navigation. Updated three chapters and rebuilt Help and the worker with tools/sw-version.mjs, the version script present here. The task inbox was absent.

Ran all 79 files directly with Node. 76 passed, slice-14 and slice-16-format could not spawn sh and sw could not spawn Node (EPERM). After tightening pagination and collapsing import totals, reran setup, import, category learning, Help and bank categories successfully. Diff whitespace passed. Firefox produced no screenshot. Next check wrapping and focus at 320 px on a phone and rerun the three blocked checks outside the sandbox. No open decisions or model switch. No commit or push.

Codex usage, 2026-12-31 EST: missing owner /status reading and checkpoint time, windows and resets unknown.

## Follow-up tests
Added card review and Bitcoin placement checks. Both screen files failed before implementation. Full run pending. Inbox absent.
Codex usage, 2026-12-31 EST: missing reading and time, windows and resets unknown.

## Step five and Bitcoin follow-up
Step five checks live credit-card expense parts for the source year, excluding transfers. Each positive net needs review before Write. The account action uses the reversal dialog. Exclusions collapse with a count. Rows show existing amounts and use category management dialogs plus a confirmed, stale-checked annual and monthly removal. Bitcoin fields move together under cash or beside the existing account picker. Updated manual, rebuilt Help and ran sw-version.

Ran all 79 files directly with Node. 76 passed. Sandbox EPERM blocked sh in slice-14 and slice-16-format and Node in sw. Setup, account import and Help reruns passed, including confirmed removal. Diff whitespace clean. Firefox produced no screenshot. Next check at 320 px and rerun blocked tests outside sandbox. No open design decisions.

Codex usage, 2026-12-31 13:02 EST: missing owner /status reading, windows and resets unknown.

## File review tests
Inbox absent. First-open and paired title checks failed in slice-3b1-screens. Full run pending. Next change presentation only. No open decision.
Codex usage, 2026-12-31 EST: missing time and reading, windows and resets unknown.

## First open and transfer history
Adoption shows live accounts, counts and dates. Merge and replacement group conversion links by transfer and collapse history. Restore distinguishes linked rows and preserves selection. Unsaved and Undo wording uses transfer links. No stored record changes. Updated saving manual, regenerated Help and ran sw-version. Inbox absent.

Ran all 79 files individually with Node. Fixed Undo name shadowing and updated stale comparison and history expectations. Reran slice-3b1-screens, slice-3b1, slice-3b2, slice-3b3, reverse-card, help and slice-9-undo successfully. 76 files passed across runs. Sandbox EPERM blocked sh in slice-14 and slice-16-format and Node in sw. Diff whitespace clean. Next verify native disclosure controls and wrapping at 320 px in a browser and rerun blocked tests outside sandbox. No open owner decisions, model switch, commit or push.
Codex usage, 2026-12-31 13:06 EST: missing owner /status reading, windows and resets unknown.

## Summary width
Full-width disclosures, year headings and labelled figures, child description indentation. Updated manual and Help. Setup screens, setup logic, Help and diff check passed. Ran sw-version. Full suite skipped per workflow. Inbox absent. No open decisions. Next check long names and million-dollar amounts at 320px in browser.
Codex usage, 2026-12-31 13:22 EST: missing reading, windows and resets unknown.
