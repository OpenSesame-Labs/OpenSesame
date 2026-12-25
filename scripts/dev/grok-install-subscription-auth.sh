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
  grok_auth_sync_from_store_if_newer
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
