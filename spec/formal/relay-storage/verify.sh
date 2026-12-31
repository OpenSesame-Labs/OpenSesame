#!/usr/bin/env bash
# Report store access rules (TEL-S1).
#   verify.sh                      Lean proofs and axiom audit, every Lean case
#                                  replayed against the shipped SQL, and the
#                                  reviewed-source blob.
#   verify.sh --negative-controls  each guard removed from a temporary copy of
#                                  the SQL must fail a replay assertion.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
suite="$root/spec/formal/relay-storage"
source_file="ops/vercel/telemetry/supabase.sql"
mode="${1:-gate}"
if [[ "$mode" != "gate" && "$mode" != "--negative-controls" ]]; then
  echo "usage: $0 [--negative-controls]" >&2
  exit 2
fi
lean_bin="${OPENSESAME_LEAN_BIN:-lean}"
if ! command -v "$lean_bin" >/dev/null 2>&1 || [[ "$("$lean_bin" --version)" != "Lean (version 4.24.0,"* ]]; then
  echo "relay-storage-formal: Lean 4.24.0 is required" >&2
  exit 1
fi
reviewed="$(sed -n "s|^- \`$source_file\`: \`\([0-9a-f]\{40\}\)\`\$|\1|p" "$suite/README.md")"
if [[ "$(git hash-object --no-filters "$root/$source_file")" != "$reviewed" ]]; then
  echo "relay-storage-formal: source drift in $source_file; review the model and update README.md" >&2
  exit 1
fi
temporary="$(mktemp -d "${TMPDIR:-/tmp}/opensesame-relay-storage.XXXXXXXX")"
trap 'rm -rf "$temporary"' EXIT
vectors="$temporary/vectors.tsv"
bash "$root/spec/formal/check-axioms.sh" "$lean_bin" "$suite/RelayStorage.lean" > "$vectors"

if [[ "$mode" == "gate" ]]; then
  node "$suite/replay.mjs" "$vectors" "$root/$source_file"
  echo "relay-storage-formal: 10 obligations, axioms audited; reviewed source matches"
  exit 0
fi

caught=0
while IFS=$'\t' read -r name before after; do
  node -e '
    const { readFileSync, writeFileSync } = require("node:fs");
    const [from, to, before, after] = process.argv.slice(1).map((v) => v.replaceAll("\\n", "\n"));
    const text = readFileSync(from, "utf8");
    if (text.split(before).length !== 2) throw new Error("mutation point is not unique");
    writeFileSync(to, text.replace(before, () => after));
  ' "$root/$source_file" "$temporary/mutant.sql" "$before" "$after"
  if node "$suite/replay.mjs" "$vectors" "$temporary/mutant.sql" > "$temporary/out" 2>&1; then
    echo "relay-storage-formal: control $name was not detected" >&2
    exit 1
  fi
  if ! grep -q "AssertionError" "$temporary/out"; then
    tail -20 "$temporary/out" >&2
    echo "relay-storage-formal: control $name failed without a replay assertion" >&2
    exit 1
  fi
  caught=$((caught + 1))
  echo "$name: caught by replay assertion"
done <<'CONTROLS'
any-credential	c.purpose=$1\n      and c.digest	c.digest
write-unchecked	  perform relay.authorize('write');\n
list-unchecked	  perform relay.authorize('read');\n  return query select s.id	  return query select s.id
read-unchecked	  perform relay.authorize('read');\n  return query select e.ciphertext	  return query select e.ciphertext
signed-in-role	from public, authenticated, anon;	from anon;
schema-open	revoke all on schema relay from public, anon, authenticated;	grant usage on schema relay to anon;
rate-limit	>180 then	>181 then
session-cap	>=200 then	>=201 then
report-cap	>=100 then	>=101 then
report-quota	>60 then	>61 then
session-quota	>10 then	>11 then
overwrite	on conflict do nothing;	on conflict(id,seq) do update set ciphertext=excluded.ciphertext;
expired-reuse	  delete from relay.sessions where id=sid and started<=now()-interval '30 minutes';\n
expiry-inclusive	where s.id=sid and s.started>now()	where s.id=sid and s.started>=now()
read-expired	 and s.started>now()-interval '30 minutes' order	 order
list-window	least(window_minutes,30)	window_minutes
CONTROLS
if [[ "$caught" -ne 16 ]]; then
  echo "relay-storage-formal: expected 16 controls, ran $caught" >&2
  exit 1
fi
echo "relay-storage-formal: all $caught negative controls detected"
