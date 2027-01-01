import { describe, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { forgetAtRestKeyForTest } from "./at-rest/key.js";
import { initialDraftState } from "./connect-draft.js";
import { connectPlan } from "./connect-plan.js";
import { revokeConnection } from "./connections.js";
import {
  readDeviceRows,
  readDeviceSecrets,
} from "./device-connector-records.js";
import {
  createDeviceConnection,
  runFeatureConnector,
  sealDeviceConfiguration,
  sealDeviceCredential,
} from "./device-connectors.js";
import {
  delayWrite,
  diskBackend,
  installStorageHooks,
} from "./kv.entry-lifecycle.test-support.js";
import * as kv from "./kv.js";
import {
  compiledApiKeyRoute,
  compiledOidcRoute,
} from "./native-connector-availability.js";
import {
  type NativeConnectorDriver,
  nativeConnectorWithdrawn,
  registerNativeConnectorDriver,
  resetNativeConnectorDrivers,
} from "./native-connector-drivers.js";
import {
  type SelfHostedConnectorOptions,
  readSelfHostedConnector,
  saveSelfHostedConnectorDurable,
} from "./self-hosted-connectors.js";
import { vercelConnectCatalog } from "./vercel-connect-catalog.js";

const known = connectPlan("linear");
if (!known) throw new Error("Linear plan missing");
const plan = known;
const options: SelfHostedConnectorOptions = {
  mode: "managed",
  workspace: "example",
  appScopes: ["read"],
  userScopes: [],
  webhookResourceTypes: [],
  icon: "",
};
const ATOMIC_KEY = "opensesame.self-hosted-connectors.v1";
function draft(clientId = "client", clientSecret = "secret") {
  const initial = initialDraftState(plan, "oauth");
  return { ...initial, oauth: { ...initial.oauth, clientId, clientSecret } };
}
installStorageHooks();

it("reloads client metadata and credentials from one committed file after each edit", async () => {
  const backend = diskBackend();
  const created = await saveSelfHostedConnectorDurable(plan, draft(), options);
  expect(backend.write).toHaveBeenCalledTimes(1);
  expect([...backend.disk.keys()]).toEqual([ATOMIC_KEY]);
  backend.reload();
  expect(
    readSelfHostedConnector(created.connectionId)?.state.oauth.clientId,
  ).toBe("client");
  expect(readDeviceSecrets()[created.connectionId]).toEqual({
    oauth_client_secret: "secret",
  });
  await saveSelfHostedConnectorDurable(
    plan,
    draft("new-client", "new-secret"),
    options,
    created.connectionId,
  );
  backend.reload();
  expect(
    readSelfHostedConnector(created.connectionId)?.state.oauth.clientId,
  ).toBe("new-client");
  expect(readDeviceSecrets()[created.connectionId]).toEqual({
    oauth_client_secret: "new-secret",
  });
  expect(JSON.stringify(readDeviceRows())).not.toContain("new-secret");
});

it("migrates legacy credentials and prevents generic remove from resurrecting them on reload", async () => {
  const backend = diskBackend();
  const state = draft();
  state.oauth.clientSecret = "";
  const id = "conn_local_legacy";
  const legacy = {
    connectionId: id,
    providerId: plan.id,
    displayName: plan.name,
    scopes: [],
    fields: { self_hosted_configuration: JSON.stringify({ state, options }) },
    createdAt: "2026-10-08",
    updatedAt: "2026-10-08",
  };
  backend.disk.set("opensesame.device-connectors.v1", JSON.stringify([legacy]));
  backend.disk.set(
    "opensesame.device-connector-secrets.v1",
    JSON.stringify({ [id]: { oauth_client_secret: "legacy-secret" } }),
  );
  backend.reload();
  await saveSelfHostedConnectorDurable(plan, state, options, id);
  backend.reload();
  expect(readDeviceRows()).toHaveLength(1);
  expect(readDeviceSecrets()[id]).toEqual({
    oauth_client_secret: "legacy-secret",
  });
  await revokeConnection(id);
  backend.reload();
  expect(readDeviceRows()).toEqual([]);
  expect(readDeviceSecrets()).toEqual({});
  expect(readSelfHostedConnector(id)).toBeNull();
});

it("keeps native connector mutations separate while an atomic edit waits for storage", async () => {
  const saved = await saveSelfHostedConnectorDurable(plan, draft(), options);
  const { started, release, write } = delayWrite(kv.kvSeams.kvSetDurable);
  vi.spyOn(kv.kvSeams, "kvSetDurable").mockImplementation(write);
  const update = saveSelfHostedConnectorDurable(
    plan,
    draft("new-client", "new-secret"),
    options,
    saved.connectionId,
  );
  await started;
  const syncWrite = vi.spyOn(kv, "kvSet");
  const native = createDeviceConnection({ providerId: "s3" });
  sealDeviceCredential(native.connectionId, "native-secret");
  expect(
    syncWrite.mock.calls.filter(([key]) => key === ATOMIC_KEY),
  ).toHaveLength(0);
  release();
  await update;
  expect(readDeviceRows()).toHaveLength(2);
  expect(readDeviceSecrets()[saved.connectionId]).toEqual({
    oauth_client_secret: "new-secret",
  });
  expect(readDeviceSecrets()[native.connectionId]).toEqual({
    credential: "native-secret",
  });
  expect(sealDeviceCredential(saved.connectionId, "wrong-secret")).toBeNull();
  expect(
    sealDeviceConfiguration(saved.connectionId, { workspace: "wrong" }),
  ).toBeNull();
});

it("preserves session configuration when OPFS exists but the device key is ephemeral", async () => {
  const originFiles = vi.fn(async () => {
    throw new Error("Disk must not be read");
  });
  configureHost(createTestHost({ atRestKeys: undefined, originFiles }));
  forgetAtRestKeyForTest();
  const first = await saveSelfHostedConnectorDurable(plan, draft(), options);
  const second = await saveSelfHostedConnectorDurable(
    plan,
    draft("second", "second-secret"),
    options,
  );
  expect(readDeviceRows()).toHaveLength(2);
  expect(readDeviceSecrets()[first.connectionId]).toEqual({
    oauth_client_secret: "secret",
  });
  expect(readDeviceSecrets()[second.connectionId]).toEqual({
    oauth_client_secret: "second-secret",
  });
  expect(originFiles).not.toHaveBeenCalled();
});

it("rejects an oversized encoded ledger before committing an unreadable record", async () => {
  const state = draft("client", "é".repeat(17 * 1024 * 1024));
  const write = vi.spyOn(kv.kvSeams, "kvSetDurable");
  await expect(
    saveSelfHostedConnectorDurable(plan, state, options),
  ).rejects.toThrow("storage size limit");
  expect(write).not.toHaveBeenCalled();
  expect(readDeviceRows()).toEqual([]);
});
async function unused(): Promise<never> {
  throw new Error("not used in this test");
}

const driver: NativeConnectorDriver = {
  cleanup: {
    classification: () => ({ publicParameters: [], privateCredentials: [] }),
    cleanup: async () => "local-credential-forgotten",
  },
  supports: () => true,
  configure: unused,
  verify: unused,
  invoke: async () => ({ label: "", items: [] }),
};

describe("compiled connector availability", () => {
  it("admits researched presets, compiled key flows and instance routes", () => {
    for (const id of ["attio", "polar", "fal-ai", "higgsfield", "obsidian"])
      expect(compiledApiKeyRoute(id), id).toBe(true);
    for (const id of ["aws", "snowflake", "github", "s3"])
      expect(compiledApiKeyRoute(id), id).toBe(true);
    expect(compiledOidcRoute("vault")).toBe(true);
    expect(compiledOidcRoute("openbao")).toBe(true);
  });

  it("refuses plans without a browser-verifiable key check", () => {
    // A plan whose api-key preset carries no verify contract is not a route.
    const plan = connectPlan("clay");
    expect(plan?.methods.some((method) => method.kind === "api-key")).toBe(
      false,
    );
    expect(compiledApiKeyRoute("clay")).toBe(false);
  });

  it("distinguishes a never-activated runtime from a withdrawn one", () => {
    resetNativeConnectorDrivers();
    // Never activated: no withdrawal history, the compiled contract stands.
    expect(nativeConnectorWithdrawn("api-key")).toBe(false);
    const release = registerNativeConnectorDriver("api-key", driver);
    expect(nativeConnectorWithdrawn("api-key")).toBe(false);
    release();
    // The owning capability gave the road back: withdrawn until it returns.
    expect(nativeConnectorWithdrawn("api-key")).toBe(true);
    registerNativeConnectorDriver("api-key", driver);
    expect(nativeConnectorWithdrawn("api-key")).toBe(false);
    resetNativeConnectorDrivers();
  });
});

function linearFixture() {
  const provider = vercelConnectCatalog().find((row) => row.id === plan.id);
  if (!provider) throw new Error("Linear configuration missing");
  return {
    provider,
    providerId: plan.id,
    savePending: () =>
      saveSelfHostedConnectorDurable(
        plan,
        draft("deployment-client", "deployment-secret"),
        options,
      ),
  };
}

it("keeps an existing native operation available after a pending configuration is saved for the same provider", async () => {
  const { providerId, provider, savePending } = linearFixture();
  const native = createDeviceConnection({ providerId });
  sealDeviceCredential(native.connectionId, "working-native-credential");
  expect(runFeatureConnector(provider).ok).toBe(true);
  await savePending();
  const run = runFeatureConnector(provider);
  expect(run.ok).toBe(true);
  if (!run.ok) throw new Error("Native operation was shadowed");
  expect(run.secrets).toEqual({ credential: "working-native-credential" });
  expect(run.fields).not.toHaveProperty("self_hosted_configuration");
});

it("does not use a pending configuration when no native record exists", async () => {
  const { providerId, provider, savePending } = linearFixture();
  await savePending();
  expect(runFeatureConnector(provider)).toEqual({
    ok: false,
    providerId,
  });
});
