/** External fixture changes that require the live join walk (ADR 0150). */
export function liveJoinFixturePath(path) {
  return (
    path.startsWith("scripts/test/live-turn/") ||
    path === "scripts/test/live-fixtures.sh" ||
    path === "scripts/mtls/mtls-fixtures.sh"
  );
}

/** Changes that require the relay join walk, including gateway sources. */
export function relayJoinPath(path) {
  if (relayProcessGate(path)) return true;
  if (path.startsWith("apps/pages/scripts/lib/vault-relay")) return true;
  if (
    path === "apps/pages/scripts/verify-relay-join.mjs" ||
    path === "apps/pages/scripts/verify-relay-join-live.mjs" ||
    path === "apps/pages/scripts/verify-live-local-pair.mjs"
  ) {
    return true;
  }
  if (path.startsWith("apps/pages/src/modules/sharing.relay/")) return true;
  return (
    path.startsWith("apps/pages/") &&
    path.includes("relay") &&
    path.includes("join")
  );
}

/** The relay process itself. Pages files keep their own bundle rules. */
export function relayProcessGate(path) {
  return path.startsWith("crates/gateway/") && path.includes("vault_relay");
}

// Release kit inputs have their own qualification outside Pages (ADR 0212).
const WORKFLOW_AND_SCRIPTS = [
  ".github/workflows/release-kit.yml",
  ".github/workflows/candidate-build.yml",
  ".github/workflows/release-publish.yml",
  "scripts/release/kit-archive.sh",
  "scripts/release/tag-check.sh",
];

/** `path` is part of the release kit. */
export function releaseKitPath(path) {
  return (
    WORKFLOW_AND_SCRIPTS.includes(path) ||
    path.startsWith("packages/env-spec-bridge/")
  );
}
