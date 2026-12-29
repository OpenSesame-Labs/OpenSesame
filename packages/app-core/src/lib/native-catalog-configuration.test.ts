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
  verifyNativeCatalogConfiguration,
} from "./native-catalog-configuration.js";
import type { NativeDriverInput } from "./native-connector-drivers.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
  updateNativeConnector,
} from "./native-connector-store.js";
import type { NativeProviderTransport } from "./native-connector-transport.js";

function walletKey(): string {
  return generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({
      type: "pkcs8",
      format: "pem",
    })
    .toString();
}
const secret = walletKey();
const secondSecret = walletKey();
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
  credentials: { service_account_key: secret },
  requestedScopes: {},
  targetIds: {},
};

let disk: ReturnType<typeof fixtureRoot>;
let transport: NativeProviderTransport;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  kvForgetAll();
  forgetAtRestKeyForTest();
  disk = fixtureRoot();
  configureHost(
    createTestHost({
      originFiles: async () => overlapCast(disk),
      locks: overlapCast(webLocksDouble()),
    }),
  );
  fetcher = vi.fn<typeof fetch>();
  transport = { fetch: fetcher, assertCurrent: () => {} };
});

afterEach(() => {
  kvForgetAll();
  forgetAtRestKeyForTest();
  configureHost(createTestHost());
  vi.restoreAllMocks();
  expect(fetcher).not.toHaveBeenCalled();
});

const configure = (changes: Partial<NativeDriverInput> = {}) =>
  configureNativeCatalogConfiguration({ ...input, ...changes }, transport);
const localStatus = {
  id: "status",
  label: "Configuration verified locally; provider access was not checked",
};
async function verifiedAfterReload(changes: Partial<NativeDriverInput> = {}) {
  const saved = await configure(changes);
  const { connectionId } = saved;
  expect(saved.status).toBe("connected");
  expect(saved.configuration.parameters).toEqual(
    changes.parameters ?? input.parameters,
  );
  expect(saved.identity).toMatchObject({
    kind: "configuration",
    assurance: "credential-valid",
  });
  expect(
    loadNativeConnectorRecord(connectionId)?.privateState.verification?.kind,
  ).toBe("configuration");
  for (const value of [readDeviceRows(), saved])
    expect(JSON.stringify(value)).not.toContain(secret);
  const sealed = [...disk.files.values()].filter(Boolean);
  expect(sealed.join()).not.toContain(secret);
  expect(sealed.length).toBeGreaterThan(0);
  expect(sealed.every(isSealedAtRest)).toBe(true);
  await kvFlush();
  kvForgetAll();
  forgetAtRestKeyForTest();
  await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
  expect(readNativeConnector(connectionId)).toEqual(saved);
  expect(
    await verifyNativeCatalogConfiguration(connectionId, transport),
  ).toMatchObject({ status: "connected" });
  const reviewed = await readNativeCatalogConfiguration(
    connectionId,
    {},
    transport,
  );
  expect(JSON.stringify(reviewed)).not.toContain(secret);
  return reviewed.items;
}

