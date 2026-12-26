import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertNoSnapshots,
  assertNoTokenLeak,
  concurrentToken,
  envFor,
  lib,
  mockBin,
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

test("write-back creates a missing store file after a successful probe", (t) => {
  const dir = workspace(t);
  const nested = join(dir.storeDir, "nested dir", "auth.json");
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
GROK_SUBSCRIPTION_AUTH_SOURCE="$NESTED"
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
grok_auth_write_back_to_store
grok_auth_cleanup_snapshot
`,
    { GROK_AUTH_LIB: lib, NESTED: nested, ROTATED: rotatedToken },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(nested, "utf8"), rotatedToken);
  assert.equal(mode(nested), 0o600);
  assertNoSnapshots(dir.tmp);
});

test("a failed write-back still removes snapshots", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const ready = join(dir.tmp, "ready");
  const marker = join(dir.tmp, "snaps");
  const holder = spawn(
    "bash",
    [
      "--noprofile",
      "--norc",
      "-c",
      'exec 9>>"$LOCK"; flock 9; printf %s ready > "$READY"; sleep 30',
    ],
    {
      env: { ...envFor(dir), LOCK: `${dir.source}.lock`, READY: ready },
      stdio: "ignore",
    },
  );
  t.after(() => {
    holder.kill("SIGKILL");
  });
  for (let i = 0; i < 50 && !existsSync(ready); i += 1) {
    spawnSync("sleep", ["0.05"]);
  }
  assert.equal(existsSync(ready), true, "lock holder did not start");
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_snapshot_local >/dev/null
printf '%s\n' "$GROK_AUTH_SNAPSHOT_PATH" > "$MARKER"
printf '%s\n' "$GROK_AUTH_STORE_SNAPSHOT_PATH" >> "$MARKER"
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
exit 0
`,
    {
      GROK_AUTH_LIB: lib,
      GROK_AUTH_FLOCK_WAIT_SECONDS: "1",
      MARKER: marker,
      ROTATED: rotatedToken,
    },
  );
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /timed out waiting for the shared store lock/);
  assert.match(result.stderr, /could not be written back to the store/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  const recorded = readFileSync(marker, "utf8").split("\n").filter(Boolean);
  assert.equal(recorded.length, 2);
  for (const path of recorded) {
    assert.equal(existsSync(path), false, path);
  }
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(result.stderr);
});

test("sourcing the library does not delete a parent snapshot", (t) => {
  const dir = workspace(t);
  const parentSnap = join(dir.tmp, "parent-snap");
  writeFileSync(parentSnap, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
if [[ -z "\${GROK_AUTH_SNAPSHOT_PATH:-}" && -f "$PARENT" ]]; then
  printf '%s\n' kept
else
  printf '%s\n' lost
fi
`,
    {
      GROK_AUTH_LIB: lib,
      GROK_AUTH_SNAPSHOT_PATH: parentSnap,
      PARENT: parentSnap,
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^kept\n?$/);
  assert.equal(readFileSync(parentSnap, "utf8"), originalToken);
});

test("grok-preflight does not export snapshot paths and does not write back a failed probe", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
if [[ -n "\${XAI_API_KEY:-}" || -n "\${GROK_CODE_XAI_API_KEY:-}" || -n "\${GROK_DEPLOYMENT_KEY:-}" ]]; then
  echo "key leaked" >&2
  exit 4
fi
if [[ -n "\${GROK_AUTH_SNAPSHOT_PATH:-}" || -n "\${GROK_AUTH_STORE_SNAPSHOT_PATH:-}" || -n "\${GROK_AUTH_PROBE_OK:-}" ]]; then
  echo "snapshot leaked" >&2
  exit 5
fi
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo "not signed in" >&2
exit 7
`,
  });
  const result = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      XAI_API_KEY: "runtime-key-must-not-reach-grok",
      GROK_CODE_XAI_API_KEY: "other-runtime-key",
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
    }),
  });
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(combined, /grok models check: failed/);
  assert.match(combined, /grok models exit: 7/);
  assert.match(combined, /grok models error: not signed in/);
  assert.match(combined, /not signed in \(store and local auth failed/);
  assert.doesNotMatch(combined, /grok models check: ok/);
  assert.doesNotMatch(combined, /key leaked|snapshot leaked/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(combined);
  assert.equal(combined.includes("runtime-key-must-not-reach-grok"), false);
});

test("grok-preflight writes the store back only after grok models succeeds", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
if [[ -n "\${GROK_AUTH_SNAPSHOT_PATH:-}" || -n "\${GROK_AUTH_STORE_SNAPSHOT_PATH:-}" || -n "\${GROK_AUTH_PROBE_OK:-}" ]]; then
  echo "snapshot leaked" >&2
  exit 5
fi
if [[ -n "\${XAI_API_KEY:-}" ]]; then
  echo "key leaked" >&2
  exit 4
fi
if { true >&9; } 2>/dev/null; then
  echo "lock fd leaked" >&2
  exit 6
fi
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo "listed"
exit 0
`,
  });
  const result = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      XAI_API_KEY: "runtime-key-must-not-reach-grok",
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
    }),
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(result.stdout, /grok models check: ok/);
  assert.match(result.stdout, /grok subscription: ok/);
  assert.match(result.stdout, /grok resolved model: grok-4\.7/);
  assert.doesNotMatch(combined, /snapshot leaked|key leaked|lock fd leaked/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assertNoSnapshots(dir.tmp);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assertNoTokenLeak(combined);
  assert.equal(combined.includes("runtime-key-must-not-reach-grok"), false);
});

test("grok-preflight fails when the store changes before write-back", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_SOURCE"
echo listed
exit 0
`,
  });
  const result = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
      CONCURRENT: concurrentToken,
    }),
  });
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(result.stdout, /grok models check: ok/);
  assert.match(combined, /could not be written back to the store/);
  assert.doesNotMatch(combined, /grok subscription: ok/);
  assert.doesNotMatch(result.stdout, /grok resolved model:/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.dest), 0o600);
  const pending = unpersistedPaths(dir.dest);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(combined);
});

test("grok-preflight does not report success when resolve leaves auth only pinned", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const followupToken = '{"refresh_token":"followup-token"}';
  const count = join(dir.tmp, "grok-count-pin-only");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
n=0
if [[ -f "$COUNT" ]]; then n=$(cat "$COUNT"); fi
n=$((n + 1))
printf '%s' "$n" > "$COUNT"
if [[ "$n" -eq 1 ]]; then
  printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
  echo listed
  exit 0
fi
rm -f -- "$TMPDIR"/grok-auth-snap.* "$TMPDIR"/grok-auth-store-snap.*
printf '%s' "$FOLLOWUP" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo listed
exit 0
`,
  });
  const result = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
      FOLLOWUP: followupToken,
      COUNT: count,
    }),
  });
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(result.stdout, /grok models check: ok/);
  assert.match(combined, /could not be written back to the store/);
  assert.match(
    combined,
    /model resolution failed after the auth write-back/,
  );
  assert.doesNotMatch(combined, /grok subscription: ok/);
  assert.doesNotMatch(result.stdout, /grok resolved model:/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  const pending = unpersistedPaths(dir.dest);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(readFileSync(pending.store, "utf8"), rotatedToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  assertNoSnapshots(dir.tmp);
  assert.equal(combined.includes("followup-token"), false);
  assertNoTokenLeak(combined);
});
