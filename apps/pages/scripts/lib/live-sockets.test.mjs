import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "vitest";
import { WebSocket } from "ws";
import { startMqttBroker } from "./live-carriers.mjs";
import {
  cutWhileLeaving,
  leavesOnClose,
  openTo,
  ownerLeaves,
  ownerReleases,
  released,
} from "./live-sockets.mjs";

/** A page's socket as Playwright describes it: a url and whether it closed. */
function socket(url) {
  const made = {
    closed: false,
    url: () => url,
    isClosed: () => made.closed,
  };
  return made;
}

test("names only the open sockets that go to the host", () => {
  const near = socket("wss://127.0.0.1:4001/");
  const gone = socket("wss://127.0.0.1:4001/");
  const far = socket("wss://127.0.0.1:4002/");
  gone.closed = true;
  assert.deepEqual(openTo([near, gone, far], "127.0.0.1:4001"), [near]);
});

test("waits for a close handshake that is still going, then reports none", async () => {
  const closing = socket("wss://127.0.0.1:4001/");
  setTimeout(() => {
    closing.closed = true;
  }, 60);
  const started = Date.now();
  const left = await released([closing], "127.0.0.1:4001", 2000);
  assert.deepEqual(left, []);
  assert.ok(Date.now() - started >= 50, "it did not wait for the close");
});

test("does not wait at all when nothing is open to the host", async () => {
  const started = Date.now();
  const left = await released([socket("wss://elsewhere:1/")], "127.0.0.1:4001");
  assert.deepEqual(left, []);
  assert.ok(Date.now() - started < 100);
});

test("gives up after the time it was given, and says what stayed open", async () => {
  const stuck = socket("wss://127.0.0.1:4001/");
  const left = await released([stuck], "127.0.0.1:4001", 80);
  assert.deepEqual(left, ["wss://127.0.0.1:4001/"]);
});

test("the owner is released from a carrier once its sockets to it are closed", async () => {
  const held = [socket("wss://127.0.0.1:4001/")];
  const owner = { released: (host, ms) => released(held, host, ms) };
  setTimeout(() => {
    held[0].closed = true;
  }, 60);
  assert.deepEqual(
    await ownerReleases(owner, { url: "wss://127.0.0.1:4001/" }),
    [],
  );
  assert.equal(held[0].closed, true);
});

test("a carrier with no address is nothing the owner holds a socket to", async () => {
  const owner = {
    released: () => {
      throw new Error("asked a page about a carrier with no address");
    },
  };
  assert.deepEqual(await ownerReleases(owner, { url: "" }), []);
});

const CUT =
  '[JavaScript Error: "The connection to ws://127.0.0.1:4001/ was interrupted while the page was loading." {file: "https://a.test/live-mqtt.js" line: 1}]';

test("a socket cut while the owner leaves its carrier is expected, and only then", () => {
  const leaving = new Set();
  const owner = { leaves: (host) => leaving.add(host) };
  assert.equal(cutWhileLeaving(CUT, leaving), false);
  ownerLeaves(owner, { url: "ws://127.0.0.1:4002/" });
  assert.equal(cutWhileLeaving(CUT, leaving), false, "another carrier");
  ownerLeaves(owner, { url: "ws://127.0.0.1:4001/" });
  assert.equal(cutWhileLeaving(CUT, leaving), true);
  assert.equal(cutWhileLeaving(`TypeError: ${CUT}`, leaving), false);
});

test("leaving a carrier with no address names no host", () => {
  ownerLeaves(
    {
      leaves: () => {
        throw new Error("named a host for a carrier with no address");
      },
    },
    { url: "" },
  );
});

test("a page being closed leaves the servers it still holds a socket to", async () => {
  const leaving = new Set();
  const closes = [];
  const context = { close: async (options) => closes.push(options) };
  const socket = (url, closed) => ({ url: () => url, isClosed: () => closed });
  leavesOnClose(
    context,
    [
      socket("ws://127.0.0.1:4001/", false),
      socket("ws://127.0.0.1:4002/", true),
    ],
    leaving,
  );
  assert.equal(cutWhileLeaving(CUT, leaving), false, "not before the close");
  await context.close({ reason: "done" });
  assert.deepEqual(closes, [{ reason: "done" }]);
  assert.deepEqual([...leaving], ["127.0.0.1:4001"]);
  assert.equal(cutWhileLeaving(CUT, leaving), true);
});

test("the walk's MQTT broker answers a client's goodbye with a clean close", async () => {
  const broker = await startMqttBroker();
  try {
    const client = new WebSocket(broker.url, "mqtt");
    await once(client, "open");
    // CONNECT (MQTT 3.1.1, clean session, client id "a"), then CONNACK.
    client.send(Buffer.from("100d00044d5154540402003c000161", "hex"));
    await once(client, "message");
    client.send(Buffer.from("e000", "hex"));
    const [code] = await once(client, "close");
    assert.notEqual(code, 1006, "the connection was cut, not closed");
  } finally {
    await broker.stop();
  }
});
