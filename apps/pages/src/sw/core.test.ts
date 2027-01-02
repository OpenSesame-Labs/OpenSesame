import { describe, expect, it } from "vitest";
import { cacheName } from "./cache-names.js";
import { type CoreWorkerOptions, installCoreWorker } from "./core.js";
import { installPushHandlers } from "./push-handlers.js";
import { FakeWorkerEnv, navigateTo, workerScript } from "./test-env.js";
import { MAIN_JS, RELEASE_ID, RELEASE_MANIFEST } from "./test-fixtures.js";

const SCOPE_PATH = "/OpenSesame/";
const CURRENT = cacheName(SCOPE_PATH, RELEASE_ID, "core-only");
const OLD = cacheName(SCOPE_PATH, "old000", "core-only");
const OLD_STAGING = cacheName(SCOPE_PATH, "old000", "staging");
const FOREIGN_APP = "other-app-cache";
const FOREIGN_SCOPE = cacheName("/other-scope/", "zzz", "core-only");

function coreWorker(
  env: FakeWorkerEnv,
  options: Partial<CoreWorkerOptions> = {},
) {
  return installCoreWorker(env.sw, {
    variant: "core-only",
    manifest: RELEASE_MANIFEST,
    caches: env.caches,
    fetch: env.fetch,
    ...options,
  });
}

describe("core worker listener table (PWA-01)", () => {
  const coreEvents = ["activate", "fetch", "install", "message"];
  it("registers no push or notificationclick handler", () => {
    const env = new FakeWorkerEnv();
    coreWorker(env);
    expect(env.listenerTypes()).toEqual(coreEvents);
  });

  it("the push variant adds exactly the two push handlers", () => {
    const env = new FakeWorkerEnv();
    coreWorker(env, { variant: "push" });
    installPushHandlers(env.sw);
    expect(env.listenerTypes()).toEqual([
      ...coreEvents,
      "notificationclick",
      "push",
    ]);
  });
});

describe("install", () => {
  it("precaches only the shell into the release cache and skips waiting", async () => {
    const env = new FakeWorkerEnv();
    const shell = env.serve("index.html", "SHELL");
    env.serve(MAIN_JS, "js");
    const worker = coreWorker(env);
    await env.install();
    expect(worker.ctx.releaseId).toBe(RELEASE_ID);
    expect(worker.ctx.releaseCacheName).toBe(CURRENT);
    expect(env.fetched).toEqual([shell]);
    const cache = await env.cacheStorage.open(CURRENT);
    expect(cache.urls()).toEqual([shell]);
    expect(env.skipWaitingCalls).toBe(1);
  });

  it("uses the injected transport for the install read as well as runtime reads", async () => {
    const env = new FakeWorkerEnv();
    const requests: string[] = [];
    coreWorker(env, {
      fetch: async (request) => {
        requests.push(request instanceof Request ? request.url : request);
        return new Response("adapter");
      },
    });
    await env.install();
    const url = new URL("index.html", env.scope).href;
    const cached = await (await env.cacheStorage.open(CURRENT)).match(url);
    expect(await cached?.text()).toBe("adapter");
    expect(requests).toEqual([url]);
    expect(env.fetched).toEqual([]);
  });

  it("does not fail install when the shell cannot be saved", async () => {
    const env = new FakeWorkerEnv();
    env.offline("index.html");
    coreWorker(env);
    await expect(env.install()).resolves.toBeUndefined();
    expect(env.skipWaitingCalls).toBe(1);
  });
});

