import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost, memoryStorage } from "../test-host.js";
import { completeSignIn, loadSession, saveSession } from "./federation.js";
import { readFederationSessionJson } from "./federation-session-store.js";
import {
  beginIdentityConnectionSignIn,
  listIdentityConnections,
  readInitialIdentityDraft,
  saveIdentityConnection,
} from "./identity-connections.js";
import {
  discovery,
  identityPage,
  oidcFixture,
} from "./identity-connections-session.test-support.js";
import { kvForgetAll, kvSeams } from "./kv.js";
import {
  loadSettings,
  saveSettingsDurable,
  signInMethods,
} from "./settings.js";

const issuer = "https://tenant.auth0.com";
const legacy = {
  providerId: "auth0",
  issuer,
  clientId: "old-client",
  label: "Existing Auth0",
};
const workos = {
  providerId: "workos",
  issuer: "https://workos.example",
  clientId: "other-client",
  label: "Other provider",
};
const disk = new Map<string, string>();
const navigations: string[] = [];

const page = (search = "") => identityPage(navigations, search);
const legacyDiscovery = () => ({ ...discovery(issuer), issuer: `${issuer}/` });
async function seedLegacy(first = legacy, second = workos) {
  const current = loadSettings();
  await saveSettingsDurable({
    ...current,
    signIn: { ...signInMethods(current), providers: [first, second] },
  });
}
beforeEach(async () => {
  disk.clear();
  navigations.length = 0;
  kvForgetAll();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  configureHost(createTestHost({ page: page() }));
  vi.spyOn(kvSeams, "kvGet").mockImplementation((key) => disk.get(key) ?? null);
  vi.spyOn(kvSeams, "kvSetDurable").mockImplementation(async (key, value) => {
    disk.set(key, value);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(legacyDiscovery())),
  );
  await seedLegacy();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  configureHost(createTestHost());
});

it("edits legacy Auth0 into the shared ledger, preserves the other provider, and completes signed PKCE sign-in", async () => {
  const draft = readInitialIdentityDraft("auth0");
  expect(draft).toMatchObject({
    issuer,
    clientId: "old-client",
    name: "Existing Auth0",
    protocol: "oidc",
  });
  expect(listIdentityConnections()).toEqual([]);
  const { sign, install } = await oidcFixture(
    issuer,
    navigations,
    "new-client",
  );
  const oldToken = await sign("old-client");
  saveSession({
    issuer: `${issuer}/`,
    audience: "old-client",
    upstreamId: `operator:${issuer}`,
    pairwiseSub: "account-42",
    jwksUri: `${issuer}/jwks`,
    idToken: oldToken,
    expiresAt: Date.now() + 600_000,
  });
  expect(loadSession()?.upstreamId).toBe(`operator:${issuer}`);
  const saved = await saveIdentityConnection({
    ...draft,
    clientId: "new-client",
    name: "Configured Auth0",
  });
  expect(readInitialIdentityDraft("auth0", saved.connectionId).clientId).toBe(
    "new-client",
  );
  expect(signInMethods().providers).toEqual([
    workos,
    expect.objectContaining({
      providerId: "auth0",
      connectionId: saved.connectionId,
      clientId: "new-client",
    }),
  ]);
  expect(readFederationSessionJson()).toBeNull();
  install();
  await beginIdentityConnectionSignIn(saved.connectionId);
  const auth = new URL(navigations.at(-1) ?? "");
  expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
  expect(auth.searchParams.get("nonce")).toBeTruthy();
  configureHost(
    createTestHost({
      page: page(`?code=code&state=${auth.searchParams.get("state")}`),
    }),
  );
  expect((await completeSignIn())?.identity.pairwiseSub).toBe("account-42");
  expect(loadSession()?.upstreamId).toBe(`identity:${saved.connectionId}`);
  expect(listIdentityConnections()[0]?.status).toBe("active");
});

it("refuses another provider's issuer without stealing its trust or touching the legacy Auth0 entry", async () => {
  const draft = readInitialIdentityDraft("auth0");
  await expect(
    saveIdentityConnection({ ...draft, issuer: `${workos.issuer}/` }),
  ).rejects.toThrow("already configured");
  expect(signInMethods().providers).toEqual([legacy, workos]);
  expect(listIdentityConnections()).toEqual([]);
});

it("failed sealed or public trust writes retain the complete legacy projection", async () => {
  const draft = readInitialIdentityDraft("auth0");
  const durable = vi.spyOn(kvSeams, "kvSetDurable");
  durable.mockRejectedValueOnce(new Error("sealed disk unavailable"));
  await expect(saveIdentityConnection(draft)).rejects.toThrow(
    "sealed disk unavailable",
  );
  expect(signInMethods().providers).toEqual([legacy, workos]);
  durable.mockImplementation(async (key, value) => {
    if (key === "settings.v1") throw new Error("public trust unavailable");
    disk.set(key, value);
  });
  await expect(saveIdentityConnection(draft)).rejects.toThrow(
    "public trust unavailable",
  );
  expect(signInMethods().providers).toEqual([legacy, workos]);
  expect(listIdentityConnections()).toEqual([]);
});

it("a legacy edit made during discovery wins over the older migration snapshot", async () => {
  const draft = readInitialIdentityDraft("auth0");
  const changed = { ...legacy, clientId: "changed-by-other-tab" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      await seedLegacy(changed);
      return Response.json(legacyDiscovery());
    }),
  );
  await expect(saveIdentityConnection(draft)).rejects.toThrow(
    "changed; reload",
  );
  expect(signInMethods().providers).toEqual([changed, workos]);
  expect(listIdentityConnections()).toEqual([]);
});

it("does not select an arbitrary legacy entry or migrate one into a native protocol", async () => {
  const another = {
    ...legacy,
    issuer: "https://second.auth0.com",
    clientId: "second-client",
  };
  await seedLegacy(legacy, another);
  expect(readInitialIdentityDraft("auth0").clientId).toBe("");
  await expect(
    saveIdentityConnection({
      ...readInitialIdentityDraft("auth0"),
      issuer,
      clientId: "spa",
    }),
  ).rejects.toThrow("Multiple legacy");
  expect(readInitialIdentityDraft("better-auth").protocol).toBe("better-auth");
  expect(readInitialIdentityDraft("better-auth").issuer).toBe("");
  expect(signInMethods().providers).toEqual([legacy, another]);
});
