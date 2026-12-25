#!/usr/bin/env bash
# Grok Build subscription auth: store ↔ ~/.grok/auth.json sync and signed-in probe.
# Never prints auth contents. Device login is not started here.
#
# Store → local follows file bytes (cmp), not mtime. Local copies are mode 600.
# Local → store runs only after a successful probe (GROK_AUTH_PROBE_OK=1), only
# when this process took a snapshot, and only when the shared store still
# matches that snapshot. A missing snapshot or a concurrent store change fails
# closed (no overwrite). Snapshot paths stay shell variables so `grok` children
# do not inherit them.
#
# If that write-back fails, the rotated refresh token stays in the local file
# and a mode-600 snapshot of it is kept beside that file. The next prepare
# restores the snapshot when the stale store has replaced the local file, and
# it does not copy those stale store bytes over the rotated token. Grok is not
# started again until the store holds that rotation.
set -euo pipefail

# A parent Grok session exports its own snapshot paths. Never clean those up.
unset GROK_AUTH_SNAPSHOT_PATH GROK_AUTH_STORE_SNAPSHOT_PATH GROK_AUTH_PROBE_OK

GROK_SUBSCRIPTION_AUTH_SOURCE="${GROK_SUBSCRIPTION_AUTH_SOURCE:-/cursor/stores/bot/grok/auth.json}"
GROK_SUBSCRIPTION_AUTH_DEST="${GROK_SUBSCRIPTION_AUTH_DEST:-${HOME}/.grok/auth.json}"

grok_auth_source() {
  printf '%s\n' "$GROK_SUBSCRIPTION_AUTH_SOURCE"
}

grok_auth_dest() {
  printf '%s\n' "$GROK_SUBSCRIPTION_AUTH_DEST"
}

