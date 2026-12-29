import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { canonicalize, overlapCast } from "@opensesame/os-domain";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { webLocksDouble } from "./__tests__/web-locks-double.js";
import { isSealedAtRest } from "./at-rest/cipher.js";
import { forgetAtRestKeyForTest } from "./at-rest/key.js";
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "./device-connector-records.js";
import { fixtureRoot } from "./kv.entry-lifecycle.test-support.js";
import { kvFlush, kvForgetAll, kvHydrate } from "./kv.js";
import {
  configureNativeCatalogConfiguration,
  nativeCatalogConfiguration,
  readNativeCatalogConfiguration,
  verifyNativeCatalogConfiguration as verify,
} from "./native-catalog-configuration.js";
import type { NativeDriverInput } from "./native-connector-drivers.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
  updateNativeConnector,
} from "./native-connector-store.js";

function walletKey(): string {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}
const secret = walletKey();
const credential = (service_account_key: string) => ({ service_account_key });
const input: NativeDriverInput = {
  providerId: "google-wallet",
  method: "native-local",
  displayName: "Synthetic Wallet",
  icon: "",
  parameters: {
    issuer_id: "1234567890",
    class_id: "synthetic-class",
    service_account_email: "synthetic@example.invalid",
  },
  credentials: credential(secret),
  requestedScopes: {},
  targetIds: {},
};

let disk: ReturnType<typeof fixtureRoot>;
const transport = { fetch: vi.fn<typeof fetch>(), assertCurrent: () => {} };
function resetStorage() {
  kvForgetAll();
  forgetAtRestKeyForTest();
}

beforeEach(() => {
  resetStorage();
  disk = fixtureRoot();
  configureHost(
    createTestHost({
      originFiles: async () => overlapCast(disk),
      locks: overlapCast(webLocksDouble()),
    }),
  );
  transport.fetch.mockClear();
});

