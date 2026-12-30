import { afterEach, describe, expect, it } from "vitest";
import { nativeBrowserOAuthPolicy } from "./native-browser-policy.js";
import {
  captureOAuthCarrier,
  nativeOAuthCarrierFixture,
} from "./native-oauth-carrier.test-support.js";
import { nativeOAuthClientFixture } from "./native-oauth-client.test-support.js";
import {
  type NativeOAuthClientOwner,
  assertNativeOAuthClientPolicy,
  beginNativeOAuthClient,
  configureNativeOAuthClient,
} from "./native-oauth-client-config.js";
import { exchangeNativeOAuthClient } from "./native-oauth-client-exchange.js";
import { oauthMcpFixture } from "./native-oauth-mcp.test-support.js";
import {
  invokeNativeOAuthMcpTool,
  verifyNativeOAuthMcpResource,
} from "./native-oauth-mcp-operations.js";
import { verifyNativeOAuthResource } from "./native-oauth-resource.js";
import { requireNativeOAuthRecord } from "./native-oauth-session.js";

const closing: (() => Promise<void>)[] = [];
function track<T extends { close: () => Promise<void> }>(fixture: T): T {
  closing.push(fixture.close);
  return fixture;
}

const pending: Promise<unknown>[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  await Promise.allSettled(pending.splice(0));
});
async function authorization(
  id: string,
  owner: NativeOAuthClientOwner,
  state: { challenge: string },
) {
  const url = new URL(await beginNativeOAuthClient(id, owner));
  state.challenge = url.searchParams.get("code_challenge") ?? "";
  return new URLSearchParams({
    native_state: url.searchParams.get("state") ?? "",
    native_code: "one-use-code",
  }).toString();
}
it("exchanges and consumes a real HTTPS resource with the captured carrier, then refuses a withdrawn route before another read", async () => {
  const f = track(await nativeOAuthCarrierFixture());
  const saved = await configureNativeOAuthClient(f.input, f.owner);
  await exchangeNativeOAuthClient(
    await authorization(saved.connectionId, f.owner, f.state),
    f.owner,
  );
  const verified = await verifyNativeOAuthResource(saved.connectionId, f.owner);
  expect(verified.view.status).toBe("connected");
  expect(verified.body).toEqual({
    projects: [{ id: "project-42", name: "Actual configured project" }],
  });
  expect(f.requests.map((row) => row.path)).toEqual(["/token", "/resource"]);
  f.withdrawRoute();
  await expect(
    verifyNativeOAuthResource(saved.connectionId, f.owner),
  ).rejects.toThrow();
  expect(f.requests).toHaveLength(2);
  expect(f.capture).toHaveBeenCalledTimes(1);
});
it("runs an actual HTTPS MCP primary tool operation through the captured owner and refuses stale origin support", async () => {
  const f = await oauthMcpFixture("client_secret_basic");
  const captured = captureOAuthCarrier(
    f.owner,
    new URL(f.input.parameters.token_endpoint ?? "").origin,
  );
  closing.push(async () => {
    captured.close();
    await f.close();
  });
  const input = {
    ...f.input,
    providerId: "resend",
    parameters: { ...f.input.parameters, resource_protocol: "mcp" },
  };
  const saved = await configureNativeOAuthClient(input, captured.owner);
  await exchangeNativeOAuthClient(
    await authorization(saved.connectionId, captured.owner, f.state),
    captured.owner,
  );
  await verifyNativeOAuthMcpResource(saved.connectionId, captured.owner);
  await expect(
    invokeNativeOAuthMcpTool(
      saved.connectionId,
      "echo",
      { text: "captured native policy" },
      captured.owner,
    ),
  ).resolves.toMatchObject({
    structuredContent: { echo: "Actual MCP: captured native policy" },
  });
  const before = f.rows.length;
  captured.withdrawRoute();
  await expect(
    invokeNativeOAuthMcpTool(
      saved.connectionId,
      "echo",
      { text: "must refuse" },
      captured.owner,
    ),
  ).rejects.toThrow();
  expect(f.rows).toHaveLength(before);
  expect(captured.capture).toHaveBeenCalledTimes(1);
  expect(f.faults).toEqual([]);
});
it.each(["authorization", "owner"] as const)(
  "an already-sent credential mutation settles into the original durable journal after %s withdrawal",
  async (cause) => {
    const f = track(await nativeOAuthCarrierFixture());
    const saved = await configureNativeOAuthClient(f.input, f.owner);
    const search = await authorization(saved.connectionId, f.owner, f.state);
    f.state.hold = true;
    const operation = exchangeNativeOAuthClient(search, f.owner);
    pending.push(operation);
    const refused = expect(operation).rejects.toThrow();
    await f.entered.promise;
    if (cause === "authorization") f.authorization.abort();
    else f.controller.abort();
    f.release.resolve();
    await refused;
    const record = requireNativeOAuthRecord(saved.connectionId);
    expect(f.state.issued).toBe(1);
    expect(f.requests).toHaveLength(1);
    expect(record.privateState.grants).toEqual({});
    expect(record.privateState.recovery[0]?.grant?.accessToken).toBe(
      "issued-access-1",
    );
    await expect(
      beginNativeOAuthClient(saved.connectionId, f.owner),
    ).rejects.toThrow();
    expect(f.capture).toHaveBeenCalledTimes(1);
    expect(f.requests).toHaveLength(1);
  },
);

