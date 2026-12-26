import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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

test("failed follow-up after write-back stays pinned and the next prepare fails closed", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const followupToken = '{"refresh_token":"followup-token"}';
  const count = join(dir.tmp, "grok-count-follow");
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
n=0
if [[ -f "$COUNT" ]]; then n=$(cat "$COUNT"); fi
n=$((n+1))
printf '%s' "$n" > "$COUNT"
if [[ "$n" -eq 1 ]]; then
  printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
  echo listed
  exit 0
fi
if [[ "$n" -eq 2 ]]; then
  printf '%s' "$FOLLOWUP" > "$GROK_SUBSCRIPTION_AUTH_DEST"
  echo "resolve failed" >&2
  exit 9
fi
printf started > "$MARKER"
echo grok-ok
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
  assert.equal(result.status, 9, `${result.stdout}\n${result.stderr}`);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(result.stdout, /grok models check: ok/);
  assert.match(
    result.stderr,
    /model resolution failed after the auth write-back/,
  );
  assert.doesNotMatch(combined, /grok subscription: ok/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(mode(dir.source), 0o600);
  assert.doesNotMatch(
    result.stderr,
    /adopted store copy over torn follow-up pin/,
  );
  const pending = unpersistedPaths(dir.dest);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(readFileSync(pending.store, "utf8"), rotatedToken);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assertNoSnapshots(dir.tmp);
  assert.equal(combined.includes("followup-token"), false);
  assertNoTokenLeak(combined);

  const started = spawnSync(
    "bash",
    ["scripts/dev/grok-headless.sh", "models"],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: envFor(dir, {
        PATH: path,
        OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
        ROTATED: rotatedToken,
        FOLLOWUP: followupToken,
        COUNT: count,
        MARKER: marker,
      }),
    },
  );
  assert.equal(started.status, 1, `${started.stdout}\n${started.stderr}`);
  assert.equal(existsSync(marker), false);
  assert.match(
    started.stderr,
    /rotated auth is still only in the local file|not starting grok/,
  );
  assert.doesNotMatch(started.stderr, /wrote refreshed local copy back to store/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(readFileSync(pending.store, "utf8"), rotatedToken);
  assert.doesNotMatch(
    started.stderr,
    /timed out waiting for the shared store lock/,
  );
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${started.stdout}${started.stderr}`);
});

test("grok-preflight fails when resolve-model write-back fails after models succeeded", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const mvCount = join(dir.tmp, "mv-count");
  const grokCount = join(dir.tmp, "grok-count-wb");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    mv: `#!/bin/bash
real=/bin/mv
for arg in "$@"; do
  if [[ "$arg" == "$GROK_SUBSCRIPTION_AUTH_SOURCE" ]]; then
    n=0
    if [[ -f "$MVCOUNT" ]]; then n=$(cat "$MVCOUNT"); fi
    n=$((n + 1))
    printf '%s' "$n" > "$MVCOUNT"
    if [[ "$n" -eq 2 ]]; then
      printf '%s\\n' "mv: refusing later store write-back" >&2
      exit 1
    fi
  fi
done
exec "$real" "$@"
`,
    grok: `#!/bin/bash
n=0
if [[ -f "$GROKCOUNT" ]]; then n=$(cat "$GROKCOUNT"); fi
n=$((n + 1))
printf '%s' "$n" > "$GROKCOUNT"
if [[ "$n" -eq 1 ]]; then
  printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
  echo listed
  exit 0
fi
printf '%s' "$NEWER" > "$GROK_SUBSCRIPTION_AUTH_DEST"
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
      NEWER: concurrentToken,
      MVCOUNT: mvCount,
      GROKCOUNT: grokCount,
    }),
  });
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(result.stdout, /grok models check: ok/);
  assert.match(
    result.stderr,
    /model resolution failed after the auth write-back/,
  );
  assert.match(result.stderr, /could not be written back to the store/);
  assert.doesNotMatch(combined, /grok subscription: ok/);
  assert.doesNotMatch(result.stdout, /grok resolved model:/);
  assert.doesNotMatch(
    result.stderr,
    /adopted store copy over torn follow-up pin/,
  );
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.source), 0o600);
  const pending = unpersistedPaths(dir.dest);
  assert.equal(readFileSync(pending.local, "utf8"), concurrentToken);
  assert.equal(readFileSync(pending.store, "utf8"), rotatedToken);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), true);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assertNoSnapshots(dir.tmp);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assertNoTokenLeak(combined);
});

