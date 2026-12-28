import { statSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { classify } from "./classification.js";

// Exact paths whose owner is not the folder they sit in.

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
    classification: "shared",
    capability: null,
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
  expect(classify("src/sections/connections/path.ts")).toMatchObject({
    classification: "optional",
    capability: "connectors.external",
  });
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
  ).toMatchObject({
    classification: "optional",
    capability: "connectors.external",
  });
});

it.each([
  ["file-system", null, [".ts", ".test.ts"]],
  ["wake-lock", null, [".ts", ".test.ts"]],
  ["direct-sockets", null, [".ts", ".test.ts"]],
  ["honey-tokens", null, [".ts", ".test.ts"]],
  ["save-request", null, [".ts", ".test.ts"]],
  ["pwa-refresh", "install.pwa", [".ts", ".test.ts"]],
  ["launch-intake", "install.pwa", [".ts", ".test.ts"]],
  ["share-target", "install.pwa", [".ts", "-intake.ts", "-intake.test.ts"]],
] as const)(
  "retains the actual core owner for %s and its inventory",
  (stem, capability, suffixes) => {
    for (const suffix of suffixes)
      expect(classify(`src/lib/${stem}${suffix}`)).toMatchObject({
        pattern: `src/lib/${stem}`,
        classification: "core",
        capability,
      });
    expect(classify(`src/lib/${stem}s.ts`)).toBeNull();
  },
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
    classification: "shared",
    capability: null,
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
  expect(classify("src/test-support/lock-manager.ts")).toMatchObject({
    classification: "shared",
    capability: null,
  });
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
    classification: "shared",
    capability: null,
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
