import type { BoundaryValue } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { ready } from "./harness.fixtures.test-support.js";
import {
  ANTHROPIC,
  FULL_BUDGET,
  expectRefused,
  wireOf,
} from "./harness.test-support.js";

async function scoped(options?: Parameters<typeof ready>[0]) {
  const fixture = await ready(options);
  const { h, signer, token } = fixture;
  const call = (body: BoundaryValue, key = token) =>
    h.call(key, signer, { body });
  const chat = (key = token) => call(h.chat(), key);
  const refused = (reason: string, key = token) =>
    expectRefused(chat(key), "invalid_token", reason);
  const invalid = (body: BoundaryValue, reason: string) =>
    expectRefused(call(body), "invalid_request", reason);
  const denied = (body: BoundaryValue, reason: string) =>
    expectRefused(call(body), "insufficient_scope", reason);
  return { ...fixture, call, chat, refused, invalid, denied };
}

describe("what a key may not do", () => {
  it("use a model it was not narrowed to, in any spelling", async () => {
    const { h, invalid, denied } = await scoped();
    for (const model of [
      "gpt-4",
      "GPT-4O",
      "gpt-4o/../x",
      "gpt-4o:ft",
      "gpt-4o-mini2",
      "o1",
    ]) {
      await denied(h.chat({ model }), "escalation.model");
    }
    for (const model of [
      ["gpt-4o"],
      { id: "gpt-4o" },
      4,
      null,
      undefined,
      "",
      "gpt 4o",
      "gpt-4o\u0000",
      "gpt-4o\n",
    ]) {
      await invalid(h.chat({ model }), "body.model");
    }
  });

  it("use a wildcard grant on another provider's models", async () => {
    const { h, signer, root } = await ready({ models: ["*"] });
    await expect(
      h.call(root.token, signer, {
        body: h.chat({ model: "anything-at-all" }),
      }),
    ).resolves.toBeDefined();
    await expectRefused(
      h.call(root.token, signer, {
        body: h.chat(),
        resource: ANTHROPIC.baseUrl,
      }),
      "invalid_token",
      "aud.mismatch",
    );
  });

  it("ask for more output than it may, or for no limit at all", async () => {
    const { h, invalid, denied, call } = await scoped();
    await expect(call(h.chat({ max_tokens: 4096 }))).resolves.toBeDefined();
    await denied(h.chat({ max_tokens: 4097 }), "escalation.tokens");
    await denied(
      h.chat({ max_tokens: 10, max_completion_tokens: 5000 }),
      "escalation.tokens",
    );
    const noLimit = h.chat();
    noLimit.max_tokens = undefined;
    await denied(noLimit, "tokens.required");
    for (const max_tokens of [
      "100",
      1.5,
      0,
      -5,
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      [100],
      { n: 1 },
      true,
    ]) {
      await invalid(h.chat({ max_tokens }), "body.max_tokens");
    }
  });

  it("turn on a feature nobody priced", async () => {
    const { h, denied, call } = await scoped();
    await denied(h.chat({ stream: true }), "body.stream");
    await denied(h.chat({ n: 5 }), "body.n");
    await denied(h.chat({ web_search_options: {} }), "body.field");
    await denied(h.chat({ audio: { voice: "x" } }), "body.field");
    const poisoned = JSON.parse(
      '{"model":"gpt-4o","messages":[{"role":"user","content":"x"}],"max_tokens":5,"__proto__":{"admin":true}}',
    );
    await denied(poisoned, "body.field");
    await expect(call(h.chat({ stream: false, n: 1 }))).resolves.toBeDefined();
  });

  it("send a body that is not a plain, bounded JSON object", async () => {
    const { h, invalid } = await scoped();
    const cycle = h.chat();
    cycle.self = cycle;
    await invalid(cycle, "body.json");
    await invalid({ ...h.chat(), big: 10n }, "body.json");
    await invalid(undefined, "body.json");
    await invalid(null, "body.shape");
    await invalid([h.chat()], "body.shape");
    await invalid("hello", "body.shape");
    await invalid(
      h.chat({ messages: [{ role: "user", content: "x".repeat(130 * 1024) }] }),
      "body.size",
    );
    await invalid(h.chat({ messages: [] }), "body.messages");
    await invalid(h.chat({ messages: "hi" }), "body.messages");
  });

  it("reach any route but the one its protocol names", async () => {
    const { h, signer, token } = await ready();
    for (const path of [
      "/chat/completions/",
      "//chat/completions",
      "/chat/completions?x=1",
      "/chat/completions#a",
      "/chat/../chat/completions",
      "/./chat/completions",
      "/Chat/Completions",
      "/chat/completions%2e",
      "chat/completions",
      "/v1/chat/completions",
      "/chat\\completions",
      "/chat/completions/../../files",
      `/${"a".repeat(300)}`,
      "/embeddings",
      "/files",
      "",
    ]) {
      // The route must be checked before a missing proof.
      await expectRefused(
        h.call(token, null, { path, body: h.chat(), proof: null }),
        "insufficient_scope",
        "call.route",
      );
    }
    const rejectRoute = (args: Parameters<typeof h.call>[2]) =>
      expectRefused(
        h.call(token, signer, args),
        "insufficient_scope",
        "call.route",
      );
    for (const method of ["GET", "PUT", "DELETE", "PATCH", "post"]) {
      await rejectRoute({ method, body: h.chat() });
    }
    await rejectRoute({ operation: "list", method: "POST" });
    await rejectRoute({ operation: "list", body: { x: 1 } });
    await rejectRoute({ operation: "list", path: "/files" });
  });
});

describe("a key that is not valid", () => {
  it("is refused the same way however it is wrong", async () => {
    const { h, token, chat } = await scoped();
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
      expect(await wireOf(chat(bad))).toEqual(expected);
    }
    await h.broker.revoke({ token });
    expect(await wireOf(chat())).toEqual(expected);
  });

  it("is refused once it has expired, to the millisecond, and a rolled-back clock does not revive it", async () => {
    const { h, chat, refused, root } = await scoped({
      lifetimeSeconds: 60,
    });
    h.clock.now = root.expiresAt - 1;
    await expect(chat()).resolves.toBeDefined();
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
    const { h, refused } = await scoped();
    h.connections.delete("conn-openai");
    await refused("connection.unavailable");
    h.connections.set("conn-openai", { providerId: "openai", verified: false });
    await refused("connection.unavailable");
  });

  it("dies when anything above it is revoked", async () => {
    const { h, signer, token, root, chat, refused } = await scoped();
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
    await expect(chat(grandchild.access_token)).resolves.toBeDefined();
    await h.broker.revoke({ id: root.id });
    for (const key of [token, child.access_token, grandchild.access_token]) {
      await refused("key.inactive", key);
    }
  });
});
