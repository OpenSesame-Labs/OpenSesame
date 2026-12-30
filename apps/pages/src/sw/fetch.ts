/**
 * Answer same-origin GETs from this worker's own release cache (PWA-08).
 *
 * Three roads, none of which reaches for another cache:
 *
 * - an app reload can use the installed shell immediately. Fresh root
 *   visits and other documents stay network-first. On static hosts a
 *   route has no document of its own, so skip the guaranteed 404;
 * - `os-runtime-config.json` is network-first too — the deploy writes it
 *   after the build, so the first copy the worker sees may be a placeholder
 *   and cache-first would pin an installed client to it;
 * - anything else is served from the release cache when the approved plan put
 *   it there, else fetched and returned untouched. Nothing outside the plan is
 *   ever written to a cache from here.
 */

import { appPath } from "../lib/app-path.js";
import type { WorkerContext } from "./context.js";
import { isolated, isolatedWorkerScript } from "./isolation.js";

const STATIC_AUTH_PAGES = [
  "linear.html",
  "native-connector.html",
  "native-implicit.html",
  "native-google.html",
  "redirect.html",
] as const;

function isStaticAuthPage(ctx: WorkerContext, url: URL): boolean {
  return STATIC_AUTH_PAGES.some(
    (page) => url.pathname === `${ctx.scopePath}auth/${page}`,
  );
}

async function releaseCache(ctx: WorkerContext): Promise<Cache> {
  return ctx.caches.open(ctx.releaseCacheName);
}

async function saveShell(
  ctx: WorkerContext,
  response: Response,
): Promise<void> {
  try {
    const cache = await releaseCache(ctx);
    await cache.put(ctx.shellUrl, response);
  } catch {
    // Quota or a closed store: the shell still renders from the network.
  }
}

/** Fetch the current shell and refresh this release's copy; null when offline. */
async function freshShell(
  ctx: WorkerContext,
  url: URL,
): Promise<Response | null> {
  try {
    const response = await ctx.fetch(ctx.shellUrl);
    if (!response.ok) return null;
    if (!isShellResponse(ctx, response, new URL(ctx.shellUrl))) return null;
    await saveShell(ctx, response.clone());
    return isolated(response, url, ctx.scopePath);
  } catch {
    return null;
  }
}

async function cachedShell(ctx: WorkerContext, url: URL): Promise<Response> {
  const cache = await releaseCache(ctx);
  const cached = await cache.match(ctx.shellUrl);
  if (cached) return isolated(cached, url, ctx.scopePath);
  throw new Error("offline shell unavailable");
}

function isShellPath(ctx: WorkerContext, url: URL): boolean {
  const path = url.pathname.replace(/\/+$/u, "") || "/";
  const scope = ctx.scopePath.replace(/\/+$/u, "");
  return path === scope || path === `${scope}/index.html`;
}

/**
 * A navigation may only replace the offline shell when it really is the
 * shell: same-origin, final URL still the shell path, and an HTML body. A
 * redirect to some other document (or a deep link the host answers with one)
 * is served to that navigation but never becomes every later offline boot.
 */
function isShellResponse(
  ctx: WorkerContext,
  response: Response,
  requested: URL,
): boolean {
  if (response.type !== "basic" && response.type !== "default") return false;
  if (response.redirected && response.url === "") return false;
  let final = requested;
  if (response.url !== "") {
    try {
      final = new URL(response.url);
    } catch {
      return false;
    }
  }
  if (final.origin !== new URL(ctx.scopeUrl).origin) return false;
  if (!isShellPath(ctx, final)) return false;
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  return type === "" || type.startsWith("text/html");
}

/** A cache entry may only be written when the final URL is the requested one. */
function isFinalSameUrl(response: Response, requested: string): boolean {
  if (response.redirected && response.url === "") return false;
  if (response.url === "") return true;
  try {
    return new URL(response.url).href === new URL(requested).href;
  } catch {
    return false;
  }
}

async function navigation(
  ctx: WorkerContext,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  try {
    const response = await ctx.fetch(request);
    if (!response.ok) {
      if (url.href === ctx.shellUrl) return cachedShell(ctx, url);
      return (await freshShell(ctx, url)) ?? cachedShell(ctx, url);
    }
    // Only the app shell may replace the offline shell. A deep link that the
    // host happens to answer with some other same-origin document must never
    // become the document every later offline navigation receives.
    if (isShellPath(ctx, url) && isShellResponse(ctx, response, url))
      await saveShell(ctx, response.clone());
    return isolated(response, url, ctx.scopePath);
  } catch {
    return cachedShell(ctx, url);
  }
}

