# shellcheck shell=bash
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
  if [[ -f "$dest" ]] && cmp -s -- "$src" "$dest"; then
    if ! grok_auth_torn_pin_holds_other_bytes "$src"; then
      grok_auth_clear_unpersisted "$src"
    fi
    return 0
  fi
  if [[ -z "$snap" || ! -f "$snap" || -z "$store_snap" || ! -f "$store_snap" ]]; then
    grok_auth_pin_unpersisted_or_fail || true
    grok_auth_write_back_status 0
    return $?
  fi
  if cmp -s -- "$src" "$snap"; then
    # Local did not rotate. If the store moved to readable bytes, adopt them
    # so this process does not exit with store and local diverged. There is
    # no local rotation to publish.
    if grok_auth_store_moved_forward "$dest" "$store_snap"; then
      grok_auth_reconcile_changed_store "$dest" "$src" || return 1
      grok_auth_write_back_status 0
      return $?
    fi
    if ! grok_auth_store_holds_local_bytes; then
      return 1
    fi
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
    if grok_auth_store_moved_forward "$dest" "$store_snap"; then
      # The locked body adopts a readable newer store. Do not pin the local
      # rotation over that copy: the pin would wedge the next prepare. Retry
      # the adopt if the locked copy failed, and drop any pin it left behind.
      if [[ ! -f "$src" ]] || ! cmp -s -- "$src" "$dest"; then
        grok_auth_reconcile_changed_store "$dest" "$src" || true
      else
        grok_auth_clear_unpersisted "$src"
      fi
    else
      # The rotated token is only local and the store is still the snapshot
      # (or is not a readable newer copy). Snapshot it before the caller
      # cleans /tmp so the next prepare cannot adopt the stale store bytes.
      grok_auth_record_unpersisted_rotation || true
    fi
  fi
  grok_auth_write_back_status "$rc"
  rc=$?
  if [[ "$errexit" -eq 1 ]]; then
    set -e
  fi
  return "$rc"
}

# Body for grok_auth_persist_unpersisted_rotation. Runs inside the store lock.
# Copies the saved rotation into the store when the store is still stale.
grok_auth_persist_unpersisted_locked_body() {
  local src dest pending_local pending_store publish_marker
  src="${GROK_AUTH_WB_SRC:?}"
  dest="${GROK_AUTH_WB_DEST:?}"
  pending_local="$(grok_auth_unpersisted_local_path "$src")"
  pending_store="$(grok_auth_unpersisted_store_path "$src")"
  publish_marker="$(grok_auth_unpersisted_publish_path "$src")"
  umask 077
  # A pinned follow-up rotation must not be replaced by the previous write-back.
  # This process already saved a store copy: fail closed and leave the pin.
  # A later prepare (flag unset) may publish the pair. A snapshot match is not
  # permission to copy the store over the pin.
  if [[ "${GROK_AUTH_ROTATION_PERSISTED:-}" == 1 ]] \
    && grok_auth_pinned_followup_is_refresh "$dest" "$src"; then
    return 1
  fi
  if [[ "${GROK_AUTH_ROTATION_PERSISTED:-}" == 1 && ! -f "$publish_marker" ]]; then
    if [[ -s "$src" && -f "$dest" && -r "$dest" ]] && ! cmp -s -- "$src" "$dest"; then
      # Local differs and there is no publish permit. Do not copy the store
      # over it just because the store still matches the write-back snapshot.
      return 1
    fi
  fi
  # A torn pin is adopted only when the follow-up did not refresh the token.
  # When the store already holds the local bytes, the pin is done.
  if [[ -s "$pending_local" && ! -f "$pending_store" ]]; then
    if [[ -s "$src" && -f "$dest" && -r "$dest" ]] && cmp -s -- "$src" "$dest"; then
      grok_auth_clear_unpersisted "$src"
      return 0
    fi
    if grok_auth_torn_followup_should_adopt "$dest" "$src"; then
      grok_auth_adopt_store_over_followup "$dest" "$src" || return $?
      return 0
    fi
    return 1
  fi
  if [[ -f "$pending_store" && ! -s "$pending_local" ]]; then
    return 1
  fi
  if ! grok_auth_unpersisted_store_is_current "$dest" "$src"; then
    # The store moved after the failure. Adopt it only when it is a readable
    # non-empty file, then drop the old snapshot so this prepare cannot
    # publish the local rotation over that newer copy. An empty or unreadable
    # store is not newer: do not copy it onto local and do not drop pins.
    if [[ -f "$dest" && -r "$dest" && -s "$dest" ]]; then
      grok_auth_copy_private "$dest" "$src" || return 1
      grok_auth_clear_unpersisted "$src"
      return 0
    fi
    printf '%s\n' "grok auth sync: empty or unreadable store is not newer; local auth was left in place." >&2
    return 1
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
  if [[ -s "$pending_local" && -f "$pending_store" && ! -f "$publish_marker" ]]; then
    return 1
  fi
  grok_auth_copy_private "$src" "$dest" || return 1
  grok_auth_clear_unpersisted "$src"
  printf '%s\n' "grok auth sync: wrote refreshed local copy back to store" >&2
}

