#!/usr/bin/env bash
# setup-hooks.sh — point git at the repo's tracked hooks and make them executable.
# Idempotent: safe to re-run any number of times.
# --if-unset: the dependency install's call. Leaves a GitHub Actions checkout
# and any hooks path already chosen (global or local) as they are.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

if [[ "${1:-}" == "--if-unset" ]] \
  && { [[ -n "${GITHUB_ACTIONS:-}" ]] || git config core.hooksPath >/dev/null; }; then
  exit 0
fi

git config core.hooksPath .githooks
chmod +x .githooks/pre-commit .githooks/pre-push scripts/dev/setup-hooks.sh

echo "setup-hooks: git core.hooksPath -> .githooks (pre-commit, pre-push installed)"
