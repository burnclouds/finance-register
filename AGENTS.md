# Repository Guidelines

## Project Context
A browser finance register and budget. No application server: data stays on the owner's devices and in the file they open, save or sync. Protect the privacy of balances, payees and account details.

## Project Structure (when built)
`app/` served app, `tools/` local scripts, `tests/` tests with invented data, `docs/manual/` user manual source, `private/` real data (never open, copy or quote it from a subagent).

## Build, Test, and Development
- `node --test tests/<file>.test.js` runs one file. No npm packages.
- `python3 -m http.server 8765 --bind 127.0.0.1 -d app` serves the app.
- Closest tests during work; full suite only before a commit, after the owner confirms.

## Conventions
Vanilla ES modules, two-space indent, semicolons, single quotes, small modules, logic apart from DOM. User text reaches the page only through `textContent` or `value`. Relative paths. No external requests except the sync services. Fixtures use invented names and amounts.
**Money is whole cents (integers)**, never floating point. A split must add up to its entry exactly.

## Workflow
- The main session leads design and independent review: scope, acceptance criteria, edge cases.
- Fresh implementer subagent for each task, working from the plan, handoff and named files.
- Record every user-visible feature in `docs/manual/`.
- `BACKLOG-add.md` (git-ignored) is the owner's task inbox; read it at session start; write a spec in `docs/superpowers/plans/` before code. Never copy inbox text into tracked files.
- Append to the task's handoff at each checkpoint: changes, tests run and skipped, open decisions, next step.

## Model Selection
- **Sonnet:** implementation, structural planning, handoff updates, task specifications.
- **Haiku:** documentation.
- **Sonnet also does reviews** (owner, 2026-12-29).
- **Opus:** problem solving (hard bugs, regressions, design problems) and review of Sonnet-written plans, not general code reviews.
Use the cheapest model that fits. Escalate when a task fails twice or touches data safety, security or privacy.

## Changes and Data Safety
**Never drop data, and never silently.** Where a value would be capped, rounded, ignored or skipped, say which and why before confirming. Never commit real names, account data or credentials; search tracked files before any push.
