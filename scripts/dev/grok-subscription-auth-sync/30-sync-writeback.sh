# shellcheck shell=bash
# 0 when the local rotation is already in the store, or a sidecar captures
# the same local bytes (full pair or local-only pin).
grok_auth_rotation_is_durable() {
  local dest src pending_local
  dest="$(grok_auth_dest)"
  src="$(grok_auth_source)"
  if [[ ! -s "$dest" ]]; then
    return 0
  fi
  if [[ -f "$src" && -r "$src" ]] && cmp -s -- "$dest" "$src"; then
    return 0
  fi
  pending_local="$(grok_auth_unpersisted_local_path "$dest")"
  if [[ -s "$pending_local" ]] && cmp -s -- "$pending_local" "$dest"; then
    return 0
  fi
  return 1
}

# 0 when this process's snapshot shows the local file changed and those bytes
# are not durable. A store copy saved by an earlier write-back does not skip
# this check: bytes that differ from the updated snapshot still need a pin.
# Missing snapshots are write-back's responsibility.
grok_auth_local_rotation_needs_pin() {
  local dest snap
  dest="$(grok_auth_dest)"
  snap="${GROK_AUTH_SNAPSHOT_PATH:-}"
  if [[ ! -s "$dest" ]]; then
    return 1
  fi
  if [[ -z "$snap" || ! -f "$snap" ]]; then
    return 1
  fi
  if cmp -s -- "$dest" "$snap"; then
    return 1
  fi
  if grok_auth_rotation_is_durable; then
    return 1
  fi
  return 0
}

# Pin local bytes without a store sidecar. Sync then keeps the local file, and
# persist refuses to start grok or to publish over a store this process did
# not prove stable. A full pair that already captures this local file is left
# alone so a later call cannot delete a write-back that saved it. When this
# pin is a failed follow-up and the store snapshot still matches the live
# store, also note those store bytes so a later prepare can adopt them
# instead of wedging on the pin.
grok_auth_pin_torn_local_rotation() {
  local dest="$1" pending_local="$2" pending_store="$3"
  if [[ -s "$pending_local" && -f "$pending_store" ]]; then
    return 0
  fi
  if [[ -s "$pending_local" && ! -f "$pending_store" ]] && cmp -s -- "$pending_local" "$dest"; then
    rm -f -- "$(grok_auth_unpersisted_publish_path "$dest")"
    grok_auth_maybe_note_authoritative_store "$dest" || return 1
    return 0
  fi
  if ! grok_auth_copy_private "$dest" "$pending_local"; then
    return 1
  fi
  # No complete pair was present. An orphan store sidecar would let sync
  # treat the store as authoritative and replace the local token.
  # Drop a publish marker too: these bytes must not be written over the store.
  rm -f -- "$pending_store" "$(grok_auth_unpersisted_publish_path "$dest")"
  grok_auth_maybe_note_authoritative_store "$dest" || return 1
  if [[ -s "$pending_local" ]] && cmp -s -- "$pending_local" "$dest"; then
    return 0
  fi
  return 1
}