test("hold_store_lock timeout keeps stderr and does not keep the lock", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  const ready = join(dir.tmp, "ready");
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
set +e
grok_auth_hold_store_lock
rc=$?
set -e
printf '%s\\n' stderr-still-open >&2
printf '%s\\n' "$rc"
printf '%s\\n' "held=\${GROK_AUTH_LOCK_HELD:-0}"
`,
    { GROK_AUTH_LIB: lib, GROK_AUTH_FLOCK_WAIT_SECONDS: "1" },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^1\nheld=0\n?$/);
  assert.match(result.stderr, /timed out waiting for the shared store lock/);
  assert.match(result.stderr, /stderr-still-open/);
  // The EXIT path must not block on a busy lock either: IN_FINISH picks the
  // short GROK_AUTH_FINISH_FLOCK_WAIT_SECONDS default instead of 60 s.
  const finish = runBash(
    dir,
    `${sourceLib}
GROK_AUTH_IN_FINISH=1
GROK_AUTH_FINISH_FLOCK_WAIT_SECONDS=1
set +e
grok_auth_hold_store_lock
rc=$?
set -e
printf '%s\\n' "$rc"
printf '%s\\n' "held=\${GROK_AUTH_LOCK_HELD:-0}"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(finish.status, 0, `${finish.stdout}\n${finish.stderr}`);
  assert.match(finish.stdout, /^1\nheld=0\n?$/);
  assert.match(finish.stderr, /timed out waiting for the shared store lock/);
  assertNoTokenLeak(`${result.stdout}${result.stderr}${finish.stdout}${finish.stderr}`);
});

test("hold_store_lock fails closed when the store directory is missing", (t) => {
  const dir = workspace(t);
  writeToken(dir.dest, originalToken);
  const missing = join(dir.storeDir, "missing dir", "auth.json");
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
  });
  const held = runBash(
    dir,
    `${sourceLib}
GROK_SUBSCRIPTION_AUTH_SOURCE="$MISSING"
set +e
grok_auth_hold_store_lock
rc=$?
set -e
printf '%s\\n' "$rc"
printf '%s\\n' "held=\${GROK_AUTH_LOCK_HELD:-0}"
if [[ -d "$(dirname -- "$MISSING")" ]]; then
  printf '%s\\n' dir-present
else
  printf '%s\\n' dir-absent
fi
printf '%s\\n' stderr-still-open >&2
`,
    { GROK_AUTH_LIB: lib, MISSING: missing },
  );
  assert.equal(held.status, 0, `${held.stdout}\n${held.stderr}`);
  assert.match(held.stdout, /^1\nheld=0\ndir-absent\n?$/);
  assert.match(held.stderr, /shared store directory is missing/);
  assert.match(held.stderr, /stderr-still-open/);
  const result = spawnSync("bash", ["scripts/dev/grok-headless.sh", "models"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      GROK_SUBSCRIPTION_AUTH_SOURCE: missing,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      MARKER: marker,
    }),
  });
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /shared store directory is missing/);
  assert.match(result.stderr, /could not lock the shared store/);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(join(dir.storeDir, "missing dir")), false);
  assertNoTokenLeak(
    `${held.stdout}${held.stderr}${result.stdout}${result.stderr}`,
  );
});

test("grok-headless exits non-zero when store write-back fails after grok succeeds", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    mv: `#!/bin/bash
real=/bin/mv
for arg in "$@"; do
  if [[ "$arg" == "$GROK_SUBSCRIPTION_AUTH_SOURCE" ]]; then
    printf '%s\\n' "mv: refusing store write-back" >&2
    exit 1
  fi
done
exec "$real" "$@"
`,
    grok: `#!/bin/bash
if [[ -n "\${GROK_AUTH_SNAPSHOT_PATH:-}" || -n "\${GROK_AUTH_STORE_SNAPSHOT_PATH:-}" ]]; then
  echo "snapshot leaked" >&2
  exit 5
fi
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo "grok-ok"
exit 0
`,
  });
  const result = spawnSync("bash", ["scripts/dev/grok-headless.sh", "models"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
    }),
  });
  assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /grok-ok/);
  assert.match(result.stderr, /could not be written back to the store/);
  assert.doesNotMatch(
    result.stderr,
    /timed out waiting for the shared store lock/,
  );
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /snapshot leaked/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assertNoSnapshots(dir.tmp);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});
