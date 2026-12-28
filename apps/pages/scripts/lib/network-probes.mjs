import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { defaultWorkers } from "../shared-worker-plans.mjs";

// Playwright installs this in each document before the first module runs.
// Keep original functions inside the test closure, never on the public API.
export function captureBrowserApis() {
  // The default transport calls native APIs synchronously. Catch references
  // saved before installation and invoked directly, even on the first load.
  function watch(owner, name) {
    let depth = 0;
    function wrap(fn, entering) {
      function invoke(call, args) {
        if (!entering && !depth) {
          console.error(`network-probe: bypassed ${name}`);
          throw new Error(`raw ${name} outside transport`);
        }
        if (entering) depth++;
        try {
          return call(...args);
        } finally {
          if (entering) depth--;
        }
      }
      return new Proxy(fn, {
        apply: (...args) => invoke(Reflect.apply, args),
        construct: (...args) => invoke(Reflect.construct, args),
      });
    }
    const original = wrap(owner[name], false);
    let current = original;
    Object.defineProperty(owner, name, {
      configurable: true,
      get: () => current,
      set: (adapter) => {
        current = wrap(adapter, true);
      },
    });
    return original;
  }
  const originals = new Map();
  const targets = [
    [navigator, ["sendBeacon"]],
    [
      window,
      [
        "fetch",
        "open",
        "WebSocket",
        "EventSource",
        "WebTransport",
        "RTCPeerConnection",
        "Worker",
        "SharedWorker",
        "XMLHttpRequest",
        "TCPSocket",
        "TCPServerSocket",
        "UDPSocket",
      ],
    ],
  ];
  for (const [owner, names] of targets) {
    for (const name of names) {
      if (owner[name] != null) originals.set(name, watch(owner, name));
    }
  }
  window.checkNetworkInstallation = () => {
    const missing = [];
    for (const [owner, names] of targets) {
      for (const name of names) {
        if (
          originals.has(name) &&
          (owner[name] === originals.get(name) || owner[name] == null)
        )
          missing.push(name);
      }
    }
    return missing;
  };
}

// Probe after measuring the user journey. These synthetic reads do not count
// against its budget. No provider credentials or SDK commands are involved.
export async function probeTransports(page, dist, href) {
  assert.deepEqual(
    await page.evaluate(() => window.checkNetworkInstallation()),
    [],
  );
  const controller = await page.evaluate(
    () => navigator.serviceWorker.controller?.scriptURL,
  );
  const sw = page
    .context()
    .serviceWorkers()
    .find((worker) => worker.url() === controller);
  assert.ok(sw, "expected an active core service worker");
  const probe = new URL("icon.svg?transport-probe", href).href;
  // A cache.add(), direct browser fallback or early captured raw fetch would
  // reach the server without going through this worker's installed transport.
  await sw.evaluate((url) => {
    const send = self.fetch;
    let calls = 0;
    self.fetch = (input, init) => {
      if (input.url === url && input.destination === "image") calls++;
      return send(input, init);
    };
    self.finishNetworkProbe = () => {
      self.fetch = send;
      self.finishNetworkProbe = undefined;
      return calls;
    };
  }, probe);
  await page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
  }, probe);
  assert.equal(
    await sw.evaluate(() => self.finishNetworkProbe()),
    1,
    "image bypassed worker transport",
  );

  const assets = readdirSync(join(dist, "assets"));
  for (const { name } of defaultWorkers(dist)) {
    const entry = assets.find(
      (file) => file.startsWith(`${name}-`) && file.endsWith(".js"),
    );
    assert.ok(entry, `missing worker ${name}`);
    const url = new URL(`assets/${entry}`, href).href;
    // Install this route after measuring. The context also sees requests
    // forwarded by the controlling worker. No blob permission is needed.
    const probeUrl = new URL(`network-probe-${name}.js`, href).href;
    await page.context().route(probeUrl, (route) =>
      route.fulfill({
        contentType: "text/javascript",
        headers: { "Cache-Control": "no-store" },
        body: `const rawFetch = self.fetch, rawSocket = self.WebSocket;
          await import(${JSON.stringify(url)});
          self.postMessage(self.fetch !== rawFetch && self.WebSocket !== rawSocket);`,
      }),
    );
    const installed = await page.evaluate(async (entry) => {
      const worker = new Worker(entry, { type: "module" });
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("worker startup timeout")),
            15000,
          );
          worker.onmessage = (event) => {
            clearTimeout(timer);
            resolve(event.data);
          };
          worker.onerror = (event) => {
            clearTimeout(timer);
            reject(new Error(event.message || "worker startup failed"));
          };
        });
      } finally {
        worker.terminate();
      }
    }, probeUrl);
    assert.equal(installed, true, `${name} retained native network globals`);
  }
}
