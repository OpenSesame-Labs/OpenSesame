#!/usr/bin/env bash
set -euo pipefail

native_root="$(cd "$(dirname "$0")/.." && pwd)"
repo_root="$(cd "$native_root/../.." && pwd)"
core_package="opensesame-authenticator-core"
library_name="opensesame_authenticator_core"
core_target="${CARGO_TARGET_DIR:-$repo_root/target}"
[[ "$core_target" == /* ]] || core_target="$repo_root/$core_target"

cd "$repo_root"

generate_bindings() {
  # Keep the ambient CARGO_HOME (mise registry and installed bins). Replacing
  # it with a repo-local home dropped cargo-ndk. A private home stays opt-in.
  local bindgen_cargo_home="${OPENSESAME_BINDGEN_CARGO_HOME:-${CARGO_HOME:-$repo_root/target/authenticator-bindgen-cargo-home}}"
  local bindgen_target="${OPENSESAME_BINDGEN_TARGET_DIR:-${CARGO_TARGET_DIR:-$repo_root/target}/authenticator-bindgen}"
  CARGO_HOME="$bindgen_cargo_home" \
    cargo build -p "$core_package" --features ffi --target-dir "$bindgen_target"
  local host_library="$bindgen_target/debug/lib${library_name}"
  case "$(uname -s)" in
    Darwin) host_library="${host_library}.dylib" ;;
    Linux) host_library="${host_library}.so" ;;
    *) host_library="${host_library}.dll" ;;
  esac
  CARGO_HOME="$bindgen_cargo_home" \
    cargo run -p "$core_package" --features bindgen --bin uniffi-bindgen --target-dir "$bindgen_target" -- \
    generate "$host_library" --language kotlin \
    --out-dir "$native_root/generated/kotlin" --no-format
  CARGO_HOME="$bindgen_cargo_home" \
    cargo run -p "$core_package" --features bindgen --bin uniffi-bindgen --target-dir "$bindgen_target" -- \
    generate "$host_library" --language swift \
    --out-dir "$native_root/ios/Sources/OpenSesameAuthenticatorCore" --no-format
  # Bindgen succeeds on a library that exports nothing, and no CI job compiles
  # the Swift package, so an empty interface would otherwise ship unnoticed.
  local bindings
  for bindings in \
    "$native_root/generated/kotlin/uniffi/$library_name/$library_name.kt" \
    "$native_root/ios/Sources/OpenSesameAuthenticatorCore/$library_name.swift"; do
    grep -q "uniffi_${library_name}_fn_func_" "$bindings" || {
      echo "generated bindings export no functions: $bindings" >&2
      exit 1
    }
  done
}

case "${1:-}" in
  bindings)
    generate_bindings
    ;;
  android)
    command -v cargo-ndk >/dev/null || {
      echo "cargo-ndk is required: mise install cargo:cargo-ndk" >&2
      exit 1
    }
    generate_bindings
    cargo ndk --platform 29 -t arm64-v8a -t armeabi-v7a -t x86 -t x86_64 \
      -o "$native_root/generated/android/jniLibs" \
      build -p "$core_package" --release --features ffi
    ;;
  ios)
    command -v xcodebuild >/dev/null || {
      echo "Xcode is required to build the iOS XCFramework" >&2
      exit 1
    }
    generate_bindings
    cargo build -p "$core_package" --release --features ffi \
      --target aarch64-apple-ios
    cargo build -p "$core_package" --release --features ffi \
      --target aarch64-apple-ios-sim
    cargo build -p "$core_package" --release --features ffi \
      --target x86_64-apple-ios

    local_sim="$core_target/opensesame-authenticator-ios-simulator.a"
    xcrun lipo -create \
      "$core_target/aarch64-apple-ios-sim/release/lib${library_name}.a" \
      "$core_target/x86_64-apple-ios/release/lib${library_name}.a" \
      -output "$local_sim"
    output="$native_root/ios/Libraries/OpenSesameAuthenticatorCoreFFI.xcframework"
    header_dir="$(mktemp -d)"
    trap 'rm -rf "$header_dir"' EXIT
    cp "$native_root/ios/Sources/OpenSesameAuthenticatorCore/opensesame_authenticator_coreFFI.h" \
      "$header_dir/"
    cp "$native_root/ios/Sources/OpenSesameAuthenticatorCore/opensesame_authenticator_coreFFI.modulemap" \
      "$header_dir/module.modulemap"
    rm -rf "$output"
    mkdir -p "$(dirname "$output")"
    xcodebuild -create-xcframework \
      -library "$core_target/aarch64-apple-ios/release/lib${library_name}.a" \
      -headers "$header_dir" \
      -library "$local_sim" \
      -headers "$header_dir" \
      -output "$output"
    ;;
  *)
    echo "usage: $0 bindings|android|ios" >&2
    exit 2
    ;;
esac
