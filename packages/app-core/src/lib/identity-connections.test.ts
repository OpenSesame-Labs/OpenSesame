import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost, memoryStorage } from "../test-host.js";
import {
  readDeviceRows,
  readDeviceSecrets,
} from "./device-connector-records.js";
import { revokeDeviceConnection } from "./device-connectors.js";
import { deviceIdentitySeams } from "./device-identity.js";
import {
  beginSignIn,
  completeSignIn,
  loadSession,
  operatorUpstream,
  saveSession,
} from "./federation.js";
import { readFederationSessionJson } from "./federation-session-store.js";
import {
  beginIdentityConnectionSignIn,
  identityConnectionDraft,
  identityConnectionProblems,
  listIdentityConnections,
  readIdentityConnection,
  readInitialIdentityDraft,
  removeIdentityConnection,
  saveIdentityConnection,
  testIdentityConnection,
} from "./identity-connections.js";
import {
  discovery,
  identityPage,
  legacy,
  legacyDiscovery,
  legacySession,
  oidcFixture,
  seedLegacy,
  workos,
} from "./identity-connections-session.test-support.js";
import {
  getIdentityConnectionRuntime,
  writeIdentityConnection,
} from "./identity-connections-store.js";
import { projectIdentityTrust } from "./identity-connections-trust.js";
import * as enterprise from "./identity-enterprise.js";
import { kvForgetAll, kvSeams } from "./kv.js";
import { signInMethods } from "./settings.js";

const issuer = "https://identity.example.com";
function oidcDraft() {
  return {
    ...identityConnectionDraft("byo-identity"),
    issuer,
    clientId: "spa",
    scope: "openid email",
  };
}
const navigation: string[] = [];
function finishSignIn() {
  const params = new URL(navigation.at(-1) ?? "").searchParams;
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("nonce")).toBeTruthy();
  const page = testPage(`?code=code&state=${params.get("state")}`);
  configureHost(createTestHost({ page }));
  return completeSignIn();
}

const disk = new Map<string, string>();
const memory = new Map<string, string>();
const testPage = (search = "") => identityPage(navigation, search);
beforeEach(() => {
  navigation.length = 0;
  disk.clear();
  memory.clear();
  kvForgetAll();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  configureHost(createTestHost({ page: testPage() }));
  vi.spyOn(kvSeams, "kvGet").mockImplementation(
    (key) => memory.get(key) ?? null,
  );
  vi.spyOn(kvSeams, "kvSetDurable").mockImplementation(async (key, value) => {
    disk.set(key, value);
    memory.set(key, value);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(discovery(issuer))),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  configureHost(createTestHost());
});

it("presets expose native session protocols and BYO composes every implemented protocol", () => {
  expect(identityConnectionDraft("better-auth").protocol).toBe("better-auth");
  expect(identityConnectionDraft("neon-auth").protocol).toBe("better-auth");
  expect(identityConnectionDraft("supabase").protocol).toBe("supabase");
  expect(identityConnectionDraft("clerk").protocol).toBe("oidc");
  expect(
    identityConnectionProblems({
      ...oidcDraft(),
      issuer: "https://user:pass@identity.example.com",
    }),
  ).toContain("Enter an HTTPS OIDC issuer URL");
});
it("discovery probes persist nothing and refuse issuer/endpoint/PKCE mismatches", async () => {
  expect((await testIdentityConnection(oidcDraft())).message).toContain(
    "Complete sign-in",
  );
  expect(readDeviceRows()).toEqual([]);
  expect(signInMethods().providers).toEqual([]);
  for (const [override, message] of [
    [{ issuer: "https://attacker.example" }, "does not match"],
    [{ token_endpoint: "https://attacker.example/token" }, "must belong"],
    [{ code_challenge_methods_supported: ["plain"] }, "S256"],
  ] as const) {
    const document = { ...discovery(issuer), ...override };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(document)),
    );
    await expect(testIdentityConnection(oidcDraft())).rejects.toThrow(message);
  }
});
it("saved OIDC configuration reloads as pending, projects real unlock sign-in, and revocation removes its trust", async () => {
  const saved = await saveIdentityConnection(oidcDraft());
  expect(saved.status).toBe("pending");
  memory.clear();
  for (const [key, value] of disk) memory.set(key, value);
  expect(readIdentityConnection(saved.connectionId)?.issuer).toBe(issuer);
  expect(listIdentityConnections()[0]?.status).toBe("pending");
  const provider = signInMethods().providers[0];
  expect(provider?.connectionId).toBe(saved.connectionId);
  if (!provider) throw new Error("No projected provider");
  await beginSignIn(operatorUpstream(provider));
  const authorize = new URL(navigation[0] ?? "");
  expect(authorize.origin).toBe(issuer);
  expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorize.searchParams.get("scope")).toBe("openid email");
  expect(authorize.searchParams.get("client_id")).toBe("spa");
  await revokeDeviceConnection(saved.connectionId);
  expect(readIdentityConnection(saved.connectionId)).toBeNull();
  expect(signInMethods().providers).toEqual([]);
});
it("sealed secrets never render, blank unchanged edits retain them, changed targets invalidate them", async () => {
  const privateDraft = { ...oidcDraft(), clientSecret: "confidential-secret" };
  const saved = await writeIdentityConnection(privateDraft);
  expect(readIdentityConnection(saved.connectionId)?.clientSecret).toBe("");
  expect(JSON.stringify(readDeviceRows())).not.toContain("confidential-secret");
  expect(getIdentityConnectionRuntime(saved.connectionId)?.clientSecret).toBe(
    "confidential-secret",
  );
  await writeIdentityConnection(
    { ...privateDraft, clientSecret: "", name: "Renamed" },
    saved.connectionId,
  );
  expect(readDeviceSecrets()[saved.connectionId]?.clientSecret).toBe(
    "confidential-secret",
  );
  await writeIdentityConnection(
    { ...privateDraft, issuer: "https://other.example.com", clientSecret: "" },
    saved.connectionId,
  );
  expect(getIdentityConnectionRuntime(saved.connectionId)?.clientSecret).toBe(
    "",
  );
});
it("failed encrypted persistence adds no trusted sign-in provider", async () => {
  vi.spyOn(kvSeams, "kvSetDurable").mockRejectedValueOnce(
    new Error("disk unavailable"),
  );
  await expect(saveIdentityConnection(oidcDraft())).rejects.toThrow(
    "disk unavailable",
  );
  expect(signInMethods().providers).toEqual([]);
});
it("configured OIDC completes a signed PKCE exchange and becomes active; tampered signatures are refused", async () => {
  const saved = await saveIdentityConnection(oidcDraft());
  const provider = signInMethods().providers[0];
  if (!provider) throw new Error("No projected provider");
  const { exchange, install } = await oidcFixture(issuer, navigation, "spa");
  install("person@example.com");
  async function roundTrip() {
    if (!provider) throw new Error("No projected provider");
    await beginSignIn(operatorUpstream(provider));
    return finishSignIn();
  }
  const result = await roundTrip();
  expect(result?.identity.pairwiseSub).toBe("account-42");
  expect(loadSession()?.upstreamId).toBe(`identity:${saved.connectionId}`);
  expect(listIdentityConnections()[0]?.status).toBe("active");
  for (const fault of ["nonce", "signature"] as const) {
    exchange.fault = fault;
    await expect(roundTrip()).rejects.toThrow();
  }
  await removeIdentityConnection(saved.connectionId);
  expect(loadSession()).toBeNull();
});

