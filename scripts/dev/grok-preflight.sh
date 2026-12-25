#!/usr/bin/env bash
# Grok subscription preflight for Cursor Cloud Agents. Prints statuses only —
# never API keys, never ~/.grok/auth.json contents, never a models body.
#
# Tier-1 health is `grok models` with API keys unset. Exit 0 only when that
# succeeds. A set XAI_API_KEY, or API 403/credits, is misconfiguration — not
# quota exhaustion. Subscription quota/limit text from grok itself is real
# tier-1 exhaustion. This script does not call api.x.ai with the key.
#
# The EXIT trap always removes /tmp auth snapshots (set +e). Write-back runs
# only after `grok models` succeeds, and snapshot paths are not passed to grok.
# Probe state is cleared and snapshots refreshed before resolve-model so a
# failing headless cannot EXIT-write a later local auth file over the store.
# If that resolve-model/headless still fails, preflight exits non-zero and
# does not print success. A rotated token that never reached the store must
# not look like a healthy subscription.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "${script_dir}/../.." && pwd)"

# shellcheck source=scripts/dev/grok-subscription-auth-sync.sh
source "${script_dir}/grok-subscription-auth-sync.sh"
bash "${script_dir}/grok-install-subscription-auth.sh" || true

auth_file="$(grok_auth_dest)"
key_len=0
if [[ -n "${XAI_API_KEY:-}" ]]; then
  key_len=${#XAI_API_KEY}
fi
printf 'XAI_API_KEY length: %s\n' "$key_len"
if [[ "$key_len" -gt 0 ]]; then
  printf '%s\n' "warning: runtime API key must be unset (misconfiguration). Unset XAI_API_KEY and use subscription auth." >&2
fi

if [[ -e "$auth_file" ]]; then
  printf '%s\n' "~/.grok/auth.json: present"
else
  printf '%s\n' "~/.grok/auth.json: absent"
  printf '%s\n' "Grok preflight failed: subscription auth missing (~/.grok/auth.json absent)." >&2
  exit 1
fi

# One redacted line. Secrets are read from the environment inside Python so
# they are never interpolated into the shell trace of this script.
redact_error_line() {
  python3 -c '
import os, re, sys
line = sys.stdin.readline()
if not line:
    sys.exit(0)
line = line.rstrip("\r\n")
for name in ("XAI_API_KEY", "GROK_CODE_XAI_API_KEY", "GROK_DEPLOYMENT_KEY"):
    secret = os.environ.get(name) or ""
    if secret:
        line = line.replace(secret, "[redacted]")
line = re.sub(r"(?i)bearer\s+\S+", "Bearer [redacted]", line)
line = re.sub(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", "[redacted]", line)
line = re.sub(r"\b(?:sk|xai|grok)-[A-Za-z0-9_-]{6,}", "[redacted]", line)
sys.stdout.write(line[:500])
'
}

err_file=""
resolve_err=""
preflight_on_exit() {
  set +e
  # Remove the models stderr file before finish_exit. A failed store write-back
  # calls exit from that function and would otherwise skip this cleanup.
  if [[ -n "${err_file:-}" ]]; then
    rm -f -- "$err_file"
    err_file=""
  fi
  if [[ -n "${resolve_err:-}" ]]; then
    rm -f -- "$resolve_err"
    resolve_err=""
  fi
  grok_auth_finish_exit
}

preflight_ensure_exit_trap() {
  local current
  current="$(trap -p EXIT || true)"
  case "$current" in
    *preflight_on_exit*) ;;
    *)
      if [[ -n "$current" ]]; then
        printf '%s\n' "grok-preflight: restoring EXIT trap so /tmp snapshots are removed." >&2
      fi
      trap preflight_on_exit EXIT
      ;;
  esac
}

preflight_ensure_exit_trap
grok_auth_install_signal_traps

err_file="$(mktemp)"
if ! grok_auth_prepare_for_probe; then
  printf '%s\n' "Grok preflight failed: could not snapshot subscription auth safely." >&2
  exit 1
fi
preflight_ensure_exit_trap

models_rc=0
set +e
grok_auth_run_child env \
  -u XAI_API_KEY -u GROK_CODE_XAI_API_KEY -u GROK_DEPLOYMENT_KEY \
  -u GROK_AUTH_SNAPSHOT_PATH -u GROK_AUTH_STORE_SNAPSHOT_PATH -u GROK_AUTH_PROBE_OK \
  grok models >/dev/null 2>"$err_file"
models_rc=$?
set -e

if [[ "$models_rc" -ne 0 ]]; then
  printf '%s\n' "grok models check: failed"
  printf 'grok models exit: %s\n' "$models_rc"
  first_line="$(head -n 1 "$err_file" 2>/dev/null || true)"
  redacted=""
  if [[ -n "$first_line" ]]; then
    redacted="$(printf '%s\n' "$first_line" | redact_error_line || true)"
  fi
  if [[ -n "$redacted" ]]; then
    printf 'grok models error: %s\n' "$redacted"
  fi

  if printf '%s' "$redacted" | grep -Eiq 'weekly|quota|usage exceeded|rate limit|too many requests|\b429\b'; then
    printf '%s\n' "Grok preflight failed: subscription quota or weekly limit (tier-1 exhaustion)." >&2
  elif printf '%s' "$redacted" | grep -Eiq '403' && printf '%s' "$redacted" | grep -Eiq 'credit'; then
    printf '%s\n' "Grok preflight failed: API key 403/credits is misconfiguration. Unset XAI_API_KEY and use subscription auth." >&2
  elif printf '%s' "$redacted" | grep -qi 'not signed in'; then
    printf '%s\n' "Grok preflight failed: not signed in (store and local auth failed a real grok models call)." >&2
    printf '%s\n' "Last resort: run grok login --device-code on this VM only when both copies fail; never grok logout." >&2
    printf '%s\n' "Refresh tokens rotate on use — grok-headless writes ~/.grok/auth.json back to the store after each run." >&2
  else
    printf '%s\n' "Grok preflight failed: grok models failed with API keys unset." >&2
  fi
  exit 1
fi

printf '%s\n' "grok models check: ok"
grok_auth_mark_probe_succeeded
# Write back before resolve-model. That path runs grok-headless, which syncs
# the store over the local file and would drop a rotation still only on disk.
set +e
grok_auth_write_back_to_store
write_rc=$?
set -e
grok_auth_release_store_lock
if [[ "$write_rc" -ne 0 ]]; then
  printf '%s\n' "Grok preflight failed: signed in, but the refreshed auth could not be written back to the store." >&2
  exit 1
fi
grok_auth_clear_probe_state

resolve_err="$(mktemp)"
set +e
resolved="$(
  cd "$repo_root" && GROK_RESOLVE_MODEL_STRICT=1 bash scripts/dev/grok-resolve-model.sh
)" 2>"$resolve_err"
resolve_rc=$?
set -e
if [[ "$resolve_rc" -ne 0 ]]; then
  set +e
  grok_auth_hold_store_lock
  grok_auth_persist_unpersisted_rotation
  grok_auth_release_store_lock
  set -e
  printf '%s\n' "Grok preflight failed: signed in, but model resolution failed after the auth write-back." >&2
  if [[ -s "$resolve_err" ]]; then
    cat "$resolve_err" >&2 || true
  fi
  rm -f -- "$resolve_err"
  resolve_err=""
  exit "$resolve_rc"
fi
rm -f -- "$resolve_err"
resolve_err=""
printf '%s\n' "grok subscription: ok"
printf 'grok resolved model: %s\n' "$resolved"
exit 0
