#!/usr/bin/env bash
# Install Tyler's Grok Build subscription login for Cloud Agents.
# Syncs store → ~/.grok when the bytes differ (cmp, not mtime) and enforces
# mode 600 on the local copy, including when the bytes already match.
# Prints status only.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/dev/grok-subscription-auth-sync.sh
source "${script_dir}/grok-subscription-auth-sync.sh"

src="$(grok_auth_source)"
dest="$(grok_auth_dest)"

if [[ -e "$src" ]]; then
  printf '%s\n' "grok subscription auth source: present"
else
  printf '%s\n' "grok subscription auth source: absent"
fi

if [[ -f "$src" && -r "$src" ]]; then
  # Sync fails closed (empty/unreadable store, unpersisted rotation) with a
  # non-zero status. set +e captures it so the final status line still prints;
  # the script then exits with the sync status.
  set +e
  grok_auth_sync_from_store_if_newer
  sync_rc=$?
  set -e
  if [[ "$sync_rc" -ne 0 ]]; then
    printf '%s\n' "grok subscription auth install: skipped (sync failed closed; local auth left in place)"
    exit "$sync_rc"
  fi
  if [[ -f "$dest" ]]; then
    chmod 600 -- "$dest"
  fi
  printf '%s\n' "grok subscription auth install: ran"
else
  printf '%s\n' "grok subscription auth install: skipped"
fi

if [[ -e "$dest" ]]; then
  printf '%s\n' "~/.grok/auth.json: present"
  exit 0
fi

printf '%s\n' "~/.grok/auth.json: absent"
exit 1
