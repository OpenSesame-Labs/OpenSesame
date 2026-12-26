# shellcheck shell=bash
grok_auth_print_redacted_error() {
  local prefix="$1" file="$2" line redacted count=0
  if [[ ! -s "$file" ]]; then
    return 0
  fi
  while IFS= read -r line || [[ -n "$line" ]]; do
    count=$((count + 1))
    if [[ "$count" -gt 20 ]]; then
      break
    fi
    if [[ -z "$line" ]]; then
      continue
    fi
    redacted="$(printf '%s\n' "$line" | grok_auth_redact_error_line || true)"
    if [[ -z "$redacted" ]]; then
      continue
    fi
    case "$redacted" in
      "grok resolve error: "*|"grok models error: "*)
        printf '%s\n' "$redacted" >&2
        ;;
      *)
        printf '%s%s\n' "$prefix" "$redacted" >&2
        ;;
    esac
  done <"$file"
  return 0
}

# 0 when a torn local-only pin still holds bytes the live local file does not.
# Clearing that pin would drop a failed follow-up rotation. A pin that matches
# the live file, or a full pair, is not this case.
grok_auth_torn_pin_holds_other_bytes() {
  local local_path="${1:-$(grok_auth_dest)}"
  local pending_local pending_store
  pending_local="$(grok_auth_unpersisted_local_path "$local_path")"
  pending_store="$(grok_auth_unpersisted_store_path "$local_path")"
  [[ -s "$pending_local" && ! -f "$pending_store" ]] || return 1
  if [[ -f "$local_path" ]] && cmp -s -- "$pending_local" "$local_path"; then
    return 1
  fi
  return 0
}

grok_auth_mark_deferred_pair_publishable() {
  local local_path="$1" marker old_umask
  marker="$(grok_auth_unpersisted_publish_path "$local_path")"
  if [[ -f "$marker" ]]; then
    return 0
  fi
  old_umask="$(umask)"
  umask 077
  if ! : >"$marker"; then
    umask "$old_umask"
    return 1
  fi
  chmod 600 -- "$marker" || true
  umask "$old_umask"
  return 0
}