grok_auth_lib_path() {
  printf '%s\n' "${BASH_SOURCE[0]}"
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
# local file; EXIT must not publish that stale or corrupt copy to the store.
grok_auth_clear_probe_state() {
  unset GROK_AUTH_PROBE_OK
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
  local wait="${GROK_AUTH_FLOCK_WAIT_SECONDS:-60}"
  case "$wait" in
    ''|*[!0-9]*) wait=60 ;;
  esac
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
  local wait lock dir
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
  if flock -w "$wait" -- "$lock" "$@"; then
    return 0
  fi
  printf '%s\n' "grok auth sync: timed out waiting for the shared store lock." >&2
  return 1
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

grok_auth_clear_unpersisted() {
  local dest="${1:-$(grok_auth_dest)}"
  rm -f -- "$(grok_auth_unpersisted_local_path "$dest")" \
    "$(grok_auth_unpersisted_store_path "$dest")"
  return 0
}

# 0 when the shared store is still the copy a failed write-back left behind.
# An unreadable or missing store is not treated as a newer token.
grok_auth_unpersisted_store_is_current() {
  local src="$1" dest="$2" pending_local pending_store
  pending_local="$(grok_auth_unpersisted_local_path "$dest")"
  pending_store="$(grok_auth_unpersisted_store_path "$dest")"
  if [[ ! -s "$pending_local" || ! -f "$pending_store" ]]; then
    return 1
  fi
  if [[ ! -f "$src" ]]; then
    return 0
  fi
  if [[ ! -r "$src" ]]; then
    return 0
  fi
  if cmp -s -- "$src" "$pending_store"; then
    return 0
  fi
  return 1
}

# Keep the rotated local file. If a stale store copy already replaced it,
# put the saved snapshot back. Never prints auth bytes.
grok_auth_keep_or_restore_unpersisted_local() {
  local src="$1" dest="$2" pending_local
  pending_local="$(grok_auth_unpersisted_local_path "$dest")"
  if [[ ! -s "$pending_local" ]]; then
    printf '%s\n' "grok auth sync: rotated local auth snapshot is missing; not copying the stale store." >&2
    return 1
  fi
  if [[ -f "$dest" ]] && cmp -s -- "$dest" "$pending_local"; then
    chmod 600 -- "$dest" || true
    printf '%s\n' "grok auth sync: kept rotated local auth; stale store was not copied" >&2
    return 0
  fi
  if [[ ! -f "$dest" ]] || { [[ -f "$src" ]] && cmp -s -- "$dest" "$src"; }; then
    if ! grok_auth_copy_private "$pending_local" "$dest"; then
      printf '%s\n' "grok auth sync: could not restore rotated local auth from snapshot." >&2
      return 1
    fi
    printf '%s\n' "grok auth sync: restored rotated local auth from snapshot" >&2
    return 0
  fi
  # A newer local revision must not be replaced by the stale store or by the
  # older snapshot. Point the snapshot at the bytes prepare should persist.
  if ! grok_auth_copy_private "$dest" "$pending_local"; then
    printf '%s\n' "grok auth sync: could not refresh the rotated local auth snapshot." >&2
    return 1
  fi
  chmod 600 -- "$dest" || true
  printf '%s\n' "grok auth sync: kept rotated local auth; stale store was not copied" >&2
  return 0
}

# Called after a probe rotated local auth and the store copy failed. The store
# snapshot must still match the store; a newer store stays authoritative.
grok_auth_record_unpersisted_rotation() {
  local dest src store_snap pending_local pending_store
  local pending_local_tmp pending_store_tmp old_umask
  dest="$(grok_auth_dest)"
  src="$(grok_auth_source)"
  store_snap="${GROK_AUTH_STORE_SNAPSHOT_PATH:-}"
  pending_local="$(grok_auth_unpersisted_local_path "$dest")"
  pending_store="$(grok_auth_unpersisted_store_path "$dest")"
  pending_local_tmp="${pending_local}.tmp.$$"
  pending_store_tmp="${pending_store}.tmp.$$"
  if [[ ! -s "$dest" ]]; then
    return 0
  fi
  grok_auth_clear_unpersisted "$dest"
  if [[ -f "$src" ]]; then
    if [[ -z "$store_snap" || ! -f "$store_snap" ]] || ! cmp -s -- "$src" "$store_snap"; then
      return 0
    fi
    if ! grok_auth_copy_private "$dest" "$pending_local_tmp"; then
      rm -f -- "$pending_local_tmp" "$pending_store_tmp"
      return 1
    fi
    if ! grok_auth_copy_private "$src" "$pending_store_tmp"; then
      rm -f -- "$pending_local_tmp" "$pending_store_tmp"
      return 1
    fi
    mv -f -- "$pending_local_tmp" "$pending_local"
    mv -f -- "$pending_store_tmp" "$pending_store"
    return 0
  fi
  if [[ -n "$store_snap" && -s "$store_snap" ]]; then
    return 0
  fi
  if ! grok_auth_copy_private "$dest" "$pending_local_tmp"; then
    rm -f -- "$pending_local_tmp" "$pending_store_tmp"
    return 1
  fi
  old_umask="$(umask)"
  umask 077
  if ! : >"$pending_store_tmp"; then
    umask "$old_umask"
    rm -f -- "$pending_local_tmp" "$pending_store_tmp"
    return 1
  fi
  chmod 600 -- "$pending_store_tmp" || true
  umask "$old_umask"
  mv -f -- "$pending_local_tmp" "$pending_local"
  mv -f -- "$pending_store_tmp" "$pending_store"
  return 0
}

# Body for grok_auth_sync_from_store_if_newer. Runs inside the store lock.
grok_auth_sync_locked_body() {
  local src dest dir tmp absent
  src="${GROK_AUTH_SYNC_SRC:?}"
  dest="${GROK_AUTH_SYNC_DEST:?}"
  umask 077
  # Check the unpersisted rotation before the identical-bytes return. After a
  # failed write-back the next prepare used to copy the stale store onto the
  # local file; once those bytes match, the snapshot is the only copy of the
  # rotated token.
  if grok_auth_unpersisted_store_is_current "$src" "$dest"; then
    if [[ -f "$src" && ! -r "$src" ]]; then
      printf '%s\n' "grok auth sync: shared store is not readable; rotated local auth was left in place." >&2
      return 1
    fi
    grok_auth_keep_or_restore_unpersisted_local "$src" "$dest"
    return $?
  fi
  if [[ -s "$(grok_auth_unpersisted_local_path "$dest")" &&
    ! -f "$(grok_auth_unpersisted_store_path "$dest")" ]]; then
    grok_auth_keep_or_restore_unpersisted_local "$src" "$dest"
    return $?
  fi
  if [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; then
    chmod 600 -- "$dest"
    grok_auth_clear_unpersisted "$dest"
    return 0
  fi
  grok_auth_clear_unpersisted "$dest"
  absent=0
  if [[ ! -f "$dest" ]]; then
    absent=1
  fi
  dir="$(dirname -- "$dest")"
  mkdir -p -- "$dir"
  chmod 700 -- "$dir" 2>/dev/null || true
  tmp="$(mktemp "${dir}/auth.json.tmp.XXXXXX")"
  # shellcheck disable=SC2064
  trap "rm -f -- $(printf '%q' "$tmp")" EXIT
  cp -- "$src" "$tmp"
  chmod 600 -- "$tmp"
  mv -- "$tmp" "$dest"
  trap - EXIT
  if [[ "$absent" -eq 1 ]]; then
    printf '%s\n' "grok auth sync: installed local from store (local was absent)" >&2
  else
    printf '%s\n' "grok auth sync: refreshed local from store copy" >&2
  fi
}

# Copy store → local when bytes differ (or local is missing). Mode 600 either way.
grok_auth_sync_from_store_if_newer() {
  local src dest
  src="$(grok_auth_source)"
  dest="$(grok_auth_dest)"
  if [[ ! -f "$src" || ! -r "$src" ]]; then
    return 0
  fi
  grok_auth_install_dest
  grok_auth_run_locked env \
    GROK_AUTH_LIB="$(grok_auth_lib_path)" \
    GROK_AUTH_SYNC_SRC="$src" \
    GROK_AUTH_SYNC_DEST="$dest" \
    bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_sync_locked_body'
}

# Body for grok_auth_write_back_to_store. Runs inside the store lock.
# Re-checks the store snapshot so a writer who landed between the outer check
# and the lock cannot be overwritten. Refreshes the snapshot after a successful
# write so a later rotation in this process can still be saved.
grok_auth_write_back_locked_body() {
  local src dest store_snap dir tmp
  src="${GROK_AUTH_WB_SRC:?}"
  dest="${GROK_AUTH_WB_DEST:?}"
  store_snap="${GROK_AUTH_WB_STORE_SNAP:?}"
  umask 077
  if [[ ! -f "$src" || ! -s "$src" ]]; then
    return 0
  fi
  if [[ -f "$dest" ]] && ! cmp -s -- "$dest" "$store_snap"; then
    printf '%s\n' "grok auth sync: shared store changed during run; skip write-back" >&2
    grok_auth_clear_unpersisted "$src"
    return 0
  fi
  if [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; then
    grok_auth_clear_unpersisted "$src"
    return 0
  fi
  dir="$(dirname -- "$dest")"
  mkdir -p -- "$dir"
  tmp="$(mktemp "${dir}/auth.json.tmp.XXXXXX")"
  # shellcheck disable=SC2064
  trap "rm -f -- $(printf '%q' "$tmp")" EXIT
  cp -- "$src" "$tmp"
  chmod 600 -- "$tmp"
  mv -- "$tmp" "$dest"
  trap - EXIT
  cp -- "$dest" "$store_snap" || true
  grok_auth_clear_unpersisted "$src"
  printf '%s\n' "grok auth sync: wrote refreshed local copy back to store" >&2
}

# Store ← local only after a successful probe, and only when both snapshots
# exist and the shared store was not replaced concurrently. Fail closed.
grok_auth_write_back_to_store() {
  local src dest snap store_snap rc=0 errexit=0
  dest="$(grok_auth_source)"
  src="$(grok_auth_dest)"
  snap="${GROK_AUTH_SNAPSHOT_PATH:-}"
  store_snap="${GROK_AUTH_STORE_SNAPSHOT_PATH:-}"
  if [[ "${GROK_AUTH_PROBE_OK:-}" != 1 ]]; then
    return 0
  fi
  if [[ ! -f "$src" || ! -s "$src" ]]; then
    return 0
  fi
  if [[ -z "$snap" || ! -f "$snap" ]]; then
    return 0
  fi
  if [[ -z "$store_snap" || ! -f "$store_snap" ]]; then
    return 0
  fi
  if cmp -s -- "$src" "$snap"; then
    return 0
  fi
  if [[ -f "$dest" ]] && ! cmp -s -- "$dest" "$store_snap"; then
    printf '%s\n' "grok auth sync: shared store changed during run; skip write-back" >&2
    grok_auth_clear_unpersisted "$src"
    return 0
  fi
  if [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; then
    grok_auth_clear_unpersisted "$src"
    return 0
  fi
  case $- in
    *e*) errexit=1 ;;
  esac
  set +e
  grok_auth_run_locked env \
    GROK_AUTH_LIB="$(grok_auth_lib_path)" \
    GROK_AUTH_WB_SRC="$src" \
    GROK_AUTH_WB_DEST="$dest" \
    GROK_AUTH_WB_STORE_SNAP="$store_snap" \
    bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_write_back_locked_body'
  rc=$?
  if [[ "$rc" -ne 0 ]]; then
    # The rotated token is only local. Snapshot it before the caller cleans
    # /tmp so the next prepare cannot adopt the stale store bytes.
    grok_auth_record_unpersisted_rotation || true
  fi
  if [[ "$errexit" -eq 1 ]]; then
    set -e
  fi
  return "$rc"
}

# Body for grok_auth_persist_unpersisted_rotation. Runs inside the store lock.
# Copies the saved rotation into the store when the store is still stale.
grok_auth_persist_unpersisted_locked_body() {
  local src dest pending_local
  src="${GROK_AUTH_WB_SRC:?}"
  dest="${GROK_AUTH_WB_DEST:?}"
  pending_local="$(grok_auth_unpersisted_local_path "$src")"
  umask 077
  if ! grok_auth_unpersisted_store_is_current "$dest" "$src"; then
    # The store moved after the failure. Adopt it and drop the old snapshot
    # so this prepare cannot publish the local rotation over that newer copy.
    if [[ -f "$dest" && -r "$dest" ]]; then
      grok_auth_copy_private "$dest" "$src" || return 1
    fi
    grok_auth_clear_unpersisted "$src"
    return 0
  fi
  if [[ -f "$dest" && ! -r "$dest" ]]; then
    printf '%s\n' "grok auth sync: shared store is not readable; rotated local auth was left in place." >&2
    return 1
  fi
  if [[ ! -s "$src" ]] || { [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; }; then
    grok_auth_copy_private "$pending_local" "$src" || return 1
  fi
  if [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; then
    grok_auth_clear_unpersisted "$src"
    return 0
  fi
  grok_auth_copy_private "$src" "$dest" || return 1
  grok_auth_clear_unpersisted "$src"
  printf '%s\n' "grok auth sync: wrote refreshed local copy back to store" >&2
}

# Publish a rotation the previous process could not write. Returns 0 when
# there is nothing to publish or the store now has the local bytes. Returns 1
# when the good token is still only local.
grok_auth_persist_unpersisted_rotation() {
  local src dest rc=0 errexit=0
  dest="$(grok_auth_source)"
  src="$(grok_auth_dest)"
  if ! grok_auth_unpersisted_store_is_current "$dest" "$src"; then
    return 0
  fi
  case $- in
    *e*) errexit=1 ;;
  esac
  set +e
  grok_auth_run_locked env \
    GROK_AUTH_LIB="$(grok_auth_lib_path)" \
    GROK_AUTH_WB_SRC="$src" \
    GROK_AUTH_WB_DEST="$dest" \
    bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_persist_unpersisted_locked_body'
  rc=$?
  if [[ "$errexit" -eq 1 ]]; then
    set -e
  fi
  return "$rc"
}

grok_auth_snapshot_local() {
  local dest snap store_path store_snap old_umask
  dest="$(grok_auth_dest)"
  old_umask="$(umask)"
  umask 077
  snap="$(mktemp "${TMPDIR:-/tmp}/grok-auth-snap.XXXXXX")" || {
    umask "$old_umask"
    return 1
  }
  chmod 600 -- "$snap" || true
  GROK_AUTH_SNAPSHOT_PATH="$snap"
  export -n GROK_AUTH_SNAPSHOT_PATH 2>/dev/null || true
  if [[ -f "$dest" ]]; then
    cp -- "$dest" "$snap" || {
      umask "$old_umask"
      return 1
    }
  else
    : >"$snap" || {
      umask "$old_umask"
      return 1
    }
  fi
  store_snap="$(mktemp "${TMPDIR:-/tmp}/grok-auth-store-snap.XXXXXX")" || {
    umask "$old_umask"
    return 1
  }
  chmod 600 -- "$store_snap" || true
  GROK_AUTH_STORE_SNAPSHOT_PATH="$store_snap"
  export -n GROK_AUTH_STORE_SNAPSHOT_PATH 2>/dev/null || true
  store_path="$(grok_auth_source)"
  if [[ -f "$store_path" ]]; then
    cp -- "$store_path" "$store_snap" || {
      umask "$old_umask"
      return 1
    }
  else
    : >"$store_snap" || {
      umask "$old_umask"
      return 1
    }
  fi
  umask "$old_umask"
  printf '%s\n' "$snap"
}

grok_auth_cleanup_snapshot() {
  local snap="${GROK_AUTH_SNAPSHOT_PATH:-}"
  local store_snap="${GROK_AUTH_STORE_SNAPSHOT_PATH:-}"
  if [[ -n "$snap" ]]; then
    rm -f -- "$snap"
  fi
  if [[ -n "$store_snap" ]]; then
    rm -f -- "$store_snap"
  fi
  unset GROK_AUTH_SNAPSHOT_PATH GROK_AUTH_STORE_SNAPSHOT_PATH
  grok_auth_release_store_lock
  return 0
}

# 128+signal. Shared by the no-child abort and by run_child when a trapped
# signal interrupts an otherwise successful wait.
grok_auth_signal_status() {
  local sig="${1:-${GROK_AUTH_SIGNAL_NAME:-TERM}}"
  case "$sig" in
    HUP) printf '%s\n' 129 ;;
    INT) printf '%s\n' 130 ;;
    TERM) printf '%s\n' 143 ;;
    *) printf '%s\n' 1 ;;
  esac
}

