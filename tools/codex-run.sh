#!/bin/sh
# Runs Codex where it can see only the system, its own program and one worktree, so that it cannot read private/ or
# anything else of the owner's. It gets its own Codex home, with no sessions or history, and only the login.
# Usage: tools/codex-run.sh <worktree> <model> <effort> <prompt file> <report file>
set -eu
work=$(realpath "$1"); model=$2; effort=$3; prompt=$4; report=$(realpath -m "$5")
main=$(dirname "$(realpath "$(git -C "$work" rev-parse --git-common-dir)")")
case "$work" in "$main"/.claude/worktrees/*) ;; *) echo "not a worktree under .claude/worktrees: $work" >&2; exit 1 ;; esac
[ ! -e "$work/private" ] || { echo "the worktree holds private/" >&2; exit 1; }
codex=$(readlink -f "$(command -v codex)")
package=$(dirname "$(dirname "$codex")")
home="$HOME/.codex-sandbox"
mkdir -p "$home"
: >> "$home/auth.json"
: > "$report"
exec bwrap --die-with-parent --new-session --unshare-pid --unshare-ipc --clearenv \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/sbin /sbin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind /etc /etc --proc /proc --dev /dev --tmpfs /tmp --tmpfs /var --tmpfs /run \
  --ro-bind "$package" "$package" \
  --bind "$home" "$home" --bind "$HOME/.codex/auth.json" "$home/auth.json" \
  --bind "$work" "$work" --ro-bind "$main/.git" "$main/.git" \
  --bind "$report" "$report" \
  --setenv HOME "$HOME" --setenv CODEX_HOME "$home" --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 \
  "$codex" exec -m "$model" -c model_reasoning_effort="$effort" -s workspace-write -C "$work" -o "$report" \
  "$(cat "$prompt")" </dev/null
