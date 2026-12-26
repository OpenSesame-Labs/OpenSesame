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