# 0 when a signal was recorded. Prints the abort reason. Callers must not start grok.
grok_auth_prepare_was_signaled() {
  if [[ "${GROK_AUTH_SIGNAL_RECEIVED:-}" != 1 ]]; then
    return 1
  fi
  printf '%s\n' "grok auth sync: signal received before grok started; not starting grok." >&2
  return 0
}

# Forward TERM to the child. Do not record $? here. A signal that lands on a
# successful builtin sees $?=0, and storing that would make wait look like
# success. The signal name is an argument because the trap body does not
# receive it from bash.
# With no child (prepare's flock/cp, or the gap before spawn), exit. Recording
# the flag and returning would let prepare finish and still launch grok.
grok_auth_forward_signal() {
  local sig="${1:-TERM}"
  if [[ -z "${GROK_AUTH_SIGNAL_NAME:-}" ]]; then
    GROK_AUTH_SIGNAL_NAME=$sig
  fi
  GROK_AUTH_SIGNAL_RECEIVED=1
  export -n GROK_AUTH_SIGNAL_RECEIVED GROK_AUTH_SIGNAL_NAME 2>/dev/null || true
  if [[ -n "${GROK_AUTH_CHILD_PID:-}" ]]; then
    kill -s TERM -- "${GROK_AUTH_CHILD_PID}" 2>/dev/null || true
    return 0
  fi
  # Pid not published yet, or EXIT cleanup is already running. Exiting here
  # would orphan the child or skip snapshot removal.
  if [[ "${GROK_AUTH_CHILD_SPAWNING:-}" == 1 || "${GROK_AUTH_IN_FINISH:-}" == 1 ]]; then
    return 0
  fi
  printf '%s\n' "grok auth sync: signal received before grok started; not starting grok." >&2
  exit "$(grok_auth_signal_status "$sig")"
}

