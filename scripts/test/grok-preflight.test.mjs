import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("grok-preflight fails when subscription auth is absent", (t) => {
  const home = mkdtempSync(join(tmpdir(), "grok-preflight-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".grok"), { recursive: true });
  const result = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    env: {
      ...process.env,
      HOME: home,
      GROK_SUBSCRIPTION_AUTH_SOURCE: join(home, "missing-store-auth.json"),
      PATH: process.env.PATH,
      XAI_API_KEY: "",
    },
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0, "expected non-zero exit without auth");
  const err = `${result.stderr}${result.stdout}`;
  assert.match(err, /subscription auth missing|not signed in|absent/i);
});

test("grok-preflight succeeds with synced store auth on this VM", (t) => {
  const store =
    process.env.GROK_SUBSCRIPTION_AUTH_SOURCE ??
    "/cursor/stores/bot/grok/auth.json";
  try {
    spawnSync("test", ["-f", store]);
  } catch {
    t.skip("no bot store auth on this runner");
  }
  const home = mkdtempSync(join(tmpdir(), "grok-preflight-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    env: {
      ...process.env,
      HOME: home,
      GROK_SUBSCRIPTION_AUTH_SOURCE: store,
      PATH: process.env.PATH,
      XAI_API_KEY: "",
    },
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(
    result.status,
    0,
    `preflight should pass with store auth: ${result.stderr}`,
  );
  assert.match(result.stdout, /grok signed-in probe: ok/);
});
