import { beforeEach, expect, it } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { readDeviceRows } from "./device-connector-records.js";
import { identityConnectionDraft } from "./identity-connections-presets.js";
import {
  IdentityConnectionDraftSchema,
  publicIdentityDraft,
} from "./identity-connections-schema.js";
import {
  assertIdentityConnectionUnchanged,
  getIdentityConnectionRuntime,
  identityConnectionRevision,
  readIdentityConnection,
  resolveIdentityConnectionSecrets,
  writeIdentityConnection,
} from "./identity-connections-store.js";
import {
  SAML_PERSISTENT_NAME_ID,
  nativeSamlConfigurationProblems,
  samlEntityIdentifier,
  samlMetadataEndpoint,
} from "./identity-saml-config.js";
import { kvForgetAll } from "./kv.js";

beforeEach(() => {
  configureHost(createTestHost());
  kvForgetAll();
});
const samlDefaults = () => ({
  ...identityConnectionDraft("byo-identity"),
  protocol: "saml" as const,
});
function draft() {
  return {
    ...samlDefaults(),
    clientId: "urn:example:sp",
    samlEntityId: "http://idp.example.test/adfs/services/trust",
    samlMetadataUrl:
      "https://idp.example.test/federationmetadata?tenant=example",
  };
}
it("existing saved configurations get the same SAML defaults as BYO/provider presets", () => {
  const legacy = { ...draft() };
  for (const field of [
    "samlNameIdFormat",
    "samlAuthnContext",
    "samlForceAuthentication",
    "samlSigningPrivateKeyPkcs8",
    "samlSigningCertificate",
  ])
    Reflect.deleteProperty(legacy, field);
  const loaded = IdentityConnectionDraftSchema.parse(legacy);
  expect(loaded.samlNameIdFormat).toBe(SAML_PERSISTENT_NAME_ID);
  expect(loaded.samlAuthnContext).toBe("");
  expect(loaded.samlForceAuthentication).toBe("false");
  expect(loaded.samlSigningPrivateKeyPkcs8).toBe("");
  expect(loaded.samlSigningCertificate).toBe("");
});
it("accepts legitimate HTTP/URN SAML entity identifiers while requiring secure metadata transport", () => {
  expect(nativeSamlConfigurationProblems(draft())).toEqual([]);
  expect(samlEntityIdentifier("urn:example:sp")).toBe(true);
  expect(samlEntityIdentifier("http://idp.example.test/entity")).toBe(true);
  expect(samlMetadataEndpoint("http://idp.example.test/metadata")).toBe(false);
});
it("allows exact custom NameID/context URIs and a complete optional operator signing pair", () => {
  expect(
    nativeSamlConfigurationProblems({
      ...draft(),
      samlNameIdFormat: "urn:example:name",
      samlAuthnContext: "urn:example:strong",
      samlForceAuthentication: "true",
      samlSigningPrivateKeyPkcs8:
        "synthetic configuration placeholder; actual crypto is verified by request test",
      samlSigningCertificate: "synthetic certificate placeholder",
    }),
  ).toEqual([]);
});
it("public form projections keep the SP certificate visible and the private signing key write-only", () => {
  const loaded = publicIdentityDraft({
    ...draft(),
    samlSigningCertificate: "public fixture certificate",
    samlSigningPrivateKeyPkcs8: "private fixture placeholder",
  });
  expect(loaded.samlSigningPrivateKeyPkcs8).toBe("");
  expect(loaded.samlSigningCertificate).toBe("public fixture certificate");
});
it.each([
  ["missing SP entity", { clientId: "" }],
  ["missing IdP entity", { samlEntityId: "" }],
  ["relative entity", { samlEntityId: "relative-entity" }],
  ["executable entity", { samlEntityId: "javascript:alert(1)" }],
  [
    "metadata credentials",
    { samlMetadataUrl: "https://user:pass@idp.example.test/metadata" },
  ],
  [
    "metadata fragment",
    { samlMetadataUrl: "https://idp.example.test/metadata#fragment" },
  ],
  ["metadata missing", { samlMetadataUrl: "" }],
  [
    "metadata control",
    { samlMetadataUrl: "https://idp.example.test/\nmetadata" },
  ],
  ["ambiguous metadata sources", { samlMetadataXml: "<metadata/>" }],
  ["invalid NameID", { samlNameIdFormat: "" }],
  ["invalid exact authn context", { samlAuthnContext: "not a URI" }],
  ["incomplete signing key", { samlSigningPrivateKeyPkcs8: "placeholder" }],
  ["incomplete signing cert", { samlSigningCertificate: "placeholder" }],
] as const)("requires actionable configuration for %s", (_name, changed) => {
  expect(
    nativeSamlConfigurationProblems({ ...draft(), ...changed }).length,
  ).toBeGreaterThan(0);
});
it("accepts inline metadata without any app service and explicit local development metadata endpoints", () => {
  expect(
    nativeSamlConfigurationProblems({
      ...draft(),
      samlMetadataUrl: "",
      samlMetadataXml: "<metadata/>",
    }),
  ).toEqual([]);
  expect(samlMetadataEndpoint("http://127.0.0.1:12345/metadata")).toBe(true);
});