# Called after a probe rotated local auth and the store copy failed or never
# ran. When the store snapshot still matches, or the snapshot is missing and
# the live store is the copy to publish over later, record a full pair so the
# next prepare can publish. When the snapshot exists and the store changed,
# pin the local bytes alone: a newer store is not overwritten, and sync cannot
# copy it over the rotation. An existing full pair is left in place.
# finish_exit calls this again after write-back already saved a good pair; the
# second call must not delete that pair. A missing store file with a
# non-empty snapshot is still recorded so the next prepare retries the publish.
# A follow-up after GROK_AUTH_ROTATION_PERSISTED uses the same rule: a matching
# or missing snapshot becomes a full pair (this process still does not publish
# it), and a moved store stays a torn pin so prepare fails closed.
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
  if [[ -f "$src" && -r "$src" ]] && cmp -s -- "$dest" "$src"; then
    return 0
  fi
  if [[ -f "$src" ]]; then
    # A present snapshot that differs is a newer store. A missing snapshot is
    # not that case: the live store is the stale copy the next prepare publishes
    # over, once it is recorded beside the local rotation.
    if [[ -n "$store_snap" && -f "$store_snap" ]] && ! cmp -s -- "$src" "$store_snap"; then
      grok_auth_pin_torn_local_rotation "$dest" "$pending_local" "$pending_store"
      return $?
    fi
    if ! grok_auth_copy_private "$dest" "$pending_local_tmp"; then
      rm -f -- "$pending_local_tmp" "$pending_store_tmp"
      return 1
    fi
    if ! grok_auth_copy_private "$src" "$pending_store_tmp"; then
      rm -f -- "$pending_local_tmp" "$pending_store_tmp"
      return 1
    fi
  elif [[ -n "$store_snap" && -s "$store_snap" ]]; then
    if ! grok_auth_copy_private "$dest" "$pending_local_tmp"; then
      rm -f -- "$pending_local_tmp" "$pending_store_tmp"
      return 1
    fi
    if ! grok_auth_copy_private "$store_snap" "$pending_store_tmp"; then
      rm -f -- "$pending_local_tmp" "$pending_store_tmp"
      return 1
    fi
  else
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
  fi
  if [[ -s "$pending_local" && -f "$pending_store" ]] \
    && cmp -s -- "$pending_local_tmp" "$pending_local" \
    && cmp -s -- "$pending_store_tmp" "$pending_store"; then
    rm -f -- "$pending_local_tmp" "$pending_store_tmp"
    grok_auth_note_publishable_unpersisted "$dest" || return 1
    if [[ "${GROK_AUTH_PROBE_OK:-}" != 1 && "${GROK_AUTH_ROTATION_PERSISTED:-}" != 1 ]]; then
      grok_auth_mark_deferred_pair_publishable "$dest" || return 1
    fi
    return 0
  fi
  if grok_auth_install_unpersisted_pair \
    "$pending_local" "$pending_store" \
    "$pending_local_tmp" "$pending_store_tmp"; then
    grok_auth_note_publishable_unpersisted "$dest" || return 1
    if [[ "${GROK_AUTH_PROBE_OK:-}" != 1 && "${GROK_AUTH_ROTATION_PERSISTED:-}" != 1 ]]; then
      grok_auth_mark_deferred_pair_publishable "$dest" || return 1
    fi
    return 0
  fi
  return 1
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
  # A truncated or unreadable store is not a newer token. Copying it would
  # erase the only local credential and then drop its pins. Match write-back:
  # ! -s is not "moved forward". Fail closed and leave both in place.
  if [[ ! -r "$src" || ! -s "$src" ]]; then
    if [[ -s "$dest" || -s "$(grok_auth_unpersisted_local_path "$dest")" ]]; then
      printf '%s\n' "grok auth sync: empty or unreadable store is not newer; local auth was left in place." >&2
      return 1
    fi
  fi
  if [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; then
    chmod 600 -- "$dest"
    # Bytes already match. Drop sidecars only when they are obsolete. A torn
    # local-only pin of different bytes is a failed follow-up and must stay.
    if ! grok_auth_torn_pin_holds_other_bytes "$dest"; then
      grok_auth_clear_unpersisted "$dest"
    fi
    return 0
  fi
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
  # Clear only after the store copy is in place. A failed mv must leave the
  # pin so the next sync can still restore the rotation.
  grok_auth_clear_unpersisted "$dest"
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

# 0 when the local file is empty, or the shared store holds its bytes.
# A local-only pin does not count. Empty local has nothing to publish.
grok_auth_store_holds_local_bytes() {
  local local_path store
  local_path="$(grok_auth_dest)"
  store="$(grok_auth_source)"
  if [[ ! -s "$local_path" ]]; then
    return 0
  fi
  [[ -f "$store" && -r "$store" ]] && cmp -s -- "$local_path" "$store"
}

# 0 when the live store is a readable non-empty file that differs from the
# in-process store snapshot. That is a newer concurrent copy, not a missing
# or unreadable store. Pass the store and snapshot when the caller is not
# this shell (the locked write-back subshell unsets the snapshot variables).
grok_auth_store_moved_forward() {
  local store="${1:-$(grok_auth_source)}"
  local store_snap="${2:-${GROK_AUTH_STORE_SNAPSHOT_PATH:-}}"
  [[ -n "$store_snap" && -f "$store_snap" && -f "$store" && -r "$store" && -s "$store" ]] || return 1
  ! cmp -s -- "$store" "$store_snap"
}

# Copy a newer readable store onto the local file and drop pins. A torn
# local-only pin of the rotation this process failed to publish would make
# pinned_followup_is_refresh refuse every later adopt. Returns 0 when local
# now matches the store. Returns 1 when the store is missing, empty,
# unreadable, or the copy failed. Never prints auth bytes.
grok_auth_reconcile_changed_store() {
  local store="$1" local_path="$2"
  if [[ ! -f "$store" || ! -r "$store" || ! -s "$store" ]]; then
    return 1
  fi
  if [[ -f "$local_path" ]] && cmp -s -- "$local_path" "$store"; then
    chmod 600 -- "$local_path" || true
  elif ! grok_auth_copy_private "$store" "$local_path"; then
    return 1
  fi
  grok_auth_clear_unpersisted "$local_path"
  printf '%s\n' "grok auth sync: reconciled local auth from the concurrent store" >&2
  return 0
}

# The live store no longer matches the snapshot. Do not publish over it.
# If it moved forward to readable bytes, adopt those bytes and clear pins.
# Otherwise pin the local rotation so an unreadable store cannot erase it.
# Always returns non-zero: this process's rotation was not written.
grok_auth_skip_changed_store() {
  local store="$1" local_path="$2" store_snap="${3:-}"
  printf '%s\n' "grok auth sync: shared store changed during run; skip write-back" >&2
  if grok_auth_store_moved_forward "$store" "$store_snap"; then
    # Adopt the newer store. If the copy fails, still drop pins: a torn
    # local-only pin of this rotation makes pinned_followup_is_refresh
    # refuse every later adopt. The next sync can copy the readable store.
    grok_auth_reconcile_changed_store "$store" "$local_path" || true
    grok_auth_clear_unpersisted "$local_path"
    return 1
  fi
  if [[ -n "$store_snap" && -f "$store_snap" ]]; then
    # The subshell that sources this script unsets snapshot paths. Put the
    # caller's store snapshot back so a pin is not recorded as a full pair
    # of the new store. Only reached when the store is not a readable copy.
    GROK_AUTH_STORE_SNAPSHOT_PATH="$store_snap"
    export -n GROK_AUTH_STORE_SNAPSHOT_PATH 2>/dev/null || true
  fi
  grok_auth_record_unpersisted_rotation || true
  return 1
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
  # The store already holds the live local bytes. A torn local-only pin of
  # different bytes is a failed follow-up rotation; clearing it would drop
  # that token. Matching pins and full pairs are obsolete and can go.
  if [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; then
    if ! grok_auth_torn_pin_holds_other_bytes "$src"; then
      grok_auth_clear_unpersisted "$src"
    fi
    return 0
  fi
  if [[ -f "$dest" ]] && ! cmp -s -- "$dest" "$store_snap"; then
    grok_auth_skip_changed_store "$dest" "$src" "$store_snap" || true
    return 1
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

# Pin a local rotation that this write-back is not copying into the store.
# 0 only when the shared store holds those bytes afterwards. A local pin is
# not a successful write-back.
grok_auth_pin_unpersisted_or_fail() {
  if grok_auth_store_holds_local_bytes; then
    return 0
  fi
  if ! grok_auth_record_unpersisted_rotation; then
    return 1
  fi
  if grok_auth_store_holds_local_bytes; then
    return 0
  fi
  return 1
}

# 0 only when this write-back may report success. A non-empty local file the
# store does not hold is failure, even if rc was 0. Empty local has nothing
# to publish. Callers that already returned a failure pass that status through.
grok_auth_write_back_status() {
  local rc="$1"
  if [[ "$rc" -ne 0 ]]; then
    return "$rc"
  fi
  if grok_auth_store_holds_local_bytes; then
    return 0
  fi
  return 1
}

# Store ← local only after a successful probe, and only when both snapshots
# exist and the shared store was not replaced concurrently. A missing snapshot
# records a full pair of the live store and returns non-zero: that pair is not
# a successful write-back. A store change adopts a readable newer copy, clears
# pins, and returns non-zero because this process's rotation was not published.
