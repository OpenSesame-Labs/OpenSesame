#!/usr/bin/env bash
# Bounded Kani proofs on pure security-critical functions.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

if ! command -v cargo >/dev/null 2>&1; then
  echo "kani-gate: cargo not on PATH" >&2
  exit 1
fi

if ! cargo kani --version >/dev/null 2>&1; then
  echo "kani-gate: Kani is not installed." >&2
  echo "  cargo install --locked kani-verifier && cargo kani setup" >&2
  echo "This gate is optional and is not part of npm run verify." >&2
  exit 1
fi

echo "==> cargo kani (grant boundaries, rotation and session control state machines)"
cargo kani \
  -p opensesame-domain \
  -p opensesame-rotation \
  -p opensesame-session-observe \
  --lib

echo "kani-gate: CLEAN"