describe("activate cleanup (PWA-04)", () => {
  async function seeded(): Promise<FakeWorkerEnv> {
    const env = new FakeWorkerEnv();
    await env.cacheStorage.seed(FOREIGN_APP, { "https://example.test/x": "x" });
    await env.cacheStorage.seed(FOREIGN_SCOPE, {
      "https://example.test/other-scope/index.html": "o",
    });
    await env.cacheStorage.seed(OLD, {
      "https://example.test/OpenSesame/index.html": "OLD SHELL",
    });
    await env.cacheStorage.seed(OLD_STAGING, {});
    await env.cacheStorage.seed(CURRENT, {});
    return env;
  }

  async function activated() {
    const env = await seeded();
    coreWorker(env);
    await env.activate();
    return env;
  }

  it("deletes only this scope's other releases when no window is open", async () => {
    const env = await activated();
    expect((await env.cacheStorage.keys()).sort()).toEqual(
      [FOREIGN_APP, FOREIGN_SCOPE, CURRENT].sort(),
    );
    expect(env.cacheStorage.deleted.sort()).toEqual([OLD, OLD_STAGING].sort());
    expect(env.clients.claimed).toBe(1);
  });

  it("retains older releases while a window from before the takeover is open", async () => {
    const env = await seeded();
    const stale = env.clients.add({
      id: "w1",
      url: "https://example.test/OpenSesame/vault",
      controlled: false,
    });
    const worker = coreWorker(env);
    await env.activate();
    expect(await env.cacheStorage.has(OLD)).toBe(true);
    expect(await env.cacheStorage.has(OLD_STAGING)).toBe(true);
    expect(worker.retained.has("old000")).toBe(true);

    // The same window says hello: still open, so still retained.
    await env.message(stale, { type: "WORKER_HELLO" });
    expect(await env.cacheStorage.has(OLD)).toBe(true);
    expect(stale.messages).toEqual([
      {
        type: "WORKER_INFO",
        releaseId: RELEASE_ID,
        variant: "core-only",
        scopePath: SCOPE_PATH,
      },
    ]);

    // It reloads: a new client id arrives, the old one is gone.
    env.clients.remove("w1");
    const fresh = env.clients.add({
      id: "w2",
      url: "https://example.test/OpenSesame/",
    });
    await env.message(fresh, { type: "WORKER_HELLO" });
    for (const cache of [OLD, OLD_STAGING])
      expect(await env.cacheStorage.has(cache)).toBe(false);
    for (const cache of [FOREIGN_APP, FOREIGN_SCOPE, CURRENT])
      expect(await env.cacheStorage.has(cache)).toBe(true);
  });

  it("ignores a hello from a window outside the scope", async () => {
    const env = await activated();
    const outsider = env.clients.add({
      id: "o1",
      url: "https://example.test/other-scope/",
    });
    await env.message(outsider, { type: "WORKER_HELLO" });
    expect(outsider.messages).toEqual([]);
  });

  it("ignores every unknown message type", async () => {
    const env = await activated();
    const page = env.clients.add({ id: "p", url: env.scope });
    await env.message(page, { type: "DELETE_CACHES" });
    await env.message(page, { type: "SKIP_WAITING" });
    await env.message(page, "PLAN_ASSETS");
    expect(page.messages).toEqual([]);
    expect(env.fetched).toEqual([]);
  });
});

