#!/usr/bin/env bash
# Periodic Miri on crates that stay off heavy FFI.
# Pin is documented in docs/validation/fuzzing.md. Override with MIRI_TOOLCHAIN.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

# Prefer an installed nightly; do not install one from this script.
TOOLCHAIN="${MIRI_TOOLCHAIN:-nightly}"

# Each listing is read whole: `grep -q` on the pipe could stop rustup early,
# which pipefail would report as a missing toolchain.
if ! grep -q "^${TOOLCHAIN}" <<<"$(rustup toolchain list)"; then
  echo "miri-gate: toolchain $TOOLCHAIN is not installed." >&2
  echo "  rustup toolchain install nightly && rustup component add miri --toolchain nightly" >&2
  echo "This gate is optional and is not part of npm run verify." >&2
  exit 1
fi

if ! grep -q '^miri.*installed' <<<"$(rustup component list --toolchain "$TOOLCHAIN")"; then
  echo "miri-gate: miri component missing on $TOOLCHAIN" >&2
  echo "  rustup component add miri --toolchain $TOOLCHAIN" >&2
  exit 1
fi

echo "==> cargo +$TOOLCHAIN miri test (lib, selected crates)"
export MIRIFLAGS="${MIRIFLAGS:--Zmiri-disable-isolation}"
export PROPTEST_CASES="${PROPTEST_CASES:-1}"
# `source_contract_tests` search the text of every source file in the repository
# and touch no unsafe code. Interpreted, one of them ran past 40 minutes without
# finishing. `a_long_hostile_line_scrubs_quickly` allows five seconds of real
# time, which an interpreter cannot meet. `cargo test` still runs them all.
cargo "+$TOOLCHAIN" miri test \
  -p opensesame-domain \
  -p opensesame-redaction \
  -p opensesame-claims \
  -p opensesame-audit \
  -p opensesame-grants \
  --lib -- --skip source_contract_tests --skip a_long_hostile_line_scrubs_quickly

# The proof crate's signature paths enter AWS-LC FFI, which Miri cannot
# execute. Its pure replay cache remains useful undefined-behavior coverage.
cargo "+$TOOLCHAIN" miri test -p opensesame-proof --lib 'replay::tests::'

# Full Argon2/XChaCha execution under Miri duplicates library-level coverage and
# is prohibitively slow. Keep the vault's trust-boundary rejection paths here.
for filter in \
  a_stored_nonce_of_the_wrong_length_is_an_error_not_a_panic \
  unsupported_version_rejected; do
  cargo "+$TOOLCHAIN" miri test -p opensesame-human-vault --lib "$filter"
done

echo "miri-gate: CLEAN"
