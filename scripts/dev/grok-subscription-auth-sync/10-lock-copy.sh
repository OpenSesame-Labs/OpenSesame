# shellcheck shell=bash
grok_auth_source() {
  printf '%s\n' "$GROK_SUBSCRIPTION_AUTH_SOURCE"
}

grok_auth_dest() {
  printf '%s\n' "$GROK_SUBSCRIPTION_AUTH_DEST"
}

grok_auth_mark_probe_succeeded() {
  # A signal during the child is not a successful probe, even if a trap
  # boundary left $? at 0 and a caller still asks to mark success.
  if [[ "${GROK_AUTH_SIGNAL_RECEIVED:-}" == 1 ]]; then
    return 0
  fi
  GROK_AUTH_PROBE_OK=1
  export -n GROK_AUTH_PROBE_OK 2>/dev/null || true
}

# After a successful write-back, drop probe success and point snapshots at the
# bytes just saved. A later headless failure (resolve-model) can rewrite the
# local file; EXIT must not publish that copy over the write-back just because
# the store still matches this snapshot. If that headless rotates the local
# file again, those bytes stay pinned. Persist must not adopt the previous
# store token over that pin. A follow-up that did not refresh (local still the
# write-back) may adopt the store. A store that has moved forward stays
# fail-closed.
grok_auth_clear_probe_state() {
  unset GROK_AUTH_PROBE_OK
  # This preflight shell only. Nested grok-headless.sh unsets the variable on
  # entry so a failed child probe still records the rotation; this shell then
  # torn-pins it instead of publishing over the write-back. Stays exported so
  # the resolve-model child sees it until headless clears it.
  GROK_AUTH_ROTATION_PERSISTED=1
  export GROK_AUTH_ROTATION_PERSISTED
  local dest src snap store_snap
  dest="$(grok_auth_dest)"
  src="$(grok_auth_source)"
  snap="${GROK_AUTH_SNAPSHOT_PATH:-}"
  store_snap="${GROK_AUTH_STORE_SNAPSHOT_PATH:-}"
  if [[ -n "$snap" && -f "$snap" && -f "$dest" ]]; then
    cp -- "$dest" "$snap" || true
  fi
  if [[ -n "$store_snap" && -f "$store_snap" && -f "$src" ]]; then
    cp -- "$src" "$store_snap" || true
  fi
  return 0
}

# Lock path only. Creating the store directory is not a side effect of naming it.
grok_auth_store_lockfile() {
  local dest
  dest="$(grok_auth_source)"
  printf '%s\n' "${dest}.lock"
}

grok_auth_flock_wait() {
  local wait
  if [[ "${GROK_AUTH_IN_FINISH:-}" == 1 ]]; then
    wait="${GROK_AUTH_FINISH_FLOCK_WAIT_SECONDS:-3}"
    case "$wait" in
      ''|*[!0-9]*) wait=3 ;;
    esac
  else
    wait="${GROK_AUTH_FLOCK_WAIT_SECONDS:-60}"
    case "$wait" in
      ''|*[!0-9]*) wait=60 ;;
    esac
  fi
  printf '%s\n' "$wait"
}

grok_auth_install_dest() {
  local dest
  dest="$(grok_auth_dest)"
  mkdir -p -- "$(dirname -- "$dest")"
  chmod 700 -- "$(dirname -- "$dest")" 2>/dev/null || true
}

# Close the store-lock fd in this shell. Never attach a stderr redirect to
# exec: `exec 9>&- 2>/dev/null` has no command, so both redirections stick and
# later auth errors disappear.
grok_auth_close_lock_fd() {
  exec 9>&- || true
}

# True only while this shell holds the store lock on an open fd 9.
# `cmd 9>&-` after release_store_lock closes an already-closed fd and bash
# can fail the spawn with "Bad file descriptor".
grok_auth_lock_fd_open() {
  [[ "${GROK_AUTH_LOCK_HELD:-}" == 1 ]] || return 1
  [[ -e /dev/fd/9 || -e /proc/self/fd/9 ]]
}

grok_auth_hold_store_lock() {
  local lock dir wait
  if [[ "${GROK_AUTH_LOCK_HELD:-}" == 1 ]]; then
    return 0
  fi
  lock="$(grok_auth_store_lockfile)"
  dir="$(dirname -- "$lock")"
  # Naming the lock does not create this directory. A missing directory also
  # cannot hold an exclusive lock: returning 0 here used to let prepare start
  # grok with no exclusion. Fail closed instead.
  if [[ ! -d "$dir" ]]; then
    printf '%s\n' "grok auth sync: shared store directory is missing; not locking." >&2
    return 1
  fi
  wait="$(grok_auth_flock_wait)"
  exec 9>>"$lock" || return 1
  if flock -w "$wait" 9; then
    GROK_AUTH_LOCK_HELD=1
    return 0
  fi
  grok_auth_close_lock_fd
  printf '%s\n' "grok auth sync: timed out waiting for the shared store lock." >&2
  return 1
}

