import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const lib = join(root, "scripts/dev/grok-subscription-auth-sync.sh");
const originalToken = '{"refresh_token":"original-token"}';
const rotatedToken = '{"refresh_token":"rotated-token"}';
const concurrentToken = '{"refresh_token":"concurrent-token"}';
const basePath = process.env.PATH ?? "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

function mode(path) {
  return statSync(path).mode & 0o777;
}

function namesMatching(dir, prefix) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith(prefix));
}

function assertNoSnapshots(tmp) {
  assert.deepEqual(namesMatching(tmp, "grok-auth-snap."), []);
  assert.deepEqual(namesMatching(tmp, "grok-auth-store-snap."), []);
}

function assertNoTokenLeak(text) {
  assert.equal(text.includes("original-token"), false);
  assert.equal(text.includes("rotated-token"), false);
  assert.equal(text.includes("concurrent-token"), false);
}

function workspace(t) {
  const rootDir = mkdtempSync(join(tmpdir(), "grok-auth-"));
  const home = join(rootDir, "home dir");
  const tmp = join(rootDir, "tmp dir");
  const storeDir = join(rootDir, "store dir");
  mkdirSync(join(home, ".grok"), { recursive: true });
  mkdirSync(tmp, { recursive: true });
  mkdirSync(storeDir, { recursive: true });
  const source = join(storeDir, "auth.json");
  const dest = join(home, ".grok", "auth.json");
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  return { rootDir, home, tmp, storeDir, source, dest };
}

function envFor(dir, extra = {}) {
  return {
    PATH: extra.PATH ?? basePath,
    HOME: dir.home,
    TMPDIR: dir.tmp,
    GROK_SUBSCRIPTION_AUTH_SOURCE: dir.source,
    GROK_SUBSCRIPTION_AUTH_DEST: dir.dest,
    ...extra,
    PATH: extra.PATH ?? basePath,
  };
}

function runBash(dir, script, extraEnv = {}) {
  return spawnSync("bash", ["--noprofile", "--norc", "-c", script], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, extraEnv),
  });
}

function writeToken(path, body, fileMode = 0o600) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, body);
  chmodSync(path, fileMode);
}

function mockBin(dir, files) {
  const bin = join(dir.rootDir, "bin");
  mkdirSync(bin, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    const path = join(bin, name);
    writeFileSync(path, body);
    chmodSync(path, 0o755);
  }
  return `${bin}:${basePath}`;
}

// Fails only the store → ~/.grok temp copy. Snapshot and write-back copies
// land outside that directory and still use /bin/cp.
const refuseStoreToLocalCp = `#!/bin/bash
real=/bin/cp
src=""
dst=""
for arg in "$@"; do
  if [[ "$arg" == "--" || "$arg" == -* ]]; then
    continue
  fi
  if [[ -z "$src" ]]; then
    src="$arg"
  else
    dst="$arg"
  fi
done
if [[ "$src" == "$GROK_SUBSCRIPTION_AUTH_SOURCE" && "$dst" == "$HOME/.grok/"* ]]; then
  printf '%s\\n' "cp: refusing store to local" >&2
  exit 1
fi
exec "$real" "$@"
`;

const sourceLib = 'source "$GROK_AUTH_LIB"';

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
  assert.deepEqual(namesMatching(join(dir.home, ".grok"), "auth.json.tmp."), []);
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
  const syntax = spawnSync("bash", ["-n", "scripts/dev/grok-install-subscription-auth.sh"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(syntax.status, 0, syntax.stderr);
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, rotatedToken, 0o644);
  utimesSync(dir.source, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));
  utimesSync(dir.dest, new Date(), new Date());
  const result = spawnSync("bash", ["scripts/dev/grok-install-subscription-auth.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir),
  });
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
grok_auth_write_back_to_store
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(noSnap.status, 0, noSnap.stderr);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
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
  const skipped = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_SOURCE"
