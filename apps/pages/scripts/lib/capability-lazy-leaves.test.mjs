import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { LIB_RULES } from "../../src/lib/capabilities/classification-lib.js";
import { PACKAGE_RULES } from "../../src/lib/capabilities/classification-packages.js";
import { classifyModule } from "./capability-graph.mjs";
import {
  lazyLeafChunk,
  secretBackendSdkChunk,
} from "./capability-lazy-leaves.mjs";

const lib = "/workspace/packages/app-core/src/lib";
const modules = "/workspace/apps/pages/src/modules";
const optional = (capability) => ({ classification: "optional", capability });
const shared = { classification: "shared", capability: null };
const shell = { classification: "core", capability: "shell.navigation" };
const nativeOwner = optional("connectors.external");
const live = optional("sharing.live");
const localIam = optional("identity.local-iam");

function expectLeaf(file, entry, chunk, ...excluded) {
  for (const path of [file, file.replaceAll("/", "\\")])
    assert.equal(lazyLeafChunk(path, entry), chunk, path);
  for (const owner of excluded)
    assert.equal(lazyLeafChunk(file, owner), undefined, file);
}

function ownerOf(file, rules, repoRoot, capability) {
  const entry = classifyModule(file, rules, { repoRoot });
  assert.equal(entry.classification, "optional", file);
  assert.equal(entry.capability, capability, file);
  return entry;
}

test("keeps the NATS signer with its carrier instead of connector metadata", () => {
  const file = "/repo/node_modules/tweetnacl/nacl-fast.js";
  const entry = ownerOf(file, PACKAGE_RULES, "/repo", "sharing.live");
  expectLeaf(file, entry, "live-nats", shared, nativeOwner);
  assert.equal(
    lazyLeafChunk("/repo/node_modules/tweetnacl-extra/index.js", entry),
    undefined,
  );
});

test("pins the optional Tailnet pairing leaf without changing ownership of other modules", () => {
  const entry = optional("networking.tailnet");
  const folder = `${lib}/tailnet-sync`;
  const pairing = `${folder}/plugin-pairing.ts`;
  expectLeaf(pairing, entry, "tailnet-plugin-pairing", shared, nativeOwner);
  assert.equal(lazyLeafChunk(`${folder}/plugin-daemon.ts`, entry), undefined);
});

test("pins the relay client to its capability's chunk and nothing else under vault-relay", () => {
  const entry = optional("sharing.relay");
  const client = `${lib}/vault-relay/client.ts`;
  expectLeaf(client, entry, "cap-sharing.relay", shared);
  assert.equal(lazyLeafChunk(`${lib}/vault-relay/other.ts`, entry), undefined);
});

test("pins the claim different-link control on identity.ceremonies", () => {
  const file = `${modules}/identity.ceremonies/ClaimDifferentLink.tsx`;
  expectLeaf(
    file,
    optional("identity.ceremonies"),
    "cap-identity.claim-different-link",
  );
});

test("pins CLI app-integration crypto leaves on identity.local-iam", () => {
  const file = `${lib}/cli-app-integration/device-crypto.ts`;
  for (const entry of [localIam, shell])
    expectLeaf(file, entry, "cli-app-integration-crypto");
});

test("keeps local IAM rail and authorize screens outside the runtime initializer", () => {
  const folder = `${modules}/identity.local-iam`;
  for (const [file, chunk] of [
    ["IdentityRailTree", "rail"],
    ["lazy-routes", "authorize-route"],
    ["AuthorizeConsentScreen", "authorize-consent"],
  ])
    expectLeaf(
      `${folder}/${file}.tsx`,
      localIam,
      `identity-local-iam-${chunk}`,
    );
});

test("keeps the activation-awaited security checks panel outside its runtime chunk", () => {
  const chunk = "vault-security-checks-panel";
  expectLeaf(`${lib}/vault/security-checks.ts`, shared, chunk);
  for (const file of ["SecurityChecksPanel", "SecurityChecksPanelBody"])
    expectLeaf(
      `${modules}/vault.security-checks/${file}.tsx`,
      optional("vault.security-checks"),
      chunk,
    );
});