grok_auth_install_signal_traps() {
  trap 'grok_auth_forward_signal HUP' HUP
  trap 'grok_auth_forward_signal INT' INT
  trap 'grok_auth_forward_signal TERM' TERM
}

# Reap pid. wait returns as soon as a trapped signal arrives, often while the
# child is still running; clearing GROK_AUTH_CHILD_PID there skips the reap.
# Loop until the pid is gone. Caller runs with set +e. A stuck child that
# survives repeated interrupted waits is killed so the loop cannot spin.
grok_auth_reap_pid() {
  local pid="$1"
  local rc=0
  local spins=0
  if [[ -z "$pid" ]]; then
    return 0
  fi
  while true; do
    wait "$pid"
    rc=$?
    if ! kill -0 "$pid" 2>/dev/null; then
      break
    fi
    if [[ "$rc" -eq 127 ]]; then
      break
    fi
    spins=$((spins + 1))
    if [[ "$spins" -ge 8 ]]; then
      kill -s KILL -- "$pid" 2>/dev/null || true
    fi
  done
  return "$rc"
}

# EXIT handler: write back only after a successful probe, then always remove
# /tmp snapshots and drop the store lock. set +e so a failed write-back cannot
# skip cleanup. Write-back failure is fatal. Exit 1 alone is not enough: the
# next prepare would copy the stale store over the rotated local token. Record
# that rotation beside the local file first so prepare restores it instead.
grok_auth_finish_exit() {
  set +e
  local write_rc=0
  GROK_AUTH_IN_FINISH=1
  if [[ -n "${GROK_AUTH_CHILD_PID:-}" ]]; then
    kill -s TERM -- "${GROK_AUTH_CHILD_PID}" 2>/dev/null || true
    grok_auth_reap_pid "${GROK_AUTH_CHILD_PID}" || true
    GROK_AUTH_CHILD_PID=""
  fi
  if [[ "${GROK_AUTH_PROBE_OK:-}" == 1 && "${GROK_AUTH_SIGNAL_RECEIVED:-}" != 1 ]]; then
    grok_auth_write_back_to_store
    write_rc=$?
  fi
  if [[ "$write_rc" -ne 0 ]]; then
    printf '%s\n' "grok auth sync: refreshed auth could not be written back to the store." >&2
    if ! grok_auth_record_unpersisted_rotation; then
      printf '%s\n' "grok auth sync: could not save the rotated local auth snapshot." >&2
    fi
  fi
  grok_auth_cleanup_snapshot
  if [[ "$write_rc" -ne 0 ]]; then
    exit 1
  fi
}

