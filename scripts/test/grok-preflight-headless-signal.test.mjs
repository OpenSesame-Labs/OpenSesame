import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertNoSnapshots,
  assertNoTokenLeak,
  envFor,
  lib,
  mockBin,
  mode,
  originalToken,
  root,
  rotatedToken,
  runBash,
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

test("grok-preflight signal during grok models still cleans snapshots and skips write-back", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: '#!/bin/bash\nprintf started > "$GROK_STARTED"\nsleep 30\n',
  });
  const out = join(dir.tmp, "out");
  const err = join(dir.tmp, "err");
  const grokStarted = join(dir.tmp, "grok-started");
  const result = runBash(
    dir,
    `bash scripts/dev/grok-preflight.sh >"$OUT" 2>"$ERR" &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
found=0
for _ in $(seq 1 100); do
  if compgen -G "$TMPDIR/grok-auth-snap.*" >/dev/null; then
    found=1
    break
  fi
  sleep 0.05
done
if [[ "$found" -ne 1 ]]; then
  printf '%s\n' "snapshot never appeared" >&2
  exit 2
fi
for _ in $(seq 1 100); do
  if [[ -f "$GROK_STARTED" ]]; then
    break
  fi
  sleep 0.05
done
kill -TERM "$pid"
set +e
wait "$pid"
status=$?
set -e
printf '%s\n' "$status"
`,
    {
      PATH: path,
      OUT: out,
      ERR: err,
      GROK_STARTED: grokStarted,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
    },
  );
  assert.equal(result.status, 0, result.stderr);
  const status = Number(result.stdout.trim());
  assert.notEqual(status, 0);
  const combined = `${readFileSync(out, "utf8")}${readFileSync(err, "utf8")}`;
  assert.match(
    combined,
    /grok models check: failed|grok auth sync: signal received before grok started/,
  );
  assert.match(
    combined,
    /Grok preflight failed:|grok auth sync: signal received/,
  );
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(combined);
});

test("grok-headless writes back only after success and drops snapshots on SIGTERM", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
if [[ "$1" == "fail" ]]; then
  printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
  exit 3
fi
if [[ -n "\${GROK_AUTH_SNAPSHOT_PATH:-}" || -n "\${GROK_AUTH_STORE_SNAPSHOT_PATH:-}" ]]; then
  echo "snapshot leaked" >&2
  exit 5
fi
if { true >&9; } 2>/dev/null; then
  echo "lock fd leaked" >&2
  exit 6
fi
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo "grok-ok"
exit 0
`,
  });
  const ok = spawnSync("bash", ["scripts/dev/grok-headless.sh", "models"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
    }),
  });
  assert.equal(ok.status, 0, `${ok.stdout}\n${ok.stderr}`);
  assert.match(ok.stdout, /grok-ok/);
  assert.doesNotMatch(
    `${ok.stdout}${ok.stderr}`,
    /snapshot leaked|lock fd leaked/,
  );
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${ok.stdout}${ok.stderr}`);

  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const failed = spawnSync("bash", ["scripts/dev/grok-headless.sh", "fail"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
    }),
  });
  assert.equal(failed.status, 3, failed.stderr);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  assertNoSnapshots(dir.tmp);
  const kept = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(
    kept.stderr,
    /kept rotated local auth; stale store was not copied/,
  );
  assert.doesNotMatch(kept.stderr, /refreshed local from store copy/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoTokenLeak(`${failed.stderr}${kept.stderr}`);
  rmSync(pending.local, { force: true });
  rmSync(pending.store, { force: true });

  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const sleepBin = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: '#!/bin/bash\nprintf started > "$GROK_STARTED"\nsleep 30\n',
  });
  const grokStarted = join(dir.tmp, "grok-started");
  const signaled = runBash(
    dir,
    `bash scripts/dev/grok-headless.sh models >"$OUT" 2>"$ERR" &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
# The mock grok marker proves the child started, so prepare (and its
# snapshots) already finished and the TERM exercises the in-flight path.
found=0
for _ in $(seq 1 100); do
  if [[ -f "$GROK_STARTED" ]]; then
    found=1
    break
  fi
  sleep 0.05
done
if [[ "$found" -ne 1 ]]; then
  printf '%s\n' "grok never started" >&2
  exit 2
fi
kill -TERM "$pid"
set +e
wait "$pid"
printf '%s\n' "$?"
`,
    {
      PATH: sleepBin,
      OUT: join(dir.tmp, "headless-out"),
      ERR: join(dir.tmp, "headless-err"),
      GROK_STARTED: grokStarted,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
    },
  );
  assert.equal(signaled.status, 0, signaled.stderr);
  assert.notEqual(Number(signaled.stdout.trim()), 0);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoSnapshots(dir.tmp);
});

