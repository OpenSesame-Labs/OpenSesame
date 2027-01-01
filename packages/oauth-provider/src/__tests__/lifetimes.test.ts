/**
 * The lifetimes and token policies this provider decided on are the ones
 * oidc-provider's defaults gave, now written down (lifetimes.ts).
 */
import { overlapCast } from "@opensesame/os-domain";
import type { KoaContext } from "oidc-provider";
import { describe, expect, it } from "vitest";
import {
  introspectionAllowed,
  revocationAllowed,
  ARTIFACT_LIFETIMES as ttl,
} from "../lifetimes.js";

const koa = <T>(value: T): KoaContext => overlapCast(value);
const HOUR = 3600;
const DAY = 24 * HOUR;

describe("ARTIFACT_LIFETIMES", () => {
  const browser = koa({ applicationType: "web", clientAuthMethod: "none" });
  const unbound = koa({ isSenderConstrained: () => false });
  it("keeps the lifetimes the library defaulted to", () => {
    expect(ttl.AuthorizationCode).toBe(60);
    expect(ttl.DeviceCode).toBe(600);
    expect(ttl.IdToken).toBe(HOUR);
    expect(ttl.Interaction).toBe(HOUR);
    expect(ttl.Session).toBe(14 * DAY);
    expect(ttl.Grant).toBe(14 * DAY);
  });

  it("gives an access token an hour, or its resource server's own lifetime", () => {
    expect(ttl.AccessToken(koa({}), koa({}))).toBe(HOUR);
    expect(
      ttl.AccessToken(
        koa({}),
        koa({ resourceServer: { accessTokenTTL: 300 } }),
      ),
    ).toBe(300);
  });

  it("never lets an unbound browser refresh token outlive the one it rotated", () => {
    const rotated = koa({
      oidc: { entities: { RotatedRefreshToken: { remainingTTL: 42 } } },
    });
    const bound = koa({ isSenderConstrained: () => true });

    expect(ttl.RefreshToken(rotated, unbound, browser)).toBe(42);
    expect(ttl.RefreshToken(rotated, bound, browser)).toBe(14 * DAY);
    expect(ttl.RefreshToken(koa({}), unbound, browser)).toBe(14 * DAY);
  });

  it("gives a refresh token made outside a request the full lifetime", () => {
    expect(ttl.RefreshToken(undefined, unbound, browser)).toBe(14 * DAY);
  });
});

const publicClient = koa({ clientId: "spa", clientAuthMethod: "none" });
const token = (clientId: string) => koa({ clientId });
const api = (clientAuthMethod: string) =>
  koa({ clientId: "api", clientAuthMethod });
describe("introspectionAllowed", () => {
  const inspect = (owner: string) =>
    introspectionAllowed(koa({}), publicClient, token(owner));
  it("lets a public client read only its own tokens", async () => {
    await expect(inspect("spa")).resolves.toBe(true);
    await expect(inspect("other")).resolves.toBe(false);
  });

  it("lets a client that authenticates read any token", async () => {
    await expect(
      introspectionAllowed(koa({}), api("client_secret_basic"), token("other")),
    ).resolves.toBe(true);
  });
});

describe("revocationAllowed", () => {
  for (const [name, owner, allowed] of [
    ["revokes a client's own token", "spa", true],
    [
      "answers a public client's guess as if it worked, and revokes nothing",
      "other",
      false,
    ],
  ] as const) {
    it(name, async () => {
      await expect(
        revocationAllowed(koa({}), publicClient, token(owner)),
      ).resolves.toBe(allowed);
    });
  }

  it("refuses a client that authenticates outright", async () => {
    await expect(
      revocationAllowed(koa({}), api("private_key_jwt"), token("other")),
    ).rejects.toMatchObject({
      message: "invalid_request",
      error_description:
        "client is not authorized to revoke the presented token",
    });
  });
});
