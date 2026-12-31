#!/bin/sh
# Runs Codex with the home folder and /tmp hidden, so that it cannot read private/ or anything else of the owner's.
# Usage: tools/codex-run.sh <worktree> <model> <effort> <prompt file> <report file>
set -eu
work=$(realpath "$1"); model=$2; effort=$3; prompt=$4; report=$5
main=$(dirname "$(realpath "$(git -C "$work" rev-parse --git-common-dir)")")
case "$work" in "$main"/.claude/worktrees/*) ;; *) echo "not a worktree under .claude/worktrees: $work" >&2; exit 1 ;; esac
[ ! -e "$work/private" ] || { echo "the worktree holds private/" >&2; exit 1; }
node_dir=$(dirname "$(dirname "$(command -v node)")")
keep=""
case "$node_dir" in "$HOME"/*) keep="--ro-bind $node_dir $node_dir" ;; esac
: > "$report"
# shellcheck disable=SC2086
exec bwrap --dev-bind / / --tmpfs /tmp --tmpfs "$HOME" \
  --bind "$HOME/.codex" "$HOME/.codex" --ro-bind "$HOME/.local" "$HOME/.local" $keep \
  --bind "$work" "$work" --ro-bind "$main/.git" "$main/.git" \
  --bind "$report" "$report" \
  codex exec -m "$model" -c model_reasoning_effort="$effort" -s workspace-write -C "$work" -o "$report" \
  "$(cat "$prompt")" </dev/null
