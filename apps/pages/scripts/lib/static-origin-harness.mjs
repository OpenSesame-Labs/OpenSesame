/**
 * The harness behind `verify-static-origin.mjs`: how the production origin is
 * served out of `dist/`, what a mocked shoo.dev answers, what copy is
 * forbidden, and how a step is recorded, snapped and checked.
 *
 * Split from the checks so each half can be read on its own — and because the
 * structural ratchet asks anything touching an oversized file to leave it
 * smaller. The checks are the interesting half; this is the machinery.
 */

import { generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";
import "./expect-timeout.mjs";
import { observeHttpFailures } from "./http-failures.mjs";

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

const b64url = (value) =>
  Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/**
 * The mock Shoo's signing key. Its id_tokens are real ES256 JWTs and its
 * JWKS answers, because ambient SSO (always on, ADR 0135) re-validates a
 * saved session against the issuer's keys on boot, exactly as the real
 * shoo.dev lets it.
 */
const SHOO_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" });
const SHOO_JWK = {
  ...SHOO_KEY.publicKey.export({ format: "jwk" }),
  kid: "k1",
  alg: "ES256",
  use: "sig",
};

function idToken(origin) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: "https://shoo.dev",
    aud: `origin:${origin}`,
    sub: "shoo-user-1",
    pairwise_sub: "pw_verify",
    email: "person@example.com",
    name: "Test Person",
    iat: now,
    exp: now + 3600,
  };
  const input = `${b64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "k1" }))}.${b64url(JSON.stringify(payload))}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: SHOO_KEY.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${b64url(signature)}`;
}

/**
 * Copy a deployment with no backend must never show.
 *
 * Two kinds. The first names something that is not there — a loopback address,
 * an identity service. The second reports a failure: on a deployment that asks
 * a Host nothing, "could not be read" describes a read that never happened.
 * Counting `role="alert"` alone missed exactly that, because the sentence was
 * a quiet hint rather than an alert, so the words themselves are the gate.
 */
const FORBIDDEN_COPY =
  /127\.0\.0\.1|localhost|No Identity API|Sign-in didn.t finish|could not be|couldn.t be|failed to|went wrong|is unavailable|unreachable/i;

/**
 * GitHub Pages sends `access-control-allow-origin: *` on every answer, a
 * 404 included (read off the live site, ADR 0161). A relying party on another
 * origin reads `siop-metadata.json` because of it, so the harness sends it too.
 */
const PAGES_CORS = { "access-control-allow-origin": "*" };

/**
 * The deployment itself, served exactly as GitHub Pages serves it: a real file
 * where one exists, and 404.html with a 404 status where the path is a route
 * rather than an asset. A missing asset is recorded, because a 404 for
 * something the page actually asked for is a fault.
 */
function serveFromDist(route, url, { dist, base, record }) {
  const rel = url.pathname.startsWith(base)
    ? url.pathname.slice(base.length)
    : url.pathname.slice(1);
  const file = path.join(dist, rel);
  if (rel && fs.existsSync(file) && !fs.statSync(file).isDirectory()) {
    return route.fulfill({
      status: 200,
      headers: {
        "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
        ...PAGES_CORS,
      },
      body: fs.readFileSync(file),
    });
  }
  // An interaction reference ends in `.<tag>` (`/i/i_<id>.<mac>`): a route,
  // which GitHub Pages answers with 404.html like any path, not an asset.
  const reference = /^i\/[^/]+$/.test(rel);
  if (rel && !reference && /\.[a-z0-9]+$/i.test(rel)) {
    record("MISSING-ASSET", url.pathname);
    return route.fulfill({ status: 404, body: "not found" });
  }
  return route.fulfill({
    status: rel ? 404 : 200,
    headers: { "content-type": "text/html", ...PAGES_CORS },
    body: fs.readFileSync(path.join(dist, rel ? "404.html" : "index.html")),
  });
}

function distRelative(base, pathname) {
  if (pathname.startsWith(base)) return pathname.slice(base.length);
  return pathname.startsWith("/") ? pathname.slice(1) : pathname;
}

/** A file under `dist`, or the SPA document. `..` is never a file. */
function loopbackFile(dist, base, pathname) {
  const rel = distRelative(base, pathname);
  if (rel.split("/").includes("..")) return null;
  if (rel && !rel.endsWith("/")) {
    const asset = path.join(dist, rel);
    if (fs.existsSync(asset) && fs.statSync(asset).isFile()) return asset;
    if (/\.[a-z0-9]+$/i.test(rel)) return null;
  }
  return path.join(dist, "index.html");
}

/**
 * Serve `dist/` on a loopback host (localhost unless `host` says otherwise)
 * at `base`. Callers navigate here and passthrough this origin. Playwright
 * `route.fulfill` of the production hostname is not a static host: a service
 * worker bypasses it and can reach the live site, and a large dist blocks the
 * route handler so the document navigation never ends.
 *
 * `host: "localhost"` serves the same bytes at a DNS hostname, which WebAuthn
 * needs: browsers reject passkey ceremonies on a raw IP origin, so a walk that
 * seals with a passkey must stand on `localhost`, never `127.0.0.1`.
 */
