import { describe, expect, it } from "vitest";
import { ready } from "./harness.fixtures.test-support.js";
import { FULL_BUDGET, expectRefused, wireOf } from "./harness.test-support.js";

async function keyFixture(options?: Parameters<typeof ready>[0]) {
  const fixture = await ready(options);
  const { h, signer, token } = fixture;
  const call = (key = token) => h.call(key, signer, { body: h.chat() });
  const refused = (reason: string, key = token) =>
    expectRefused(call(key), "invalid_token", reason);
  return { ...fixture, call, refused };
}

describe("a key that is not valid", () => {
  it("is refused the same way however it is wrong", async () => {
    const { h, token, call } = await keyFixture();
    const expected = {
      error: "invalid_token",
      error_description: "The key is not valid.",
    };
    for (const bad of [
      "",
      "osk_",
      `osk_${"A".repeat(42)}`,
      `osk_${"A".repeat(44)}`,
      `sk-${"A".repeat(48)}`,
      `osk_${"!".repeat(43)}`,
      `osk_${"A".repeat(43)}`,
    ]) {
      expect(await wireOf(call(bad))).toEqual(expected);
    }
    await h.broker.revoke({ token });
    expect(await wireOf(call())).toEqual(expected);
  });

  it("is refused once it has expired, to the millisecond, and a rolled-back clock does not revive it", async () => {
    const { h, call, refused, root } = await keyFixture({
      lifetimeSeconds: 60,
    });
    h.clock.now = root.expiresAt - 1;
    await expect(call()).resolves.toBeDefined();
    h.clock.now = root.expiresAt;
    await refused("key.inactive");
    h.clock.now = root.expiresAt - 30_000;
    await refused("key.inactive");
  });

  it("belongs to the client it was issued to, and no other", async () => {
    const { h, signer, token } = await ready();
    await expectRefused(
      h.call(token, signer, { body: h.chat(), clientId: "app-2" }),
      "invalid_token",
      "key.foreign_client",
    );
  });

  it("dies with its connection", async () => {
    const { h, refused } = await keyFixture();
    h.connections.delete("conn-openai");
    await refused("connection.unavailable");
    h.connections.set("conn-openai", { providerId: "openai", verified: false });
    await refused("connection.unavailable");
  });

  it("dies when anything above it is revoked", async () => {
    const { h, signer, token, root, call, refused } = await keyFixture();
    const child = await h.exchange(
      token,
      { models: ["gpt-4o"], actions: ["model.invoke"], budget: FULL_BUDGET },
      { signer },
    );
    const grandchild = await h.exchange(
      child.access_token,
      {
        models: ["gpt-4o"],
        actions: ["model.invoke"],
        budget: { ...FULL_BUDGET, requests: 5 },
      },
      { signer },
    );
    await expect(call(grandchild.access_token)).resolves.toBeDefined();
    await h.broker.revoke({ id: root.id });
    for (const key of [token, child.access_token, grandchild.access_token]) {
      await refused("key.inactive", key);
    }
  });
});