it("rolls back a sealed create when the public sign-in method cannot persist", async () => {
  vi.spyOn(kvSeams, "kvSetDurable").mockImplementation(async (key, value) => {
    if (key === "settings.v1") throw new Error("settings persistence failed");
    disk.set(key, value);
    memory.set(key, value);
  });
  await expect(saveIdentityConnection(oidcDraft())).rejects.toThrow(
    "settings persistence failed",
  );
  expect(listIdentityConnections()).toEqual([]);
  expect(signInMethods().providers).toEqual([]);
});
it("separate saved native organizations remain cold-bound and never fall back to an owner API or broker redirect", async () => {
  const open = vi.fn(() => null);
  configureHost(createTestHost({ page: { ...testPage(), open } }));
  const broker = "https://broker.example.com";
  vi.spyOn(deviceIdentitySeams, "remoteIdentityApi").mockReturnValue(broker);
  const client = enterprise.identityEnterpriseClient();
  const list = vi.fn(async () => {
    throw new Error("Members cannot read owner configuration");
  });
  vi.spyOn(enterprise, "identityEnterpriseClient").mockReturnValue({
    ...client,
    listOrganizations: list,
  });
  const saved = [];
  for (const slug of ["one", "two"]) {
    // Existing sealed rows are seeded through their ordinary storage/trust ports;
    // Test/Save and real TLS primary sign-in run in identity-oidc-dispatch.test.ts.
    const draft = {
      ...identityConnectionDraft("byo-identity"),
      protocol: "oidc" as const,
      organizationId: `org-${slug}`,
      issuer,
      clientId: "organization-client",
      clientSecret: "public synthetic organization fixture",
    };
    const connection = await writeIdentityConnection(draft);
    await projectIdentityTrust(draft, connection.connectionId);
    saved.push(connection);
  }
  memory.clear();
  for (const [key, value] of disk) memory.set(key, value);
  const providers = signInMethods().providers;
  expect(providers).toHaveLength(saved.length);
  for (const [i, { connectionId }] of saved.entries()) {
    expect(providers[i]).toMatchObject({
      nativeIdentity: true,
      issuer,
      connectionId,
    });
    expect(providers[i]?.providerHint).toBeUndefined();
  }
  expect(saved[0]?.connectionId).not.toBe(saved[1]?.connectionId);
  memory.clear();
  const hydrate = vi
    .spyOn(kvSeams, "kvHydrate")
    .mockImplementation(async (keys) => {
      for (const key of keys) {
        const value = disk.get(key);
        if (value) memory.set(key, value);
      }
    });
  memory.set("settings.v1", disk.get("settings.v1") ?? "");
  vi.mocked(fetch).mockClear();
  // The click must reserve its window before private hydration or Networking.
  for (const connection of saved) {
    await expect(
      beginIdentityConnectionSignIn(connection.connectionId),
    ).rejects.toThrow("Allow the identity sign-in window and try again");
  }
  expect(open.mock.calls).toEqual(
    saved.map(() => ["about:blank", "_blank", "popup,width=600,height=720"]),
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(loadSession()).toBeNull();
  expect(hydrate).not.toHaveBeenCalled();
  expect(navigation).toEqual([]);
  expect(list).not.toHaveBeenCalled();
});

it("rejects an off-origin returnTo before it can reach navigation", async () => {
  for (const returnTo of [
    "https://evil.example/steal",
    "//evil.example/steal",
  ]) {
    await expect(
      beginIdentityConnectionSignIn("missing-connection", { returnTo }),
    ).rejects.toThrow(/return address/i);
  }
});

async function legacyDraft() {
  vi.spyOn(kvSeams, "kvGet").mockImplementation((key) => disk.get(key) ?? null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(legacyDiscovery())),
  );
  await seedLegacy();
  return readInitialIdentityDraft("auth0");
}

