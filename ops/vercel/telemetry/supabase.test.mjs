import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import events from "./events.mjs";
import replays from "./replays.mjs";

const event = {
  session: randomUUID(),
  action: "start",
  sequence: 0,
  elapsed: 0,
  screen: "vault",
  ready: 200,
};
async function ingest(store, body = { store, event }) {
  const res = { setHeader() {}, end() {} };
  await events(
    {
      method: "POST",
      body,
      headers: {
        origin: "https://opensesame-labs.github.io",
        "content-type": "application/json",
        "content-length": JSON.stringify(body).length,
      },
    },
    res,
  );
  return res.statusCode;
}

async function read(store, method) {
  return replays(
    {
      method,
      body: { id: event.session },
      query: { store },
      headers: { "content-type": "application/json" },
    },
    {
      setHeader() {},
      status(code) {
        return { json: (body) => ({ code, body }) };
      },
    },
  );
}

test("a missing, unknown or failed provider never falls through to another store", async (t) => {
  t.mock.property(process, "env", {
    STORE_URL: "https://redis.example",
    STORE_TOKEN: "test",
    EVENT_KEY: "1".repeat(64),
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    return new Response(null, { status: 503 });
  });
  assert.equal(await ingest("supabase"), 503);
  assert.equal(await ingest("other"), 400);
  assert.equal((await read("unknown", "GET")).code, 400);
  assert.equal((await read("supabase", "POST")).code, 503);
  assert.deepEqual(calls, []);
  Object.assign(process.env, {
    RELAY_SUPABASE_URL: "https://example.supabase.co",
    RELAY_PUBLISHABLE_KEY: "sb_publishable_test",
    RELAY_TOKEN: "2".repeat(64),
  });
  assert.equal(await ingest("supabase"), 503);
  assert.deepEqual(calls, [
    "https://example.supabase.co/rest/v1/rpc/relay_write",
  ]);
});

test("only encrypted payloads reach Supabase and replay uses the same provider", async (t) => {
  const base = "https://example.supabase.co";
  t.mock.property(process, "env", {
    EVENT_KEY: "1".repeat(64),
    RELAY_SUPABASE_URL: base,
    RELAY_PUBLISHABLE_KEY: "sb_publishable_test",
    RELAY_TOKEN: "2".repeat(64),
  });
  let value;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["x-relay-token"], process.env.RELAY_TOKEN);
    const args = JSON.parse(init.body);
    if (url === `${base}/rest/v1/rpc/relay_write`) {
      assert.ok(!init.body.includes("vault"));
      value = args.payload;
      return Response.json(204);
    }
    if (url === `${base}/rest/v1/rpc/relay_list`) {
      assert.deepEqual(args, { window_minutes: 30, max_rows: 200 });
      return Response.json([]);
    }
    assert.equal(url, `${base}/rest/v1/rpc/relay_read`);
    assert.equal(args.sid, event.session);
    return Response.json([value]);
  });
  assert.equal(await ingest("supabase"), 204);
  assert.deepEqual(await read("supabase", "GET"), { code: 200, body: [] });
  assert.deepEqual(await read("supabase", "POST"), {
    code: 200,
    body: [event],
  });
});

test("isolated reports cannot take a replay slot or append to an existing replay", async (t) => {
  t.mock.property(process, "env", {
    STORE_URL: "https://redis.example",
    STORE_TOKEN: "test",
    EVENT_KEY: "1".repeat(64),
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({ result: 204 });
  });
  const report = { ...event, screen: "other" };
  assert.equal(
    await ingest("upstash", { store: "upstash", report: event }),
    400,
  );
  assert.equal(await ingest("upstash", { store: "upstash", report }), 204);
  assert.equal(await ingest("upstash"), 204);
  assert.equal(calls.length, 2);
  const [isolated, replay] = calls;
  assert.notEqual(isolated[4], event.session);
  assert.equal(replay[4], event.session);
  assert.match(isolated[6], /^reports:/);
  assert.match(replay[6], /^sessions:/);
  assert.deepEqual(isolated.slice(-2), [60, "report"]);
  assert.deepEqual(replay.slice(-2), [10, "replay"]);
});
