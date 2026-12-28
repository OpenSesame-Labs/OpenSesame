import assert from "node:assert/strict";
import { captureBrowserApis } from "./network-probes.mjs";

// HTTP transfers at the loopback server, including service worker traffic.
export const transfers = {
  boot: 73,
  seal: 435,
  features: 0,
  "External connectors": 0,
  "Access authority": 0,
  "Browser-local IAM": 0,
  Wallet: 4,
  "vault/": 0,
  "connections/": 0,
  "access/": 0,
  "identity/": 0,
  "wallet/": 0,
  "settings/": 0,
  "activity/": 0,
  lock: 1,
  unlock: 0,
  idle: 0,
};

// Routed contexts disable the browser cache and block service workers.
// Count all requests here, including scripts, stylesheets and font files.
// Each entry is [maximum requests, expected local documents, maximum fetches].
export const journeys = {
  static: {
    sections: [609, 2, 48],
    // At each redirect Chromium cancels pending module loads. Count the
    // complete setup and return legs plus both broker navigations.
    broker: [899, 2, 63],
    deepLink: [440, 2, 40],
    syncedBackup: [983, 3, 85],
    exportBackup: [325, 1, 28],
    restoreBackup: [306, 1, 27],
    importEnv: [305, 1, 27],
    cancelImport: [220, 1, 20],
  },
  auth: {
    guestMfa: [481, 2, 40],
    passkeyMfa: [342, 1, 28],
    protector: [624, 2, 55],
    passkey: [306, 1, 27],
    ctap2: [220, 1, 20],
    ctap2_1: [220, 1, 20],
  },
  reset: { passwordReset: [353, 1, 29] },
};

export function checkBudget(name, count, limit) {
  assert.ok(
    Number.isSafeInteger(limit) && limit >= 0,
    `Missing request budget for ${name}`,
  );
  console.log(`Network ${name} — ${count}/${limit}`);
  assert.ok(
    count <= limit,
    `${name} exceeded its request budget (${count} > ${limit})`,
  );
}

export async function monitorTransport(context) {
  const violations = [];
  context.on("console", (message) => {
    if (message.text().startsWith("network-probe: bypassed "))
      violations.push("raw network API");
  });
  const watchSockets = (page) =>
    page.on("websocket", () => violations.push("unexpected WebSocket"));
  context.on("page", watchSockets);
  for (const page of context.pages()) watchSockets(page);
  await context.addInitScript(captureBrowserApis);
  return () =>
    assert.deepEqual(violations, [], "Transport bypass or unexpected socket");
}

// Browser reset checks that the app can reload before erasing storage.
function isResetProbe(name, request, scope) {
  return (
    name === "syncedBackup" &&
    request.resourceType() === "fetch" &&
    request.method() === "HEAD" &&
    request.url() === scope
  );
}

// Only retain counts and operation categories. A failing auth journey must
// never put a callback URL, query parameters or request body in CI logs.
export function routedBudgets(group, origin, base) {
  const limits = journeys[group];
  const pending = new Set(Object.keys(limits));
  const checks = [];
  const phases = new WeakMap();
  async function watch(name, context) {
    assert.ok(
      pending.delete(name),
      `Unknown or repeated network journey ${name}`,
    );
    const [max, expected, maxFetches] = limits[name];
    const prior = phases.get(context);
    if (prior) context.off("request", prior.count);
    const transport = prior?.transport ?? (await monitorTransport(context));
    const broker = new Map(
      name === "broker"
        ? [
            ["GET /authorize", 2],
            ["POST /token", 1],
            ["POST /session/check", 1],
            ["GET /.well-known/jwks.json", 1],
          ]
        : [],
    );
    let total = 0;
    let docs = 0;
    let configs = 0;
    let fetches = 0;
    let unexpected = 0;
    let resetProbes = 0;
    const count = (request) => {
      const url = new URL(request.url());
      if (url.protocol === "blob:" || url.protocol === "data:") return;
      total++;
      const type = request.resourceType();
      fetches += Number(type === "fetch");
      if (isResetProbe(name, request, origin + base)) resetProbes++;
      else if (url.origin === "https://shoo.dev") {
        const key = `${request.method()} ${url.pathname}`;
        const left = broker.get(key);
        if (left) broker.set(key, left - 1);
        else unexpected++;
      } else if (url.origin !== origin || request.method() !== "GET")
        unexpected++;
      else if (type === "document") docs++;
      else if (
        type === "fetch" &&
        url.href === `${origin}${base}os-runtime-config.json`
      )
        configs++;
      else if (
        type === "fetch" &&
        url.href.startsWith(`${origin}${base}assets/generated-data/`) &&
        /^[a-z0-9-]+-[a-zA-Z0-9_-]{8,}\.json$/.test(
          url.href.slice(`${origin}${base}assets/generated-data/`.length),
        )
      )
        return;
      else if (
        !["script", "stylesheet", "font", "image", "manifest"].includes(type)
      )
        unexpected++;
    };
    phases.set(context, { count, transport });
    context.on("request", count);
    checks.push(() => {
      transport();
      checkBudget(name, total, max);
      // Script cancellation must never give API calls extra room.
      checkBudget(`${name} fetches`, fetches, maxFetches);
      assert.equal(unexpected, 0, `${name} made an unapproved request`);
      if (name === "syncedBackup")
        assert.equal(resetProbes, 1, "Expected one reset probe");
      assert.equal(docs, expected, `${name} document count`);
      assert.equal(
        configs,
        docs,
        `${name} needs one configuration read per document`,
      );
    });
  }
  return {
    watch,
    finish() {
      assert.deepEqual([...pending], [], "Missing network journeys");
      for (const check of checks) check();
    },
  };
}
