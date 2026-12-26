#!/usr/bin/env bash
# Grok Build subscription auth: store ↔ ~/.grok/auth.json sync and signed-in probe.
# Never prints auth contents. Device login is not started here.
#
# Store → local follows file bytes (cmp), not mtime. Local copies are mode 600.
# An empty or unreadable store is not a newer token. Sync and persist leave
# the local file and its pins in place and fail closed, the same rule
# write-back uses when the store has not moved forward to readable bytes.
# Local → store runs only after a successful probe (GROK_AUTH_PROBE_OK=1), only
# when this process took a snapshot, and only when the shared store still
# matches that snapshot. A missing snapshot or a concurrent store change does
# not overwrite the store. A missing snapshot records a full pair of the live
# store and returns non-zero: that pair is not a successful write-back. When
# the live store has moved forward to readable bytes, write-back copies that
# store onto the local file
# and clears pins so the next prepare is not wedged, then returns non-zero
# because this process's rotation was not published. Snapshot paths stay shell
# variables so `grok` children do not inherit them.
#
# The shared store lock covers sync, persist, and snapshot, then write-back
# and pin on the way out. It is not held while grok runs, so a long headless
# child does not block other agents. finish_exit takes the lock again.
#
# A probe that rotates the local file and then exits non-zero still pins that
# rotation beside the local file before the /tmp snapshots are removed. Write-back
# that skips because the store changed does not pin that rotation over a newer
# readable store: it copies the store onto the local file, clears pins, and
# returns non-zero. A local pin is not a successful store update. A missing
# snapshot records a full pair of the live store and returns non-zero: the pin
# is not a successful write-back, and a later prepare publishes it only while
# the store still matches that pair. The next
# sync must not copy stale store bytes over a pinned local token. Grok is not
# started again until the store holds that rotation. A rotation already written
# back stays in the store. A follow-up that refreshes the local token and pins
# those bytes is not replaced by that older store copy: persist fails closed or
# publishes the pair, and does not adopt the store over the pin. Adopt is only
# when the follow-up did not refresh (the local file is still the write-back).
# When the store has moved forward, the follow-up is not published and prepare
# stays fail-closed. A deferred rotation (probe timeout, failed write-back, or
# a missing snapshot) is saved as a full pair when the live store is still the
# stale snapshot. A later prepare publishes that pair. This process does not
# publish while GROK_AUTH_ROTATION_PERSISTED=1. A torn follow-up refresh
# (grok_auth_pinned_followup_is_refresh, or that flag when the store snapshot
# does not match) stays local-only and prepare keeps failing closed.
set -euo pipefail

# A parent Grok session exports its own snapshot paths. Never clean those up.
unset \
  GROK_AUTH_SNAPSHOT_PATH \
  GROK_AUTH_STORE_SNAPSHOT_PATH \
  GROK_AUTH_PROBE_OK \
  GROK_AUTH_SIGNAL_RECEIVED \
  GROK_AUTH_SIGNAL_NAME \
  GROK_AUTH_LOCK_HELD \
  GROK_AUTH_CHILD_PID \
  GROK_AUTH_CHILD_SPAWNING \
  GROK_AUTH_IN_FINISH \
  GROK_AUTH_EXIT_STATUS

GROK_SUBSCRIPTION_AUTH_SOURCE="${GROK_SUBSCRIPTION_AUTH_SOURCE:-/cursor/stores/bot/grok/auth.json}"
GROK_SUBSCRIPTION_AUTH_DEST="${GROK_SUBSCRIPTION_AUTH_DEST:-${HOME}/.grok/auth.json}"

_GROK_AUTH_SYNC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GROK_AUTH_SYNC_LIB="${_GROK_AUTH_SYNC_DIR}/grok-subscription-auth-sync.sh"
export GROK_AUTH_SYNC_LIB

grok_auth_lib_path() {
  printf '%s\n' "$GROK_AUTH_SYNC_LIB"
}

# shellcheck source=scripts/dev/grok-subscription-auth-sync/10-lock-copy.sh
source "${_GROK_AUTH_SYNC_DIR}/grok-subscription-auth-sync/10-lock-copy.sh"
# shellcheck source=scripts/dev/grok-subscription-auth-sync/20-unpersisted.sh
source "${_GROK_AUTH_SYNC_DIR}/grok-subscription-auth-sync/20-unpersisted.sh"
# shellcheck source=scripts/dev/grok-subscription-auth-sync/30-sync-writeback.sh
source "${_GROK_AUTH_SYNC_DIR}/grok-subscription-auth-sync/30-sync-writeback.sh"
# shellcheck source=scripts/dev/grok-subscription-auth-sync/40-persist.sh
source "${_GROK_AUTH_SYNC_DIR}/grok-subscription-auth-sync/40-persist.sh"
# shellcheck source=scripts/dev/grok-subscription-auth-sync/50-snapshot-signals.sh
source "${_GROK_AUTH_SYNC_DIR}/grok-subscription-auth-sync/50-snapshot-signals.sh"
# shellcheck source=scripts/dev/grok-subscription-auth-sync/60-child-prepare.sh
source "${_GROK_AUTH_SYNC_DIR}/grok-subscription-auth-sync/60-child-prepare.sh"
