import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  coverageViolations,
  sha256,
  sourceArea,
} from "../lib/exposure-coverage.mjs";
import {
  LOCAL_VAULT_CONTRACT,
  LOCAL_VAULT_CONTROLS,
} from "../lib/exposure-local-vault.mjs";
import {
  NATIVE_PROVIDER_CONTRACT,
  NATIVE_PROVIDER_CONTROLS,
} from "../lib/exposure-native-provider.mjs";
import {
  encodeSourceDigest,
  exposureViolations,
  parsePolicy,
  validatePolicy,
} from "../lib/exposure-policy.mjs";
import {
  POLICY,
  assertBlocked,
  assertCheckerDrift,
  assertSourceDrift,
  gateFixture,
} from "./exposure-gate-fixture.mjs";

const baseline = parsePolicy(
  readFileSync(new URL(`../../${POLICY}`, import.meta.url)),
);
const matrix = () => structuredClone(baseline);
const rules = (value) =>
  exposureViolations(validatePolicy(value)).map((issue) => issue.rule);

const local = "local-vault-activation";
const native = "native-provider-custody";
const imported = "bitwarden-import";
const contracts = [
  {
    id: local,
    contract: LOCAL_VAULT_CONTRACT,
    controls: LOCAL_VAULT_CONTROLS,
    rule: "EM-LOCAL-VAULT-CUSTODY",
    otherRule: "EM-IMPORT-CUSTODY",
    other: imported,
  },
  {
    id: native,
    contract: NATIVE_PROVIDER_CONTRACT,
    controls: NATIVE_PROVIDER_CONTROLS,
    rule: "EM-NATIVE-PROVIDER-CUSTODY",
    otherRule: "EM-LOCAL-VAULT-CUSTODY",
    other: local,
  },
];
const invalidFields = {
  kind: ["artifact", "policy", "online"],
  observer: ["public", "authenticated", "authorized-recipient", "link-holder"],
  verification: ["none", "server", "signature", "code-aead"],
  enforcement: ["none", "authoritative"],
};
const lib = "packages/app-core/src/lib/";
const vault = `${lib}vault/`;
const localHelper = `${vault}store-unlock-contact.ts`;
const nativeHelper = `${lib}native-key-result.ts`;
const snapshot = (...paths) => ({
  paths: () => paths,
  mode: () => "100644",
  read: () => Buffer.alloc(0),
});
const surface = (value, id) => value.surfaces.find((item) => item.id === id);
for (const { id, contract, controls, rule, otherRule, other } of contracts) {
  function fixture() {
    const value = matrix();
    return { value, row: surface(value, id) };
  }
  test(`${id} has the reviewed device-owner custody limits`, () => {
    const { value, row } = fixture();
    for (const field of [...Object.keys(invalidFields), "area", "flow"])
      assert.equal(row[field], contract[field], field);
    assert.deepEqual(row.guarantees, []);
    assert.deepEqual(row.controls, controls);
    if (id === native)
      assert.deepEqual(row.artifacts, [
        "ciphertext",
        "payload-key",
        "raw-secret",
      ]);
    assert.deepEqual(rules(value), []);
  });
  for (const control of controls) {
    test(`${id} cannot omit ${control}`, () => {
      const { value, row } = fixture();
      row.controls = row.controls.filter((item) => item !== control);
      const violations = rules(value);
      assert.ok(violations.includes(rule));
      assert.ok(!violations.includes(otherRule));
    });
  }
  const invalid = {
    ...invalidFields,
    area: ["bitwarden", "portable-drop", id === native ? local : native],
    flow: [imported, id === native ? local : "portable-secret-drop"],
  };
  for (const [field, values] of Object.entries(invalid)) {
    for (const next of values) {
      test(`${id} cannot relabel ${field} as ${next}`, () => {
        const { value, row } = fixture();
        row[field] = next;
        assert.throws(() => validatePolicy(value), /EM-SCHEMA: required/u);
      });
    }
  }
  for (const guarantee of ["single-use", "expiry", "revocation"]) {
    test(`${id} cannot claim global ${guarantee}`, () => {
      const { value, row } = fixture();
      row.guarantees = [guarantee];
      assert.throws(() => validatePolicy(value), /guarantee limits/u);
      row.enforcement = "authoritative";
      assert.throws(() => validatePolicy(value), /EM-SCHEMA: required/u);
    });
  }
  for (const artifact of contract.artifacts) {
    test(`${id} cannot hide ${artifact}`, () => {
      const { value, row } = fixture();
      row.artifacts = row.artifacts.filter((item) => item !== artifact);
      assert.throws(() => validatePolicy(value), /required artifact/u);
    });
  }
  test(`${id} cannot be removed or renamed`, () => {
    for (const rename of [false, true]) {
      const { value, row } = fixture();
      if (rename)
        row.id =
          id === native ? "renamed-provider-boundary" : "renamed-local-unlock";
      else value.surfaces = value.surfaces.filter((item) => item.id !== id);
      assert.throws(
        () => validatePolicy(value),
        new RegExp(`required boundary ${id}`, "u"),
      );
    }
  });

  test(`${id} must own all implementation and regression bindings`, () => {
    for (const role of ["implementation", "regressions"]) {
      for (const path of contract[role]) {
        const { value, row } = fixture();
        row[role] = row[role].filter((item) => item !== path);
        surface(value, other)[role].push(path);
        const expected = `EM-BINDING: ${id} is missing its ${role} binding ${path}`;
        assert.ok(
          coverageViolations(value, snapshot()).includes(expected),
          expected,
        );
      }
    }
  });
  test(`${id} helpers cannot borrow an artifact classification`, () => {
    const { value, row } = fixture();
    const path = id === local ? localHelper : nativeHelper;
    const flow =
      id === local ? "local-helper-bookkeeping" : "provider-result-bookkeeping";
    value.sources[path] = encodeSourceDigest(sha256(Buffer.alloc(0)));
    value.surfaces.push({
      ...structuredClone(row),
      id: flow,
      flow,
      kind: "artifact",
      artifacts: [],
      verification: "none",
      controls: [],
      implementation: [path],
    });
    assert.deepEqual(rules(value), []);
    const prefix = `EM-COVERAGE: unclassified protected source ${path};`;
    assert.ok(
      coverageViolations(value, snapshot(path)).some((issue) =>
        issue.startsWith(prefix),
      ),
    );
  });
}
for (const template of [local, imported, native]) {
  test(`a new custody boundary cannot borrow ${template}'s classification`, () => {
    const value = matrix();
    const id =
      template === native
        ? "unreviewed-provider-custody"
        : "unreviewed-custody";
    value.surfaces.push({
      ...structuredClone(surface(value, template)),
      id,
      flow: id,
    });
    assert.ok(rules(value).includes("EM-CUSTODY-CONTRACT"));
  });
}
test("native provider and local vault controls cannot substitute for each other", () => {
  const value = matrix();
  surface(value, native).controls = [...LOCAL_VAULT_CONTROLS];
  assert.ok(rules(value).includes("EM-NATIVE-PROVIDER-CUSTODY"));
  surface(value, local).controls = [...NATIVE_PROVIDER_CONTROLS];
  assert.ok(rules(value).includes("EM-LOCAL-VAULT-CUSTODY"));
});
test("local controls cannot substitute for the existing import controls", () => {
  const value = matrix();
  surface(value, imported).controls = [...LOCAL_VAULT_CONTROLS];
  assert.ok(rules(value).includes("EM-IMPORT-CUSTODY"));
});

function checkHelper(t, path, bytes) {
  const f = gateFixture(t);
  const rule = /EM-COVERAGE: unclassified protected source/u;
  f.write(path, bytes);
  assertBlocked(f.run(), rule);
  f.git(["add", path]);
  assertBlocked(f.run(["--staged"]), rule);
  const value = matrix();
  value.sources[path] = encodeSourceDigest(sha256(Buffer.from(f.read(path))));
  assert.throws(() => validatePolicy(value), /unbound or invalid source/u);
  return { f, value, rule };
}

test("new named helpers need classification even if somebody saves their hash", (t) => {
  const { f, value } = checkHelper(
    t,
    localHelper,
    "export const futureUnlock = () => {};\n",
  );
  f.write(POLICY, `${JSON.stringify(value, null, 2)}\n`);
  assertBlocked(f.run(), /EM-SCHEMA/u);
});
test("the new contract helper participates in checker snapshot equality", (t) =>
  assertCheckerDrift(t, "scripts/lib/exposure-local-vault.mjs"));
const localSources = [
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
  for (const path of localSources) assert.equal(sourceArea(path), local, path);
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
  assertSourceDrift(t, [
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
  ]);
});