test("keeps password-reset mailbox leaves within their matching optional capability", () => {
  const entry = optional("ai.password-reset");
  for (const name of [
    "handled",
    "jmap",
    "legacy-emails",
    "mail-type.generated",
    "mail-type",
    "mailbox-connection",
    "mailbox-store",
  ]) {
    const path = `${lib}/password-reset/${name}.ts`;
    expectLeaf(path, entry, "cap-ai.password-reset", shared, nativeOwner);
  }
});

test("keeps connector leaves and authority UI in separate lazy capability chunks", () => {
  const connector = (path, chunk) =>
    expectLeaf(path, nativeOwner, chunk, shell, live);
  const authority = (path, chunk) =>
    expectLeaf(path, optional("access.authority"), chunk, shell, live);
  const source = "/packages/app-core/src/lib";
  connector(`${source}/ai-connections/types.ts`, "ai-connection-types");
  connector(`${source}/secret-backends/bitwarden.worker.ts`, "secret-backends");
  connector(
    "/node_modules/@1password/save-button/dist/index.js",
    "vendor-1password-save",
  );
  authority(
    "/src/sections/access/HostedRequestsPanel.tsx",
    "access-hosted-requests",
  );
  authority(
    "/src/modules/access.authority/AccessRailTree.tsx",
    "access-authority-rail",
  );
});

const backendPath = `${lib}/secret-backends/`;
const nativeSdkChunk = "secret-backend-onepassword-sdk";
test.each([
  "onepassword-sdk.ts",
  "onepassword-sdk-loader.ts",
  "onepassword-sdk-codec.ts",
  "onepassword-sdk-write.ts",
  "onepassword-sdk.worker.ts",
  "onepassword-worker-http.ts",
  "onepassword-worker-protocol.js",
])("isolates native SDK source %s before the common backend leaf", (name) => {
  const file = `${backendPath}${name}`;
  for (const id of [
    file,
    file.replaceAll("/", "\\"),
    `${file}?worker_file&type=module`,
    `${file}#source`,
  ]) {
    assert.equal(secretBackendSdkChunk(id, nativeOwner), nativeSdkChunk);
    assert.equal(lazyLeafChunk(id, nativeOwner), nativeSdkChunk);
  }
});
function expectOtherLeaf(file, entry) {
  assert.equal(secretBackendSdkChunk(file, entry), undefined);
  assert.notEqual(lazyLeafChunk(file, entry), nativeSdkChunk);
}

test("native SDK isolation requires its optional connector owner", () => {
  const file = `${backendPath}onepassword-sdk.ts`;
  for (const entry of [
    { classification: "core", capability: "connectors.external" },
    { classification: "shared", capability: "connectors.external" },
    live,
    shared,
  ])
    expectOtherLeaf(file, entry);
});
test("Connect, common configuration and other SDKs keep the ordinary backend leaf", () => {
  for (const name of [
    "onepassword.ts",
    "factory.ts",
    "schema.ts",
    "types.ts",
    "presets.ts",
    "http.ts",
    "onepassword-artifacts.json",
    "bitwarden-sdk.ts",
    "bitwarden.worker.ts",
    "onepassword-sdking.ts",
  ]) {
    const file = `${backendPath}${name}`;
    assert.equal(secretBackendSdkChunk(file, nativeOwner), undefined);
    assert.equal(lazyLeafChunk(file, nativeOwner), "secret-backends");
  }
  const save = "/workspace/node_modules/@1password/save-button/dist/index.js";
  assert.equal(secretBackendSdkChunk(save, nativeOwner), undefined);
  assert.equal(lazyLeafChunk(save, nativeOwner), "vendor-1password-save");
});
const browser = "/workspace/packages/app-core/src/browser";
const credentials = `${browser}/secret-backend-credentials.ts`;
const credentialOwner = () =>
  ownerOf(credentials, LIB_RULES, "/workspace", "connectors.external");

test("the browser credential adapter stays with its actual backend owner", () => {
  expectLeaf(credentials, credentialOwner(), "secret-backends", shared, live);
  const neighbor = `${browser}/kdbx-native-dom.ts`;
  const owner = classifyModule(neighbor, LIB_RULES, { repoRoot: "/workspace" });
  assert.equal(lazyLeafChunk(neighbor, owner), undefined);
});

