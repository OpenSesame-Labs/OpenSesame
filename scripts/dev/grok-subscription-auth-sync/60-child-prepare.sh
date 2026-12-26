# shellcheck shell=bash
# Snapshot paths are not exported; -u drops them if a caller exported them.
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
  # Without job control bash gives a background job /dev/null as stdin. Reattach
  # fd 0 for a pipe or file redirect via a saved dup (not 0</dev/stdin). Skip when
  # fd 0 is closed or /dev/null (models preflight with no prompt input).
  local keep_stdin=0 stdin_dup=0 arg
  for arg in "$@"; do
    if [[ "$arg" == "-" || "$arg" == /dev/stdin ]]; then
      keep_stdin=1
      break
    fi
  done
  # File redirect (`grok - <prompt.txt`) is not a pipe but must keep fd 0.
  if [[ "$keep_stdin" -eq 0 ]] && [[ ! -t 0 && ! -p /dev/stdin ]]; then
    if [[ -e /dev/fd/0 ]] && ! [[ /dev/fd/0 -ef /dev/null ]]; then
      keep_stdin=1
    elif [[ -e /proc/self/fd/0 ]] && ! [[ /proc/self/fd/0 -ef /dev/null ]]; then
      keep_stdin=1
    fi
  fi
  if [[ "$keep_stdin" -eq 1 ]]; then
    if { exec 3<&0; } 2>/dev/null; then
      stdin_dup=1
    else
      keep_stdin=0
    fi
  fi
  # Close fd 9 in the child only when this shell still holds the store lock.
  # After prepare, the lock fd is already closed; closing it again aborts the
  # spawn. When the lock is held, the child must not inherit that fd.
  if grok_auth_lock_fd_open; then
    if [[ "$keep_stdin" -eq 1 ]]; then
      "$@" 0<&3 3<&- 9>&- &
    else
      "$@" 9>&- &
    fi
  elif [[ "$keep_stdin" -eq 1 ]]; then
    "$@" 0<&3 3<&- &
  else
    "$@" &
  fi
  if [[ "$stdin_dup" -eq 1 ]]; then
    { exec 3<&-; } 2>/dev/null || true
  fi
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
# the only good token away before it is durable. On success the store lock is
# released and the snapshot paths stay in this shell for finish_exit.
grok_auth_prepare_abort() {
  unset GROK_AUTH_PROBE_OK
  grok_auth_cleanup_snapshot
}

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
  if [[ "$lock_rc" -eq 0 && "${GROK_AUTH_SIGNAL_RECEIVED:-}" != 1 ]]; then
    grok_auth_sync_from_store_if_newer
    sync_rc=$?
  fi
  if [[ "$lock_rc" -eq 0 && "$sync_rc" -eq 0 && "${GROK_AUTH_SIGNAL_RECEIVED:-}" != 1 ]]; then
    grok_auth_persist_unpersisted_rotation
    persist_rc=$?
  fi
  if [[ "$lock_rc" -eq 0 && "$sync_rc" -eq 0 && "$persist_rc" -eq 0 && "${GROK_AUTH_SIGNAL_RECEIVED:-}" != 1 ]]; then
    # Snapshot only after local and store agree, including a retried write of
    # a rotation that was previously only local. Snapshotting that local file
    # while the store is still stale would make a later no-op write-back look
    # safe and would let the next probe rotate the token again.
    grok_auth_snapshot_local >/dev/null
    snap_rc=$?
  fi
  if [[ "$errexit" -eq 1 ]]; then
    set -e
  fi
  if [[ "$lock_rc" -ne 0 ]]; then
    printf '%s\n' "grok auth sync: could not lock the shared store; not starting grok." >&2
    return 1
  fi
  if grok_auth_prepare_was_signaled; then
    # Hold already succeeded. Drop the lock and any partial snapshots before
    # returning so a caller that does not exit does not keep the flock.
    grok_auth_prepare_abort
    return 1
  fi
  if [[ "$sync_rc" -ne 0 ]]; then
    # Drop probe success and any snapshot so a caller that ignores this status
    # still cannot publish the stale local bytes over the store.
    grok_auth_prepare_abort
    printf '%s\n' "grok auth sync: store to local copy failed; not starting grok." >&2
    return 1
  fi
  if [[ "$persist_rc" -ne 0 ]]; then
    grok_auth_prepare_abort
    printf '%s\n' "grok auth sync: rotated auth is still only in the local file; not starting grok." >&2
    return 1
  fi
  if [[ "$snap_rc" -ne 0 ]]; then
    # A partial snapshot must not keep the store lock or leave /tmp files.
    # Callers that ignore this status still must not publish from them.
    grok_auth_prepare_abort
    printf '%s\n' "grok auth sync: snapshot failed; not starting grok (write-back would be unsafe)." >&2
    return 1
  fi
  grok_auth_release_store_lock
  return 0
}
