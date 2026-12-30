import assert from "node:assert/strict";
import { test } from "node:test";
import replays from "./replays.mjs";

async function get(query) {
  const headers = new Map();
  const res = {
    setHeader: (key, value) => headers.set(key, value),
    status(code) {
      return { json: (body) => ({ code, body, headers }) };
    },
  };
  return replays({ method: "GET", query }, res);
}

test("the storage check reports missing setup without returning credentials", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("missing configuration must stay offline"),
  );
  t.mock.property(process, "env", {});
  const result = await get({});
  assert.equal(result.code, 503);
  assert.equal(result.headers.get("X-Relay-Storage"), "unconfigured");
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
});

test("the dashboard can narrow the window but never extend retention", async (t) => {
  t.mock.property(process, "env", {
    STORE_URL: "https://redis.example",
    STORE_TOKEN: "synthetic",
    EVENT_KEY: "0".repeat(64),
  });
  t.mock.method(Date, "now", () => 2000000);
  const commands = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    commands.push(JSON.parse(init.body));
    return Response.json({ result: [] });
  });
  for (const query of [
    { limit: "201" },
    { minutes: "60" },
    { limit: ["25"] },
    { minutes: "-1" },
  ]) {
    assert.equal((await get(query)).code, 400);
  }
  assert.equal(commands.length, 0);
  assert.equal((await get({ minutes: "5", limit: "25" })).code, 200);
  assert.equal((await get({})).code, 200);
  assert.deepEqual(commands, [
    [
      "ZREVRANGEBYSCORE",
      "timelines",
      "+inf",
      "(1700000",
      "WITHSCORES",
      "LIMIT",
      0,
      25,
    ],
    [
      "ZREVRANGEBYSCORE",
      "timelines",
      "+inf",
      "(200000",
      "WITHSCORES",
      "LIMIT",
      0,
      200,
    ],
  ]);
});

test("provider discovery lists only ready stores without reading sessions", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected read"));
  t.mock.property(process, "env", {
    RELAY_SUPABASE_URL: "https://example.supabase.co",
    RELAY_PUBLISHABLE_KEY: "sb_publishable_test",
    RELAY_TOKEN: "2".repeat(64),
    EVENT_KEY: "1".repeat(64),
  });
  const list = () => get({ providers: "1" });
  assert.deepEqual((await list()).body, ["supabase"]);
  delete process.env.RELAY_TOKEN;
  assert.deepEqual((await list()).body, []);
});
