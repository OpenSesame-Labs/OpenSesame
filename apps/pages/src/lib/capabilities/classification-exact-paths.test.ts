import { statSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { classify } from "./classification.js";

// Exact paths whose owner is not the folder they sit in.
const backup = { classification: "core", capability: "backup.git-remote" };
const external = {
  classification: "optional",
  capability: "connectors.external",
};
const shared = { classification: "shared", capability: null };
const shell = { classification: "core", capability: "shell.navigation" };

it.each([
  "src/sections/vault/ExportKey.tsx",
  "src/sections/vault/ExportKey.test.tsx",
])("owns the encrypted backup component %s with its Export key", (path) => {
  expect(classify(path)).toMatchObject({
    classification: "core",
    capability: "backup.local-encrypted",
  });
});

it("classifies only the named cross-feature cipher compatibility test", () => {
  expect(classify("src/lib/noble-v1-compat.test.ts")).toMatchObject({
    pattern: "src/lib/noble-v1-compat.test.ts",
    ...shared,
  });
  expect(classify("src/lib/noble-v1-compat.ts")).toBeNull();
  expect(classify("src/lib/noble-v1-compat-extra.test.ts")).toBeNull();
});

it("classifies the reload regression with its exact shell owner", () => {
  expect(classify("src/lib/stale-asset-reload.test.ts")).toMatchObject({
    pattern: "src/lib/stale-asset-reload.test.ts",
    classification: "core",
    capability: "shell.navigation",
  });
  expect(classify("src/lib/stale-asset-reload.testament.ts")).toBeNull();
  expect(classify("src/lib/stale-asset-reloads.test.ts")).toBeNull();
});

it("shares only the pure connector path helper with Settings", () => {
  expect(
    classify("packages/app-core/src/sections/connections/path.ts"),
  ).toMatchObject({ classification: "shared", capability: null });
  expect(classify("src/sections/connections/path.ts")).toMatchObject(external);
  expect(
    classify("packages/app-core/src/sections/connections/path-helper.ts"),
  ).toBeNull();
});

it("keeps the operator-supplied OIDC implementation and its tests with external connectors", () => {
  for (const suffix of [".ts", ".test.ts"])
    expect(classify(`src/lib/custom-oidc${suffix}`)).toMatchObject({
      pattern: "src/lib/custom-oidc",
      classification: "optional",
      capability: "connectors.external",
    });
  expect(classify("src/lib/custom-oidcs.ts")).toBeNull();
  expect(classify("src/lib/custom-oidcish.test.ts")).toBeNull();
  expect(
    classify("src/sections/connections/custom-oidc/CustomOidcConnector.tsx"),
  ).toMatchObject(external);
});

function coreFamily(
  stem: string,
  capability: string | null,
  suffixes: readonly string[] = [".ts", ".test.ts"],
) {
  const pattern = `src/lib/${stem}`;
  for (const suffix of suffixes)
    expect(classify(pattern + suffix), pattern + suffix).toMatchObject({
      pattern,
      classification: "core",
      capability,
    });
  expect(classify(`${pattern}s.ts`)).toBeNull();
}

it.each([
  ["file-system", null],
  ["wake-lock", null],
  ["direct-sockets", null],
  ["honey-tokens", null],
  ["save-request", null],
  ["pwa-refresh", "install.pwa"],
  ["launch-intake", "install.pwa"],
  ["share-target", "install.pwa", [".ts", "-intake.ts", "-intake.test.ts"]],
] as const)(
  "retains the actual core owner for %s and its inventory",
  coreFamily,
);

it("owns the common native identity admission family under the core sign-in road", () => {
  for (const path of [
    "src/lib/native-identity-admission.ts",
    "src/lib/native-identity-admission.test.ts",
  ])
    expect(classify(path), path).toMatchObject({
      pattern: "src/lib/native-identity-admission",
      classification: "core",
      capability: "identity.brokered-signin",
    });
  for (const path of [
    "src/lib/native-identity-admissions.ts",
    "src/lib/native-identity-admit.ts",
    "src/lib/native-identity-admissionary.ts",
  ])
    expect(classify(path), path).toMatchObject({
      pattern: "src/lib/native-",
      classification: "optional",
      capability: "connectors.external",
    });
});

it("owns the actual shared UI lock fixture without assigning it to an optional feature", () => {
  const pagesRoot = fileURLToPath(new URL("../../../", import.meta.url));
  const fixture = fileURLToPath(
    new URL("../../test-support/lock-manager.ts", import.meta.url),
  );
  expect(statSync(fixture).isFile()).toBe(true);
  const source = relative(pagesRoot, fixture).replaceAll("\\", "/");
  expect(classify(source)).toMatchObject({
    pattern: source,
    ...shared,
  });
});

it.each([
  "src/test-support/lock-manager.tsx",
  "src/test-support/lock-managers.ts",
  "src/test-support/lock-manager-live.ts",
  "src/test-support/other-lock-manager.ts",
  "src/test-support/unowned-fixture.ts",
])("leaves the unrelated test-support module %s unclassified", (source) => {
  expect(classify(source)).toBeNull();
});

it("keeps pairwise local subjects with their local issuer consumer", () => {
  const issuer = classify("src/lib/local-issuer-channel.ts");
  expect(issuer?.capability).toBe("identity.local-iam");
  for (const suffix of [".ts", ".test.ts"])
    expect(classify(`src/lib/local-pairwise-subject${suffix}`)).toMatchObject({
      classification: issuer?.classification,
      capability: issuer?.capability,
    });
  expect(classify("src/lib/local-pairwise-subjects.ts")).toBeNull();
});

it("names only the authored lock manager test stand-in as shared infrastructure", () => {
  expect(classify("src/test-support/lock-manager.ts")).toMatchObject(shared);
  expect(classify("src/test-support/lock-manager-production.ts")).toBeNull();
  expect(classify("src/test-support/unrelated.ts")).toBeNull();
});

it.each([
  "local-actor",
  "local-share-audit",
  "local-share-match",
  "local-vault-session-code",
  "local-vault-session-shape",
])("retains shared record-helper ownership for %s", (stem) => {
  expect(classify(`src/lib/${stem}.ts`)).toMatchObject({
    pattern: `src/lib/${stem}`,
    ...shared,
  });
  expect(classify(`src/lib/${stem}s.ts`)).toBeNull();
});
it("keeps the Local P2P implementation and its tests with the live protocol they import", () => {
  for (const suffix of [".ts", ".test.ts"])
    expect(classify(`src/lib/local-p2p${suffix}`)).toMatchObject({
      pattern: "src/lib/local-p2p",
      classification: "optional",
      capability: "sharing.live",
    });
  expect(classify("src/lib/local-p2ps.ts")).toBeNull();
});

it.each([
  "vault-backup-write-owner",
  "vault-backup-readonly",
  "vault-backup-forge",
  "git-backup-credentials",
  "gitlab-backup-protocol",
  "gitlab-backup-target",
])(
  "keeps %s and its owning tests in the actual always-on backup capability",
  (stem) => coreFamily(stem, backup.capability),
);

it("covers concrete forge owner/recovery helpers without admitting an arbitrary forge family", () => {
  for (const path of [
    "src/lib/vault-backup-forge-owner.ts",
    "src/lib/vault-backup-forge-recovery.test.ts",
  ])
    expect(classify(path), path).toMatchObject(backup);
  for (const path of [
    "src/lib/vault-backup-unowned.ts",
    "src/lib/gitlab-remote-runtime.ts",
    "src/lib/git-backup-provider.ts",
  ])
    expect(classify(path), path).toBeNull();
});

it.each([
  "native-base64.ts",
  "native-response-json.ts",
  "secret-backends/types.ts",
])("shares only the pure common implementation %s", (path) => {
  expect(classify(`src/lib/${path}`)).toMatchObject({
    pattern: `src/lib/${path}`,
    ...shared,
  });
});

it("retains optional credential, transport, target verification and provider authority", () => {
  for (const path of [
    "native-api-auth.ts",
    "native-api-http.ts",
    "native-gitlab-backup-target.ts",
    "native-gitlab-backup.ts",
    "native-base64-runtime.ts",
    "native-response-json-owner.ts",
    "secret-backends/factory.ts",
    "secret-backends/types-runtime.ts",
  ])
    expect(classify(`src/lib/${path}`), path).toMatchObject(external);
});

describe("new route-shell and shared integration metadata ownership", () => {
  it("keeps precise core/shared owners and preserves optional runtime exclusion", () => {
    expect(classify("src/app-vault-shell.tsx")).toMatchObject(shell);
    expect(classify("src/lib/integration-ai-labs.ts")).toMatchObject(shared);
    expect(classify("src/components/Notices.tsx")).toMatchObject(shell);
    expect(classify("src/lib/ai-connections/runtime.ts")).toMatchObject(
      external,
    );
    for (const path of [
      "src/app-vault-shelling.tsx",
      "src/app-vault-shell-runtime.tsx",
      "src/lib/integration-ai-labs-runtime.ts",
    ])
      expect(classify(path), path).toBeNull();
  });
});

describe("signed GitHub saved-backup ownership", () => {
  it("keeps the concrete backup owner family in always-on Git remote backup", () => {
    for (const path of [
      "src/lib/vault-backup-github.ts",
      "src/lib/vault-backup-github-owner.ts",
      "src/lib/vault-backup-github.test.ts",
      "src/lib/vault-backup-github-fifo.test.ts",
      "src/lib/github-app-backup-direct.ts",
      "src/lib/github-app-backup-discovery.test-support.ts",
      "src/lib/vault-backup-sync-confirmation.ts",
      "src/lib/vault-backup-observer.ts",
    ])
      expect(classify(path), path).toMatchObject(backup);
    for (const path of [
      "src/lib/vault-backup-githubber.ts",
      "src/lib/vault-backup-githubish-owner.ts",
    ])
      expect(classify(path), path).toBeNull();
  });
});