it("configures and begins a browser-refused provider only through the one captured carrier covering both exact targets", async () => {
  const f = track(await nativeOAuthCarrierFixture());
  expect(nativeBrowserOAuthPolicy("resend").available).toBe(false);
  const saved = await configureNativeOAuthClient(f.input, f.owner);
  expect(
    assertNativeOAuthClientPolicy(saved.configuration, f.owner).resource,
  ).toBe(f.state.resource);
  expect(
    new URL(await beginNativeOAuthClient(saved.connectionId, f.owner)).origin,
  ).toBe(new URL(f.state.resource).origin);
  expect(f.owner.transport.signal).toBe(f.sourceSignal);
  expect(f.capture).toHaveBeenCalledTimes(1);
  expect(f.owner.transport.supportsNativeOrigin).toBeTypeOf("function");
  expect(f.requests).toEqual([]);
});
it("keeps ordinary direct transport and incomplete configured native target coverage refused before custody or network", async () => {
  const direct = track(await nativeOAuthClientFixture());
  await expect(
    configureNativeOAuthClient(
      { ...direct.input, providerId: "resend" },
      direct.owner,
    ),
  ).rejects.toThrow();
  expect(direct.requests).toEqual([]);
  const f = track(await nativeOAuthCarrierFixture());
  const withoutResource = Object.fromEntries(
    Object.entries(f.input.parameters).filter(([key]) => key !== "resource"),
  );
  for (const parameters of [
    withoutResource,
    { ...withoutResource, resource: "https://unapproved.example/resource" },
  ]) {
    await expect(
      configureNativeOAuthClient({ ...f.input, parameters }, f.owner),
    ).rejects.toThrow();
  }
  expect(f.requests).toEqual([]);
  expect(f.capture).toHaveBeenCalledTimes(1);
});
it.each(["authorization", "route", "owner"] as const)(
  "an original %s withdrawal cannot be revived by a later policy projection",
  async (cause) => {
    const f = track(await nativeOAuthCarrierFixture());
    const saved = await configureNativeOAuthClient(f.input, f.owner);
    if (cause === "authorization") f.authorization.abort();
    else if (cause === "route") f.withdrawRoute();
    else f.controller.abort();
    await expect(
      beginNativeOAuthClient(saved.connectionId, f.owner),
    ).rejects.toThrow();
    expect(() =>
      assertNativeOAuthClientPolicy(saved.configuration, f.owner),
    ).toThrow();
    expect(f.capture).toHaveBeenCalledTimes(1);
    expect(f.requests).toEqual([]);
  },
);

describe("Google account-only OAuth configuration", () => {
  it("refuses broader permissions before authorization", async () => {
    const fixture = track(await nativeOAuthClientFixture("none"));
    fixture.input.providerId = "google-drive";
    fixture.input.requestedScopes.user = [
      "openid",
      "email",
      "https://www.googleapis.com/auth/drive.readonly",
    ];
    Object.assign(fixture.input.parameters, {
      issuer: "https://accounts.google.com",
      authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      token_endpoint: "https://oauth2.googleapis.com/token",
      resource: "https://www.googleapis.com/oauth2/v3/userinfo",
    });
    await expect(
      configureNativeOAuthClient(fixture.input, fixture.owner),
    ).rejects.toMatchObject({ code: "scope" });
    expect(fixture.requests).toHaveLength(0);
  });
});
