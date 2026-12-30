import { describe, expect, it } from "vitest";
import { initialDraftState } from "./connect-draft.js";
import { connectPlan } from "./connect-plan.js";
import {
  createDeviceConnection,
  runFeatureConnector,
  sealDeviceCredential,
} from "./device-connectors.js";
import { kvForgetAll } from "./kv.js";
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
import { saveSelfHostedConnectorDurable } from "./self-hosted-connectors.js";
import { vercelConnectCatalog } from "./vercel-connect-catalog.js";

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
  kvForgetAll();
  const linear = connectPlan("linear");
  const provider = vercelConnectCatalog().find((row) => row.id === "linear");
  if (!linear || !provider) throw new Error("Linear configuration missing");
  const state = initialDraftState(linear, "oauth");
  state.oauth.clientId = "deployment-client";
  state.oauth.clientSecret = "deployment-secret";
  return {
    provider,
    providerId: linear.id,
    savePending: () =>
      saveSelfHostedConnectorDurable(linear, state, {
        mode: "managed",
        workspace: "example",
        appScopes: ["read"],
        userScopes: [],
        webhookResourceTypes: [],
        icon: "",
      }),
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
