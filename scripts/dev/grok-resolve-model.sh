#!/usr/bin/env bash
# Print the Grok Build model id for headless coding. Baseline grok-4.7; if
# `grok models` lists a newer grok-* id, use that. Never prints secrets.
#
# GROK_RESOLVE_MODEL_STRICT=1: if grok-headless fails (the models probe, or the
# store write-back after that probe rotates the refresh token), exit with that
# status and do not print a model. Preflight sets this so a token left only in
# ~/.grok/auth.json is not reported as success. Without the flag, a headless
# miss still prints the baseline for callers that only need an id.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/dev/grok-subscription-auth-sync.sh
source "${script_dir}/grok-subscription-auth-sync.sh"

baseline="${GROK_BUILD_MODEL_BASELINE:-grok-4.7}"
strict=0
if [[ "${GROK_RESOLVE_MODEL_STRICT:-}" == 1 ]]; then
  strict=1
fi

best="$baseline"
if command -v grok >/dev/null 2>&1; then
  list_file="$(mktemp)"
  headless_err="$(mktemp)"
  trap 'rm -f "$list_file" "$headless_err"' EXIT
  set +e
  scripts/dev/grok-headless.sh models >"$list_file" 2>"$headless_err"
  headless_rc=$?
  set -e
  if [[ "$headless_rc" -ne 0 ]]; then
    if [[ "$strict" -eq 1 ]]; then
      # Same policy as preflight models stderr: redact each line, not the raw
      # headless stream. That stream can carry credential material.
      grok_auth_print_redacted_error "grok resolve error: " "$headless_err" || true
      exit "$headless_rc"
    fi
  else
    picked="$(
      python3 - "$baseline" "$list_file" <<'PY'
import re
import sys

baseline = sys.argv[1]
path = sys.argv[2]

def parse(ver: str) -> tuple[int, ...]:
    parts = ver.removeprefix("grok-").split(".")
    out: list[int] = []
    for part in parts:
        digits = ""
        for ch in part:
            if ch.isdigit():
                digits += ch
            else:
                break
        out.append(int(digits or "0"))
    return tuple(out)

base = parse(baseline)
ids: list[str] = []
with open(path, encoding="utf-8") as handle:
    for line in handle:
        match = re.search(r"\b(grok-[0-9][^\s]*)\b", line)
        if match:
            ids.append(match.group(1))

eligible = [baseline] + [i for i in ids if parse(i) > base]
if not eligible:
    print(baseline)
else:
    print(max(eligible, key=parse))
PY
    )"
    if [[ -n "$picked" ]]; then
      best="$picked"
    fi
  fi
fi

printf '%s\n' "$best"