test("virtual IDs, unrelated packages and query lookalikes cannot claim the native leaf", () => {
  for (const id of [
    `\0${backendPath}onepassword-sdk.ts`,
    `virtual:${backendPath}onepassword-sdk.ts`,
    "/workspace/packages/other/src/lib/secret-backends/onepassword-sdk.ts",
    `${backendPath}onepassword-sdk.test.ts`,
    `${backendPath}onepassword-sdk-loader.tsx`,
    `${backendPath}onepassword-sdk.ts/nested.js`,
    `${backendPath}onepassword.ts?${backendPath}onepassword-sdk.ts`,
  ])
    expectOtherLeaf(id, nativeOwner);
});
const core = { classification: "core", capability: null };
// Actual owner, not a test-only reclassification of the pure organization model.
test("keeps the directory sign-in model off the bootstrap without promoting its owner", () => {
  const file = "/workspace/packages/app-core/src/lib/org-signin.ts";
  const entry = ownerOf(
    file,
    LIB_RULES,
    "/workspace",
    "enterprise.directory-provisioning",
  );
  expectLeaf(file, entry, "directory-signin-model", shared, core, nativeOwner);
  for (const name of [
    "org-signin.test.ts",
    "org-signin-other.ts",
    "identity-enterprise.ts",
  ])
    assert.equal(
      lazyLeafChunk(file.replace("org-signin.ts", name), entry),
      undefined,
    );
});
test("keeps the real NKeys signer with NATS without claiming virtual wrappers or connector credentials", () => {
  const root = "/workspace";
  const source = `${root}/node_modules/tweetnacl/nacl-fast.js`;
  const entry = ownerOf(source, PACKAGE_RULES, root, "sharing.live");
  expectLeaf(source, entry, "live-nats", shared, core, nativeOwner);
  const wrapper = `\0${source}?commonjs-module`;
  const wrapperEntry = classifyModule(wrapper, PACKAGE_RULES, {
    repoRoot: root,
  });
  assert.equal(wrapperEntry.rationale, "virtual");
  assert.equal(lazyLeafChunk(wrapper, wrapperEntry), undefined);
  // The credential adapter keeps its own backend leaf; the NKeys mapping
  // above must not absorb it.
  assert.equal(
    lazyLeafChunk(credentials, credentialOwner()),
    "secret-backends",
  );
  assert.equal(
    lazyLeafChunk(source.replace("/tweetnacl/", "/tweetnacl-extra/"), entry),
    undefined,
  );
});

const repoRoot = resolve(
  fileURLToPath(new URL("../../../..", import.meta.url)),
);
function walletPaths(name, file) {
  return [
    `${repoRoot}/packages/${name}/src/${file}`,
    `${repoRoot}/node_modules/@opensesame/${name}/src/${file}`,
  ];
}

test("owns the real wallet pass protocol package under connectors", () => {
  const names = readdirSync(`${repoRoot}/packages/wallet/src`).filter(
    (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
  );
  for (const required of [
    "config.ts",
    "google-client.ts",
    "google-class.ts",
    "google-token-reply.ts",
    "payload.ts",
    "provider.ts",
  ])
    assert(
      names.includes(required),
      `Missing real protocol source: ${required}`,
    );
  for (const name of names)
    for (const path of walletPaths("wallet", name))
      for (const id of [path, path.replaceAll("/", "\\")])
        ownerOf(id, PACKAGE_RULES, repoRoot, "connectors.external");
});

test("keeps ledger and consent ownership and refuses wallet name siblings", () => {
  for (const name of ["wallet-budget", "wallet-consent"])
    for (const id of walletPaths(name, "index.ts"))
      ownerOf(id, PACKAGE_RULES, repoRoot, "wallet.spending");
  for (const name of ["wallet-extra", "wallets", "walleting"])
    for (const id of walletPaths(name, "config.ts")) {
      const owner = classifyModule(id, PACKAGE_RULES, { repoRoot });
      assert.equal(owner.capability, null, id);
      assert.notEqual(owner.classification, "optional", id);
    }
});