describe("fetch routing (PWA-08)", () => {
  const COEP = "Cross-Origin-Embedder-Policy";
  it("serves an offline navigation from its own shell, never an older release's", async () => {
    const env = new FakeWorkerEnv();
    const shellUrl = new URL("index.html", env.scope).href;
    await env.cacheStorage.seed(OLD, { [shellUrl]: "OLD SHELL" });
    env.offline("index.html");
    env.offline("vault/items");
    coreWorker(env);
    // Nothing of this release saved yet: the older shell must not answer.
    const offlineNavigation = () =>
      env.fetchEvent(navigateTo(new URL("vault/items", env.scope).href));
    await expect(offlineNavigation()).rejects.toThrow(
      /offline shell unavailable/,
    );
    // Now this release holds its shell.
    const own = await env.cacheStorage.open(CURRENT);
    await own.put(shellUrl, new Response("NEW SHELL"));
    const response = await offlineNavigation();
    expect(await response?.text()).toBe("NEW SHELL");
    expect(response?.headers.get("Cross-Origin-Opener-Policy")).toBe(
      "same-origin",
    );
    expect(response?.headers.get(COEP)).toBe("require-corp");
  });

  it("gives a worker script the isolation its owner document was given", async () => {
    // A dedicated worker inherits the document's cross-origin isolation, and
    // Chromium refuses a worker script that does not carry the same header —
    // as an `error` event with no message, no filename and nothing logged.
    // Every dedicated worker on the installed app broke on that, including
    // the website-pattern worker that predates this branch.
    const env = new FakeWorkerEnv();
    env.serve("assets/pattern-worker.js", "self.onmessage = () => {};");
    coreWorker(env);
    await env.dispatch("install", {});
    await env.dispatch("activate", {});

    const url = new URL("assets/pattern-worker.js", env.scope).href;
    const response = await env.fetchEvent(workerScript(url));

    expect(response?.headers.get(COEP)).toBe("require-corp");
    expect(response?.headers.get("Cross-Origin-Resource-Policy")).toBe(
      "same-origin",
    );
    // An ordinary asset is untouched: only a worker script needs this.
    const plain = await env.fetchEvent(new Request(url));
    expect(plain?.headers.get(COEP)).toBeNull();
  });

  async function navigate(path: string, body: string, file = path) {
    const env = new FakeWorkerEnv();
    env.serve(file, body);
    coreWorker(env);
    const response = await env.fetchEvent(
      navigateTo(new URL(path, env.scope).href),
    );
    expect(await response?.text()).toBe(body);
    const own = await env.cacheStorage.open(CURRENT);
    return { urls: own.urls(), scope: env.scope };
  }

  it("network-first navigation refreshes the release shell on a 404 deep link", async () => {
    const { urls, scope } = await navigate(
      "settings/vaults",
      "NET SHELL",
      "index.html",
    );
    expect(urls).toEqual([new URL("index.html", scope).href]);
  });

  it("never caches a non-shell navigation document as the offline shell", async () => {
    const { urls } = await navigate("privacy.html", "PRIVACY DOCUMENT");
    expect(urls).toEqual([]);
  });

  it("returns the original config failure without retrying a cold cache", async () => {
    const env = new FakeWorkerEnv();
    coreWorker(env);
    const url = env.serve("os-runtime-config.json", "unavailable", {
      status: 503,
    });
    const response = await env.fetchEvent(new Request(url));
    expect(response?.status).toBe(503);
    expect(await response?.text()).toBe("unavailable");
    expect(env.fetched).toEqual([url]);
    env.offline("os-runtime-config.json");
    await expect(env.fetchEvent(new Request(url))).rejects.toThrow(
      "Failed to fetch",
    );
    expect(env.fetched).toEqual([url, url]);
  });

  it("does not fetch a failing index.html again for its own fallback", async () => {
    const env = new FakeWorkerEnv();
    const url = env.serve("index.html", "SHELL");
    coreWorker(env);
    await env.fetchEvent(navigateTo(url));
    env.serve("index.html", "unavailable", { status: 503 });
    expect(await (await env.fetchEvent(navigateTo(url)))?.text()).toBe("SHELL");
    expect(env.fetched).toEqual([url, url]);
  });

  it("answers os-runtime-config.json network-first and from its cache offline", async () => {
    const env = new FakeWorkerEnv();
    const url = env.serve("os-runtime-config.json", '{"a":1}');
    coreWorker(env);
    const first = await env.fetchEvent(new Request(url));
    expect(await first?.text()).toBe('{"a":1}');
    env.offline("os-runtime-config.json");
    const second = await env.fetchEvent(new Request(url));
    expect(await second?.text()).toBe('{"a":1}');
  });

  it("does not cache an arbitrary same-origin asset it merely proxied", async () => {
    const env = new FakeWorkerEnv();
    const url = env.serve("assets/random-999.js", "js");
    coreWorker(env);
    const response = await env.fetchEvent(new Request(url));
    expect(await response?.text()).toBe("js");
    expect((await env.cacheStorage.open(CURRENT)).urls()).toEqual([]);
  });

  it.each(["image", "script", "font", "style", "worker"])(
    "passes a native foreign %s through the injected transport exactly once without caching",
    async (destination) => {
      const env = new FakeWorkerEnv();
      const request = new Request("https://cdn.test/resource", {
        mode: "no-cors",
      });
      Object.defineProperty(request, "destination", { value: destination });
      const calls: (string | Request)[] = [];
      const response = new Response("adapter");
      coreWorker(env, {
        fetch: async (input) => {
          calls.push(input);
          return response;
        },
      });
      expect(await env.fetchEvent(request)).toBe(response);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toBe(request);
      expect((await env.cacheStorage.open(CURRENT)).urls()).toEqual([]);
    },
  );

  it("forwards native form navigation without replaying or caching the body", async () => {
    const env = new FakeWorkerEnv();
    coreWorker(env);
    const request = new Request(env.scope, { method: "POST", body: "value" });
    Object.defineProperty(request, "mode", { value: "navigate" });
    expect((await env.fetchEvent(request))?.status).toBe(404);
    expect(env.fetched).toEqual([env.scope]);
    expect(request.bodyUsed).toBe(false);
  });

  it("leaves scripted foreign reads and ordinary POST requests alone", async () => {
    const env = new FakeWorkerEnv();
    coreWorker(env);
    expect(await env.fetchEvent(new Request("https://cdn.test/x.js"))).toBe(
      null,
    );
    expect(
      await env.fetchEvent(new Request(env.scope, { method: "POST" })),
    ).toBe(null);
  });
});
