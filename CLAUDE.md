# Project: Finance Register (working name)

A personal finance web app: a register for each account and a category budget. Plain HTML, CSS and JavaScript; data in JSON files the owner keeps; served from a static web server; works offline. **Status: design locked 2026-12-28; Slices 1 and 2 built and reviewed; Slices 3 to 7 built and committed (f007024), not reviewed, full test suite not run, Google Drive untried with real Google; Slice 8 (history charts) in progress; reviews paused until the implementation is solid.**

- Requirements: `docs/brief.md`
- Patterns taken from Flightlog (saving, sync, Drive, Nextcloud): `docs/patterns.md`
- Initial v1 design spec: `docs/superpowers/plans/2026-12-28-finance-register-design.md`
- Slice 1 draft task spec: `docs/superpowers/plans/2026-12-28-slice-1-store-and-merge.md`
- Workflow and model split: `AGENTS.md`
- Do NOT import flight or logbook content, professional cybersecurity content, AWANA material, radio or home-lab configs, or fiction. `reference/flightlog/` is for its techniques only.

## Working rules

**At every session start, read `AGENTS.md` and `docs/handoff.md` before doing any work.**

- **Discuss before writing.** Start with a design conversation from `docs/brief.md`; no code before the owner approves a design and plan.
- **Subagents do the implementation.** A Sonnet subagent writes code, tests and fixes, one task each. The main session designs, reviews and coordinates; docs go to Haiku.
- **Reviews are Sonnet's.** **Opus** is for problem solving (hard bugs, regressions, design problems) and may review Sonnet-written plans, not general code reviews (owner, 2026-12-29).
- **Escalate** after a task fails twice, or when it touches money arithmetic, data safety, security or privacy.
- **Handoff:** one file per task, `docs/handoff/<ID>-<YYYY-MM-DD>.md`, indexed in `docs/handoff.md`.
- **Commits and pushes:** commit only when the owner asks; never push without the owner's go-ahead for that push.
- **Full test sweep:** only before a commit, and only after asking.
- **Real financial data** (bank exports, the data file, account numbers, anything in `private/`) is never committed and never given to implementer subagents.
