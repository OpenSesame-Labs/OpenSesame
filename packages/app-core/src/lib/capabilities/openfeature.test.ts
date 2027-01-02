import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ErrorCode,
  type EventHandler,
  InMemoryProvider,
  type JsonValue,
  OpenFeature,
  ProviderEvents,
  ProviderStatus,
  StandardResolutionReasons,
} from "@openfeature/web-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FAMILY_POLICY,
  approvedPlan,
  readySnapshot,
  resolvingSnapshot,
  storeDouble,
} from "./__tests__/plan-fixtures.js";
import {
  FLAG_GENERATION,
  FLAG_PLAN,
  LocalCompositionProvider,
  OPENFEATURE_DOMAIN,
  PROVIDER_NAME,
  capabilityFlagKey,
  foreignProviderInstalled,
  installCompositionProvider,
  installedCompositionProvider,
  lifecycleFlagKey,
  projectedContext,
} from "./openfeature.js";

/** The SDK's own handler contract; the payload type stays inferred from it. */
type ConfigChangedHandler = EventHandler<ProviderEvents.ConfigurationChanged>;

const CONNECTORS = "connectors.external";
const CONNECTOR_FLAG = capabilityFlagKey(CONNECTORS);
const TELEMETRY_FLAG = capabilityFlagKey("telemetry.external");
const CONNECTOR_LIFECYCLE = lifecycleFlagKey(CONNECTORS);

async function install(snapshot = readySnapshot(approvedPlan([]))) {
  const store = storeDouble(snapshot);
  const installProvider = () =>
    installCompositionProvider({ snapshotSource: store });
  return { ...(await installProvider()), store, replace: installProvider };
}

