#!/usr/bin/env bash
# Grok Build subscription auth: store ↔ ~/.grok/auth.json sync and signed-in probe.
# Never prints auth contents. Device login is not started here.
set -euo pipefail

GROK_SUBSCRIPTION_AUTH_SOURCE="${GROK_SUBSCRIPTION_AUTH_SOURCE:-/cursor/stores/bot/grok/auth.json}"
GROK_SUBSCRIPTION_AUTH_DEST="${GROK_SUBSCRIPTION_AUTH_DEST:-${HOME}/.grok/auth.json}"

grok_auth_source() {
  printf '%s\n' "$GROK_SUBSCRIPTION_AUTH_SOURCE"
}

grok_auth_dest() {
  printf '%s\n' "$GROK_SUBSCRIPTION_AUTH_DEST"
}

grok_auth_install_dest() {
  local dest
  dest="$(grok_auth_dest)"
  mkdir -p "$(dirname "$dest")"
  chmod 700 "$(dirname "$dest")" 2>/dev/null || true
}

# Copy store → local when store is newer than local (or local missing).
grok_auth_sync_from_store_if_newer() {
  local src dest
  src="$(grok_auth_source)"
  dest="$(grok_auth_dest)"
  if [[ ! -f "$src" || ! -r "$src" ]]; then
    return 0
  fi
  grok_auth_install_dest
  if [[ ! -f "$dest" ]]; then
    cp "$src" "$dest"
    chmod 600 "$dest"
    printf '%s\n' "grok auth sync: installed local from store (local was absent)"
    return 0
  fi
  if [[ "$src" -nt "$dest" ]]; then
    cp "$src" "$dest"
    chmod 600 "$dest"
    printf '%s\n' "grok auth sync: refreshed local from newer store copy"
  fi
}

# Atomic store ← local when local changed since grok_auth_snapshot (or always if snapshot empty).
grok_auth_write_back_to_store() {
  local src dest snap
  dest="$(grok_auth_source)"
  src="$(grok_auth_dest)"
  snap="${GROK_AUTH_SNAPSHOT_PATH:-}"
  if [[ ! -f "$src" ]]; then
    return 0
  fi
  if [[ -n "$snap" && -f "$snap" ]] && cmp -s "$src" "$snap"; then
    return 0
  fi
  if [[ ! -f "$dest" ]] || ! cmp -s "$src" "$dest"; then
    local dir tmp
    dir="$(dirname "$dest")"
    mkdir -p "$dir"
    tmp="$(mktemp "${dir}/auth.json.tmp.XXXXXX")"
    cp "$src" "$tmp"
    chmod 600 "$tmp"
    mv "$tmp" "$dest"
    printf '%s\n' "grok auth sync: wrote refreshed local copy back to store"
  fi
}

grok_auth_snapshot_local() {
  local dest snap
  dest="$(grok_auth_dest)"
  snap="$(mktemp "${TMPDIR:-/tmp}/grok-auth-snap.XXXXXX")"
  if [[ -f "$dest" ]]; then
    cp "$dest" "$snap"
  else
    : >"$snap"
  fi
  GROK_AUTH_SNAPSHOT_PATH="$snap"
  export GROK_AUTH_SNAPSHOT_PATH
  printf '%s\n' "$snap"
}

grok_auth_cleanup_snapshot() {
  local snap="${GROK_AUTH_SNAPSHOT_PATH:-}"
  if [[ -n "$snap" && -f "$snap" ]]; then
    rm -f "$snap"
  fi
  unset GROK_AUTH_SNAPSHOT_PATH
}

# Real signed-in probe (direct grok — never grok-headless.sh, avoids sync recursion).
grok_auth_probe_signed_in() {
  local err_file rc out_file
  err_file="$(mktemp)"
  out_file="$(mktemp)"
  grok_auth_sync_from_store_if_newer
  grok_auth_snapshot_local >/dev/null
  rc=0
  set +e
  env -u XAI_API_KEY -u GROK_CODE_XAI_API_KEY -u GROK_DEPLOYMENT_KEY \
    grok -p 'Reply exactly: GROK_AUTH_PROBE_OK' \
    -m grok-4.7 \
    --always-approve \
    --output-format streaming-json \
    --no-alt-screen \
    >"$out_file" 2>"$err_file"
  rc=$?
  set -e
  grok_auth_write_back_to_store
  grok_auth_cleanup_snapshot
  if [[ "$rc" -ne 0 ]] || grep -q 'Not signed in' "$err_file" 2>/dev/null; then
    rm -f "$err_file" "$out_file"
    return 1
  fi
  if ! grep -q 'GROK_AUTH_PROBE_OK' "$out_file" 2>/dev/null; then
    rm -f "$err_file" "$out_file"
    return 1
  fi
  rm -f "$err_file" "$out_file"
  return 0
}