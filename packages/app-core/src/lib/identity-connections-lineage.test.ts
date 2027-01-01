import { beforeEach, expect, it } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { readDeviceRows } from "./device-connector-records.js";
import { identityConnectionDraft } from "./identity-connections-presets.js";
import {
  assertIdentityConnectionUnchanged,
  getIdentityConnectionRuntime,
  identityConnectionRevision,
  readIdentityConnection,
  resolveIdentityConnectionSecrets,
  writeIdentityConnection,
} from "./identity-connections-store.js";
import { kvForgetAll } from "./kv.js";

beforeEach(() => {
  configureHost(createTestHost());
  kvForgetAll();
});
function saml() {
  return {
    ...identityConnectionDraft("byo-identity"),
    protocol: "saml" as const,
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