describe("LocalCompositionProvider (S17)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(async () => {
    await OpenFeature.clearProviders();
    vi.unstubAllGlobals();
  });

  it("OF-01: installs and answers offline, with no network at all", async () => {
    const plan = approvedPlan([CONNECTORS]);
    expect(plan.capabilities[CONNECTORS]?.approved).toBe(true);
    const { client, provider, dispose } = await install(readySnapshot(plan, 3));
    expect(fetch).not.toHaveBeenCalled();
    expect(provider.metadata.name).toBe(PROVIDER_NAME);
    expect(provider.runsOn).toBe("client");
    expect(client.providerStatus).toBe(ProviderStatus.READY);
    expect(installedCompositionProvider()).toBe(provider);
    const details = client.getBooleanDetails(CONNECTOR_FLAG, false);
    expect(details.value).toBe(true);
    expect(details.reason).toBe(StandardResolutionReasons.TARGETING_MATCH);
    expect(details.flagMetadata).toEqual({ generation: 3 });
    expect(client.getBooleanValue(TELEMETRY_FLAG, false)).toBe(false);
    expect(client.getNumberDetails(FLAG_GENERATION, -1)).toMatchObject({
      value: 3,
      reason: StandardResolutionReasons.STATIC,
    });
    expect(client.getStringValue(CONNECTOR_LIFECYCLE, "")).toBe(
      "approved-not-loaded",
    );
    expect(client.getObjectValue(FLAG_PLAN, {})).toEqual({
      planDigest: plan.identity.planDigest,
      approvedCapabilities: [...plan.approvedCapabilities],
    });
    await dispose();
  });

  it("OF-02: a store that is not ready resolves every default and the SDK keeps going", async () => {
    const { client, store } = await install(resolvingSnapshot());
    const details = client.getBooleanDetails(CONNECTOR_FLAG, false);
    expect(details.value).toBe(false);
    expect(details.errorCode).toBe(ErrorCode.PROVIDER_NOT_READY);
    expect(details.reason).toBe(StandardResolutionReasons.ERROR);
    expect(client.getNumberValue(FLAG_GENERATION, -1)).toBe(-1);
    expect(client.getObjectValue(FLAG_PLAN, { empty: true })).toEqual({
      empty: true,
    });
    const plan = approvedPlan([CONNECTORS]);
    store.set(readySnapshot(plan, 1));
    expect(client.getBooleanValue(CONNECTOR_FLAG, false)).toBe(true);
  });

  it("OF-03: an unknown key and a wrong type both answer the caller's default with a code", async () => {
    const { client } = await install(
      readySnapshot(approvedPlan([CONNECTORS]), 2),
    );
    const { FLAG_NOT_FOUND, TYPE_MISMATCH } = ErrorCode;
    for (const [key, errorCode] of [
      ["capability.not.a-capability", FLAG_NOT_FOUND],
      ["release.anything", FLAG_NOT_FOUND],
      ["__proto__", FLAG_NOT_FOUND],
      [FLAG_GENERATION, TYPE_MISMATCH],
      [CONNECTOR_LIFECYCLE, TYPE_MISMATCH],
    ] as const) {
      const details = client.getBooleanDetails(key, false);
      expect(details, key).toMatchObject({ value: false, errorCode });
    }
    for (const [key, value, errorCode] of [
      [CONNECTOR_FLAG, "dflt", TYPE_MISMATCH],
      [lifecycleFlagKey("nope.x"), "d", FLAG_NOT_FOUND],
    ] as const) {
      const details = client.getStringDetails(key, value);
      expect(details, key).toMatchObject({ value, errorCode });
    }
  });

  it("OF-03: `composition.plan` carries only the digest and approved ids", async () => {
    const plan = approvedPlan([CONNECTORS], FAMILY_POLICY);
    const { client } = await install(readySnapshot(plan));
    // The default is empty on purpose: a flag that failed to resolve has no
    // keys and this assertion fails rather than matching the default's shape.
    const value = client.getObjectValue<Record<string, JsonValue>>(
      FLAG_PLAN,
      {},
    );
    expect(Object.keys(value).sort()).toEqual([
      "approvedCapabilities",
      "planDigest",
    ]);
    expect(JSON.stringify(value)).not.toContain(FAMILY_POLICY.instanceId);
    expect(JSON.stringify(value)).not.toContain("prohibited");
  });

  it("OF-06: late or repeated store events cannot restore an older generation's value", async () => {
    const enabled = approvedPlan([CONNECTORS]);
    const disabled = approvedPlan([]);
    const { client, store } = await install(readySnapshot(enabled));
    const seen: number[] = [];
    const onChanged: ConfigChangedHandler = (details) => {
      expect(details?.flagsChanged).toContain(CONNECTOR_FLAG);
      seen.push(client.getNumberValue(FLAG_GENERATION, -1));
    };
    client.addHandler(ProviderEvents.ConfigurationChanged, onChanged);
    expect(client.getBooleanValue(CONNECTOR_FLAG, false)).toBe(true);
    // Generation 2 lands without a notification, generation 3 with one, then
    // a stale notification for 2 is replayed.
    store.set(readySnapshot(disabled, 2), false);
    store.set(readySnapshot(disabled, 3));
    store.notify();
    store.notify();
    expect(seen).toEqual([3]);
    expect(client.getBooleanDetails(CONNECTOR_FLAG, false)).toMatchObject({
      value: false,
      flagMetadata: { generation: 3 },
    });
  });

  it("OF-06: flagsChanged names exactly the flags whose values moved", () => {
    const store = storeDouble(readySnapshot(approvedPlan([]), 1));
    const provider = new LocalCompositionProvider(store);
    const changes: string[][] = [];
    const onChanged: ConfigChangedHandler = (d) => {
      changes.push([...(d?.flagsChanged ?? [])]);
    };
    provider.events.addHandler(ProviderEvents.ConfigurationChanged, onChanged);
    void provider.initialize({});
    store.set(readySnapshot(approvedPlan([CONNECTORS]), 2));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toContain(FLAG_GENERATION);
    expect(changes[0]).toContain(FLAG_PLAN);
    expect(changes[0]).toContain(CONNECTOR_FLAG);
    expect(changes[0]).toContain(CONNECTOR_LIFECYCLE);
    expect(changes[0]).not.toContain(TELEMETRY_FLAG);
    // Same generation, same status: nothing is emitted.
    store.notify();
    expect(changes).toHaveLength(1);
  });

  it("OF-07: dispose and replacement both release the store subscription", async () => {
    const first = await install();
    const { store } = first;
    expect(store.listenerCount()).toBe(1);
    expect(first.provider.subscribed()).toBe(true);
    const second = await first.replace();
    await Promise.resolve();
    expect(first.provider.subscribed()).toBe(false);
    expect(second.provider.subscribed()).toBe(true);
    expect(store.listenerCount()).toBe(1);
    await second.dispose();
    expect(store.listenerCount()).toBe(0);
    expect(installedCompositionProvider()).toBeNull();
    await second.dispose();
    expect(store.listenerCount()).toBe(0);
  });

  it("OF-05: a foreign provider on our domain is detectable", async () => {
    await OpenFeature.setProviderAndWait(
      OPENFEATURE_DOMAIN,
      new InMemoryProvider({}),
    );
    expect(foreignProviderInstalled()).toBe(true);
    expect(installedCompositionProvider()).toBeNull();
    await install();
    expect(foreignProviderInstalled()).toBe(false);
  });

  it("accepts only { vaultId } as context and retains nothing else", async () => {
    const { provider, client } = await install();
    await OpenFeature.setContext(OPENFEATURE_DOMAIN, { vaultId: "personal" });
    expect(provider.context()).toEqual({ vaultId: "personal" });
    expect(() => projectedContext({ email: "a@b" })).toThrow(
      ErrorCode.INVALID_CONTEXT,
    );
    expect(() => projectedContext({ vaultId: 3 })).toThrow(
      ErrorCode.INVALID_CONTEXT,
    );
    await OpenFeature.setContext(OPENFEATURE_DOMAIN, {
      targetingKey: "u1",
      email: "a@b",
    });
    // The SDK records the refusal as an error state; nothing was retained and
    // evaluation still reads the store.
    expect(client.providerStatus).toBe(ProviderStatus.ERROR);
    expect(provider.context()).toEqual({ vaultId: "personal" });
    expect(client.getNumberValue(FLAG_GENERATION, -1)).toBe(1);
    // No telemetry hook and no provider hooks exist to smuggle context out.
    expect("track" in provider).toBe(false);
    expect("hooks" in provider).toBe(false);
  });
});