async function runtimeConfig(
  ctx: WorkerContext,
  request: Request,
): Promise<Response> {
  const cache = await releaseCache(ctx);
  let response: Response;
  try {
    response = await ctx.fetch(request);
    if (response.ok && isFinalSameUrl(response, request.url)) {
      await cache.put(request, response.clone()).catch(() => undefined);
      return response;
    }
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
  return (await cache.match(request)) ?? response;
}

async function asset(ctx: WorkerContext, request: Request): Promise<Response> {
  // A named lookup avoids opening another Cache handle for each module.
  const cached = await ctx.caches.match(request, {
    cacheName: ctx.releaseCacheName,
  });
  const response = cached ?? (await ctx.fetch(request));
  // A worker script has to carry the isolation its owner document was given,
  // or Chromium refuses it with an `error` event that names nothing.
  if (
    request.destination === "worker" ||
    request.destination === "sharedworker"
  ) {
    return isolatedWorkerScript(response);
  }
  return response;
}

/** Route one request; `null` when the worker should not respond at all. */
export function respondTo(
  ctx: WorkerContext,
  request: Request,
): Promise<Response> | null {
  const url = new URL(request.url);
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const local = url.origin === new URL(ctx.scopeUrl).origin;
  // Native subresources (images, module imports, fonts, etc.) do not call
  // window.fetch. Forward their original Request with no cache or shell
  // fallback. Leave foreign navigations and scripted API traffic alone.
  if (!local)
    return request.method === "GET" &&
      request.mode !== "navigate" &&
      request.destination
      ? ctx.fetch(request)
      : null;
  // SAML and share-target custody have already run in the fetch listener.
  if (request.method !== "GET")
    return request.mode === "navigate" ? ctx.fetch(request) : null;
  // Auth documents must never replace the app shell or boot it on a failed
  // callback. Fetch every time, including non-navigation requests; an offline
  // callback fails rather than consuming a cached response from an old attempt.
  if (isStaticAuthPage(ctx, url))
    return ctx
      .fetch(new Request(request, { cache: "no-store" }))
      .then((response) => isolated(response, url, ctx.scopePath));
  if (request.mode === "navigate") return navigation(ctx, request);
  if (url.pathname.endsWith("/os-runtime-config.json"))
    return runtimeConfig(ctx, request);
  return asset(ctx, request);
}

// The browser assigns a fresh resultingClientId to each navigation. Only
// that document may consume its own network check, and only once.
const checks = new Map<string, Promise<Response | null>>();
// Validation already reads every startup module. Hand each response to
// that navigation's first script request without reopening the cache.
const startup = new Map<string, Map<string, Response>>();

function takeScript(request: Request, client: string) {
  if (request.destination !== "script" || request.cache !== "default") return;
  const scripts = startup.get(client);
  const response = scripts?.get(request.url);
  if (!response) return;
  scripts?.delete(request.url);
  return response;
}

async function appNavigation(
  ctx: WorkerContext,
  request: Request,
  client: string,
): Promise<Response> {
  const url = new URL(request.url);
  const verified = new Map<string, Response>();
  const shell = await releaseCache(ctx)
    .then(async (cache) => {
      const page = await cache.match(ctx.shellUrl);
      if (!page?.ok) return null;
      // A shell-only install or eviction can leave HTML pointing at scripts
      // removed by the host. Check the entry and its static Vite preloads.
      const html = await page.clone().text();
      const scripts = html.matchAll(
        /(?:src|href)=["']([^"']*assets\/[^"']+\.js)["']/g,
      );
      const ready = await Promise.all(
        Array.from(scripts, async ([, path]) => {
          const asset = new URL(path, ctx.shellUrl);
          const hit = await cache.match(asset.href);
          if (
            hit?.ok &&
            !hit.headers.has("vary") &&
            asset.href.startsWith(new URL("assets/", ctx.scopeUrl).href)
          )
            verified.set(asset.href, hit);
          return hit?.ok;
        }),
      );
      return ready.every(Boolean) ? page : null;
    })
    .catch(() => null);
  if (!shell?.ok || !isShellResponse(ctx, shell, new URL(ctx.shellUrl))) {
    return navigation(ctx, request);
  }
  // Check the deployment in parallel with parsing and device hydration.
  // Do not send the arriving URL, cookies, or a vault identifier.
  const config = new Request(new URL("os-runtime-config.json", ctx.scopeUrl), {
    credentials: "omit",
    cache: "no-cache",
    referrerPolicy: "no-referrer",
  });
  const check = runtimeConfig(ctx, config).catch(() => null);
  checks.set(client, check);
  startup.set(client, verified);
  setTimeout(() => {
    checks.delete(client);
    startup.delete(client);
  }, 3000);
  return isolated(shell, url, ctx.scopePath);
}

function usesInstalledShell(ctx: WorkerContext, request: Request): boolean {
  const url = new URL(request.url);
  const path = `/${url.pathname.slice(ctx.scopePath.length)}`;
  return (
    request.mode === "navigate" &&
    appPath(path) !== null &&
    request.cache !== "reload" &&
    request.cache !== "no-store" &&
    (!isShellPath(ctx, url) ||
      request.cache === "no-cache" ||
      request.headers.get("cache-control") === "max-age=0")
  );
}

export function handleFetch(ctx: WorkerContext, event: FetchEvent): void {
  const { request, clientId, resultingClientId } = event;
  if (request.method === "GET" && request.url.startsWith(ctx.scopeUrl)) {
    const script = takeScript(request, clientId);
    if (script) {
      event.respondWith(Promise.resolve(script));
      return;
    }
    if (resultingClientId && usesInstalledShell(ctx, request)) {
      event.respondWith(appNavigation(ctx, request, resultingClientId));
      return;
    }
    if (
      clientId &&
      request.url === new URL("os-runtime-config.json", ctx.scopeUrl).href &&
      request.credentials === "omit" &&
      request.cache === "no-cache"
    ) {
      const check = checks.get(clientId);
      if (check) {
        checks.delete(clientId);
        event.respondWith(
          check.then((response) => response ?? runtimeConfig(ctx, request)),
        );
        return;
      }
    }
  }
  const response = respondTo(ctx, event.request);
  if (response) event.respondWith(response);
}
