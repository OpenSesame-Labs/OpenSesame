import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import {
  envFor,
  hrefOf,
  manualClock,
  pagesBase,
  stageDist,
  stageManyShellAssets,
} from "./live-bundle-poll.harness.mjs";
import {
  listStagedShellAssetPaths,
  pollLiveShellAssets,
} from "./live-bundle-poll.mjs";
import { cdnPollBudget } from "./retry-budget.mjs";

for (const stale of [false, true]) {
  test(`shell assets use bounded concurrency and ${stale ? "reject stale bytes" : "all match"}`, async () => {
    const { root, dist } = stageManyShellAssets(12);
    let active = 0;
    let maximum = 0;
    const calls = [];
    const fetch = async (url) => {
      const rel = new URL(url).pathname.slice("/OpenSesame/".length);
      calls.push(rel);
      maximum = Math.max(maximum, ++active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return new Response(
        stale && rel === "assets/2.js"
          ? "stale"
          : readFileSync(join(dist, rel)),
      );
    };
    try {
      const run = () =>
        pollLiveShellAssets(envFor(dist, { PWA_SMOKE_CDN_DEADLINE_MS: "0" }), {
          fetch,
        });
      if (stale) {
        await assert.rejects(run, /assets\/2\.js/);
        assert.equal(calls.length, 8);
      } else {
        assert.equal((await run()).length, 12);
        assert.equal(new Set(calls).size, 12);
      }
      assert.equal(maximum, 8);
      assert.equal(active, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("cdn poll budget is the deadline form of the hurl retry window", () => {
  assert.deepEqual(cdnPollBudget({}), { deadlineMs: 120_000, pollMs: 2_000 });
});

const main = "assets/main.js";
const preload = "assets/preload.js";
const shell = ["assets/app.css", preload, main, "boot.js"];
const budget = (deadline = 0, poll = 10) => ({
  PWA_SMOKE_CDN_DEADLINE_MS: String(deadline),
  PWA_SMOKE_CDN_POLL_MS: String(poll),
});

function stage(t, count) {
  const { dist, root } = count ? stageManyShellAssets(count) : stageDist();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, body) => writeFileSync(join(dist, path), body);
  const index = (url = pagesBase + main) =>
    write("index.html", `<script type="module" src="${url}"></script>`);
  const paths = (base = pagesBase) =>
    listStagedShellAssetPaths(dist, base).map((path) =>
      relative(dist, path).split(sep).join("/"),
    );
  const run = (fetch, env = {}, options = {}) =>
    pollLiveShellAssets(envFor(dist, env), { fetch, ...options });
  const match = (path) => new Response(readFileSync(join(dist, path)));
  return { dist, write, index, paths, run, match };
}

test("listStagedShellAssetPaths keeps script, modulepreload, and stylesheet files under dist", (t) => {
  const { paths, index } = stage(t);
  assert.deepEqual(paths(), shell);
  index("./assets/main.js");
  assert.deepEqual(paths(), [main]);
  index();
  assert.deepEqual(paths(pagesBase.slice(0, -1)), [main]);
});
test("listStagedShellAssetPaths rejects a root path outside the Pages base", (t) => {
  const { write, paths } = stage(t);
  write("index.html", '<script src="/elsewhere/assets/main.js"></script>');
  assert.throws(() => paths(), /outside Pages base \/OpenSesame\//);
});
test("listStagedShellAssetPaths rejects traversal out of the Pages base", (t) => {
  const { index, paths } = stage(t);
  for (const base of ["/OpenSesame/", pagesBase]) {
    index(`${base}assets/../../outside/main.js`);
    assert.throws(() => paths(), /escapes dist|outside Pages base/);
  }
});

async function retry(t, missing) {
  const { run, match } = stage(t);
  const clock = manualClock();
  const calls = [];
  let attempts = 0;
  const fetch = async (url, init) => {
    const href = hrefOf(url);
    calls.push({ href, init });
    const path = shell.find((file) => href.endsWith(`/${file}`));
    if (!path) throw new Error(`unexpected ${href}`);
    if (path === preload && ++attempts === 1)
      return new Response(missing, { status: 404 });
    return match(path);
  };
  const matched = await run(fetch, {}, clock);
  assert.deepEqual(matched, shell);
  assert.equal(attempts, 2);
  assert.equal(
    calls.filter((call) => call.href.endsWith(`/${main}`)).length,
    1,
  );
  assert.equal(calls[0].href, `${pagesBase}assets/app.css`);
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(clock.now(), 2000);
}
test("pollLiveShellAssets retries until each live body matches the staged digest", (t) =>
  retry(t, "missing"));
test("pollLiveShellAssets drains a non-OK body before retrying", async (t) => {
  const cancel = t.mock.fn();
  await retry(t, new ReadableStream({ cancel }));
  assert.equal(cancel.mock.callCount(), 1);
});
test("pollLiveShellAssets names the first mismatched path when the deadline expires", async (t) => {
  const { run } = stage(t);
  const clock = manualClock();
  const calls = [];
  const fetch = async (url) => {
    calls.push(hrefOf(url));
    return new Response("stale");
  };
  await assert.rejects(
    run(fetch, budget(20), clock),
    /live shell asset mismatch: assets\/app\.css \(CDN poll deadline expired\)/,
  );
  for (const ref of shell)
    assert.equal(calls.filter((call) => call === pagesBase + ref).length, 3);
  assert.equal(clock.now(), 20);
});
test("pollLiveShellAssets does not retry a missing staged file", async (t) => {
  const { index, run } = stage(t);
  index("/OpenSesame/assets/missing.js");
  const fetch = t.mock.fn(async () => new Response("no"));
  await assert.rejects(
    run(fetch),
    /staged shell asset missing: assets\/missing\.js/,
  );
  assert.equal(fetch.mock.callCount(), 0);
});
test("pollLiveShellAssets names the asset path when a body read stalls", async () => {
  const { root, dist } = stageDist();
  try {
    writeFileSync(
      join(dist, "index.html"),
      '<script type="module" src="/OpenSesame/assets/main.js"></script>',
    );
    await assert.rejects(
      () =>
        pollLiveShellAssets(
          envFor(dist, {
            PWA_SMOKE_CDN_DEADLINE_MS: "0",
            PWA_SMOKE_CDN_POLL_MS: "10",
          }),
          {
            fetch: async () =>
              new Response(
                new ReadableStream({
                  pull() {},
                }),
                { status: 200 },
              ),
            readTimeoutMs: 25,
          },
        ),
      /live shell asset mismatch: assets\/main\.js \(body read timed out\)/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pollLiveShellAssets rejects an oversized live body by its path", async () => {
  const { root, dist } = stageDist();
  const chunk = new Uint8Array(1024 * 1024);
  try {
    writeFileSync(
      join(dist, "index.html"),
      '<script type="module" src="/OpenSesame/assets/main.js"></script>',
    );
    await assert.rejects(
      () =>
        pollLiveShellAssets(
          envFor(dist, {
            PWA_SMOKE_CDN_DEADLINE_MS: "0",
            PWA_SMOKE_CDN_POLL_MS: "10",
          }),
          {
            fetch: async () => {
              let sent = 0;
              const body = new ReadableStream({
                pull(controller) {
                  if (sent > 16 * 1024 * 1024) {
                    controller.close();
                    return;
                  }
                  controller.enqueue(chunk);
                  sent += chunk.byteLength;
                },
              });
              return new Response(body, { status: 200 });
            },
          },
        ),
      /live shell asset mismatch: assets\/main\.js \(body exceeds 16777216 bytes\)/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