it("seals catalog secrets and survives the store's encrypted cold reload without provider requests", async () => {
  const items = await verifiedAfterReload();
  expect(items).toContainEqual(localStatus);
  expect(items).toContainEqual({
    id: "issuer_id",
    label: "Issuer id: 1234567890",
  });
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
it("retains the sealed key on edit and enforces revision and fingerprint guards", async () => {
  const saved = await configureNativeCatalogConfiguration(input, transport);
  const renamed = await configureNativeCatalogConfiguration(
    {
      ...input,
      connectionId: saved.connectionId,
      revision: saved.revision,
      displayName: "Renamed Wallet",
      credentials: { service_account_key: "" },
    },
    transport,
  );
  expect(renamed.status).toBe("connected");
  expect(
    loadNativeConnectorRecord(saved.connectionId)?.privateState.credentials
      .service_account_key,
  ).toBe(secret);

  await expect(
    configureNativeCatalogConfiguration(
      {
        ...input,
        connectionId: saved.connectionId,
        revision: saved.revision,
      },
      transport,
    ),
  ).rejects.toThrow("changed; reload");

  await updateNativeConnector(
    saved.connectionId,
    renamed,
    nativeCatalogConfiguration("google-wallet")?.classification ?? {
      publicParameters: [],
      privateCredentials: [],
    },
    (record) => {
      record.configuration.fingerprint = "f".repeat(64);
      return record;
    },
  );
  await expect(
    readNativeCatalogConfiguration(saved.connectionId, {}, transport),
  ).rejects.toThrow("binding changed");
});

it("validates fields locally and admits only complete configuration-only catalog contracts", async () => {
  expect(nativeCatalogConfiguration("google-wallet")?.classification).toEqual({
    publicParameters: ["issuer_id", "class_id", "service_account_email"],
    privateCredentials: ["service_account_key"],
  });
  expect(nativeCatalogConfiguration("google")).toBeNull();
  expect(nativeCatalogConfiguration("apple-wallet")).toBeNull();
  expect(nativeCatalogConfiguration("samsung-wallet")).toBeNull();
  expect(nativeCatalogConfiguration("vault")).toBeNull();
  expect(nativeCatalogConfiguration("unknown-provider")).toBeNull();
  await expect(
    configureNativeCatalogConfiguration(
      { ...input, parameters: { ...input.parameters, issuer_id: " " } },
      transport,
    ),
  ).rejects.toThrow("Enter issuer id");
  await expect(
    configureNativeCatalogConfiguration(
      { ...input, parameters: { ...input.parameters, unexpected: "value" } },
      transport,
    ),
  ).rejects.toThrow("unsupported configuration field");
  await expect(
    configureNativeCatalogConfiguration(
      {
        ...input,
        parameters: {
          ...input.parameters,
          service_account_key: "must-not-be-public",
        },
        credentials: {},
      },
      transport,
    ),
  ).rejects.toThrow("must remain sealed");
  expect(readDeviceRows()).toEqual([]);
});

it("does not derive a public fingerprint from secret values", async () => {
  const first = await configureNativeCatalogConfiguration(
    { ...input, credentials: { service_account_key: secret } },
    transport,
  );
  const second = await configureNativeCatalogConfiguration(
    { ...input, credentials: { service_account_key: secondSecret } },
    transport,
  );
  expect(first.configuration.fingerprint).toBe(
    second.configuration.fingerprint,
  );
  expect(first.configuration.fingerprint).toBe(
    bytesToHex(
      sha256(
        new TextEncoder().encode(
          canonicalize({
            providerId: input.providerId,
            parameters: input.parameters,
          }),
        ),
      ),
    ),
  );
  expect(first.configuration.fingerprint).not.toBe(
    bytesToHex(
      sha256(
        new TextEncoder().encode(
          canonicalize({
            providerId: input.providerId,
            parameters: input.parameters,
            credentials: input.credentials,
          }),
        ),
      ),
    ),
  );
});

it.each([
  ["issuer_id", "not-numeric"],
  ["class_id", "not a class"],
  ["class_id", "999999.pass"],
  ["service_account_email", "not-an-email"],
])(
  "rejects malformed %s without saving or making a request",
  async (field, value) => {
    await expect(
      configureNativeCatalogConfiguration(
        { ...input, parameters: { ...input.parameters, [field]: value } },
        transport,
      ),
    ).rejects.toThrow();
    expect(readDeviceRows()).toEqual([]);
  },
);

it("rejects a key that is not a valid PKCS#8 RSA private key", async () => {
  await expect(
    configureNativeCatalogConfiguration(
      { ...input, credentials: { service_account_key: "not-a-private-key" } },
      transport,
    ),
  ).rejects.toThrow();
  expect(readDeviceRows()).toEqual([]);
});

it.each(["issuer_id", "class_id", "service_account_email"])(
  "refuses a credential duplicated into public %s",
  async (field) => {
    await expect(
      configureNativeCatalogConfiguration(
        { ...input, parameters: { ...input.parameters, [field]: secret } },
        transport,
      ),
    ).rejects.toMatchObject({ code: "response" });
    expect(readDeviceRows()).toEqual([]);
  },
);

it("refuses to render a legacy public value containing the sealed credential", async () => {
  const saved = await configureNativeCatalogConfiguration(input, transport);
  const parameters = { ...input.parameters, class_id: secret };
  const fingerprint = bytesToHex(
    sha256(
      new TextEncoder().encode(
        canonicalize({ providerId: input.providerId, parameters }),
      ),
    ),
  );
  await updateNativeConnector(
    saved.connectionId,
    saved,
    nativeCatalogConfiguration("google-wallet")?.classification ?? {
      publicParameters: [],
      privateCredentials: [],
    },
    (record) => {
      record.configuration.parameters = parameters;
      record.configuration.fingerprint = fingerprint;
      if (record.privateState.verification)
        record.privateState.verification.fingerprint = fingerprint;
      return record;
    },
  );
  await expect(
    readNativeCatalogConfiguration(saved.connectionId, {}, transport),
  ).rejects.toMatchObject({ code: "response" });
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
    const result = configure({
      parameters: { issuer_id, class_id, service_account_email },
    });
    if (item.native_entry_accepted ?? item.accepted)
      await expect(result, item.name).resolves.toMatchObject({
        status: "connected",
      });
    else await expect(result, item.name).rejects.toThrow();
  }
});