export function serveLoopbackDist({
  dist,
  base,
  onRequest,
  assetCacheControl,
  headers = {},
  host = "localhost",
}) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    onRequest?.(url.pathname);
    const file = loopbackFile(dist, base, url.pathname);
    if (!file) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    response.writeHead(200, {
      "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
      "cache-control": url.pathname.startsWith(`${base}assets/`)
        ? (assetCacheControl ?? "no-store")
        : "no-store",
      ...PAGES_CORS,
      ...headers,
    });
    const stream = fs.createReadStream(file);
    stream.on("error", () => response.destroy());
    stream.pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      const port = address !== null && "port" in address ? address.port : 0;
      const origin = `http://${host}:${port}`;
      resolve({
        origin,
        href: `${origin}${base}`,
        close() {
          server.closeAllConnections();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}

/**
 * Shoo's two CORS-enabled browser endpoints, and nothing else: the token
 * exchange and the session check the return leg depends on. Answers null for
 * anything else, so an unexpected call to the broker is refused like any other
 * external request rather than quietly succeeding.
 */
function answerShoo(route, url, { request, origin }) {
  const cors = {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
  if (request.method() === "OPTIONS") {
    return route.fulfill({ status: 204, headers: cors });
  }
  const json = (body) =>
    route.fulfill({
      status: 200,
      headers: { ...cors, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  if (url.pathname === "/token") {
    return json({
      id_token: idToken(origin),
      pairwise_sub: "pw_verify",
      expires_in: 3600,
    });
  }
  if (url.pathname === "/session/check") return json({ status: "active" });
  if (url.pathname === "/.well-known/jwks.json")
    return json({ keys: [SHOO_JWK] });
  return null;
}

async function newPage(
  browser,
  {
    shoo = false,
    dist,
    origin,
    base,
    record,
    expectedFallbackUrl,
    expectedFallbackCount,
    device,
    remote = {},
    passthrough = [],
  },
) {
  // A phone is not a narrow desktop: `(pointer: coarse)` decides whether the
  // touch rules apply at all, and it comes from the context, not the viewport.
  // Without this a mobile check silently measures the mouse stylesheet.
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: "block",
    ...(device ?? {}),
  });
  const shooCalls = [];
  // Every request but a blob or data URL, which is the page's own bytes and
  // never a file of the deployment: WebKit offers them to a route ("**/*"
  // matches them; Chromium never routes them) and a blob URL's origin is the
  // page's, so the router would answer one from dist with a 404.
  // A passthrough origin is a real loopback server. Leave it out of the route
  // so the browser fetches it itself.
  const routed = (url) =>
    url.protocol !== "blob:" &&
    url.protocol !== "data:" &&
    !passthrough.includes(url.origin);
  await context.route(routed, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (passthrough.includes(url.origin)) {
      record("passthrough-request", `${request.method()} ${request.url()}`);
      return route.continue();
    }
    if (url.origin === origin) {
      return serveFromDist(route, url, { dist, base, record });
    }
    record("external-request", `${request.method()} ${request.url()}`);
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)) {
      record("LOOPBACK-REQUEST", `${request.method()} ${request.url()}`);
    }
    if (shoo && url.origin === "https://shoo.dev") {
      shooCalls.push({
        method: request.method(),
        path: url.pathname,
        body: request.postData(),
      });
      const answered = answerShoo(route, url, { request, origin });
      if (answered) return answered;
    }
    // A remote file a journey names (evidence of a feature that reads a
    // repository before the file exists on the default branch) is served
    // from the working tree, byte for byte, with the CORS a raw host sends.
    const served = remote[url.href];
    if (served !== undefined) {
      return route.fulfill({
        status: 200,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "access-control-allow-origin": "*",
        },
        body: fs.readFileSync(served),
      });
    }
    if (request.isNavigationRequest()) {
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/html" },
        body: `<html><body>EXTERNAL ${request.url()}</body></html>`,
      });
    }
    return route.abort("connectionrefused");
  });
  const page = await context.newPage();
  observeHttpFailures(page, record, expectedFallbackUrl, expectedFallbackCount);
  page.on("pageerror", (error) =>
    record(
      "PAGE-ERROR",
      String(error?.stack || error?.message || error || "unknown").slice(
        0,
        800,
      ),
    ),
  );
  return { page, context, shooCalls };
}

async function snap(page, { name, out, record, setStep, fullPage = true }) {
  setStep(name);
  await page.waitForTimeout(900);
  const text = await page.evaluate(() => document.body.innerText);
  const safe = name.replace(/[^a-z0-9]+/gi, "_");
  fs.writeFileSync(path.join(out, `${safe}.txt`), text);
  // A full-page capture resizes the viewport, and below roughly 360px
  // Chromium drops mobile emulation while it does — every measurement after
  // one then reads the mouse stylesheet. A phone check wants the viewport
  // anyway: that is the screen the person is holding.
  await page.screenshot({
    path: path.join(out, `${safe}.png`),
    fullPage,
  });
  for (const line of text.split("\n")) {
    if (FORBIDDEN_COPY.test(line)) {
      record("ON-SCREEN", line.trim().slice(0, 300));
    }
  }
  return text;
}

/**
 * Everything the checks need, closed over one deployment's paths.
 *
 * The log, the failures and the current step are the harness's own state: a
 * check names only what it is asserting, because where it was standing is
 * already known.
 */
export function createHarness({ dist, origin, base, out }) {
  const log = [];
  const failures = [];
  let step = "boot";
  const record = (kind, detail) => log.push({ step, kind, detail });
  const setStep = (next) => {
    step = next;
  };

  return {
    log,
    failures,
    record,
    setStep,
    /** Where the walk is standing now, for a failure that is not a check. */
    step: () => step,
    check(condition, what) {
      if (!condition) failures.push(`[${step}] ${what}`);
      record(condition ? "PASS" : "FAIL", what);
    },
    launch: (options = {}) =>
      chromium.launch({
        executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
        headless: true,
        args: options.args ?? [],
      }),
    newPage: (browser, options = {}) =>
      newPage(browser, { dist, origin, base, record, ...options }),
    snap: (page, name, options = {}) =>
      snap(page, { ...options, name, out, record, setStep }),
  };
}
