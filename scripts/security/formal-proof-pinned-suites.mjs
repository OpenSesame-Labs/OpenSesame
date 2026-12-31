import {
  HOST_CLI_SUITE,
  INVOCATION_SUITE,
  RELAY_STORAGE_SUITE,
} from "./formal-proof-host-cli.mjs";
import { SOURCE_HISTORY_SUITE } from "./formal-proof-source-history.mjs";
import {
  NATS_TRUST_ROTATION_SUITE,
  SOURCE_TRUST_SELECTION_SUITE,
} from "./formal-proof-source-selection.mjs";
import { SPIFFE_PEER_DOMAIN_SUITE } from "./formal-proof-spiffe-peer-domain.mjs";

const AXIOM_PROOFS = [
  "spec/formal/required-theorem-command.lean",
  "spec/formal/check-axioms.sh",
  "spec/formal/check-axioms.test.mjs",
];
const appCore = (names) =>
  names.map((name) => `packages/app-core/src/lib/${name}.ts`);
const sqlx = (dir, names) =>
  names.map((name) => `patches/vendor/sqlx-sqlite-0.9.1/src/${dir}/${name}.rs`);
const sqlxSrc = (names) =>
  names.map((name) => `patches/vendor/sqlx-sqlite-0.9.1/src/${name}.rs`);
const timeSrc = (names) => names.map((name) => `crates/time/src/${name}.rs`);
const cp = (dir, names) =>
  names.map((name) => `packages/control-plane/src/${dir}/${name}.ts`);
const spiffeSource = (names) =>
  names.map((name) => `crates/spiffe-source/src/${name}.rs`);
const guest = (names) => names.map((name) => `spec/formal/guest/${name}`);
const words = (list) => list.trim().split(/\s+/u);
const crates = (list) => words(list).map((path) => `crates/${path}`);
const crateFiles = (list, file) =>
  words(list).map((crate) => `crates/${crate}/${file}`);
const formal = (suite, list) =>
  words(list).map((name) => `spec/formal/${suite}/${name}`);
const SOURCE_LIFETIME_DEPENDENCY_CRATES = `
  a2h agent-events agent-hooks audit authenticator-core authn authz
  bitwarden-server breach-intel broker ceremony claims cli-app-integration
  client-core connection-broker connection-detect connector-host core
  enforcement env-spec event-seal host-core http-client human-vault
  ingress-evidence invoke-through lifecycle nats-callout pki-core plugin-settings proof
  protocol-aauth provider-bitwarden provider-openbao provider-openfga redaction
  relay rotation-web rotation sealed-store security-events session-observe sql
  task-access task-bus time trusted-exec xkeys
`;
const SOURCE_LIFETIME_WORKSPACE_CRATES = `
  a2h agent-events agent-hooks audit authenticator-core authn authz
  bitwarden-server breach-intel broker ceremony claims cli-app-integration
  client-core connection-broker connection-detect connector-host core domain
  enforcement env-spec event-seal gateway host-core http-client human-vault
  ingress-evidence invoke-through lifecycle nats-callout pki-core plugin-settings proof
  protocol-aauth provider-bitwarden provider-openbao provider-openfga redaction
  relay rotation-web rotation sealed-store security-events session-observe
  spiffe-source sql storage task-access task-bus time transport-security
  trusted-exec xkeys
`;
// One reviewed Cargo root names both the lock and the manifest projection.
const cargoRoot = (crate, root) => ({
  lockProjection: { path: "Cargo.lock", root },
  manifestProjection: {
    path: "Cargo.toml",
    package: `crates/${crate}/Cargo.toml`,
    lock: "Cargo.lock",
    root,
  },
});

