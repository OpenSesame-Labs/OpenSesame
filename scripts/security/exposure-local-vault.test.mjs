import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sha256, sourceArea } from "../lib/exposure-coverage.mjs";
import {
  encodeSourceDigest,
  parsePolicy,
  validatePolicy,
} from "../lib/exposure-policy.mjs";
import {
  POLICY,
  assertBlocked,
  assertClean,
  gateFixture,
} from "./exposure-gate-fixture.mjs";
import { CHECKER_SOURCES } from "./exposure-matrix-gate.mjs";

const ID = "local-vault-activation";
const lib = "packages/app-core/src/lib/";
const vault = `${lib}vault/`;
const baseline = parsePolicy(
  readFileSync(new URL(`../../${POLICY}`, import.meta.url)),
);
const matrix = () => structuredClone(baseline);

const futureSources = [
  `${vault}store-unlock-contact.ts`,
  `${vault}store-primary/new-entry.ts`,
  `${vault}store-header-publication/write.ts`,
  `${vault}vault-shared-locks/admit.ts`,
  `${vault}unlock-factor-crypto/pin.ts`,
  `${vault}protection/session-guard/check.ts`,
  `${vault}authentication-storage/refresh.ts`,
  `${lib}local-iam-access/read.ts`,
  `${lib}local-passkey-authentication/verify.ts`,
  `${lib}trusted-unlock-policy.ts`,
  `${lib}vfs-operation-check/owner.ts`,
  `${lib}kv-entry-lifecycle/publish.ts`,
  `${lib}projects-session/cache.ts`,
  `${lib}secret-fs/install/guarded-write.ts`,
  `${lib}secret-fs/files-owner/commit.ts`,
  `${lib}secret-fs/memory-owned.ts`,
  `${lib}secret-fs/filesystem/rename.ts`,
  `${lib}secret-fs/s3-write/dispatch.ts`,
  `${lib}secret-fs/resilient/retry.ts`,
  `${lib}secret-fs/vfs-files/publish.ts`,
  "packages/app-core/src/node/secret-files-owner.ts",
  `${lib}deadman/authentication/heartbeat.ts`,
  `${lib}deadman/state-publish.ts`,
  `${lib}deadman/fence/queue.ts`,
  `${lib}deadman/arm/commit.ts`,
  `${lib}vfs-sealed-index/revise.ts`,
  "packages/auth-upstream/src/passkey-verification/assertion.ts",
  "packages/sdk-browser/src/webauthn/assertion.ts",
];

test("bounded discovery follows named local entry, verification and persistence lanes", () => {
  for (const path of futureSources) assert.equal(sourceArea(path), ID, path);
  for (const path of [
    `${vault}store-unlock-future.test.ts`,
    `${lib}local-passkey-authentication/verify.spec.ts`,
    `${lib}unrelated-panel.ts`,
    "packages/auth-upstream/src/unrelated-verifier.ts",
    `${lib}deadman/package-format.ts`,
    `${lib}deadman/relay.ts`,
    `${lib}secret-fs/config-docs.ts`,
    `${lib}secret-fs/files-owner.test.ts`,
  ])
    assert.equal(sourceArea(path), undefined, path);
});

test("real local sources and regressions fail on source drift", (t) => {
  const f = gateFixture(t);
  assertClean(f.run());
  for (const path of [
    `${vault}store.ts`,
    `${vault}store-unlock-session.ts`,
    `${vault}store-operation-check.ts`,
    `${vault}vault-shared-locks.ts`,
    `${lib}local-iam-access.ts`,
    `${lib}local-passkey-authentication.ts`,
    `${lib}local-credentials.ts`,
    `${lib}trusted-unlock.ts`,
    `${lib}vfs.ts`,
    `${lib}kv.ts`,
    `${lib}projects-session.ts`,
    `${lib}vfs-sealed-index.ts`,
    `${lib}deadman/authentication.ts`,
    `${lib}deadman/fence.ts`,
    `${lib}deadman/state.ts`,
    `${lib}deadman/arm.ts`,
    "packages/auth-upstream/src/passkey-verification.ts",
    `${vault}store-unlock-races.fixture.ts`,
    `${lib}local-authenticator.fixture.ts`,
    `${lib}secret-fs/install.ts`,
    `${lib}secret-fs/files-owner.ts`,
    `${lib}secret-fs/filesystem.ts`,
    `${lib}secret-fs/s3-write.ts`,
    `${lib}secret-fs/resilient.ts`,
    `${lib}secret-fs/device-identity-carry.test.ts`,
    `${lib}secret-fs/guarded-backends.test.ts`,
    `${lib}secret-fs/owned-metadata.test.ts`,
    `${lib}trusted-unlock-access-commit.test.ts`,
    `${lib}trusted-unlock-access-legacy.test.ts`,
    `${lib}vfs-guarded-commit.test.ts`,
    `${vault}store-unlock-deadman-lifetime.test.ts`,
    `${vault}store-unlock-registration-lifetime.test.ts`,
    `${lib}tailnet-sync/devices.fixture.ts`,
    `${lib}tailnet-sync/devices-lifecycle.test.ts`,
    "packages/app-core/src/browser/oidc/oidc.test-support.ts",
    "packages/app-core/src/browser/oidc/admission.test.ts",
    `${vault}store-unlock-trusted-custody.test.ts`,
    `${lib}trusted-unlock-access.test.ts`,
  ]) {
    f.write(path, `${f.read(path)}\n// deliberate unreviewed drift\n`);
    assertBlocked(f.run(), /EM-DRIFT/u);
    f.restore(path);
  }
});

test("new named helpers need classification even if somebody saves their hash", (t) => {
  const f = gateFixture(t);
  const path = futureSources[0];
  const bytes = "export const futureUnlock = () => {};\n";
  f.write(path, bytes);
  assertBlocked(f.run(), /EM-COVERAGE: unclassified protected source/u);
  f.git(["add", path]);
  assertBlocked(
    f.run(["--staged"]),
    /EM-COVERAGE: unclassified protected source/u,
  );
  const value = matrix();
  value.sources[path] = encodeSourceDigest(sha256(Buffer.from(bytes)));
  assert.throws(() => validatePolicy(value), /unbound or invalid source/u);
  f.write(POLICY, `${JSON.stringify(value, null, 2)}\n`);
  assertBlocked(f.run(), /EM-SCHEMA/u);
});

test("the new contract helper participates in checker snapshot equality", (t) => {
  const f = gateFixture(t);
  const path = "scripts/lib/exposure-local-vault.mjs";
  assert.ok(CHECKER_SOURCES.includes(path));
  f.write(path, `${f.read(path)}\n// unstaged checker drift\n`);
  assertBlocked(f.run(["--staged"]), /EM-CHECKER-SNAPSHOT/u);
});
