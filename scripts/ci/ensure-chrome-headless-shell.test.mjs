import assert from "node:assert/strict";
import { test } from "node:test";
import * as shell from "./ensure-chrome-headless-shell.mjs";
import {
  HEADLESS_BENCH_BACKEND_KEYS,
  selectHeadlessBenchBackends as select,
} from "./headless-browser-benchmark.mjs";

const chromium = "/usr/bin/chromium";
const smoke = { CD_PWA_SMOKE_REQUIRE_HEADLESS_SHELL: "1" };
const env = { ...smoke, PLAYWRIGHT_CHROMIUM: chromium };
const hasChromium = (path) => path === chromium;

test("requiresHeadlessShell is only the smoke flag", () => {
  assert.equal(shell.requiresHeadlessShell(smoke), true);
  const off = { CD_PWA_SMOKE_REQUIRE_HEADLESS_SHELL: "0" };
  assert.equal(shell.requiresHeadlessShell(off), false);
  assert.equal(shell.requiresHeadlessShell({}), false);
});

test("system Chromium is used when the smoke flag is off", () => {
  assert.equal(shell.findSystemChromium({}, hasChromium), chromium);
});

test("smoke flag does not pick /usr/bin/chromium", () => {
  const present = () => true;
  assert.equal(shell.findSystemChromium(env, present), null);
  let installed = null;
  const resolved = shell.resolveHeadlessShellBinary(
    { ...env, CD_CHROME_HEADLESS_CACHE: "/tmp/cd-chrome-missing" },
    hasChromium,
    (cacheRoot) => {
      installed = cacheRoot;
      return shell.headlessShellCachePath(cacheRoot);
    },
  );
  assert.equal(installed, "/tmp/cd-chrome-missing");
  assert.match(resolved, /chrome-headless-shell$/);
  assert.notEqual(resolved, chromium);
});

test("smoke flag uses the cached chrome-headless-shell", () => {
  const cacheRoot = "/var/cache/cd-chrome-headless-shell";
  const cached = shell.headlessShellCachePath(cacheRoot);
  const resolved = shell.resolveHeadlessShellBinary(
    { ...env, CD_CHROME_HEADLESS_CACHE: cacheRoot },
    (path) => hasChromium(path) || path === cached,
    () => {
      throw new Error("cache hit must not download");
    },
  );
  assert.equal(resolved, cached);
});

test("installer stdout is suppressed", () => {
  const plan = shell.headlessShellInstallPlan("/tmp/cd-chrome");
  assert.deepEqual(plan.stdio, ["ignore", "ignore", "inherit"]);
  assert.match(plan.args.join(" "), /chrome-headless-shell@156\.0\.8078\.4/);
  assert.equal(plan.command, "npx");
});

for (const [title, input, expected] of [
  [
    "defaults to the CD-relevant trio",
    undefined,
    ["system", "cft", "pw-hshell"],
  ],
  ["accepts an explicit subset", "system,stagehand", ["system", "stagehand"]],
]) {
  test(`selectHeadlessBenchBackends ${title}`, () => {
    assert.deepEqual(select(input), expected);
  });
}

test("selectHeadlessBenchBackends rejects unknown keys", () => {
  assert.throws(() => select("system,nope"), /Unknown HEADLESS_BENCH_BACKENDS/);
});

test("selectHeadlessBenchBackends documents every backend key", () => {
  assert.ok(HEADLESS_BENCH_BACKEND_KEYS.length > 0);
});