// Independently reviewed minimum. Extend with each new formal suite or mapping.
export const PINNED_FORMAL_SUITES = [
  {
    id: "auth",
    implementation: [
      ...cp("middleware", ["auth", "bound-cookie", "bound-cookie-name"]),
      ...cp("proofs", ["verified-principal", "project-role"]),
      ...cp("services", ["project-access"]),
      "packages/os-domain/src/types.ts",
      ...cp("repos", ["durable-map", "durable-map-legacy", "durable-record"]),
      ...cp("repos", ["security-map-rekey"]),
      ...cp("transport", ["listener", "request-evidence", "service-admission"]),
      ...appCore(["session-exit"]),
    ],
    proofs: [
      "spec/formal/auth/AuthPolicy.lean",
      "spec/formal/auth/AuthTransport.lean",
      "spec/formal/auth/AuthSession.lean",
      "spec/formal/auth/required-theorems.lean",
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:auth-formal"],
  },
  {
    id: "oauth",
    implementation: [
      ...cp("interactions", ["federated-leg", "federated-pending"]),
      ...cp("interactions", ["federated-trust-binding", "federated-upstreams"]),
      ...cp("interactions", ["federated", "oauth2", "trust"]),
      "packages/control-plane/src/routes/interactions.ts",
    ],
    proofs: [
      "spec/formal/oauth/PendingIntegrity.lean",
      "spec/formal/oauth/required-theorems.lean",
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:oauth-formal"],
  },
  {
    id: "webauthn",
    implementation: [
      "packages/os-domain/src/machines/interaction.ts",
      "packages/os-domain/src/interaction.ts",
      "packages/os-domain/src/proofs/approval-seal.ts",
      "packages/os-domain/src/errors.ts",
    ],
    proofs: [
      "spec/formal/webauthn/ApprovalBinding.lean",
      "spec/formal/webauthn/required-theorems.lean",
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:webauthn-formal"],
  },
  {
    id: "interaction-clock",
    implementation: [
      ...cp("services", ["interaction-clock"]),
      ...cp("routes", ["interaction-activation-spend"]),
      ...cp("routes", ["interaction-activation-deadline"]),
      ...cp("routes", ["interaction-activation", "interaction-handoff"]),
      ...cp("routes", ["interaction-activation-totp"]),
      ...cp("services", ["interaction-settlement"]),
      "packages/control-plane/src/__tests__/interaction-settlement-clock.security.test.ts",
      "packages/os-domain/src/machines/interaction.ts",
      "packages/os-domain/src/errors.ts",
    ],
    proofs: [
      "spec/formal/interaction-clock/InteractionClock.lean",
      "spec/formal/interaction-clock/required-theorems.lean",
      "spec/formal/interaction-clock/clock-conformance.test.ts",
      "spec/formal/interaction-clock/vitest.config.ts",
      "spec/formal/interaction-clock/verify.sh",
      "spec/formal/interaction-clock/check-report.mjs",
      "spec/formal/interaction-clock/check-drift.mjs",
      "spec/formal/interaction-clock/coverage.json",
      "spec/formal/interaction-clock/negative-controls.py",
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:interaction-clock-formal"],
  },
  {
    id: "authority",
    implementation: [
      ...crates(`domain/src/grant.rs domain/src/grant_attenuation.rs domain/src/grant_budgets.rs
        domain/src/grant_lineage.rs domain/src/ids.rs`),
      "crates/domain/Cargo.toml",
      "crates/time/Cargo.toml",
      "crates/time/README.md",
      ...timeSrc(["datetime", "duration", "error", "format", "lib", "naive"]),
      ...timeSrc(["sqlx", "datetime/traits", "datetime/utc"]),
      "crates/time/tests/compatibility.rs",
      "patches/vendor/sqlx-sqlite-0.9.1/.cargo_vcs_info.json",
      "patches/vendor/sqlx-sqlite-0.9.1/Cargo.toml",
      "patches/vendor/sqlx-sqlite-0.9.1/Cargo.toml.orig",
      "patches/vendor/sqlx-sqlite-0.9.1/LICENSE-APACHE",
      "patches/vendor/sqlx-sqlite-0.9.1/LICENSE-MIT",
      ...sqlxSrc(["any", "arguments", "column", "database", "error", "lib"]),
      ...sqlxSrc(["logger", "migrate", "query_result", "regexp", "row"]),
      ...sqlxSrc(["transaction", "type_checking", "type_info", "value"]),
      ...sqlx("connection", ["collation", "describe", "deserialize"]),
      ...sqlx("connection", ["establish", "execute", "executor", "explain"]),
      ...sqlx("connection", ["handle", "intmap", "mod", "preupdate_hook"]),
      ...sqlx("connection", ["worker"]),
      ...sqlx("options", ["auto_vacuum", "connect", "journal_mode"]),
      ...sqlx("options", ["locking_mode", "mod", "parse", "synchronous"]),
      ...sqlx("statement", ["handle", "mod", "unlock_notify", "virtual"]),
      "patches/vendor/sqlx-sqlite-0.9.1/src/testing/mod.rs",
      ...sqlx("types", ["bool", "bytes", "chrono", "float", "int", "json"]),
      ...sqlx("types", ["mod", "str", "text", "time", "uint", "uuid"]),
      "crates/domain/src/lib.rs",
      "crates/domain/build.rs",
      "crates/time/build.rs",
      "patches/vendor/sqlx-sqlite-0.9.1/build.rs",
    ],
    ...cargoRoot("domain", "opensesame-domain"),
    proofs: [
      ...formal("authority", "Authority.lean required-theorems.lean"),
      ...formal("authority", "conformance.rs Cargo.toml Cargo.lock check.sh"),
      ...formal(
        "authority",
        "check-drift.py coverage.json negative-control.py",
      ),
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:authority-formal"],
  },
  {
    id: "dpop",
    implementation: [
      "crates/proof/src/replay.rs",
      "crates/proof/src/validator.rs",
      "crates/proof/src/jwk.rs",
    ],
    proofs: [
      ...formal("dpop", "ReplayPolicy.lean required-theorems.lean verify.sh"),
      ...formal("dpop", "replay_conformance.rs check_drift.py coverage.json"),
      ...formal("dpop", "mutate.py"),
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:dpop-formal"],
  },
  INVOCATION_SUITE,
  {
    id: "spiffe",
    implementation: [
      "crates/domain/Cargo.toml",
      "crates/domain/src/lib.rs",
      "crates/domain/build.rs",
      "crates/spiffe-source/build.rs",
      "crates/transport-security/build.rs",
      "crates/spiffe-source/Cargo.toml",
      ...spiffeSource([
        "lib",
        "source",
        "source_history_flow",
        "source_handle",
      ]),
      ...spiffeSource(["source_policy", "bundles", "outage", "status"]),
      ...spiffeSource(["snapshot", "error", "config", "svid_profile", "sink"]),
      ...spiffeSource(["sink/transport"]),
      "crates/transport-security/src/generations.rs",
      "crates/transport-security/src/source_lifetime.rs",
      "crates/transport-security/src/source_history_activation.rs",
      "crates/transport-security/src/source_trust.rs",
      "crates/transport-security/Cargo.toml",
      "crates/transport-security/src/lib.rs",
      "crates/transport-security/src/svid_profile.rs",
      "crates/time/Cargo.toml",
      "patches/vendor/sqlx-sqlite-0.9.1/Cargo.toml",
      "crates/Cargo.toml",
      "patches/Cargo.toml",
      "patches/vendor/Cargo.toml",
      "crates/time/build.rs",
      ...crates("http-client/Cargo.toml http-client/build.rs"),
      "patches/vendor/sqlx-sqlite-0.9.1/build.rs",
    ],
    lockProjection: {
      path: "Cargo.lock",
      root: "opensesame-spiffe-source",
    },
    manifestProjection: {
      path: "Cargo.toml",
      package: "crates/spiffe-source/Cargo.toml",
      lock: "Cargo.lock",
      root: "opensesame-spiffe-source",
      manifests: [
        "crates/domain/Cargo.toml",
        "crates/http-client/Cargo.toml",
        "crates/spiffe-source/Cargo.toml",
        "crates/time/Cargo.toml",
        "crates/transport-security/Cargo.toml",
        "patches/vendor/sqlx-sqlite-0.9.1/Cargo.toml",
      ],
    },
    proofs: [
      "spec/formal/spiffe/SpiffePolicy.lean",
      "spec/formal/spiffe/required-theorems.lean",
      "spec/formal/spiffe/verify.sh",
      "spec/formal/spiffe/check-drift.py",
      "spec/formal/spiffe/coverage.json",
      "spec/formal/spiffe/reviewed-sources.json",
      "spec/formal/spiffe/negative-controls.py",
      "spec/formal/spiffe/NEGATIVE-CONTROLS.md",
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:spiffe-formal"],
  },
  {
    id: "source-lifetime",
    implementation: [
      "crates/domain/Cargo.toml",
      "crates/domain/src/lib.rs",
      "crates/domain/src/transport/mod.rs",
      "crates/domain/src/transport/policy.rs",
      "crates/domain/src/transport/evidence.rs",
      "crates/domain/src/transport/attest.rs",
      "crates/domain/src/transport/error.rs",
      "crates/transport-security/Cargo.toml",
      "crates/transport-security/src/generations.rs",
      "crates/transport-security/src/source_lifetime.rs",
      "crates/transport-security/src/source_history_activation.rs",
      "crates/transport-security/src/source_trust.rs",
      "crates/transport-security/src/guard.rs",
      "crates/transport-security/src/listener.rs",
      "crates/transport-security/src/client.rs",
      "crates/transport-security/src/server.rs",
      "crates/transport-security/src/signing_fence.rs",
      "crates/transport-security/src/server_conn.rs",
      "crates/transport-security/src/trust.rs",
      "crates/transport-security/src/identity.rs",
      "crates/transport-security/src/leaf.rs",
      "crates/transport-security/src/lib.rs",
      "crates/spiffe-source/Cargo.toml",
      ...spiffeSource([
        "lib",
        "source",
        "source_history_flow",
        "source_handle",
      ]),
      ...spiffeSource(["sink", "sink/transport", "snapshot", "outage"]),
      ...spiffeSource(["status", "source_policy", "config", "bundles"]),
      "crates/storage/Cargo.toml",
      "crates/storage/src/lib.rs",
      "crates/storage/src/host_kv.rs",
      "crates/gateway/Cargo.toml",
      "crates/gateway/src/lib.rs",
      "crates/gateway/src/routes/mod.rs",
      "crates/gateway/src/transport/mod.rs",
      "crates/gateway/src/transport_lifecycle/mod.rs",
      "crates/gateway/src/transport/boot.rs",
      "crates/gateway/src/transport/source_trust_selection.rs",
      "crates/gateway/src/transport/runtime.rs",
      "crates/gateway/src/transport/admission.rs",
      "crates/gateway/src/transport/status.rs",
      "crates/gateway/src/routes/est_wire.rs",
      "crates/gateway/src/routes/est_auth.rs",
      "crates/gateway/src/routes/est_server.rs",
      "crates/gateway/src/routes/est_passphrase_budget.rs",
      "crates/gateway/src/routes/est_freshness.rs",
      "crates/gateway/src/transport_lifecycle/trust_activate.rs",
      "crates/gateway/src/transport_lifecycle/trust_store.rs",
      "crates/gateway/src/transport_lifecycle/trust.rs",
      "crates/gateway/src/transport_lifecycle/activation.rs",
      "crates/gateway/src/transport_lifecycle/boot.rs",
      ...crateFiles(SOURCE_LIFETIME_DEPENDENCY_CRATES, "Cargo.toml"),
      "patches/vendor/sqlx-sqlite-0.9.1/Cargo.toml",
      "crates/Cargo.toml",
      "patches/Cargo.toml",
      "patches/vendor/Cargo.toml",
      ...crateFiles(SOURCE_LIFETIME_WORKSPACE_CRATES, "build.rs"),
      "patches/vendor/sqlx-sqlite-0.9.1/build.rs",
      "crates/transport-security/src/svid_profile.rs",
      "crates/transport-security/src/provenance.rs",
    ],
    lockProjection: {
      path: "Cargo.lock",
      root: "opensesame-gateway",
    },
    manifestProjection: {
      path: "Cargo.toml",
      package: "crates/gateway/Cargo.toml",
      lock: "Cargo.lock",
      root: "opensesame-gateway",
      manifests: [
        ...crateFiles(SOURCE_LIFETIME_WORKSPACE_CRATES, "Cargo.toml"),
        "patches/vendor/sqlx-sqlite-0.9.1/Cargo.toml",
      ],
    },
    proofs: [
      "spec/formal/source-lifetime/SourceLifetime.lean",
      "spec/formal/source-lifetime/required-theorems.lean",
      "spec/formal/source-lifetime/verify.sh",
      "spec/formal/source-lifetime/check-drift.py",
      "spec/formal/source-lifetime/coverage.json",
      "spec/formal/source-lifetime/negative-controls.py",
      "spec/formal/source-lifetime/NEGATIVE-CONTROLS.md",
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:source-lifetime-formal"],
  },
  SOURCE_TRUST_SELECTION_SUITE,
  SPIFFE_PEER_DOMAIN_SUITE,
  NATS_TRUST_ROTATION_SUITE,
  SOURCE_HISTORY_SUITE,
  {
    id: "guest",
    implementation: [
      ...appCore(["guest-auth", "local-guest", "identity", "identity-probe"]),
      ...appCore(["identity-cookie-inspection", "browser-pairing"]),
      ...appCore(["guest-session-context", "identity-shared-signout"]),
      ...appCore(["auth-generation", "vfs-transient-guest"]),
      ...appCore(["vault/store-guest-material", "vault/guest-vault-promotion"]),
      ...appCore(["vault/store-header-publication", "vfs-guest-deletion"]),
      ...appCore(["connector-directory", "vercel-connect-session"]),
      ...appCore(["local-directory"]),
      "apps/browser-extension/runner/page-fns.ts",
    ],
    proofs: [
      ...guest(["GuestContract.lean", "CustodyContract.lean", "README.md"]),
      ...guest(["required-theorems.lean", "verify.sh"]),
      ...guest(["guest-conformance.test.ts", "custody-conformance.test.ts"]),
      ...AXIOM_PROOFS,
    ],
    command: ["npm", "run", "verify:guest-formal"],
  },
  HOST_CLI_SUITE,
  RELAY_STORAGE_SUITE,
];
