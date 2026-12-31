#!/usr/bin/env bash
# Pinned tools for the weekly checks. Application code still targets the Rust pinned in rust-toolchain.toml.
set -euo pipefail
check="${1:?required check name}"
case "$check" in
  mutation-typescript|mutation-duress|mutation-rust|mutation-rust-storage|mutation-rust-gateway|dependencies|sast|secrets|kani|miri|shuttle|fuzz-rust|fuzz-typescript|formal-proofs) ;;
  *) echo "Unknown release check: $check" >&2; exit 1 ;;
esac
tools_root="${RUNNER_TEMP:?}/release-tools/$check"
report_root="$RUNNER_TEMP/release-checks/$check"
mkdir -p "$tools_root/bin"
mkdir -m 700 -p "$report_root"
export PATH="$tools_root/bin:$PATH"
printf '%s\n' "$tools_root/bin" >> "${GITHUB_PATH:?}"
exec > >(tee "$report_root/tools.log") 2>&1

fetch_verified() {
  local url="$1" digest="$2" destination="$3"
  curl --fail --location --retry 3 "$url" -o "$destination"
  printf '%s  %s\n' "$digest" "$destination" | sha256sum --check --status
}

# `cargo +nightly` starts `cargo` again for Miri and cargo-fuzz. Through the mise
# shim that second one is the pinned stable Rust, which has neither. Put rustup's
# own proxies first, so the nightly it selected is the one the child gets. The
# shim also restores CARGO_TARGET_DIR, which the mutation scripts unset so that
# their two workers do not share, and overwrite, one build directory.
case "$check" in
  miri|fuzz-rust|mutation-rust|mutation-rust-storage|mutation-rust-gateway)
    rustup_bin="${CARGO_HOME:-$HOME/.cargo}/bin"
    export PATH="$rustup_bin:$PATH"
    printf '%s\n' "$rustup_bin" >> "$GITHUB_PATH"
    ;;
esac

case "$check" in
  formal-proofs)
    fetch_verified \
      https://github.com/leanprover/lean4/releases/download/v4.24.0/lean-4.24.0-linux.tar.zst \
      b14f5e5159219dd1a1956c3b806813319f5e94ccd5bdfd56f54520609a5bb5ec \
      "$tools_root/lean.tar.zst"
    tar --zstd -xf "$tools_root/lean.tar.zst" -C "$tools_root"
    printf 'OPENSESAME_LEAN_BIN=%s\n' "$tools_root/lean-4.24.0-linux/bin/lean" >> "$GITHUB_ENV"
    "$tools_root/lean-4.24.0-linux/bin/lean" --version
    export OPENSESAME_MTLS_FIXTURE_DIR="$tools_root/mtls-fixtures"
    bash scripts/mtls/mtls-fixtures.sh fetch nats-server
    bash scripts/mtls/mtls-fixtures.sh verify nats-server
    printf 'OPENSESAME_MTLS_FIXTURE_DIR=%s\n' "$OPENSESAME_MTLS_FIXTURE_DIR" >> "$GITHUB_ENV"
    ;;
  mutation-rust|mutation-rust-storage|mutation-rust-gateway)
    cargo install cargo-mutants --version 25.3.1 --locked --root "$tools_root"
    cargo mutants --version
    ;;
  dependencies)
    cargo install cargo-audit --version 0.23.0 --locked --root "$tools_root"
    cargo install cargo-deny --version 0.22.3 --locked --root "$tools_root"
    fetch_verified \
      https://github.com/google/osv-scanner/releases/download/v2.5.0/osv-scanner_linux_amd64 \
      edcfc41d257db36148f065055655fe3fcfc434b0b423ea67468a84c207524e0c \
      "$tools_root/bin/osv-scanner"
    chmod 700 "$tools_root/bin/osv-scanner"
    printf 'OPENSESAME_OSV_SCANNER_BIN=%s\n' "$tools_root/bin/osv-scanner" >> "$GITHUB_ENV"
    printf '%s\n' 'OPENSESAME_OSV_SCANNER_VERSION=2.5.0' \
      'OPENSESAME_OSV_SCANNER_SHA256=edcfc41d257db36148f065055655fe3fcfc434b0b423ea67468a84c207524e0c' >> "$GITHUB_ENV"
    cargo audit --version
    cargo deny --version
    osv-scanner --version
    ;;
  sast)
    cargo install ast-grep --version 0.40.5 --locked --root "$tools_root"
    python3 -m venv "$tools_root/semgrep"
    "$tools_root/semgrep/bin/pip" install --require-hashes --no-deps --only-binary :all: \
      -r scripts/release/semgrep-requirements.txt
    printf '%s\n' "$tools_root/semgrep/bin" >> "$GITHUB_PATH"
    ast-grep --version
    "$tools_root/semgrep/bin/semgrep" --version
    ;;
  secrets)
    fetch_verified \
      https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz \
      551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb \
      "$tools_root/gitleaks.tar.gz"
    tar -xzf "$tools_root/gitleaks.tar.gz" -C "$tools_root/bin" gitleaks
    gitleaks version
    ;;
  kani)
    cargo install kani-verifier --version 0.68.0 --locked --root "$tools_root"
    cargo kani setup
    cargo kani --version
    ;;
  miri)
    cargo +nightly-2026-08-01 miri setup
    cargo +nightly-2026-08-01 miri --version
    ;;
  fuzz-rust)
    cargo install cargo-fuzz --version 0.13.2 --locked --root "$tools_root"
    cargo +nightly-2026-08-01 fuzz --version
    ;;
  fuzz-typescript)
    # The engine ships prebuilt for this platform; importing it proves it loads.
    (cd tests/fuzz/jazzer && node -e 'import("@jazzer.js/core")')
    ;;
esac
node --version
npm --version
rustc --version
date -u +%Y-%m-%dT%H:%M:%SZ
