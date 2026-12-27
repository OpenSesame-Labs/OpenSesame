/** Real-broker regression for the MQTT credential and frame log boundary. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Aedes } from "aedes";
import { chromium } from "playwright";
import { build, createServer as createViteServer } from "vite";
import { WebSocketServer, createWebSocketStream } from "ws";
import { mqttPacketDebugGuard } from "./mqtt-packet-debug-plugin.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const pages = fileURLToPath(new URL("..", import.meta.url));
const carrier = fileURLToPath(
  new URL("../src/modules/sharing.live/carriers/mqtt.ts", import.meta.url),
);

/**
 * MQTT.js behind the carrier's shape. The app has its own MQTT client, so this
 * is the control: unguarded it leaks, which shows the capture would see a leak.
 */
const SDK_ENTRY = "mqtt-sdk-control";
const sdkPath = fileURLToPath(import.meta.resolve("mqtt/dist/mqtt.esm"));
const sdkControl = {
  name: SDK_ENTRY,
  enforce: "pre",
  // Vite hands a library entry over as a path under its root.
  resolveId: (id) => (id.endsWith(SDK_ENTRY) ? `\0${SDK_ENTRY}` : null),
  load: (id) =>
    id === `\0${SDK_ENTRY}`
      ? `import mqtt from ${JSON.stringify(sdkPath)};
export async function mqttCarrier({ url, username, password }, topic) {
  const client = await mqtt.connectAsync(url, { username, password, log() {} });
  await client.subscribeAsync(topic);
  return {
    listen: (tell) => client.on("message", (_topic, body) => tell(body.toString())),
    post: (frame) => client.publishAsync(topic, frame),
    close: () => client.end(true),
  };
}`
      : null,
};

async function compile(entry, guarded) {
  const result = await build({
    root: pages,
    configFile: false,
    logLevel: "error",
    plugins: [sdkControl, ...(guarded ? [mqttPacketDebugGuard(root)] : [])],
    build: {
      write: false,
      lib: { entry, formats: ["es"], fileName: "mqtt" },
      target: "es2022",
      minify: "terser",
    },
  });
  const first = Array.isArray(result) ? result[0] : result;
  const chunk = first.output.find((entry) => entry.type === "chunk");
  assert.ok(chunk, "the MQTT carrier built");
  return chunk.code;
}

async function capture(page, origin, moduleUrl, shouldLeak) {
  await page.addInitScript(() => {
    localStorage.setItem("debug", "*");
    window.__mqttLogs = [];
    for (const name of ["log", "debug", "warn", "info", "error"]) {
      const original = console[name];
      console[name] = (...args) => {
        for (const arg of args) {
          const seen = new WeakSet();
          const text = JSON.stringify(arg, (_key, value) => {
            if (ArrayBuffer.isView(value)) {
              return new TextDecoder().decode(value);
            }
            if (value?.type === "Buffer" && Array.isArray(value.data)) {
              return new TextDecoder().decode(new Uint8Array(value.data));
            }
            if (Object(value) === value) {
              if (seen.has(value)) return "[circular]";
              seen.add(value);
            }
            return value;
          });
          window.__mqttLogs.push(text ?? "");
        }
        original.apply(console, args);
      };
    }
  });
  await page.goto(origin);
  const received = await page.evaluate(
    async ({ moduleUrl, origin }) => {
      const { mqttCarrier } = await import(moduleUrl);
      const endpoint = new URL("/mqtt", origin);
      endpoint.protocol = "ws:";
      const connection = await mqttCarrier(
        {
          kind: "mqtt",
          url: endpoint.href,
          username: "synthetic-user-only",
          password: "synthetic-secret-only",
        },
        "test",
      );
      try {
        let receive;
        const delivery = new Promise((resolve) => {
          receive = resolve;
        });
        connection.listen((value) => receive(value));
        await connection.post("synthetic-frame-only");
        return await Promise.race([
          delivery,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("MQTT echo timed out")), 5000),
          ),
        ]);
      } finally {
        connection.close();
      }
    },
    { moduleUrl, origin },
  );
  assert.equal(received, "synthetic-frame-only");
  const log = (await page.evaluate(() => window.__mqttLogs)).join("\n");
  assert.equal(log.includes("synthetic-secret-only"), shouldLeak);
  assert.equal(log.includes("synthetic-user-only"), shouldLeak);
  assert.equal(log.includes("synthetic-frame-only"), shouldLeak);
}

test("MQTT debug logging cannot expose credentials or frames", {
  timeout: 90000,
}, async () => {
  const bundles = {};
  let authentications = 0;
  const dist = process.env.PAGES_MQTT_TEST_DIST
    ? resolve(root, process.env.PAGES_MQTT_TEST_DIST)
    : null;
  // The module the app imports when a session goes through a broker.
  const fullChunks = dist
    ? readdirSync(join(dist, "assets")).filter((name) =>
        /^mqtt-.*\.js$/.test(name),
      )
    : [];
  if (dist) assert.equal(fullChunks.length, 1, "the app emits one MQTT chunk");
  const server = createHttpServer((request, response) => {
    const asset = /^\/assets\/([a-zA-Z0-9_.-]+)$/.exec(request.url ?? "")?.[1];
    if (asset && dist) {
      try {
        const contents = readFileSync(join(dist, "assets", asset));
        response.writeHead(200, { "content-type": "text/javascript" });
        response.end(contents);
      } catch {
        response.writeHead(404);
        response.end();
      }
    } else if (request.url in bundles) {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(bundles[request.url]);
    } else {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<!doctype html><title>MQTT test</title>");
    }
  });
  const broker = await Aedes.createBroker({
    authenticate(_client, user, password, done) {
      const valid =
        user === "synthetic-user-only" &&
        password.toString() === "synthetic-secret-only";
      if (valid) authentications += 1;
      done(null, valid);
    },
  });
  let sockets;
  let browser;
  let dev;
  try {
    sockets = new WebSocketServer({
      server,
      path: "/mqtt",
      handleProtocols: (protocols) => (protocols.has("mqtt") ? "mqtt" : false),
    });
    sockets.on("connection", (socket) =>
      broker.handle(createWebSocketStream(socket)),
    );
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    bundles["/sdk.js"] = await compile(SDK_ENTRY, false);
    bundles["/sdk-guarded.js"] = await compile(SDK_ENTRY, true);
    bundles["/carrier.js"] = await compile(carrier, true);
    dev = await createViteServer({
      root: pages,
      configFile: false,
      logLevel: "error",
      plugins: [mqttPacketDebugGuard(root)],
      server: { host: "127.0.0.1", port: 0, cors: true },
    });
    await dev.listen();
    const devUrl = `http://127.0.0.1:${dev.httpServer.address().port}/src/modules/sharing.live/carriers/mqtt.ts`;
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    });
    const scenarios = [
      ["/sdk.js", true],
      ["/sdk-guarded.js", false],
      ["/carrier.js", false],
      [devUrl, false],
    ];
    if (dist) scenarios.push([`/assets/${fullChunks[0]}`, false]);
    for (const [url, shouldLeak] of scenarios) {
      const context = await browser.newContext();
      try {
        await capture(await context.newPage(), origin, url, shouldLeak);
      } finally {
        await context.close();
      }
    }
    assert.equal(authentications, scenarios.length);
  } finally {
    await browser?.close();
    await dev?.close();
    if (sockets) await new Promise((resolve) => sockets.close(resolve));
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await broker.close();
  }
});