grok_auth_release_store_lock() {
  if [[ "${GROK_AUTH_LOCK_HELD:-}" == 1 ]]; then
    flock -u 9 2>/dev/null || true
    grok_auth_close_lock_fd
    GROK_AUTH_LOCK_HELD=0
  fi
  return 0
}

# Run a command under the store lock. Paths are passed in the environment, not
# interpolated into bash -c. When this shell already holds the lock (across a
# grok run), do not flock again — a second flock in-process deadlocks.
grok_auth_run_locked() {
  local wait lock dir rc=0
  if [[ "${GROK_AUTH_LOCK_HELD:-}" == 1 ]]; then
    "$@"
    return $?
  fi
  wait="$(grok_auth_flock_wait)"
  lock="$(grok_auth_store_lockfile)"
  dir="$(dirname -- "$lock")"
  if [[ ! -d "$dir" ]]; then
    mkdir -p -- "$dir" || return 1
  fi
  # 86 is only the lock-not-acquired status (flock -E). A locked command
  # that exits 1, or any other code, must not be reported as a lock timeout.
  # `cmd || rc=$?` keeps that status under set -e. A bare failing flock would
  # abort, and $? after a false `if` is 0, so neither of those can be used here.
  flock -w "$wait" -E 86 -- "$lock" "$@" || rc=$?
  if [[ "$rc" -eq 0 ]]; then
    return 0
  fi
  if [[ "$rc" -eq 86 ]]; then
    printf '%s\n' "grok auth sync: timed out waiting for the shared store lock." >&2
    return 1
  fi
  return "$rc"
}

# Mode-600 copy. No EXIT trap: callers include the parent shell's finish handler.
grok_auth_copy_private() {
  local from="$1" to="$2" dir tmp old_umask
  if [[ -z "$from" || -z "$to" || ! -f "$from" ]]; then
    return 1
  fi
  old_umask="$(umask)"
  umask 077
  dir="$(dirname -- "$to")"
  if ! mkdir -p -- "$dir"; then
    umask "$old_umask"
    return 1
  fi
  tmp="$(mktemp "${dir}/auth.json.tmp.XXXXXX")" || {
    umask "$old_umask"
    return 1
  }
  if ! cp -- "$from" "$tmp"; then
    rm -f -- "$tmp"
    umask "$old_umask"
    return 1
  fi
  chmod 600 -- "$tmp" || true
  if ! mv -- "$tmp" "$to"; then
    rm -f -- "$tmp"
    umask "$old_umask"
    return 1
  fi
  umask "$old_umask"
  return 0
}

# Private snapshot of a rotation the store does not have yet. Paths sit next
# to the local auth file so they survive /tmp cleanup and stay out of grok's
# environment.
grok_auth_unpersisted_local_path() {
  printf '%s\n' "${1:?}.unpersisted-rotation"
}

grok_auth_unpersisted_store_path() {
  printf '%s\n' "${1:?}.unpersisted-store"
}

# Empty marker beside the local file. Set when a successful probe saved a
# publishable pair, or when a failed probe (no rotation flag) recorded a full
# pair for a later prepare. A follow-up after write-back has no marker until
# a successful probe or an explicit deferred mark from sync.
grok_auth_unpersisted_publish_path() {
  printf '%s\n' "${1:?}.unpersisted-publish"
}

# Bytes of the store copy that a successful write-back already saved. Present
# only beside a torn pin of a later failed follow-up. Not a publish permit.
grok_auth_authoritative_store_path() {
  printf '%s\n' "${1:?}.unpersisted-authoritative"
}

grok_auth_clear_unpersisted() {
  local dest="${1:-$(grok_auth_dest)}"
  rm -f -- "$(grok_auth_unpersisted_local_path "$dest")" \
    "$(grok_auth_unpersisted_store_path "$dest")" \
    "$(grok_auth_unpersisted_publish_path "$dest")" \
    "$(grok_auth_authoritative_store_path "$dest")"
  return 0
}

# One redacted line. Secrets come from the environment inside Python so they
# are never interpolated into a shell trace. Same rules as preflight models
# stderr: bearer tokens, JWTs, and sk-/xai-/grok- keys, capped at 500 chars.
grok_auth_redact_error_line() {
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

# Print captured stderr after redaction. Each line uses the models-stderr
# policy (bearer, JWT, sk-/xai-/grok- keys, 500 chars). At most 20 lines.
# Never cats the raw file: headless output can carry credential material.
# A line that already has the prefix is not labeled twice.