grok_auth_mark_probe_succeeded
grok_auth_write_back_to_store
grok_auth_cleanup_snapshot
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken, CONCURRENT: concurrentToken },
  );
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.match(skipped.stderr, /shared store changed during run; skip write-back/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(skipped.stderr);
});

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
    { GROK_AUTH_LIB: lib, GROK_AUTH_SNAPSHOT_PATH: parentSnap, PARENT: parentSnap },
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

test("grok-preflight signal during grok models still cleans snapshots and skips write-back", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: "#!/bin/bash\nsleep 30\n",
  });
  const out = join(dir.tmp, "out");
  const err = join(dir.tmp, "err");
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
sleep 0.4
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
  assert.match(combined, /Grok preflight failed:|grok auth sync: signal received/);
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
if [[ "\$1" == "fail" ]]; then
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
  assert.doesNotMatch(`${ok.stdout}${ok.stderr}`, /snapshot leaked|lock fd leaked/);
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
  assertNoSnapshots(dir.tmp);

  writeToken(dir.dest, originalToken);
  const sleepBin = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: "#!/bin/bash\nsleep 30\n",
  });
  const signaled = runBash(
    dir,
    `bash scripts/dev/grok-headless.sh models >"$OUT" 2>"$ERR" &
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
kill -TERM "$pid"
set +e
wait "$pid"
printf '%s\n' "$?"
`,
    {
      PATH: sleepBin,
      OUT: join(dir.tmp, "headless-out"),
      ERR: join(dir.tmp, "headless-err"),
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
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken, CHILD: child, PIDFILE: pidfile },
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
  assert.match(result.stderr, /model resolution failed after the auth write-back/);
  assert.doesNotMatch(combined, /grok subscription: ok/);
  assert.doesNotMatch(result.stdout, /grok resolved model:/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), corruptToken);
  assert.equal(mode(dir.source), 0o600);
  assertNoSnapshots(dir.tmp);
  assert.equal(combined.includes("corrupt-token"), false);
  assertNoTokenLeak(combined);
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
  assert.match(result.stderr, /model resolution failed after the auth write-back/);
  assert.match(result.stderr, /could not be written back to the store/);
  assert.doesNotMatch(combined, /grok subscription: ok/);
  assert.doesNotMatch(result.stdout, /grok resolved model:/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.source), 0o600);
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
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("hold_store_lock fails closed when the store directory is missing", (t) => {
  const dir = workspace(t);
  writeToken(dir.dest, originalToken);
  const missing = join(dir.storeDir, "missing dir", "auth.json");
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: "#!/bin/bash\nprintf started > \"$MARKER\"\nexit 0\n",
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
  assertNoTokenLeak(`${held.stdout}${held.stderr}${result.stdout}${result.stderr}`);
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
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /snapshot leaked/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assertNoSnapshots(dir.tmp);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("a signal during prepare does not start grok", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const marker = join(dir.tmp, "grok-started");
  const prepared = join(dir.tmp, "prepare-finished");
  const path = mockBin(dir, {
    flock: `#!/bin/bash
for arg in "$@"; do
  if [[ "$arg" == "-u" ]]; then
    exit 0
  fi
done
kill -TERM "$PPID" 2>/dev/null || true
exit 0
`,
    grok: "#!/bin/bash\nprintf started > \"$MARKER\"\nexit 0\n",
  });
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_install_signal_traps
grok_auth_prepare_for_probe
printf '%s\n' prepared > "$PREPARED"
grok_auth_run_child grok
`,
    { GROK_AUTH_LIB: lib, PATH: path, MARKER: marker, PREPARED: prepared },
  );
  assert.equal(result.status, 143, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /not starting grok/);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(prepared), false);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("run_child does not start grok when a prepare signal is still pending", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    grok: "#!/bin/bash\nprintf started > \"$MARKER\"\nexit 0\n",
  });
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_install_signal_traps
grok_auth_prepare_for_probe
test -n "\${GROK_AUTH_SNAPSHOT_PATH:-}"
test -f "$GROK_AUTH_SNAPSHOT_PATH"
# Flag injected as if SIGINT arrived during flock/cp. run_child must not clear it.
GROK_AUTH_SIGNAL_RECEIVED=1
GROK_AUTH_SIGNAL_NAME=INT
set +e
grok_auth_run_child grok
rc=$?
set -e
printf '%s\n' "$rc"
if [[ -f "$MARKER" ]]; then
  printf '%s\n' started
else
  printf '%s\n' not-started
fi
exit "$rc"
`,
    { GROK_AUTH_LIB: lib, PATH: path, MARKER: marker },
  );
  assert.equal(result.status, 130, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^130\nnot-started\n?$/);
  assert.match(result.stderr, /not starting grok/);
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("prepare returns non-zero when the store to local copy fails and does not write back stale bytes", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, rotatedToken);
  const staleCopy = join(dir.tmp, "stale-copy");
  writeFileSync(staleCopy, rotatedToken);
  const path = mockBin(dir, { cp: refuseStoreToLocalCp });
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
set +e
grok_auth_prepare_for_probe
rc=$?
set -e
printf '%s\n' "$rc"
printf '%s\n' "probe=\${GROK_AUTH_PROBE_OK-unset}"
printf '%s\n' "snap=\${GROK_AUTH_SNAPSHOT_PATH-unset}"
if cmp -s -- "$GROK_SUBSCRIPTION_AUTH_DEST" "$STALE_COPY"; then
  printf '%s\n' local-stale
else
  printf '%s\n' local-changed
fi
# A caller that ignores the failure and rotates the stale local file must
# not publish that refresh over the store.
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
grok_auth_write_back_to_store
exit "$rc"
`,
    {
      GROK_AUTH_LIB: lib,
      PATH: path,
      STALE_COPY: staleCopy,
      CONCURRENT: concurrentToken,
    },
  );
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^1\nprobe=unset\nsnap=unset\nlocal-stale\n?$/);
  assert.match(result.stderr, /store to local copy failed; not starting grok/);
  assert.doesNotMatch(result.stderr, /continuing with the local file/);
  assert.doesNotMatch(result.stderr, /wrote refreshed/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.deepEqual(namesMatching(join(dir.home, ".grok"), "auth.json.tmp."), []);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("headless and preflight do not probe when the store to local copy fails", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, rotatedToken);
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    cp: refuseStoreToLocalCp,
    grok: `#!/bin/bash
printf started > "$MARKER"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo grok-ok
exit 0
`,
  });
  const headless = spawnSync("bash", ["scripts/dev/grok-headless.sh", "models"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      MARKER: marker,
      CONCURRENT: concurrentToken,
    }),
  });
  assert.equal(headless.status, 1, `${headless.stdout}\n${headless.stderr}`);
  assert.match(headless.stderr, /store to local copy failed; not starting grok/);
  assert.doesNotMatch(headless.stderr, /continuing with the local file/);
  assert.doesNotMatch(`${headless.stdout}${headless.stderr}`, /grok-ok|wrote refreshed/);
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${headless.stdout}${headless.stderr}`);

  const preflight = spawnSync("bash", ["scripts/dev/grok-preflight.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, {
      PATH: path,
      OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
      MARKER: marker,
      CONCURRENT: concurrentToken,
    }),
  });
  assert.equal(preflight.status, 1, `${preflight.stdout}\n${preflight.stderr}`);
  const combined = `${preflight.stdout}${preflight.stderr}`;
  assert.match(preflight.stderr, /store to local copy failed; not starting grok/);
  assert.match(preflight.stderr, /could not snapshot subscription auth safely/);
  assert.doesNotMatch(combined, /continuing with the local file|grok-ok|wrote refreshed|grok models check: ok/);
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o644);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assert.deepEqual(namesMatching(join(dir.home, ".grok"), "auth.json.tmp."), []);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(combined);
});

