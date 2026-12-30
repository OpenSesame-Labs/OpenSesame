import { describe, expect, it, vi } from "vitest";
import { installCoreWorker } from "./core.js";
import { FakeWorkerEnv, navigateTo } from "./test-env.js";
import { RELEASE_MANIFEST } from "./test-fixtures.js";

const pages = [
  "linear.html",
  "native-connector.html",
  "native-implicit.html",
  "native-google.html",
  "redirect.html",
];

async function installed(scope = "https://example.test/OpenSesame/") {
  const env = new FakeWorkerEnv(scope);
  const requests: Request[] = [];
  env.serve("index.html", "OFFLINE APP SHELL");
  const worker = installCoreWorker(env.sw, {
    variant: "core-only",
    manifest: RELEASE_MANIFEST,
    caches: env.caches,
    fetch: (input) => {
      if (input instanceof Request) requests.push(input);
      return env.fetch(input);
    },
  });
  await env.install();
  const cache = await env.cacheStorage.open(worker.ctx.releaseCacheName);
  return { env, cache, requests, shellUrl: worker.ctx.shellUrl };
}

describe.each(pages)("network-only auth page %s", (page) => {
  it("returns the actual callback with isolation headers without replacing the shell", async () => {
    const { env, cache, requests, shellUrl } = await installed();
    const uri = `auth/${page}?state=owned&code=single-use`;
    const url = env.serve(uri, "AUTH DOCUMENT");
    const response = await env.fetchEvent(navigateTo(url));
    expect(await response?.text()).toBe("AUTH DOCUMENT");
    expect(response?.headers.get("Cross-Origin-Embedder-Policy")).toBe(
      "require-corp",
    );
    expect(response?.headers.get("Cross-Origin-Opener-Policy")).toBe(
      page === "redirect.html" ? null : "same-origin",
    );
    expect(cache.urls()).toEqual([shellUrl]);
    expect(requests.map((request) => request.url)).toEqual([shellUrl, url]);
    expect(requests[0]?.redirect).toBe("error");
    expect(requests[1]?.cache).toBe("no-store");
    env.offline("vault");
    expect(
      await (
        await env.fetchEvent(navigateTo(new URL("vault", env.scope).href))
      )?.text(),
    ).toBe("OFFLINE APP SHELL");
  });

  it("returns a real 404 without fetching or serving the shell", async () => {
    const { env, cache, shellUrl } = await installed();
    const url = new URL(`auth/${page}`, env.scope).href;
    const response = await env.fetchEvent(navigateTo(url));
    expect(response?.status).toBe(404);
    expect(await response?.text()).toBe("not found");
    expect(env.fetched).toEqual([shellUrl, url]);
    expect(await (await cache.match(shellUrl))?.text()).toBe(
      "OFFLINE APP SHELL",
    );
  });

  it("fails offline even when an old callback is present in the release cache", async () => {
    const { env, cache, shellUrl } = await installed();
    const uri = `auth/${page}`;
    const url = new URL(uri, env.scope).href;
    await cache.put(url, new Response("STALE CALLBACK"));
    env.offline(uri);
    await expect(env.fetchEvent(navigateTo(url))).rejects.toThrow(
      "Failed to fetch",
    );
    await expect(env.fetchEvent(new Request(url))).rejects.toThrow(
      "Failed to fetch",
    );
    expect(await (await cache.match(shellUrl))?.text()).toBe(
      "OFFLINE APP SHELL",
    );
  });
});

it("matches auth pages within the exact registration scope, including a root deployment", async () => {
  const { env, shellUrl } = await installed("https://example.test/");
  const auth = env.serve("auth/linear.html", "ROOT AUTH");
  expect(await (await env.fetchEvent(navigateTo(auth)))?.text()).toBe(
    "ROOT AUTH",
  );
  const ordinary = env.serve("linear.html", "ORDINARY DOCUMENT");
  await env.fetchEvent(navigateTo(ordinary));
  env.offline("vault");
  expect(
    await (
      await env.fetchEvent(navigateTo(new URL("vault", env.scope).href))
    )?.text(),
  ).toBe("OFFLINE APP SHELL");
  expect(env.fetched).toContain(shellUrl);
});

it("never replaces the shell with a same-origin document reached by redirect", async () => {
  const { env, cache, shellUrl } = await installed();
  const redirected = new Response("LOGIN DOCUMENT", {
    status: 200,
    headers: { "content-type": "text/html" },
  });
  Object.defineProperty(redirected, "url", {
    value: new URL("linear.html", env.scope).href,
  });
  Object.defineProperty(redirected, "redirected", { value: true });
  env.routes.set(shellUrl, () => redirected);

  const response = await env.fetchEvent(navigateTo(shellUrl));
  expect(await response?.text()).toBe("LOGIN DOCUMENT");
  expect(await (await cache.match(shellUrl))?.text()).toBe("OFFLINE APP SHELL");
});

it("never replaces the shell with a cross-origin redirect body", async () => {
  const { env, cache, shellUrl } = await installed();
  const redirected = new Response("ATTACKER DOCUMENT", {
    status: 200,
    headers: { "content-type": "text/html" },
  });
  Object.defineProperty(redirected, "url", {
    value: "https://evil.test/OpenSesame/index.html",
  });
  Object.defineProperty(redirected, "redirected", { value: true });
  env.routes.set(shellUrl, () => redirected);

  await env.fetchEvent(navigateTo(shellUrl));
  expect(await (await cache.match(shellUrl))?.text()).toBe("OFFLINE APP SHELL");
});

