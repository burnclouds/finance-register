# Repository Guidelines

## Project Context
A browser finance register and budget. No application server: data stays on the owner's devices and in the file they open, save or sync. Protect the privacy of balances, payees and account details.

## Project Structure
`app/` served app, `tools/` local scripts, `tests/` tests with invented data, `docs/manual/` user manual source, `private/` real data (never opened, copied or quoted by Codex or a subagent).

## Build, Test, and Development
- `node --test tests/<file>.test.js` runs one file. No npm packages.
- `python3 -m http.server 8765 --bind 127.0.0.1 -d app` serves the app.
- Closest tests during work; full suite only before a commit, after the owner confirms.

## Conventions
Vanilla ES modules, two-space indent, semicolons, single quotes, small modules, logic apart from DOM. User text reaches the page only through `textContent` or `value`. Relative paths. No external requests except the sync services. Fixtures use invented names and amounts.
**Money is whole cents (integers)**, never floating point. A split must add up to its entry exactly.

## Workflow
- The main session leads design and independent review: scope, acceptance criteria, edge cases.
- A fresh Codex run for each task, working from a prompt file that names the plan, the handoff and the files.
- Record every user-visible feature in `docs/manual/`.
- `BACKLOG-add.md` (git-ignored) is the owner's task inbox; read it at session start; write a spec in `docs/superpowers/plans/` before code. Never copy inbox text into tracked files.
- Append to the task's handoff at each checkpoint: changes, tests run and skipped, open decisions, next step.

## Model Selection
Exact `codex exec -m` values. This is the only place they are written. Both answered on 2026-12-31; verify before relying on them.
- **Implementation:** `gpt-6.2-sol`, Medium effort. Writes all code and tests, including routine edits, test fixes and mechanical changes.
- **Support:** `gpt-6.2-astra`. No feature code. **Medium** effort: plans a change and its tests before Sol starts (short plan, file locations, test cases). **High** effort: diagnoses regressions; Sol then applies the fix.
- **Claude main session:** design with the owner, coordination, review of what Codex returns, decision requests.
- **Claude Sonnet:** reviews, larger structural planning, handoff updates, task specifications.
- **Claude Haiku:** documentation.
- **Claude Opus:** hard design problems and review of Sonnet-written plans, not general code reviews.
Escalate when a task fails twice or touches money arithmetic, data safety, security or privacy. Record a model change in the task's handoff.

## Running Codex
- **Only through `tools/codex-run.sh <worktree> <model> <medium|high> <prompt file> <report file>`.** Whatever Codex reads is sent to OpenAI, and its own sandbox limits writing, not reading. The wrapper shows it only the system, its own program, the worktree and the repository's `.git` (read only), with its own Codex home holding just the login. It can still read that login. Never call `codex exec` directly on this project.
- The worktree is under `.claude/worktrees/` and holds no `private/`.
- Keep prompt and report files in the session scratch folder. Prompts use invented data only and say: do not commit or push.
- One Codex run per worktree at a time.
- Codex cannot commit; the main session commits and merges.
- The main session checks the diff and runs the closest tests itself before calling a task done. Say so when a browser check or test could not run in the sandbox.

## Codex Usage
At each checkpoint the owner pastes the latest `/status` output, and the handoff records one line beginning `Codex usage, <date> <time> <zone>:` with the windows shown and their reset times; mark a missing or stale reading. At **90% weekly usage**, stop, update the handoff and mark it paused.

## Changes and Data Safety
**Never drop data, and never silently.** Where a value would be capped, rounded, ignored or skipped, say which and why before confirming. Never commit real names, account data or credentials; search tracked files before any push.