# Background + wait so SIGTERM/SIGINT run the trap while grok is still in
# flight, instead of leaving an EXIT-only handler that never cleans /tmp.
# Closes the store-lock fd in the child. Snapshot paths are not exported; -u
# drops them if a caller exported them anyway.
grok_auth_run_child() {
  local rc=0
  local errexit=0
  local pid=""
  case $- in
    *e*) errexit=1 ;;
  esac
  # A signal during prepare (flock/cp) is already recorded. Do not clear it
  # and do not start grok. A signal after the child is backgrounded but before
  # its pid is published is applied once the pid exists.
  if [[ "${GROK_AUTH_SIGNAL_RECEIVED:-}" == 1 ]]; then
    printf '%s\n' "grok auth sync: signal received before grok started; not starting grok." >&2
    rc="$(grok_auth_signal_status)"
    if [[ "$errexit" -eq 1 ]]; then
      set -e
    fi
    return "$rc"
  fi
  set +e
  GROK_AUTH_CHILD_SPAWNING=1
  "$@" 9>&- &
  pid=$!
  GROK_AUTH_CHILD_PID=$pid
  GROK_AUTH_CHILD_SPAWNING=0
  if [[ "${GROK_AUTH_SIGNAL_RECEIVED:-}" == 1 ]]; then
    kill -s TERM -- "$pid" 2>/dev/null || true
  fi
  grok_auth_reap_pid "$pid"
  rc=$?
  # Never replace wait's status with the trap's $?. If the child itself
  # exited 0 after the shell was signaled, that is still not success.
  if [[ "${GROK_AUTH_SIGNAL_RECEIVED:-}" == 1 && "$rc" -eq 0 ]]; then
    rc="$(grok_auth_signal_status)"
  fi
  GROK_AUTH_CHILD_PID=""
  if [[ "$errexit" -eq 1 ]]; then
    set -e
  fi
  return "$rc"
}