function unpersistedPaths(dest) {
  return {
    local: `${dest}.unpersisted-rotation`,
    store: `${dest}.unpersisted-store`,
  };
}

const refuseStoreMv = `#!/bin/bash
real=/bin/mv
for arg in "$@"; do
  if [[ "$arg" == "$GROK_SUBSCRIPTION_AUTH_SOURCE" ]]; then
    printf '%s\\n' "mv: refusing store write-back" >&2
    exit 1
  fi
done
exec "$real" "$@"
`;

test("subscription auth sync script stays mode 644", () => {
  assert.equal(mode(lib), 0o644);
});

test("prepare clears inherited GROK_AUTH_PROBE_OK so EXIT does not write back without a probe", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
export GROK_AUTH_PROBE_OK=1
trap grok_auth_finish_exit EXIT
grok_auth_prepare_for_probe
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
exit 0
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("prepare keeps rotated local auth when only the unpersisted-local sidecar remains", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, rotatedToken, { mode: 0o600 });
  writeToken(dir.dest, originalToken);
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
    /restored rotated local auth from snapshot|kept rotated local auth/,
  );
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoTokenLeak(kept.stderr);
});

test("failed write-back keeps the rotated local token for the next prepare", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const path = mockBin(dir, { mv: refuseStoreMv });
  const failed = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
exit 0
`,
    { GROK_AUTH_LIB: lib, PATH: path, ROTATED: rotatedToken },
  );
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /could not be written back to the store/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(failed.stderr);

  const kept = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stderr, /kept rotated local auth; stale store was not copied/);
  assert.doesNotMatch(kept.stderr, /refreshed local from store copy/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assertNoTokenLeak(kept.stderr);

  writeToken(dir.dest, originalToken);
  const restored = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(restored.status, 0, restored.stderr);
  assert.match(restored.stderr, /restored rotated local auth from snapshot/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(mode(dir.dest), 0o600);
  assertNoTokenLeak(restored.stderr);

  writeToken(dir.source, concurrentToken);
  const adopted = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(adopted.status, 0, adopted.stderr);
  assert.match(adopted.stderr, /refreshed local from store copy/);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoTokenLeak(adopted.stderr);
});

test("prepare does not start grok while a rotated token is still only local", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const marker = join(dir.tmp, "grok-started");
  const pending = unpersistedPaths(dir.dest);
  const path = mockBin(dir, {
    mv: refuseStoreMv,
    grok: "#!/bin/bash\nprintf started > \"$MARKER\"\nexit 0\n",
  });
  const failed = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
exit 0
`,
    { GROK_AUTH_LIB: lib, PATH: path, ROTATED: rotatedToken },
  );
  assert.equal(failed.status, 1, failed.stderr);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);

  const blocked = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
