import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertNoSnapshots,
  assertNoTokenLeak,
  concurrentToken,
  envFor,
  lib,
  mode,
  namesMatching,
  originalToken,
  root,
  rotatedToken,
  runBash,
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

test("grok-preflight fails when subscription auth is absent", (t) => {
  const dir = workspace(t);
  const result = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    env: envFor(dir),
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.notEqual(result.status, 0);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(combined, /XAI_API_KEY length: 0/);
  assert.match(combined, /subscription auth missing/i);
  assert.doesNotMatch(combined, /grok models check: ok/);
  assertNoSnapshots(dir.tmp);
  if (process.env.ZAI_API_KEY) {
    assert.equal(combined.includes(process.env.ZAI_API_KEY), false);
  }
  if (process.env.ZHIPU_API_KEY) {
    assert.equal(combined.includes(process.env.ZHIPU_API_KEY), false);
  }
});

test("sync copies store bytes when the local file is newer and enforces mode 600", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, rotatedToken, 0o644);
  const older = new Date(Date.now() - 120_000);
  const newer = new Date();
  utimesSync(dir.source, older, older);
  utimesSync(dir.dest, newer, newer);
  const result = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.match(result.stderr, /refreshed local from store copy/);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
  assert.deepEqual(
    namesMatching(join(dir.home, ".grok"), "auth.json.tmp."),
    [],
  );
});

test("sync installs a missing local file atomically and chmod 600 when bytes match", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  const installed = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.match(installed.stderr, /installed local from store/);
  chmodSync(dir.dest, 0o644);
  const skipped = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.doesNotMatch(skipped.stderr, /refreshed local/);
  assertNoTokenLeak(`${installed.stdout}${installed.stderr}${skipped.stderr}`);
});

test("install script re-copies when bytes differ even if the local mtime is newer", (t) => {
  const syntax = spawnSync(
    "bash",
    ["-n", "scripts/dev/grok-install-subscription-auth.sh"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  assert.equal(syntax.status, 0, syntax.stderr);
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, rotatedToken, 0o644);
  utimesSync(
    dir.source,
    new Date(Date.now() - 120_000),
    new Date(Date.now() - 120_000),
  );
  utimesSync(dir.dest, new Date(), new Date());
  const result = spawnSync(
    "bash",
    ["scripts/dev/grok-install-subscription-auth.sh"],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: envFor(dir),
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stdout,
    [
      "grok subscription auth source: present",
      "grok subscription auth install: ran",
      "~/.grok/auth.json: present",
      "",
    ].join("\n"),
  );
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assert.equal(mode(dir.dest), 0o600);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("install script reports skipped and exits non-zero when sync fails closed", (t) => {
  const dir = workspace(t);
  writeToken(dir.dest, rotatedToken);
  writeFileSync(dir.source, "");
  chmodSync(dir.source, 0o644);
  const result = spawnSync(
    "bash",
    ["scripts/dev/grok-install-subscription-auth.sh"],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: envFor(dir),
    },
  );
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.equal(
    result.stdout,
    [
      "grok subscription auth source: present",
      "grok subscription auth install: skipped (sync failed closed; local auth left in place)",
      "",
    ].join("\n"),
  );
  assert.match(
    result.stderr,
    /empty or unreadable store is not newer; local auth was left in place/,
  );
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.dest), 0o600);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("lockfile path does not create the store directory", (t) => {
  const dir = workspace(t);
  const missing = join(dir.storeDir, "missing dir", "auth.json");
  const result = runBash(
    dir,
    `${sourceLib}
GROK_SUBSCRIPTION_AUTH_SOURCE="$MISSING"
grok_auth_store_lockfile >/dev/null
if [[ -e "$(dirname -- "$MISSING")" ]]; then
  printf '%s\n' created
else
  printf '%s\n' absent
fi
`,
    { GROK_AUTH_LIB: lib, MISSING: missing },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^absent\n?$/);
});

test("write-back is fail-closed without a probe, snapshot, or unchanged local", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, rotatedToken);
  const noProbe = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
grok_auth_write_back_to_store
grok_auth_cleanup_snapshot
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(noProbe.status, 0, noProbe.stderr);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoSnapshots(dir.tmp);

  writeToken(dir.dest, rotatedToken);
  const noSnap = runBash(
    dir,
    `${sourceLib}
grok_auth_mark_probe_succeeded
set +e
grok_auth_write_back_to_store
status=$?
set -e
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(noSnap.status, 1, `${noSnap.stdout}\n${noSnap.stderr}`);
  assert.match(noSnap.stdout, /^1\n?$/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.doesNotMatch(noSnap.stderr, /wrote refreshed/);

  writeToken(dir.dest, originalToken);
  const unchanged = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
grok_auth_mark_probe_succeeded
grok_auth_write_back_to_store
grok_auth_cleanup_snapshot
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(unchanged.status, 0, unchanged.stderr);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.doesNotMatch(unchanged.stderr, /wrote refreshed/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${noProbe.stderr}${noSnap.stderr}${unchanged.stderr}`);
});

test("write-back stores a rotated local file only when the store snapshot still matches", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const wrote = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
grok_auth_write_back_to_store
child=$(bash --noprofile --norc -c 'printf "%s" "\${GROK_AUTH_SNAPSHOT_PATH-UNSET}|\${GROK_AUTH_STORE_SNAPSHOT_PATH-UNSET}|\${GROK_AUTH_PROBE_OK-UNSET}"')
printf '%s\n' "$child"
grok_auth_cleanup_snapshot
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken },
  );
  assert.equal(wrote.status, 0, wrote.stderr);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assert.match(wrote.stderr, /wrote refreshed local copy back to store/);
  assert.match(wrote.stdout, /^UNSET\|UNSET\|UNSET\n?$/);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${wrote.stdout}${wrote.stderr}`);

  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const skipped = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_SOURCE"
grok_auth_mark_probe_succeeded
set +e
grok_auth_write_back_to_store
status=$?
set -e
grok_auth_cleanup_snapshot
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken, CONCURRENT: concurrentToken },
  );
  assert.equal(skipped.status, 1, `${skipped.stdout}\n${skipped.stderr}`);
  assert.match(skipped.stdout, /^1\n?$/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assert.match(
    skipped.stderr,
    /shared store changed during run; skip write-back/,
  );
  assert.match(
    skipped.stderr,
    /reconciled local auth from the concurrent store/,
  );
  assert.doesNotMatch(skipped.stderr, /wrote refreshed/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${skipped.stdout}${skipped.stderr}`);
});
