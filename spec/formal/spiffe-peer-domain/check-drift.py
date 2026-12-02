#!/usr/bin/env python3
"""Reject unreviewed source, build-script, or dependency changes before Cargo."""
import hashlib
import json
from pathlib import Path
import re
import stat
import sys
import tarfile
import tempfile
import types

ROOT = Path(__file__).resolve().parents[3]
TARGETS = {
    "crates/domain/Cargo.toml": {"package": "opensesame-domain", "lib": ("opensesame_domain", "src/lib.rs")},
    "crates/transport-security/Cargo.toml": {
        "package": "opensesame-transport-security", "lib": ("opensesame_transport_security", "src/lib.rs"),
        "test": {name: f"tests/{name}.rs" for name in (
            "spiffe_peer_domain", "spiffe_peer_rotation", "source_lifetime_edges", "servername",
        )},
    },
    "crates/spiffe-source/Cargo.toml": {
        "package": "opensesame-spiffe-source", "lib": ("opensesame_spiffe_source", "src/lib.rs"),
        "test": {"production_sink_policy": "tests/production_sink_policy.rs"},
    },
    "crates/ingress-evidence/Cargo.toml": {
        "package": "opensesame-ingress-evidence", "lib": ("opensesame_ingress_evidence", "src/lib.rs"),
        "test": {"verify": "tests/verify.rs", "revocation": "tests/revocation.rs"},
    },
    "crates/storage/Cargo.toml": {"package": "opensesame-storage", "lib": ("opensesame_storage", "src/lib.rs")},
    "crates/gateway/Cargo.toml": {"package": "opensesame-gateway", "lib": ("opensesame_gateway", "src/lib.rs")},
}
# Reviewed local package closure for the gateway proof target.
MANIFESTS = [
    "crates/a2h/Cargo.toml",
    "crates/agent-events/Cargo.toml",
    "crates/agent-hooks/Cargo.toml",
    "crates/audit/Cargo.toml",
    "crates/authenticator-core/Cargo.toml",
    "crates/authn/Cargo.toml",
    "crates/authz/Cargo.toml",
    "crates/bitwarden-server/Cargo.toml",
    "crates/breach-intel/Cargo.toml",
    "crates/broker/Cargo.toml",
    "crates/ceremony/Cargo.toml",
    "crates/claims/Cargo.toml",
    "crates/cli-app-integration/Cargo.toml",
    "crates/client-core/Cargo.toml",
    "crates/connection-broker/Cargo.toml",
    "crates/connection-detect/Cargo.toml",
    "crates/connector-host/Cargo.toml",
    "crates/core/Cargo.toml",
    "crates/domain/Cargo.toml",
    "crates/enforcement/Cargo.toml",
    "crates/env-spec/Cargo.toml",
    "crates/event-seal/Cargo.toml",
    "crates/gateway/Cargo.toml",
    "crates/host-core/Cargo.toml",
    "crates/human-vault/Cargo.toml",
    "crates/ingress-evidence/Cargo.toml",
    "crates/invoke-through/Cargo.toml",
    "crates/lifecycle/Cargo.toml",
    "crates/nats-callout/Cargo.toml",
    "crates/pki-core/Cargo.toml",
    "crates/plugin-settings/Cargo.toml",
    "crates/proof/Cargo.toml",
    "crates/protocol-aauth/Cargo.toml",
    "crates/provider-bitwarden/Cargo.toml",
    "crates/provider-openbao/Cargo.toml",
    "crates/provider-openfga/Cargo.toml",
    "crates/redaction/Cargo.toml",
    "crates/relay/Cargo.toml",
    "crates/rotation-web/Cargo.toml",
    "crates/rotation/Cargo.toml",
    "crates/sealed-store/Cargo.toml",
    "crates/security-events/Cargo.toml",
    "crates/session-observe/Cargo.toml",
    "crates/spiffe-source/Cargo.toml",
    "crates/sql/Cargo.toml",
    "crates/storage/Cargo.toml",
    "crates/task-access/Cargo.toml",
    "crates/task-bus/Cargo.toml",
    "crates/transport-security/Cargo.toml",
    "crates/trusted-exec/Cargo.toml",
    "crates/xkeys/Cargo.toml",
    "crates/time/Cargo.toml",
    "patches/vendor/sqlx-sqlite-0.9.0/Cargo.toml",
    "patches/vendor/async-nats-0.52.0/Cargo.toml",
    "patches/vendor/crypto_box-0.9.1/Cargo.toml",
]
PATHS = [
    "crates/domain/src/lib.rs",
    "crates/domain/src/transport/mod.rs",
    "crates/domain/src/transport/policy.rs",
    "crates/domain/src/transport/selector.rs",
    "crates/domain/src/transport/evidence.rs",
    "crates/domain/src/transport/attest.rs",
    "crates/domain/src/transport/binding.rs",
    "crates/domain/src/transport/error.rs",
    "crates/domain/src/transport/binding_tests.rs",
    "crates/domain/src/transport/evidence_tests.rs",
    "crates/domain/src/transport/spiffe_attest_tests.rs",
    "crates/domain/src/transport/spiffe_domain_formal_tests.rs",
    "crates/transport-security/src/lib.rs",
    "crates/transport-security/src/bounded.rs",
    "crates/transport-security/src/client.rs",
    "crates/transport-security/src/error.rs",
    "crates/transport-security/src/generations.rs",
    "crates/transport-security/src/guard.rs",
    "crates/transport-security/src/provenance.rs",
    "crates/transport-security/src/identity.rs",
    "crates/transport-security/src/leaf.rs",
    "crates/transport-security/src/listener.rs",
    "crates/transport-security/src/server.rs",
    "crates/transport-security/src/server_conn.rs",
    "crates/transport-security/src/signing_fence.rs",
    "crates/transport-security/src/source_lifetime.rs",
    "crates/transport-security/src/source_history_activation.rs",
    "crates/transport-security/src/source_trust.rs",
    "crates/transport-security/src/svid_profile.rs",
    "crates/transport-security/src/svid_tls.rs",
    "crates/transport-security/src/trust.rs",
    "crates/transport-security/src/verify_spiffe.rs",
    "crates/transport-security/src/testkit/mod.rs",
    "crates/transport-security/src/testkit/ca.rs",
    "crates/transport-security/src/testkit/leaf.rs",
    "crates/transport-security/tests/common/mod.rs",
    "crates/transport-security/tests/spiffe_peer_domain.rs",
    "crates/transport-security/tests/spiffe_peer_rotation.rs",
    "crates/transport-security/tests/servername.rs",
    "crates/transport-security/tests/source_lifetime_edges.rs",
    "crates/spiffe-source/src/lib.rs",
    "crates/spiffe-source/src/bundles.rs",
    "crates/spiffe-source/src/snapshot.rs",
    "crates/spiffe-source/src/sink.rs",
    "crates/spiffe-source/src/sink/transport.rs",
    "crates/spiffe-source/src/svid_profile.rs",
    "crates/spiffe-source/src/svid_profile_tests.rs",
    "crates/spiffe-source/src/fake/mod.rs",
    "crates/spiffe-source/tests/production_sink_policy.rs",
    "crates/spiffe-source/tests/support/policy.rs",
    "crates/ingress-evidence/src/lib.rs",
    "crates/ingress-evidence/src/admission.rs",
    "crates/ingress-evidence/src/chain.rs",
    "crates/ingress-evidence/src/layer.rs",
    "crates/ingress-evidence/src/verify.rs",
    "crates/ingress-evidence/tests/verify.rs",
    "crates/ingress-evidence/tests/revocation.rs",
    "crates/ingress-evidence/tests/support/mod.rs",
    "crates/gateway/src/lib.rs",
    "crates/gateway/src/app_state.rs",
    "crates/gateway/src/transport/mod.rs",
    "crates/gateway/src/transport/boot.rs",
    "crates/gateway/src/transport/config.rs",
    "crates/gateway/src/transport/runtime.rs",
    "crates/gateway/src/transport/source_trust_selection.rs",
    "crates/gateway/src/transport/source_trust_selection_formal.rs",
    "crates/gateway/src/transport/boot_source_trust_tests.rs",
    "crates/gateway/src/transport/test_support.rs",
    "crates/gateway/src/transport_lifecycle/mod.rs",
    "crates/gateway/src/transport_lifecycle/trust.rs",
    "crates/gateway/src/transport_lifecycle/trust_tests.rs",
    "crates/gateway/src/transport_lifecycle/test_support.rs",
    "crates/gateway/src/transport_lifecycle/activation.rs",
    "crates/gateway/src/transport_lifecycle/trust_activate.rs",
    "crates/gateway/src/transport_lifecycle/trust_store.rs",
    "crates/gateway/src/transport_lifecycle/boot.rs",
    "crates/storage/src/lib.rs",
    "crates/storage/src/host_kv.rs",
    "scripts/security/cargo-lock-projection.py",
    "scripts/security/cargo-workspace-projection.py",
    "scripts/security/cargo-workspace-multipackage.py",
    "scripts/security/formal-cargo-isolation.py",
    "scripts/security/formal-cargo-freshness.py",
    "scripts/security/formal_cargo_packages.py",
]
PATHS.extend(path for path in MANIFESTS if path not in PATHS)
BUILD_PATHS = [str(Path(path).with_name("build.rs")) for path in MANIFESTS]
OPTIONAL_PATHS = ["crates/Cargo.toml", *BUILD_PATHS, ".cargo/config", ".cargo/config.toml"]
# 2026-11-23: opensesame-time's default sqlx feature compiles the declared
# sqlx-sqlite path patch into this closure. 2026-12-02: the closure reaches
# the declared async-nats and crypto_box path patches through
# nats-callout/task-bus and nkeys' xkeys feature. These vendored crates are
# outside the modeled property; their trees are pinned by the reviewed
# vendored-crate verifiers, run on each check.
VENDORED_VERIFIERS = [
    "scripts/security/verify-vendored-sqlx.py",
    "scripts/security/verify-vendored-crypto-box.py",
    "scripts/security/verify-vendored-async-nats.py",
]
PATHS.extend(VENDORED_VERIFIERS)