const SRC = fileURLToPath(new URL("../../", import.meta.url));

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (entry === "node_modules") continue;
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith(".d.ts"))
      out.push(path);
  }
  return out;
}

// Built from pieces so this file does not match its own pattern.
const BOOLEAN_READ = new RegExp(
  `${"getBoolean"}(?:Value|Details)\\(\\s*[^,()]+(?:\\([^)]*\\))?\\s*,\\s*${"true"}\\b`,
);
const SDK_IMPORT = /from\s+["']@openfeature\//;
const PROJECTION_IMPORT = /from\s+["']\.\/openfeature(?:-consumer)?\.js["']/;
const ALLOWED_SDK_FILES = new Set([
  "lib/capabilities/openfeature.ts",
  "lib/capabilities/openfeature-consumer.ts",
]);
/** The authority path: none of these may even see a flag value. */
const AUTHORITY_FILES = [
  "lib/capabilities/loader.ts",
  "lib/capabilities/authority.ts",
  "lib/capabilities/store.ts",
  "lib/capabilities/registry.ts",
  "lib/capabilities/lease.ts",
];

describe("OpenFeature usage rules", () => {
  const files = sourceFiles(SRC);
  const matches = (pattern: RegExp) => (file: string) =>
    pattern.test(readFileSync(file, "utf8"));

  it("OF-04: no boolean flag is read with a literal `true` default", () => {
    const offenders = files.filter(matches(BOOLEAN_READ));
    expect(offenders.map((f) => relative(SRC, f))).toEqual([]);
  });

  it("OF-05: only the projection and its facade import the SDK", () => {
    const offenders = files
      .filter((file) => !/\.test\.tsx?$/.test(file))
      .filter(matches(SDK_IMPORT))
      .map((file) => relative(SRC, file))
      .filter((file) => !ALLOWED_SDK_FILES.has(file));
    expect(offenders).toEqual([]);
  });

  it("OF-05: the loader, authority, store, registry and lease never import a flag", () => {
    for (const name of AUTHORITY_FILES) {
      const source = readFileSync(join(SRC, name), "utf8");
      expect(PROJECTION_IMPORT.test(source), name).toBe(false);
      expect(SDK_IMPORT.test(source), name).toBe(false);
    }
  });
});