test("a signal at the wait boundary is not a successful probe and reaps the child", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
set +e
trap grok_auth_finish_exit EXIT
grok_auth_install_signal_traps
grok_auth_prepare_for_probe
set -o functrace
hit=0
trap 'if [[ \${hit:-0} -eq 0 && $BASH_COMMAND == wait\\ * ]]; then hit=1; kill -TERM $$; fi' DEBUG
grok_auth_run_child sleep 2
rc=$?
grok_auth_mark_probe_succeeded
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
running=$(jobs -pr || true)
printf '%s\n' "$rc"
printf '%s\n' "probe=\${GROK_AUTH_PROBE_OK-unset}"
if [[ -n "$running" ]]; then
  printf '%s\n' "child still running" >&2
  exit 2
fi
exit 0
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const lines = result.stdout.trim().split("\n");
  assert.equal(Number(lines[0]), 143);
  assert.equal(lines[1], "probe=unset");
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.doesNotMatch(result.stderr, /wrote refreshed/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("interrupted wait reaps a child that exits 0 and does not count as success", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const child = join(dir.rootDir, "slow-term.sh");
  const pidfile = join(dir.tmp, "child-pid");
  writeFileSync(
    child,
    `#!/bin/bash
echo $$ > "$PIDFILE"
trap 'sleep 0.3; exit 0' TERM
while true; do
  sleep 0.1
done
`,
  );
  chmodSync(child, 0o755);
  const result = runBash(
    dir,
    `${sourceLib}
set +e
trap grok_auth_finish_exit EXIT
grok_auth_install_signal_traps
grok_auth_prepare_for_probe
( sleep 0.15; kill -TERM $$ ) &
grok_auth_run_child "$CHILD"
rc=$?
grok_auth_mark_probe_succeeded
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s\n' "$rc"
pid=$(cat "$PIDFILE")
if kill -0 "$pid" 2>/dev/null; then
  printf '%s\n' "child still running" >&2
  exit 2
fi
exit 0
`,
    {
      GROK_AUTH_LIB: lib,
      ROTATED: rotatedToken,
      CHILD: child,
      PIDFILE: pidfile,
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(Number(result.stdout.trim()), 143);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.doesNotMatch(result.stderr, /wrote refreshed/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("grok-preflight does not store a corrupt local auth when resolve-model fails", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const corruptToken = '{"refresh_token":"corrupt-token"}';
  const count = join(dir.tmp, "grok-count");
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
printf '%s' "$CORRUPT" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo "resolve failed" >&2
exit 9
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
      CORRUPT: corruptToken,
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
  assert.doesNotMatch(result.stdout, /grok resolved model:/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), corruptToken);
  assert.equal(mode(dir.source), 0o600);
  assert.doesNotMatch(
    result.stderr,
    /adopted store copy over torn follow-up pin/,
  );
  assert.doesNotMatch(
    result.stderr,
    /wrote refreshed local copy back to store[\s\S]*wrote refreshed/,
  );
  assertNoSnapshots(dir.tmp);
  assert.equal(combined.includes("corrupt-token"), false);
  assertNoTokenLeak(combined);
  const pending = unpersistedPaths(dir.dest);
  assert.equal(readFileSync(pending.local, "utf8"), corruptToken);
  assert.equal(readFileSync(pending.store, "utf8"), rotatedToken);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);

  const second = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      ROTATED: rotatedToken,
      CORRUPT: corruptToken,
      COUNT: count,
    }),
  });
  assert.equal(second.status, 1, `${second.stdout}\n${second.stderr}`);
  assert.doesNotMatch(second.stderr, /wrote refreshed local copy back to store/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), corruptToken);
});