def regular_path(name, optional=False):
    if not isinstance(name, str) or not name:
        raise ValueError("invalid covered path")
    path = Path(name)
    if path.is_absolute() or str(path) != name or any(part in (".", "..") for part in path.parts):
        raise ValueError(f"invalid covered path: {name}")
    current = ROOT
    for index, part in enumerate(path.parts):
        current = current / part
        last = index == len(path.parts) - 1
        try:
            mode = current.lstat().st_mode
        except FileNotFoundError as exc:
            if optional:
                return None
            raise ValueError(f"missing covered path: {name}") from exc
        if not (stat.S_ISREG(mode) if last else stat.S_ISDIR(mode)):
            raise ValueError(f"covered path is not a regular file or directory: {name}")
    return current


def file_hash(name, optional=False):
    path = regular_path(name, optional=optional)
    return None if path is None else hashlib.sha256(path.read_bytes()).hexdigest()


def load_verified(name, path, source):
    # Execute exactly the bytes whose hash was checked; never import cached pyc.
    module = types.ModuleType(name)
    module.__file__ = str(ROOT / path)
    sys.modules[name] = module
    exec(compile(source, module.__file__, "exec", dont_inherit=True), module.__dict__)
    return module


def main():
    try:
        coverage = json.loads(regular_path("spec/formal/spiffe-peer-domain/coverage.json").read_text())
        entries = coverage["sources"]
        if (coverage.get("version") != 1 or
                not re.fullmatch(r"[0-9a-f]{40}", str(coverage.get("reviewed_revision", ""))) or
                [entry.get("path") for entry in entries] != PATHS):
            raise ValueError("invalid reviewed source manifest")
        verified = {}
        for entry in entries:
            source = regular_path(entry["path"]).read_bytes()
            if hashlib.sha256(source).hexdigest() != entry["sha256"]:
                raise ValueError(f"review source drift: {entry['path']}")
            verified[entry["path"]] = source
        optional = coverage["optional_sources"]
        if ([entry.get("path") for entry in optional] != OPTIONAL_PATHS or
                any(file_hash(entry["path"], optional=True) != entry["sha256"] for entry in optional)):
            raise ValueError("review optional source/build configuration drift")
        if any(file_hash(path, optional=True) is not None for path in BUILD_PATHS):
            raise ValueError("local build script requires separately reviewed coverage")
        helper_name = "scripts/security/formal-cargo-isolation.py"
        isolation = load_verified("reviewed_cargo_isolation", helper_name, verified[helper_name])
        isolation.check_cargo_targets(ROOT, TARGETS, set(verified))
        for name in VENDORED_VERIFIERS:  # re-attest each declared vendored patch
            load_verified("reviewed_vendored_crate", name, verified[name]).verify(ROOT)
        # Load the exact verified bytes in a new private directory. This also
        # isolates nested helper imports from ignored stale/forged __pycache__.
        helpers = [
            "scripts/security/cargo-lock-projection.py",
            "scripts/security/cargo-workspace-projection.py",
            "scripts/security/cargo-workspace-multipackage.py",
        ]
        with tempfile.TemporaryDirectory(prefix="opensesame-peer-helpers-") as directory:
            isolated = Path(directory)
            for name in helpers:
                (isolated / Path(name).name).write_bytes(verified[name])
            sys.dont_write_bytecode = True
            projection = load_verified("cargo_lock_projection", isolated / Path(helpers[0]).name, verified[helpers[0]])
            recorded = coverage["lock_projection"]
            if (recorded.get("root") != "opensesame-gateway" or
                    recorded.get("algorithm") != "cargo-lock-projection-v1-sha256"):
                raise ValueError("invalid reviewed dependency projection")
            graph = projection.read_lock(regular_path("Cargo.lock"))
            if projection.projection_sha256(graph, recorded["root"]) != recorded["sha256"]:
                raise ValueError("review gateway dependency graph drift")
            multi = load_verified("cargo_workspace_multipackage", isolated / Path(helpers[2]).name, verified[helpers[2]])
            documents = {path: multi.workspace_projection.read_toml(regular_path(path)) for path in MANIFESTS}
            for ancestor in multi.manifest_ancestors(documents):
                if ancestor in documents:
                    continue
                found = regular_path(ancestor, optional=True)
                documents[ancestor] = None if found is None else multi.workspace_projection.read_toml(found)
            workspace = multi.workspace_projection.read_toml(regular_path("Cargo.toml"))
            projected = multi.project(workspace, documents, graph, "opensesame-gateway", "crates/gateway/Cargo.toml")
            expected_workspace = {
                "root": "opensesame-gateway",
                "package": "crates/gateway/Cargo.toml",
                "algorithm": "cargo-workspace-projection-v1-sha256",
                "sha256": multi.workspace_projection.digest(projected),
            }
            if coverage.get("workspace_projection") != expected_workspace:
                raise ValueError("review gateway workspace inputs drift")
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError) as exc:
        raise SystemExit(f"spiffe-peer-domain-formal: {exc}") from exc
    print(f"spiffe-peer-domain-formal: reviewed sources and dependencies match base {coverage['reviewed_revision']}")


if __name__ == "__main__":
    main()
