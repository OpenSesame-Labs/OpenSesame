#!/usr/bin/env bash
# Subscription auth only (~/.grok/auth.json). Never use XAI_API_KEY.
# Unset API keys so a runtime secret cannot shadow the subscription login.
# Single-turn runs (-p / --single, plus --prompt-file / --prompt-json) default
# to streaming-json and --no-alt-screen when the caller omitted --output-format,
# so a chunk log grows while the agent is still working. Explicit json is still
# forwarded for short probes, but it buffers until exit (a tee'd chunk log stays
# 0 bytes); warn on stderr. Flags go before the rest of the argv: `grok models`
# rejects a trailing --output-format.
#
# Do not exec grok: the EXIT trap must write back a rotated token only after a
# successful run and must always remove /tmp auth snapshots. A failed write-back
# exits non-zero (the trap calls exit) so a rotated token is not left only in
# ~/.grok/auth.json. INT/TERM/HUP are trapped so a signal during grok still
# reaches that cleanup, and a signal during prepare aborts before grok starts.
# This script's EXIT trap is grok_auth_finish_exit; restore it if a later trap
# replaces it.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=scripts/dev/grok-git-signing.sh
source "$ROOT/scripts/dev/grok-git-signing.sh"
# shellcheck source=scripts/dev/grok-subscription-auth-sync.sh
source "$ROOT/scripts/dev/grok-subscription-auth-sync.sh"
# Preflight exports GROK_AUTH_ROTATION_PERSISTED after its write-back.
# resolve-model starts another headless, which inherits that export so a
# failed resolve probe records a torn pin instead of a publishable pair.
# grok_auth_run_child strips the flag from the grok child environment only.
grok_configure_git_signing "$ROOT"
grok_configure_grok_hooks "$ROOT"

grok_headless_ensure_exit_trap() {
  local current
  current="$(trap -p EXIT || true)"
  case "$current" in
    *grok_auth_finish_exit*) ;;
    *)
      if [[ -n "$current" ]]; then
        printf '%s\n' "grok-headless: restoring auth EXIT trap so /tmp snapshots are removed." >&2
      fi
      trap grok_auth_finish_exit EXIT
      ;;
  esac
}

grok_headless_ensure_exit_trap
grok_auth_install_signal_traps

if ! grok_auth_prepare_for_probe; then
  exit 1
fi

extra=()
single=0
output_format_set=0
output_format_json=0
no_alt_set=0
prev=""
for arg in "$@"; do
  if [[ "$prev" == "--output-format" && "$arg" == "json" ]]; then
    output_format_json=1
  fi
  case "$arg" in
    -p|--single|--single=*|--prompt-file|--prompt-file=*|--prompt-json|--prompt-json=*)
      single=1
      ;;
    --output-format=json)
      output_format_set=1
      output_format_json=1
      ;;
    --output-format|--output-format=*)
      output_format_set=1
      ;;
    --no-alt-screen)
      no_alt_set=1
      ;;
  esac
  prev="$arg"
done
if [[ "$single" -eq 1 && "$output_format_json" -eq 1 ]]; then
  printf '%s\n' \
    'grok-headless: --output-format json buffers until exit; chunk logs stay 0 bytes while Grok runs. Use scripts/dev/grok-chunk-run.sh or omit --output-format (defaults to streaming-json).' >&2
fi
if [[ "$single" -eq 1 && "$output_format_set" -eq 0 ]]; then
  extra+=(--output-format streaming-json)
  if [[ "$no_alt_set" -eq 0 ]]; then
    extra+=(--no-alt-screen)
  fi
fi

grok_headless_ensure_exit_trap
headless_rc=0
set +e
grok_auth_run_child env \
  -u XAI_API_KEY -u GROK_CODE_XAI_API_KEY -u GROK_DEPLOYMENT_KEY \
  -u GROK_AUTH_SNAPSHOT_PATH -u GROK_AUTH_STORE_SNAPSHOT_PATH -u GROK_AUTH_PROBE_OK \
  -u GROK_AUTH_ROTATION_PERSISTED \
  grok "${extra[@]}" "$@"
headless_rc=$?
set -e
if [[ "$headless_rc" -eq 0 ]]; then
  grok_auth_mark_probe_succeeded
fi
exit "$headless_rc"