grok_auth_note_publishable_unpersisted() {
  local dest="$1" marker pending_local pending_store old_umask
  if [[ "${GROK_AUTH_PROBE_OK:-}" != 1 ]]; then
    return 0
  fi
  pending_local="$(grok_auth_unpersisted_local_path "$dest")"
  pending_store="$(grok_auth_unpersisted_store_path "$dest")"
  if [[ ! -s "$pending_local" || ! -f "$pending_store" ]]; then
    return 0
  fi
  marker="$(grok_auth_unpersisted_publish_path "$dest")"
  old_umask="$(umask)"
  umask 077
  if ! : >"$marker"; then
    umask "$old_umask"
    return 1
  fi
  chmod 600 -- "$marker" || true
  umask "$old_umask"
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

# 0 when the live store file still matches the in-process store snapshot.
grok_auth_store_snapshot_matches() {
  local store="$1" store_snap="${GROK_AUTH_STORE_SNAPSHOT_PATH:-}"
  [[ -n "$store_snap" && -f "$store_snap" && -f "$store" && -r "$store" ]] || return 1
  cmp -s -- "$store" "$store_snap"
}

# 0 when the on-disk note of the write-back still matches the live store.
grok_auth_authoritative_store_matches() {
  local store="$1" note
  note="$(grok_auth_authoritative_store_path "$(grok_auth_dest)")"
  [[ -f "$note" && -f "$store" && -r "$store" ]] || return 1
  cmp -s -- "$store" "$note"
}

grok_auth_note_authoritative_store() {
  local local_path="$1" store="$2" note
  note="$(grok_auth_authoritative_store_path "$local_path")"
  if [[ ! -f "$store" || ! -r "$store" ]]; then
    return 1
  fi
  if [[ -f "$note" ]] && cmp -s -- "$note" "$store"; then
    chmod 600 -- "$note" || true
    return 0
  fi
  grok_auth_copy_private "$store" "$note"
}

# Remember the store bytes when this torn pin is a failed follow-up beside a
# write-back this process already saved, and the local file was not refreshed.
# A pin of a rotation the store does not have yet must not gain this note: the
# next prepare would adopt the stale store and drop that rotation.
grok_auth_maybe_note_authoritative_store() {
  local local_path="$1" store
  if [[ "${GROK_AUTH_ROTATION_PERSISTED:-}" != 1 ]]; then
    return 0
  fi
  store="$(grok_auth_source)"
  if ! grok_auth_store_snapshot_matches "$store"; then
    return 0
  fi
  if [[ -f "$local_path" ]] && ! cmp -s -- "$local_path" "$store"; then
    return 0
  fi
  grok_auth_note_authoritative_store "$local_path" "$store"
}

# 0 when the local file holds a rotation the store does not, and the
# unpersisted local pin captured those exact bytes. Adopting the store over
# this pin would drop the refresh token.
grok_auth_pinned_followup_is_refresh() {
  local store="$1" local_path="$2" pending_local
  pending_local="$(grok_auth_unpersisted_local_path "$local_path")"
  [[ -s "$pending_local" && -f "$local_path" && -f "$store" && -r "$store" ]] || return 1
  if cmp -s -- "$local_path" "$store"; then
    return 1
  fi
  cmp -s -- "$pending_local" "$local_path"
}

# 0 when a local-only pin is a failed follow-up that did not refresh the
# token (local is still the write-back artifact) and the live store is still
# that write-back. A full pair is not this case. A pin that matches a newer
# local token is not this case.
grok_auth_torn_followup_should_adopt() {
  local store="$1" local_path="$2" pending_local pending_store
  pending_local="$(grok_auth_unpersisted_local_path "$local_path")"
  pending_store="$(grok_auth_unpersisted_store_path "$local_path")"
  [[ -s "$pending_local" && ! -f "$pending_store" ]] || return 1
  if grok_auth_pinned_followup_is_refresh "$store" "$local_path"; then
    return 1
  fi
  # Local still differs from the store, but the pin did not capture a refresh
  # we can prove. Do not adopt over unpublished bytes.
  if [[ -f "$local_path" && -f "$store" ]] && ! cmp -s -- "$local_path" "$store"; then
    return 1
  fi
  if grok_auth_authoritative_store_matches "$store"; then
    return 0
  fi
  if [[ "${GROK_AUTH_ROTATION_PERSISTED:-}" == 1 ]] && grok_auth_store_snapshot_matches "$store"; then
    return 0
  fi
  return 1
}

# Copy the store over the local follow-up artifact and drop the pin.
# Caller holds the store lock, or is the locked body. Never prints auth bytes.
# Refuses when the pin matches a local rotation the store does not have.
# An empty or unreadable store is not newer and is not copied.
grok_auth_adopt_store_over_followup() {
  local store="$1" local_path="$2"
  if grok_auth_pinned_followup_is_refresh "$store" "$local_path"; then
    return 1
  fi
  if [[ ! -f "$store" || ! -r "$store" || ! -s "$store" ]]; then
    return 1
  fi
  if [[ -f "$local_path" ]] && cmp -s -- "$local_path" "$store"; then
    chmod 600 -- "$local_path" || true
  elif ! grok_auth_copy_private "$store" "$local_path"; then
    return 1
  fi
  grok_auth_clear_unpersisted "$local_path"
  printf '%s\n' "grok auth sync: adopted store copy over torn follow-up pin" >&2
  return 0
}

# Copy the live store beside a local-only pin before that pin is restored
# onto the local file. Persist then sees a full pair and publishes when the
# store is still these bytes. A missing, empty, or unreadable store is not a
# snapshot and is not written. Never prints auth bytes.
grok_auth_note_deferred_store_sidecar() {
  local store="$1" local_path="$2" pending_store
  pending_store="$(grok_auth_unpersisted_store_path "$local_path")"
  if [[ -f "$pending_store" ]]; then
    return 0
  fi
  if [[ ! -f "$store" || ! -r "$store" || ! -s "$store" ]]; then
    return 0
  fi
  grok_auth_copy_private "$store" "$pending_store"
}

# Keep the rotated local file. If a stale store copy already replaced it,
# put the saved snapshot back. A torn follow-up whose store note still
# matches is not that rotation: adopt the store instead. When the live local
# file is still the stale store (or is missing) and the pin holds other bytes,
# also snapshot the store so a later prepare can publish the deferred rotation.
# Never prints auth bytes.
grok_auth_keep_or_restore_unpersisted_local() {
  local src="$1" dest="$2" pending_local
  if grok_auth_torn_followup_should_adopt "$src" "$dest"; then
    grok_auth_adopt_store_over_followup "$src" "$dest" || return $?
    return 0
  fi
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
    # The pin is not yet the live file. The store still matches that file, so
    # it is the stale snapshot. Record it before restore. A follow-up refresh
    # already differs from the store and does not reach this branch.
    if ! grok_auth_note_deferred_store_sidecar "$src" "$dest"; then
      printf '%s\n' "grok auth sync: could not save the stale store snapshot beside the rotated local auth." >&2
      return 1
    fi
    grok_auth_mark_deferred_pair_publishable "$dest" || return 1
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

# Publish both sidecar temps onto the live names. Callers run under set +e, so
# a failed mv must be checked. The live pair is not deleted first. If either mv
# fails, both temps are copied into place and the function returns non-zero.
# A torn pair (local sidecar only) or a cleared pair would make persist report
# success while the store still lacks the rotation.
grok_auth_install_unpersisted_pair() {
  local pending_local="$1"
  local pending_store="$2"
  local pending_local_tmp="$3"
  local pending_store_tmp="$4"
  local hold_local="${pending_local_tmp}.hold"
  local hold_store="${pending_store_tmp}.hold"
  local old_umask local_mv=0 store_mv=0
  if [[ ! -s "$pending_local_tmp" || ! -f "$pending_store_tmp" ]]; then
    rm -f -- "$pending_local_tmp" "$pending_store_tmp"
    return 1
  fi
  old_umask="$(umask)"
  umask 077
  if ! cp -f -- "$pending_local_tmp" "$hold_local"; then
    umask "$old_umask"
    rm -f -- "$pending_local_tmp" "$pending_store_tmp" "$hold_local" "$hold_store"
    return 1
  fi
  if ! cp -f -- "$pending_store_tmp" "$hold_store"; then
    umask "$old_umask"
    rm -f -- "$pending_local_tmp" "$pending_store_tmp" "$hold_local" "$hold_store"
    return 1
  fi
  chmod 600 -- "$hold_local" "$hold_store" || true
  if mv -f -- "$pending_local_tmp" "$pending_local"; then
    local_mv=1
  fi
  if mv -f -- "$pending_store_tmp" "$pending_store"; then
    store_mv=1
  fi
  if [[ "$local_mv" -ne 1 || "$store_mv" -ne 1 ]]; then
    # Store sidecar first. A local sidecar alone is not a durable record.
    cp -f -- "$hold_store" "$pending_store" || true
    chmod 600 -- "$pending_store" || true
    cp -f -- "$hold_local" "$pending_local" || true
    chmod 600 -- "$pending_local" || true
  fi
  rm -f -- "$pending_local_tmp" "$pending_store_tmp" "$hold_local" "$hold_store"
  umask "$old_umask"
  if [[ ! -s "$pending_local" || ! -f "$pending_store" ]]; then
    # Store-only (or empty) is not a pair. Drop it so sync cannot treat a
    # half-written store sidecar as permission to replace the local token.
    # A local snapshot with no store sidecar is kept: prepare must fail closed.
    if [[ ! -s "$pending_local" ]]; then
      rm -f -- "$pending_local" "$pending_store"
    fi
    return 1
  fi
  if [[ "$local_mv" -ne 1 || "$store_mv" -ne 1 ]]; then
    return 1
  fi
  return 0
}