set +e
grok_auth_prepare_for_probe
rc=$?
set -e
printf '%s\\n' "$rc"
if [[ -f "$MARKER" ]]; then
  printf '%s\\n' started
else
  printf '%s\\n' not-started
fi
exit "$rc"
`,
    { GROK_AUTH_LIB: lib, PATH: path, MARKER: marker },
  );
  assert.equal(blocked.status, 1, `${blocked.stdout}\n${blocked.stderr}`);
  assert.match(blocked.stdout, /^1\nnot-started\n?$/);
  assert.match(blocked.stderr, /rotated auth is still only in the local file; not starting grok/);
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${blocked.stdout}${blocked.stderr}`);
});

test("prepare persists a rotated local token once the store accepts it", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const path = mockBin(dir, { mv: refuseStoreMv });
  const failed = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
exit 0
`,
    { GROK_AUTH_LIB: lib, PATH: path, ROTATED: rotatedToken },
  );
  assert.equal(failed.status, 1, failed.stderr);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);

  const persisted = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_prepare_for_probe
printf '%s\\n' ready
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(persisted.status, 0, `${persisted.stdout}\n${persisted.stderr}`);
  assert.match(persisted.stdout, /^ready\n?$/);
  assert.match(persisted.stderr, /kept rotated local auth/);
  assert.match(persisted.stderr, /wrote refreshed local copy back to store/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assert.deepEqual(namesMatching(join(dir.home, ".grok"), "auth.json.tmp."), []);
  assertNoTokenLeak(`${persisted.stdout}${persisted.stderr}`);
});