afterEach(() => {
  resetStorage();
  configureHost(createTestHost());
  expect(transport.fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

const configure = (changes: Partial<NativeDriverInput> = {}) =>
  configureNativeCatalogConfiguration({ ...input, ...changes }, transport);
const connected = { status: "connected" };
const localStatus = {
  id: "status",
  label: "Configuration verified locally; provider access was not checked",
};
async function verifiedAfterReload(changes: Partial<NativeDriverInput> = {}) {
  const saved = await configure(changes);
  const { connectionId } = saved;
  expect(saved).toMatchObject(connected);
  const parameters = changes.parameters ?? input.parameters;
  expect(saved.configuration.parameters).toEqual(parameters);
  expect(saved.identity).toMatchObject({
    kind: "configuration",
    assurance: "credential-valid",
  });
  const state = loadNativeConnectorRecord(connectionId)?.privateState;
  expect(state?.verification?.kind).toBe("configuration");
  for (const value of [readDeviceRows(), saved])
    expect(JSON.stringify(value)).not.toContain(secret);
  const sealed = [...disk.files.values()].filter(Boolean);
  expect(sealed.join()).not.toContain(secret);
  expect(sealed.length).toBeGreaterThan(0);
  expect(sealed.every(isSealedAtRest)).toBe(true);
  await kvFlush();
  resetStorage();
  await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
  expect(readNativeConnector(connectionId)).toEqual(saved);
  expect(await verify(connectionId, transport)).toMatchObject(connected);
  const reviewed = await review(connectionId);
  expect(JSON.stringify(reviewed)).not.toContain(secret);
  return reviewed.items;
}

it("seals catalog secrets and survives the store's encrypted cold reload without provider requests", async () => {
  const items = await verifiedAfterReload();
  expect(items).toContainEqual(localStatus);
  const issuer = { id: "issuer_id", label: "Issuer id: 1234567890" };
  expect(items).toContainEqual(issuer);
});
it("configures CUA runtimes locally without provider requests", async () => {
  for (const providerId of ["vercel-sandbox", "e2b", "browserbase-cdp"]) {
    const items = await verifiedAfterReload({
      providerId,
      displayName: `Synthetic ${providerId}`,
      parameters: {},
      credentials: {},
    });
    expect(items).toMatchObject([localStatus]);
  }
});

function changeWallet(
  saved: Awaited<ReturnType<typeof configure>>,
  edit: Parameters<typeof updateNativeConnector>[3],
) {
  const fields = nativeCatalogConfiguration(input.providerId)?.classification;
  if (!fields) throw new Error("Missing Google Wallet contract");
  return updateNativeConnector(saved.connectionId, saved, fields, edit);
}
function review(id: string) {
  return readNativeCatalogConfiguration(id, {}, transport);
}
it("retains the sealed key on edit and enforces revision and fingerprint guards", async () => {
  const { connectionId, revision } = await configure();
  const original = { connectionId, revision };
  const renamed = await configure({
    ...original,
    displayName: "Renamed Wallet",
    credentials: credential(""),
  });
  expect(renamed).toMatchObject(connected);
  const state = loadNativeConnectorRecord(connectionId)?.privateState;
  expect(state?.credentials.service_account_key).toBe(secret);
  await expect(configure(original)).rejects.toThrow("changed; reload");
  await changeWallet(renamed, (record) => {
    record.configuration.fingerprint = "f".repeat(64);
    return record;
  });
  await expect(review(connectionId)).rejects.toThrow("binding changed");
});

const publicFields = ["issuer_id", "class_id", "service_account_email"];
const withField = (field: string, value: string) => ({
  parameters: { ...input.parameters, [field]: value },
});
it("validates fields locally and admits only complete configuration-only catalog contracts", async () => {
  expect(nativeCatalogConfiguration("google-wallet")?.classification).toEqual({
    publicParameters: publicFields,
    privateCredentials: ["service_account_key"],
  });
  for (const id of [
    "google",
    "apple-wallet",
    "samsung-wallet",
    "vault",
    "unknown-provider",
  ])
    expect(nativeCatalogConfiguration(id)).toBeNull();
  const hidden = withField("service_account_key", "must-not-be-public");
  for (const [change, message] of [
    [withField("issuer_id", " "), "Enter issuer id"],
    [withField("unexpected", "value"), "unsupported configuration field"],
    [{ ...hidden, credentials: {} }, "must remain sealed"],
  ] as const)
    await expect(configure(change)).rejects.toThrow(message);
  expect(readDeviceRows()).toEqual([]);
});

function fingerprint(
  parameters = input.parameters,
  credentials?: Record<string, string>,
) {
  const fields = { providerId: input.providerId, parameters };
  const text = canonicalize(credentials ? { ...fields, credentials } : fields);
  return bytesToHex(sha256(new TextEncoder().encode(text)));
}
it("does not derive a public fingerprint from secret values", async () => {
  const actual = (await configure()).configuration.fingerprint;
  const credentials = credential(walletKey());
  const second = await configure({ credentials });
  expect(actual).toBe(second.configuration.fingerprint);
  expect(actual).toBe(fingerprint());
  expect(actual).not.toBe(fingerprint(input.parameters, input.credentials));
});

it.each([
  ["issuer_id", "not-numeric"],
  ["class_id", "not a class"],
  ["class_id", "999999.pass"],
  ["service_account_email", "not-an-email"],
])(
  "rejects malformed %s without saving or making a request",
  async (field, value) => {
    await expect(configure(withField(field, value))).rejects.toThrow();
    expect(readDeviceRows()).toEqual([]);
  },
);
it("rejects a key that is not a valid PKCS#8 RSA private key", async () => {
  const credentials = credential("not-a-private-key");
  await expect(configure({ credentials })).rejects.toThrow();
  expect(readDeviceRows()).toEqual([]);
});
const responseError = { code: "response" };
it.each(publicFields)(
  "refuses a credential duplicated into public %s",
  async (field) => {
    const result = configure(withField(field, secret));
    await expect(result).rejects.toMatchObject(responseError);
    expect(readDeviceRows()).toEqual([]);
  },
);
it("refuses to render a legacy public value containing the sealed credential", async () => {
  const saved = await configure();
  const { parameters } = withField("class_id", secret);
  const digest = fingerprint(parameters);
  await changeWallet(saved, (record) => {
    record.configuration.parameters = parameters;
    record.configuration.fingerprint = digest;
    if (record.privateState.verification)
      record.privateState.verification.fingerprint = digest;
    return record;
  });
  await expect(review(saved.connectionId)).rejects.toMatchObject(responseError);
});
it("replays shared Google Wallet public vectors through real configuration", async () => {
  const url = new URL(
    "../../../../spec/conformance/google-wallet-configuration.json",
    import.meta.url,
  );
  const vectors = JSON.parse(readFileSync(url, "utf8"));
  expect(vectors.public_cases.length).toBeGreaterThan(0);
  for (const item of vectors.public_cases) {
    const { issuer_id, class_id, service_account_email } = item;
    const parameters = { issuer_id, class_id, service_account_email };
    const result = configure({ parameters });
    if (item.native_entry_accepted ?? item.accepted)
      await expect(result, item.name).resolves.toMatchObject(connected);
    else await expect(result, item.name).rejects.toThrow();
  }
});
