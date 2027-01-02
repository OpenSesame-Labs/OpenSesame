import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { deviceProviderRevokers } from "./device-connectors.js";
import {
  deferred,
  diskBackend,
  installStorageHooks,
} from "./kv.entry-lifecycle.test-support.js";
import {
  type NativeProviderCleanup,
  registerNativeProviderCleanup,
  removeNativeConnectorWithCleanup,
  retryNativeConnectorCleanup,
} from "./native-connector-lifecycle.js";
import {
  emptyNativePrivate,
  emptyNativeRuntime,
} from "./native-connector-schema.js";
import {
  loadNativeConnectorRecord,
  readNativeConnector,
  saveNativeConnector,
} from "./native-connector-store.js";
import type { NativeConnectorView } from "./native-connector-view.js";

const defaults = {
  version: 1 as const,
  icon: "",
  parameters: {},
  requestedScopes: {},
  targetIds: {},
};
const binding = { providerId: "cleanup-lifetime", fingerprint: "b".repeat(64) };
const { providerId, fingerprint } = binding;
const classification = {
  publicParameters: [],
  privateCredentials: ["api_key"],
};
const id = "lifetime-connection";

installStorageHooks();
beforeEach(() => {
  diskBackend();
});

function register(prepare?: NativeProviderCleanup["prepare"]) {
  const cleanup = vi.fn(async () => "local-credential-forgotten" as const);
  const release = registerNativeProviderCleanup(providerId, {
    classification: () => classification,
    cleanup,
    prepare,
  });

  return { release, cleanup };
}

async function registerFixture(prepare?: NativeProviderCleanup["prepare"]) {
  const method = "api-key" as const;
  const displayName = "Lifetime fixture";
  const accessToken = "private-lifetime-key";
  const actor = "app";
  const verifiedAt = 100;
  const configuration = { ...defaults, ...binding, displayName, method };
  const runtime = emptyNativeRuntime();
  runtime.verifiedAt = verifiedAt;
  runtime.grants.push({
    actor,
    label: "Fixture key",
    permissionState: "unknown",
    grantedScopes: [],
    expiresAt: null,
    needsReauth: false,
  });
  const privateState = emptyNativePrivate();
  privateState.credentials = { api_key: accessToken };
  privateState.verification = { fingerprint, verifiedAt, kind: "provider" };
  privateState.grants.app = {
    ...binding,
    actor,
    kind: method,
    accessToken,
    expiresAt: null,
    scopes: null,
  };
  await saveNativeConnector(
    { connectionId: id, configuration, runtime, privateState },
    classification,
  );
  const old = register(prepare);
  let release = old.release;
  onTestFinished(() => release());
  return function replace() {
    old.release();
    const fresh = register();
    release = fresh.release;
    return async (
      pending: Promise<NativeConnectorView | boolean | void>,
      reason = "runtime changed",
    ) => {
      await expect(pending).rejects.toThrow(reason);
      expect(fresh.cleanup).not.toHaveBeenCalled();
      expect(old.cleanup).not.toHaveBeenCalled();
      expect(readNativeConnector(id)?.status).toBe("connected");
    };
  };
}

it.each(["retry", "remove"] as const)(
  "refuses %s queued under a replaced cleanup runtime",
  async (action) => {
    const replace = await registerFixture();
    const pending =
      action === "retry"
        ? retryNativeConnectorCleanup(id)
        : removeNativeConnectorWithCleanup(id);
    const expectRefusal = replace();
    await expectRefusal(pending);
  },
);

it("a retained old revoker cannot borrow a newly registered provider cleanup", async () => {
  const replace = await registerFixture();
  const revoke = deviceProviderRevokers[providerId];
  if (!revoke) throw new Error("Missing revoker fixture");
  const expectRefusal = replace();
  await expectRefusal(revoke(id));
});

it("refuses completion when its provider runtime changes while prepare awaits", async () => {
  const entered = deferred();
  const resume = deferred();
  const replace = await registerFixture(async () => {
    entered.resolve();
    await resume.promise;
  });
  const pending = retryNativeConnectorCleanup(id);
  await entered.promise;
  const expectRefusal = replace();
  resume.resolve();
  await expectRefusal(pending, "Provider cleanup failed");
});

it.each(["revoke", "configure"] as const)(
  "does not discharge %s as a local registration",
  async (kind) => {
    const providerId = "cleanup-example";
    const binding = { providerId, fingerprint: "c".repeat(64) };
    const configuration = {
      ...defaults,
      ...binding,
      method: "oauth" as const,
      displayName: "Cleanup example",
    };
    const classification = { publicParameters: [], privateCredentials: [] };
    const connectionId = "local-registration-test";
    const privateState = emptyNativePrivate();
    privateState.recovery.push({
      id: "unresolved",
      kind,
      ...binding,
      actor: "user",
      targetId: providerId,
    });
    const runtime = emptyNativeRuntime();
    const saved = await saveNativeConnector(
      { connectionId, configuration, runtime, privateState },
      classification,
    );
    onTestFinished(
      registerNativeProviderCleanup(providerId, {
        classification: () => classification,
        cleanup: async () => "local-registration-forgotten",
      }),
    );
    const pending = retryNativeConnectorCleanup(saved.connectionId);
    await expect(pending).rejects.toThrow("Provider cleanup failed");
    const record = loadNativeConnectorRecord(saved.connectionId);
    expect(record?.privateState.recovery.map((entry) => entry.id)).toEqual([
      "unresolved",
    ]);
  },
);
