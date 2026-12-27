import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { envFor, stageManyShellAssets } from "./live-bundle-poll.harness.mjs";
import { pollLiveShellAssets } from "./live-bundle-poll.mjs";
import { serializeHurlVariables } from "./prepare-vars.mjs";

test("shell batch respects its deadline with corrupt and stalled HTTP bodies", {
  skip: process.env.PWA_SHELL_HTTP_CONTROL !== "1",
  timeout: 15_000,
}, async () => {
  const { root, dist } = stageManyShellAssets(8);
  let requests = 0;
  const server = createServer((request, response) => {
    requests++;
    if (request.url.endsWith("/0.js"))
      return response.writeHead(200).end("bad");
    response.writeHead(200, { "content-type": "application/javascript" });
    response.write("stalled");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const fetch = (url, options) =>
    globalThis.fetch(
      `http://127.0.0.1:${port}${new URL(url).pathname}`,
      options,
    );
  const start = performance.now();
  try {
    await assert.rejects(
      pollLiveShellAssets(
        envFor(dist, {
          PWA_SMOKE_CDN_DEADLINE_MS: "1500",
          PWA_SMOKE_CDN_POLL_MS: "25",
        }),
        { fetch },
      ),
      /live shell asset mismatch/,
    );
    assert.equal(requests, 8);
    assert.ok(performance.now() - start < 10_000);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

const here = fileURLToPath(new URL(".", import.meta.url));
const sha = "d".repeat(40);
const version = "0.0.0-alpha.9";
const hurlBin = process.env.HURL_BIN ?? "hurl";

for (const failure of ["stale", "network"])
  test(`a delayed ${failure} batch drains before retrying at reduced concurrency`, async () => {
    const { root, dist } = stageManyShellAssets(12);
    let clock = 0;
    let calls = 0;
    let active = 0;
    let retryMaximum = 0;
    let firstBodies = 0;
    const waiting = [];
    const fetch = async (url) => {
      const index = ++calls;
      const rel = new URL(url).pathname.slice("/OpenSesame/".length);
      if (index > 8) assert.equal(firstBodies, failure === "network" ? 7 : 8);
      active++;
      if (index > 8) retryMaximum = Math.max(retryMaximum, active);
      if (index <= 8) {
        await new Promise((resolve) => {
          waiting.push(resolve);
          if (waiting.length === 8) {
            queueMicrotask(() => {
              clock = 20;
              for (const release of waiting.slice(0, 7)) release();
              setImmediate(() => {
                clock = 1_020;
                waiting[7]();
              });
            });
          }
        });
      } else {
        await new Promise((resolve) => setImmediate(resolve));
      }
      active--;
      if (failure === "network" && index === 8)
        throw new Error("connection timeout");
      const bytes =
        failure === "stale" && index <= 8 && rel === "assets/2.js"
          ? Buffer.from("stale")
          : readFileSync(join(dist, rel));
      return {
        ok: true,
        headers: new Headers(),
        body: null,
        arrayBuffer: async () => {
          await new Promise((resolve) => setImmediate(resolve));
          if (index <= 8) firstBodies++;
          return bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          );
        },
      };
    };
    try {
      const result = await pollLiveShellAssets(
        envFor(dist, {
          PWA_SMOKE_CDN_DEADLINE_MS: "10000",
          PWA_SMOKE_CDN_POLL_MS: "1",
        }),
        {
          fetch,
          now: () => clock,
          sleep: async (ms) => {
            clock += ms;
          },
        },
      );
      assert.equal(result.length, 12);
      assert.equal(calls, 13);
      assert.equal(retryMaximum, 4);
      assert.equal(active, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

test("uniformly slow healthy headers keep eight requests concurrent", async () => {
  const { root, dist } = stageManyShellAssets(16);
  let clock = 0;
  let calls = 0;
  let active = 0;
  let laterMaximum = 0;
  const waiting = [];
  const fetch = async (url) => {
    const index = ++calls;
    const rel = new URL(url).pathname.slice("/OpenSesame/".length);
    active++;
    if (index > 8) laterMaximum = Math.max(laterMaximum, active);
    if (index <= 8) {
      await new Promise((resolve) => {
        waiting.push(resolve);
        if (waiting.length === 8)
          queueMicrotask(() => {
            clock = 1_000;
            for (const release of waiting) release();
          });
      });
    } else await new Promise((resolve) => setImmediate(resolve));
    active--;
    return new Response(readFileSync(join(dist, rel)));
  };
  try {
    const result = await pollLiveShellAssets(
      envFor(dist, {
        PWA_SMOKE_CDN_DEADLINE_MS: "10000",
        PWA_SMOKE_CDN_POLL_MS: "1",
      }),
      { fetch, now: () => clock },
    );
    assert.equal(result.length, 16);
    assert.equal(calls, 16);
    assert.equal(laterMaximum, 8);
    assert.equal(active, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function hurlOutput(ran) {
  return `${ran.stderr ?? ""}\n${ran.stdout ?? ""}`;
}

function digestFile(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function stageDist(root) {
  const dist = join(root, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(
    join(dist, "index.html"),
    "<!doctype html><title>OpenSesame</title>",
  );
  writeFileSync(join(dist, "os-runtime-config.json"), "{}");
  writeFileSync(
    join(dist, "manifest.webmanifest"),
    `${JSON.stringify({ name: "OpenSesame", start_url: "/OpenSesame/" })}\n`,
  );
  writeFileSync(
    join(dist, "sw.js"),
    `${"self.addEventListener('install', () => {});\n".repeat(4)}`,
  );
  writeFileSync(
    join(dist, "release.json"),
    `${JSON.stringify({
      format: "opensesame-pages-release",
      version: 1,
      revision: sha,
      sha256: {
        "index.html": digestFile(join(dist, "index.html")),
        "os-runtime-config.json": digestFile(
          join(dist, "os-runtime-config.json"),
        ),
      },
    })}\n`,
  );
  return dist;
}

test("serializeHurlVariables writes key=value lines for Hurl 8", () => {
  const text = serializeHurlVariables({
    pages_base: "https://example.github.io/OpenSesame/",
    github_sha: sha,
    expected_version: version,
    sha256_index: "aa".repeat(32),
  });
  assert.match(
    text,
    /^pages_base=https:\/\/example\.github\.io\/OpenSesame\/\n/m,
  );
  assert.doesNotMatch(text, /^\{/m);
});

test("run.mjs writes Hurl properties file not JSON", () => {
  const runSrc = readFileSync(join(here, "run.mjs"), "utf8");
  assert.match(runSrc, /vars\.properties/u);
  assert.match(runSrc, /serializeHurlVariables\(variables\)/u);
  assert.doesNotMatch(runSrc, /JSON\.stringify\(variables\)/u);
});

test("run.mjs marks phase failures so the run phase cannot overwrite them", () => {
  const runSrc = readFileSync(join(here, "run.mjs"), "utf8");
  assert.match(runSrc, /recordPhaseFailure\("hurl", error\)/u);
  assert.match(runSrc, /recordPhaseFailure\("shell-poll", error\)/u);
  assert.match(runSrc, /recordPhaseFailure\("capture", error\)/u);
  assert.match(runSrc, /phaseWritten !== true/u);
  assert.match(runSrc, /error\.phaseWritten = true/u);
  // The per-phase writes mark the error only after the write lands, and an
  // evidence failure must not replace the original error.
  assert.match(runSrc, /await writeSmokePhaseFailure/u);
  assert.match(runSrc, /catch \(evidenceError\)/u);
  assert.match(runSrc, /throw error/u);
});

test("run.mjs passes a millisecond hurl max-time from the retry budget", () => {
  const runSrc = readFileSync(join(here, "run.mjs"), "utf8");
  assert.match(runSrc, /hurlMaxTimeArg\(cdn\.maxTimeMs\)/u);
  assert.doesNotMatch(runSrc, /cdn\.maxTimeSec/u);
});

test("JSON variables file is rejected by Hurl (regression for cd-pwa smoke)", () => {
  const root = mkdtempSync(join(tmpdir(), "pwa-hurl-json-vars-"));
  const jsonPath = join(root, "vars.json");
  writeFileSync(
    jsonPath,
    `${JSON.stringify({ pages_base: "https://example.github.io/OpenSesame/" })}\n`,
  );
  const ran = spawnSync(
    hurlBin,
    [
      "--test",
      "--variables-file",
      jsonPath,
      "--retry",
      "0",
      "--connect-timeout",
      "2",
      join(here, "registry.hurl"),
    ],
    { encoding: "utf8" },
  );
  if (ran.error?.code === "ENOENT") {
    throw new Error(
      `${hurlBin} is required for Hurl templating regression tests`,
    );
  }
  assert.notEqual(ran.status, 0);
  assert.match(hurlOutput(ran), /Missing value for variable/i);
});

test("pages.hurl rejects Hurl-incompatible != null assertions", () => {
  const pagesHurl = readFileSync(join(here, "pages.hurl"), "utf8");
  assert.doesNotMatch(pagesHurl, /!=\s*null/u);
});

test("pages.hurl runs with properties variables against loopback dist", async () => {
  const root = mkdtempSync(join(tmpdir(), "pwa-hurl-loopback-"));
  const dist = stageDist(root);
  const server = createServer((req, res) => {
    const base = "/OpenSesame/";
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    // Simulate a stale CDN entry for an earlier deployment of the same SHA.
    if (
      url.pathname === `${base}index.html` &&
      url.searchParams.get("digest") !== digestFile(join(dist, "index.html"))
    ) {
      res.end("previous build");
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.startsWith(base)) rel = rel.slice(base.length);
    if (rel === "" || rel.endsWith("/")) {
      rel = `${rel}index.html`.replace(/\/+/g, "/");
    }
    rel = rel.split("?")[0];
    const file = join(dist, rel.replace(/^\//, ""));
    try {
      const body = readFileSync(file);
      res.writeHead(200);
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolveListen, reject) => {
    server.listen(0, "127.0.0.1", () => resolveListen(undefined));
    server.on("error", reject);
  });
  const addr = server.address();
  if (addr === null || !("port" in addr)) {
    throw new Error("loopback server failed to bind");
  }
  const origin = `http://127.0.0.1:${addr.port}/OpenSesame/`;
  try {
    const vars = {
      pages_base: origin,
      github_sha: sha,
      expected_version: version,
      sha256_index: digestFile(join(dist, "index.html")),
      sha256_os_runtime: digestFile(join(dist, "os-runtime-config.json")),
      sha256_manifest: digestFile(join(dist, "manifest.webmanifest")),
      sha256_sw: digestFile(join(dist, "sw.js")),
    };
    const varPath = join(root, "vars.properties");
    writeFileSync(varPath, serializeHurlVariables(vars));
    const exitCode = await new Promise((resolveRun, rejectRun) => {
      let stderr = "";
      const child = spawn(
        hurlBin,
        [
          "--test",
          "--jobs",
          "1",
          "--variables-file",
          varPath,
          "--retry",
          "0",
          "--connect-timeout",
          "5",
          "--max-time",
          "15000ms",
          join(here, "pages.hurl"),
        ],
        { encoding: "utf8" },
      );
      child.stderr?.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", (error) => {
        if (error.code === "ENOENT") {
          rejectRun(
            new Error(
              `${hurlBin} is required for Hurl templating regression tests`,
            ),
          );
          return;
        }
        rejectRun(error);
      });
      child.on("close", (code) => {
        if (code !== 0) {
          rejectRun(new Error(stderr || "pages.hurl loopback run failed"));
          return;
        }
        resolveRun(code);
      });
    });
    assert.equal(exitCode, 0);
  } finally {
    await new Promise((resolveClose) => {
      server.close(() => resolveClose(undefined));
    });
  }
});