# Lock the shared store (a missing directory fails closed — do not start grok
# with no exclusion), refresh local bytes from the store, and snapshot both
# files. Non-zero means the caller must not start grok. A failed store→local
# copy leaves the previous local bytes in place; snapshotting those and probing
# them would let a later refresh overwrite the store copy that did not install.
# A rotation the store does not have yet is persisted before the snapshot.
# Until that succeeds, grok is not started, so the next probe cannot rotate
# the only good token away before it is durable.
grok_auth_prepare_for_probe() {
  local lock_rc=0 sync_rc=0 snap_rc=0 persist_rc=0
  local errexit=0
  # Never inherit probe success from a parent shell or an earlier run in-process.
  unset GROK_AUTH_PROBE_OK
  case $- in
    *e*) errexit=1 ;;
  esac
  if grok_auth_prepare_was_signaled; then
    return 1
  fi
  set +e
  grok_auth_hold_store_lock
  lock_rc=$?
  if grok_auth_prepare_was_signaled; then
    [[ "$errexit" -eq 0 ]] || set -e
    return 1
  fi
  if [[ "$lock_rc" -eq 0 ]]; then
    grok_auth_sync_from_store_if_newer
    sync_rc=$?
    if grok_auth_prepare_was_signaled; then
      [[ "$errexit" -eq 0 ]] || set -e
      return 1
    fi
    if [[ "$sync_rc" -eq 0 ]]; then
      grok_auth_persist_unpersisted_rotation
      persist_rc=$?
    fi
    if grok_auth_prepare_was_signaled; then
      [[ "$errexit" -eq 0 ]] || set -e
      return 1
    fi
    # Snapshot only after local and store agree, including a retried write of
    # a rotation that was previously only local. Snapshotting that local file
    # while the store is still stale would make a later no-op write-back look
    # safe and would let the next probe rotate the token again.
    if [[ "$sync_rc" -eq 0 && "$persist_rc" -eq 0 ]]; then
      grok_auth_snapshot_local >/dev/null
      snap_rc=$?
    fi
  fi
  if [[ "$errexit" -eq 1 ]]; then
    set -e
  fi
  if grok_auth_prepare_was_signaled; then
    return 1
  fi
  if [[ "$lock_rc" -ne 0 ]]; then
    printf '%s\n' "grok auth sync: could not lock the shared store; not starting grok." >&2
    return 1
  fi
  if [[ "$sync_rc" -ne 0 ]]; then
    # Drop probe success and any snapshot so a caller that ignores this status
    # still cannot publish the stale local bytes over the store.
    unset GROK_AUTH_PROBE_OK
    grok_auth_cleanup_snapshot
    printf '%s\n' "grok auth sync: store to local copy failed; not starting grok." >&2
    return 1
  fi
  if [[ "$persist_rc" -ne 0 ]]; then
    unset GROK_AUTH_PROBE_OK
    grok_auth_cleanup_snapshot
    printf '%s\n' "grok auth sync: rotated auth is still only in the local file; not starting grok." >&2
    return 1
  fi
  if [[ "$snap_rc" -ne 0 ]]; then
    printf '%s\n' "grok auth sync: snapshot failed; not starting grok (write-back would be unsafe)." >&2
    return 1
  fi
  return 0
}
