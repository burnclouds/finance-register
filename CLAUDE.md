# Project: Finance Register (working name)

A personal finance web app: a register for each account and a category budget. Plain HTML, CSS and JavaScript; data in JSON files the owner keeps; served from a static web server; works offline. **Status (2026-12-31): published to the private GitHub repository and the static test site; the owner holds real data in it, so data safety and upgrades of the file format come first. Data format is schema version 4. Reviews cover the work up to 2026-12-30 only. Google Drive untried with real Google. What is open: `docs/handoff.md`.**

- Requirements: `docs/brief.md`
- Patterns taken from Flightlog (saving, sync, Drive, Nextcloud): `docs/patterns.md`
- Initial v1 design spec: `docs/superpowers/plans/2026-12-28-finance-register-design.md`
- Slice 1 draft task spec: `docs/superpowers/plans/2026-12-28-slice-1-store-and-merge.md`
- Workflow and model split: `AGENTS.md`
- Do NOT import flight or logbook content, professional cybersecurity content, AWANA material, radio or home-lab configs, or fiction. `reference/flightlog/` is for its techniques only.

## Working rules

**At every session start, read `AGENTS.md` and `docs/handoff.md` before doing any work.**

- **Discuss before writing.** Start with a design conversation from `docs/brief.md`; no code before the owner approves a design and plan.
- **Codex does the implementation** (owner, 2026-12-31). GPT Sol writes code, tests and fixes; GPT Astra plans changes and diagnoses regressions. The main Claude session designs, reviews and coordinates; docs go to Haiku. How to run Codex, and the model IDs, are in `AGENTS.md`. Do not write feature code with Claude unless Codex is unavailable, and say so when that happens.
- **Reviews are Sonnet's.** **Opus** is for hard problems and may review Sonnet-written plans, not general code reviews (owner, 2026-12-29).
- **Escalate** after a task fails twice, or when it touches money arithmetic, data safety, security or privacy.
- **Handoff:** one file per task, `docs/handoff/<ID>-<YYYY-MM-DD>.md`, indexed in `docs/handoff.md`.
- **Commits and pushes:** commit only when the owner asks; never push without the owner's go-ahead for that push.
- **Full test sweep:** only before a commit, and only after asking.
- **Real financial data** (bank exports, the data file, account numbers, anything in `private/`) is never committed and never given to implementer subagents.
