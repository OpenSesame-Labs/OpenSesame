# shellcheck shell=bash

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
# skip cleanup. Write-back failure is fatal. Prepare drops the store lock
# before grok; this takes it again so write-back and pin do not race other
# agents. If the lock is already held, hold is a no-op. If it cannot be taken,
# write-back still flocks itself. A failed probe (PROBE_OK unset) or a
# write-back that skipped still compares the local file with the snapshot.
# Bytes that differ are pinned before the snapshot is removed, including when
# an earlier write-back already updated that snapshot. Fail closed when that
# record fails. A pair write-back already saved is left in place. Exit 1 alone
# is not enough: the next prepare would copy the stale store over the rotated
# local token.
grok_auth_finish_exit() {
  # Preserve the status that triggered EXIT. Wrapper traps set
  # GROK_AUTH_EXIT_STATUS before cleanup; a direct EXIT trap still has $? here.
  local exit_rc="${GROK_AUTH_EXIT_STATUS:-$?}"
  unset GROK_AUTH_EXIT_STATUS
  set +e
  local write_rc=0 pin_rc=0 store="" local_path=""
  GROK_AUTH_IN_FINISH=1
  if [[ -n "${GROK_AUTH_CHILD_PID:-}" ]]; then
    kill -s TERM -- "${GROK_AUTH_CHILD_PID}" 2>/dev/null || true
    grok_auth_reap_pid "${GROK_AUTH_CHILD_PID}" || true
    GROK_AUTH_CHILD_PID=""
  fi
  grok_auth_hold_store_lock || true
  if [[ "${GROK_AUTH_PROBE_OK:-}" == 1 && "${GROK_AUTH_SIGNAL_RECEIVED:-}" != 1 ]]; then
    grok_auth_write_back_to_store
    write_rc=$?
    # A reported success that left the store without the local bytes is still
    # a failed write-back. Healing a readable newer store keeps the exit
    # non-zero only when a local rotation was not published (write_rc already
    # non-zero) or the adopt itself fails.
    if [[ "$write_rc" -eq 0 ]] && ! grok_auth_store_holds_local_bytes; then
      if grok_auth_store_moved_forward; then
        grok_auth_reconcile_changed_store "$(grok_auth_source)" "$(grok_auth_dest)" || write_rc=1
      else
        write_rc=1
      fi
    fi
  fi
  if [[ "$write_rc" -ne 0 ]]; then
    printf '%s\n' "grok auth sync: refreshed auth could not be written back to the store." >&2
  fi
  store="$(grok_auth_source)"
  local_path="$(grok_auth_dest)"
  if [[ "$write_rc" -ne 0 ]] && grok_auth_store_moved_forward "$store"; then
    # Do not pin the unpublished rotation over a newer readable store.
    if [[ ! -f "$local_path" ]] || ! cmp -s -- "$local_path" "$store"; then
      grok_auth_reconcile_changed_store "$store" "$local_path" || true
    else
      grok_auth_clear_unpersisted "$local_path"
    fi
  elif grok_auth_local_rotation_needs_pin || { [[ "$write_rc" -ne 0 ]] && ! grok_auth_rotation_is_durable; }; then
    if ! grok_auth_record_unpersisted_rotation || ! grok_auth_rotation_is_durable; then
      pin_rc=1
      printf '%s\n' "grok auth sync: could not save the rotated local auth snapshot." >&2
    fi
  fi
  grok_auth_cleanup_snapshot
  if [[ "$write_rc" -ne 0 || "$pin_rc" -ne 0 ]]; then
    exit 1
  fi
  exit "$exit_rc"
}

# Background + wait so SIGTERM/SIGINT run the trap while grok is still in
# flight, instead of leaving an EXIT-only handler that never cleans /tmp.
# Closes the store-lock fd in the child only while this shell still holds it.
