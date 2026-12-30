# Task Spec — Slice 3: Files, Quick Save, Undo, Offline, Drive

**Status:** Owner approved starting it, 2026-12-29. Sonnet implements, fresh subagent per task; A fresh Sonnet subagent reviews each data-safety task; Opus only for problem solving.

**Read first:** `AGENTS.md`; the design spec; `gonkulator-kit/docs/sync-and-merge.md`, `file-menu-pattern.md`, `manifest-contract.md`; the 1B and Slice 2 handoffs.

## 3A — Kit speed (kit only)
One add must stay quick on a large file (today about 3 s at 20,000 entries, 0.7 s at 5,000). Target under 0.3 s at 20,000 entries in Node with the memory backend. No safety check may be lost: a change from another tab is still seen, stored data that is damaged is still refused, and every written record is still validated. Public API unchanged.

## 3A2 — Register follow-ups (app only)
1. Refuse an account name already used (any status) or a category name already used under the same parent; ignore case and outer spaces. A merge can still produce two: list them as a warning.
2. Closing an account with a balance offers: move it by transfer to another open account, record an adjustment entry, close anyway, or cancel. Transfer or adjustment and the close are one write.
3. A payee matching an account name stays a transfer (no change).
4. Keys typed while a write runs must not be lost or land in another box.
5. Repository tests for the screen paths the last review fixed (autofilled splits, delete and convert freshness, storage notice).

## 3B — Open, merge and save
Header and File menu (check Flightlog's current code first), Quick Save to a file on this device, Save as, Save a copy with a copy marker (kit envelope field), Open with a merge review, Restore selected records, Replace with backup. Unsaved-changes chip, list and per-change Undo. No "saved" card or message.
**Acceptance:** every check in the 1B handoff's call table is wired, each with a test; the review also names bank IDs on deleted records and re-adds not made.

## 3C — Offline
Service worker named for this app and folder, "Update ready", nothing typed is lost.

## 3D — Google Drive
`drive.file`, write only if unchanged since read, merge and review first; built against a fake Drive. A real try needs the web address and a Google client, both from the owner.