function saml() {
  return {
    ...samlDefaults(),
    clientId: "urn:fixture:sp",
    samlEntityId: "urn:fixture:idp",
    samlMetadataXml: "<public-metadata-fixture/>",
    samlSigningCertificate: "public-certificate-fixture",
    samlSigningPrivateKeyPkcs8: "write-only-private-config-fixture",
  };
}
it("assigns a fresh public revision even when an operator resaves identical configuration", async () => {
  const draft = saml();
  const { connectionId: id } = await writeIdentityConnection(draft);
  const original = identityConnectionRevision(id);
  expect(original).toMatch(/^[a-f0-9]{48}$/);
  await writeIdentityConnection(draft, id);
  expect(identityConnectionRevision(id)).not.toBe(original);
  expect(readDeviceRows()[0].fields.identity_configuration).not.toContain(
    draft.samlSigningPrivateKeyPkcs8,
  );
  expect(readIdentityConnection(id)?.samlSigningPrivateKeyPkcs8).toBe("");
});
async function resolveSaved(
  draft: ReturnType<typeof saml>,
  changes: Partial<ReturnType<typeof saml>> = {},
) {
  const { connectionId: id } = await writeIdentityConnection(draft);
  const saved = readIdentityConnection(id);
  if (!saved) throw new Error("Expected saved public configuration");
  return resolveIdentityConnectionSecrets({ ...saved, ...changes }, id);
}
it("an unchanged credential target retains write-only metadata and signing key", async () => {
  const draft = saml();
  const merged = await resolveSaved(draft);
  expect(merged.samlMetadataXml).toBe(draft.samlMetadataXml);
  expect(merged.samlSigningPrivateKeyPkcs8).toBe(
    draft.samlSigningPrivateKeyPkcs8,
  );
});
it("switching inline metadata to a URL cannot silently retain old private metadata", async () => {
  const merged = await resolveSaved(saml(), {
    samlMetadataUrl: "https://idp.example/metadata",
  });
  expect(merged.samlMetadataXml).toBe("");
  expect(merged.samlSigningPrivateKeyPkcs8).toBe("");
});
it("replacing a public SP signing certificate cannot silently spend the old private key", async () => {
  const merged = await resolveSaved(saml(), {
    samlSigningCertificate: "different-certificate",
  });
  expect(merged.samlSigningPrivateKeyPkcs8).toBe("");
});
it.each(["samlMetadataXml", "samlSigningPrivateKeyPkcs8"] as const)(
  "an awaited response cannot authenticate after the write-only %s changes",
  async (field) => {
    const draft = saml();
    const { connectionId: id } = await writeIdentityConnection(draft);
    const original = getIdentityConnectionRuntime(id);
    if (!original) throw new Error("Expected saved runtime configuration");
    const check = () => assertIdentityConnectionUnchanged(id, original);
    await expect(check()).resolves.toBeUndefined();
    await writeIdentityConnection(
      { ...draft, [field]: "changed-write-only-value" },
      id,
    );
    await expect(check()).rejects.toThrow("changed during sign-in");
  },
);
it("missing saved identity has no configuration revision", () => {
  expect(identityConnectionRevision("missing")).toBeNull();
});