it("edits legacy Auth0 into the shared ledger, preserves the other provider, and completes signed PKCE sign-in", async () => {
  const { issuer } = legacy;
  const draft = await legacyDraft();
  expect(draft).toMatchObject({
    issuer,
    clientId: "old-client",
    name: "Existing Auth0",
    protocol: "oidc",
  });
  expect(listIdentityConnections()).toEqual([]);
  const { sign, install } = await oidcFixture(issuer, navigation, "new-client");
  saveSession(legacySession(await sign("old-client")));
  expect(loadSession()?.upstreamId).toBe(`operator:${issuer}`);
  const { connectionId } = await saveIdentityConnection({
    ...draft,
    clientId: "new-client",
    name: "Configured Auth0",
  });
  const updated = readInitialIdentityDraft("auth0", connectionId);
  expect(updated.clientId).toBe("new-client");
  const expected = {
    providerId: "auth0",
    connectionId,
    clientId: "new-client",
  };
  expect(signInMethods().providers).toEqual([
    workos,
    expect.objectContaining(expected),
  ]);
  expect(readFederationSessionJson()).toBeNull();
  install();
  await beginIdentityConnectionSignIn(connectionId);
  expect((await finishSignIn())?.identity.pairwiseSub).toBe("account-42");
  expect(loadSession()?.upstreamId).toBe(`identity:${connectionId}`);
  expect(listIdentityConnections()[0]?.status).toBe("active");
});

it("refuses another provider's issuer without stealing its trust or touching the legacy Auth0 entry", async () => {
  const draft = await legacyDraft();
  await expect(
    saveIdentityConnection({ ...draft, issuer: `${workos.issuer}/` }),
  ).rejects.toThrow("already configured");
  expect(signInMethods().providers).toEqual([legacy, workos]);
  expect(listIdentityConnections()).toEqual([]);
});

it("failed sealed or public trust writes retain the complete legacy projection", async () => {
  const draft = await legacyDraft();
  const durable = vi.spyOn(kvSeams, "kvSetDurable");
  durable.mockRejectedValueOnce(new Error("sealed disk unavailable"));
  const save = () => saveIdentityConnection(draft);
  await expect(save()).rejects.toThrow("sealed disk unavailable");
  expect(signInMethods().providers).toEqual([legacy, workos]);
  durable.mockImplementation(async (key, value) => {
    if (key === "settings.v1") throw new Error("public trust unavailable");
    disk.set(key, value);
  });
  await expect(save()).rejects.toThrow("public trust unavailable");
  expect(signInMethods().providers).toEqual([legacy, workos]);
  expect(listIdentityConnections()).toEqual([]);
});

it("a legacy edit made during discovery wins over the older migration snapshot", async () => {
  const draft = await legacyDraft();
  const changed = { ...legacy, clientId: "changed-by-other-tab" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      await seedLegacy(changed);
      return Response.json(legacyDiscovery());
    }),
  );
  const update = saveIdentityConnection(draft);
  await expect(update).rejects.toThrow("changed; reload");
  expect(signInMethods().providers).toEqual([changed, workos]);
  expect(listIdentityConnections()).toEqual([]);
});

it("does not select an arbitrary legacy entry or migrate one into a native protocol", async () => {
  await legacyDraft();
  const another = {
    ...legacy,
    issuer: "https://second.auth0.com",
    clientId: "second-client",
  };
  await seedLegacy(legacy, another);
  const draft = readInitialIdentityDraft("auth0");
  expect(draft.clientId).toBe("");
  const edit = { ...draft, issuer: legacy.issuer, clientId: "spa" };
  await expect(saveIdentityConnection(edit)).rejects.toThrow("Multiple legacy");
  expect(readInitialIdentityDraft("better-auth").protocol).toBe("better-auth");
  expect(readInitialIdentityDraft("better-auth").issuer).toBe("");
  expect(signInMethods().providers).toEqual([legacy, another]);
});