async function installedForReload() {
  const { env } = await installed();
  env.fetched.length = 0;
  return env;
}

it.each([
  "",
  "vault",
  "vault/item/edit",
  "settings/features/backup",
  "access/policies",
  ..."identity connections agents activity wallet live".split(" "),
  "broker/authorize",
  "sites",
  "runs/example",
  ..."join save device claim i/example approve/example invoke/example".split(
    " ",
  ),
  ..."guest delegate deadman".split(" "),
])(
  "reuses the release shell at /%s and checks current configuration once",
  async (path) => {
    const env = await installedForReload();
    const url = env.serve("os-runtime-config.json", '{"mode":"current"}');
    const nav = navigateTo(new URL(`${path}?view=test`, env.scope).href);
    Object.defineProperty(nav, "cache", { value: "no-cache" });
    const response = await env.fetchEvent(nav, {
      resultingClientId: "new-window",
    });
    expect(await response?.text()).toBe("OFFLINE APP SHELL");
    expect(response?.headers.get("Cross-Origin-Embedder-Policy")).toBeTruthy();
    expect(env.fetched).toEqual([url]);
    const request = new Request(url, {
      cache: "no-cache",
      credentials: "omit",
    });
    const config = await env.fetchEvent(request, { clientId: "new-window" });
    expect(await config?.text()).toBe('{"mode":"current"}');
    expect(env.fetched).toEqual([url]);
    await env.fetchEvent(request, { clientId: "new-window" });
    expect(env.fetched).toEqual([url, url]);
  },
);

it.each([
  "privacy.html",
  "auth/redirect.html",
  "auth/native-connector.html",
  "unrelated",
])("does not intercept /%s as an app reload", async (path) => {
  const env = await installedForReload();
  const url = env.serve(path, "DOCUMENT");
  const response = await env.fetchEvent(navigateTo(url), {
    resultingClientId: "other-window",
  });
  expect(await response?.text()).toBe("DOCUMENT");
  expect(env.fetched).toEqual([url]);
});

it("keeps concurrent windows' deployment checks separate", async () => {
  const env = await installedForReload();
  const path = "os-runtime-config.json";
  const url = env.serve(path, "first");
  const nav = navigateTo(new URL("settings", env.scope).href);
  await env.fetchEvent(nav, { resultingClientId: "a" });
  await vi.waitFor(() => expect(env.fetched).toEqual([url]));
  env.serve(path, "second");
  await env.fetchEvent(nav, { resultingClientId: "b" });
  const config = new Request(url, { credentials: "omit", cache: "no-cache" });
  const b = await env.fetchEvent(config, { clientId: "b" });
  const a = await env.fetchEvent(config, { clientId: "a" });
  expect(await b?.text()).toBe("second");
  expect(await a?.text()).toBe("first");
  expect(env.fetched).toEqual([url, url]);
});

it.each(["reload", "no-store"])("honors a %s cache bypass", async (cache) => {
  const env = await installedForReload();
  const url = env.serve("index.html", "UPDATED");
  const request = navigateTo(url);
  Object.defineProperty(request, "cache", { value: cache });
  const response = await env.fetchEvent(request, {
    resultingClientId: "fresh",
  });
  expect(await response?.text()).toBe("UPDATED");
  expect(env.fetched).toEqual([url]);
});

it("requires both the entry and preloads before reusing installed HTML", async () => {
  const { env, cache, shellUrl } = await installed();
  const html =
    '<script type="module" src="./assets/main-old.js"></script><link rel="modulepreload" href="/OpenSesame/assets/lib-old.js">';
  const request = navigateTo(env.serve("index.html", "NEW"));
  Object.defineProperty(request, "cache", { value: "no-cache" });
  for (const name of ["main", "lib", null]) {
    await cache.put(
      shellUrl,
      new Response(html, { headers: { "content-type": "text/html" } }),
    );
    const response = await env.fetchEvent(request, {
      resultingClientId: "app",
    });
    expect(await response?.text()).toBe(name ? "NEW" : html);
    if (name)
      await cache.put(
        new URL(`assets/${name}-old.js`, env.scope).href,
        new Response("script"),
      );
  }
});

it("reuses verified entry responses once for the navigating client only", async () => {
  const { env, cache, shellUrl } = await installed();
  const url = new URL("assets/main.js", env.scope).href;
  await cache.put(
    shellUrl,
    new Response('<script type="module" src="./assets/main.js"></script>', {
      headers: { "content-type": "text/html" },
    }),
  );
  await cache.put(url, new Response("entry"));
  const nav = navigateTo(shellUrl);
  Object.defineProperty(nav, "cache", { value: "no-cache" });
  await env.fetchEvent(nav, { resultingClientId: "fresh-window" });
  const match = vi.spyOn(env.caches, "match");
  const script = new Request(url);
  Object.defineProperty(script, "destination", { value: "script" });
  const fetchFor = (clientId: string) => env.fetchEvent(script, { clientId });
  expect(await (await fetchFor("other-window"))?.text()).toBe("entry");
  expect(match).toHaveBeenCalledTimes(1);
  expect(await (await fetchFor("fresh-window"))?.text()).toBe("entry");
  expect(match).toHaveBeenCalledTimes(1);
  await fetchFor("fresh-window");
  expect(match).toHaveBeenCalledTimes(2);
});