# Publish a rotation the previous process could not write. Returns 0 when
# there is nothing to publish, the store now has the local bytes, or a torn
# follow-up pin was cleared because the local file is still the write-back.
# Returns 1 when the good token is still only local. A pinned refresh is not
# adopted over a matching store snapshot. A failed probe (no publish marker)
# is not published. When this process already wrote the store back, a later
# refresh stays pinned here; a later prepare may publish a marked pair.
grok_auth_persist_invoke_locked_body() {
  local src="$1" dest="$2" rc=0 errexit=0
  case $- in
    *e*) errexit=1 ;;
  esac
  set +e
  grok_auth_run_locked env \
    GROK_AUTH_LIB="$(grok_auth_lib_path)" \
    GROK_AUTH_WB_SRC="$src" \
    GROK_AUTH_WB_DEST="$dest" \
    GROK_AUTH_WB_STORE_SNAP="${GROK_AUTH_STORE_SNAPSHOT_PATH:-}" \
    GROK_AUTH_ROTATION_PERSISTED="${GROK_AUTH_ROTATION_PERSISTED:-}" \
    bash --noprofile --norc -c 'persisted="${GROK_AUTH_ROTATION_PERSISTED:-}"; source "$GROK_AUTH_LIB"; GROK_AUTH_ROTATION_PERSISTED="$persisted"; grok_auth_persist_unpersisted_locked_body'
  rc=$?
  if [[ "$errexit" -eq 1 ]]; then
    set -e
  fi
  return "$rc"
}

grok_auth_persist_unpersisted_rotation() {
  local src dest pending_local pending_store publish_marker publishable
  dest="$(grok_auth_source)"
  src="$(grok_auth_dest)"
  pending_local="$(grok_auth_unpersisted_local_path "$src")"
  pending_store="$(grok_auth_unpersisted_store_path "$src")"
  publish_marker="$(grok_auth_unpersisted_publish_path "$src")"
  # Local snapshot without the store sidecar: adopt only when the follow-up
  # did not refresh (local is still the write-back). A pin that matches a
  # newer local token stays local and prepare fails closed. A deferred pin
  # whose live file was put back to the stale store is restored and published
  # below when this process is allowed to publish.
  if [[ -s "$pending_local" && ! -f "$pending_store" ]]; then
    if [[ -s "$src" && -f "$dest" && -r "$dest" ]] && cmp -s -- "$src" "$dest"; then
      if cmp -s -- "$pending_local" "$src" || grok_auth_authoritative_store_matches "$dest"; then
        grok_auth_clear_unpersisted "$src"
        return 0
      fi
      # Pin holds the rotation; the live file is the stale store. Snapshot
      # that store and put the pin back so the publish path below can run.
      if ! grok_auth_copy_private "$pending_local" "$src"; then
        return 1
      fi
      if ! grok_auth_note_deferred_store_sidecar "$dest" "$src"; then
        return 1
      fi
      grok_auth_mark_deferred_pair_publishable "$src" || return 1
      pending_local="$(grok_auth_unpersisted_local_path "$src")"
      pending_store="$(grok_auth_unpersisted_store_path "$src")"
      if [[ ! -f "$pending_store" ]]; then
        return 1
      fi
    elif grok_auth_torn_followup_should_adopt "$dest" "$src"; then
      grok_auth_persist_invoke_locked_body "$src" "$dest"
      return $?
    else
      # Local already differs from the store and the pin matches it, or this
      # process already wrote the store back. That is a follow-up refresh:
      # do not install a store sidecar and do not publish. A deferred rotation
      # is a full pair (or the local file is still the stale store, handled
      # above) so a later prepare can publish it.
      return 1
    fi
  fi
  if [[ -f "$pending_store" && ! -s "$pending_local" ]]; then
    return 1
  fi
  # This process already wrote the store back. A pinned follow-up rotation
  # stays local: do not adopt the write-back over it and do not publish it
  # from this process. A later prepare can publish the pair.
  if [[ "${GROK_AUTH_ROTATION_PERSISTED:-}" == 1 ]] \
    && grok_auth_pinned_followup_is_refresh "$dest" "$src"; then
    return 1
  fi
  # After this shell's write-back, bytes that differ from the store and are
  # not already pinned must be pinned, not published and not adopted.
  if [[ "${GROK_AUTH_ROTATION_PERSISTED:-}" == 1 && "${GROK_AUTH_PROBE_OK:-}" != 1 ]]; then
    publishable=0
    if [[ -f "$publish_marker" && -s "$pending_local" && -f "$pending_store" ]]; then
      publishable=1
    fi
    if [[ "$publishable" -eq 0 && -s "$src" && -f "$dest" && -r "$dest" ]] && ! cmp -s -- "$src" "$dest"; then
      # Matching or missing snapshot: record saves a full pair for a later
      # prepare. Publishing now would race this process's follow-up. A
      # snapshot that does not match stays a torn pin inside record.
      grok_auth_record_unpersisted_rotation || return 1
      return 1
    fi
    if [[ "$publishable" -eq 0 ]] && grok_auth_local_rotation_needs_pin; then
      grok_auth_record_unpersisted_rotation || return 1
      return 1
    fi
    # Marked pair from the follow-up whose write-back failed. Leave it pinned.
    if [[ "$publishable" -eq 1 ]]; then
      return 1
    fi
  fi
  if ! grok_auth_unpersisted_store_is_current "$dest" "$src"; then
    return 0
  fi
  grok_auth_persist_invoke_locked_body "$src" "$dest"
  return $?
}
