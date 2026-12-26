import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
  refuseStoreToLocalCp,
  root,
  rotatedToken,
  runBash,
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";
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
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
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
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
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
  assert.deepEqual(
    namesMatching(join(dir.home, ".grok"), "auth.json.tmp."),
    [],
  );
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
  const headless = spawnSync(
    "bash",
    ["scripts/dev/grok-headless.sh", "models"],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 20_000,
      env: envFor(dir, {
        PATH: path,
        OPENSESAME_GIT_SIGNING_KEY: "test-signing-key",
        MARKER: marker,
        CONCURRENT: concurrentToken,
      }),
    },
  );
  assert.equal(headless.status, 1, `${headless.stdout}\n${headless.stderr}`);
  assert.match(
    headless.stderr,
    /store to local copy failed; not starting grok/,
  );
  assert.doesNotMatch(headless.stderr, /continuing with the local file/);
  assert.doesNotMatch(
    `${headless.stdout}${headless.stderr}`,
    /grok-ok|wrote refreshed/,
  );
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
  assert.match(
    preflight.stderr,
    /store to local copy failed; not starting grok/,
  );
  assert.match(preflight.stderr, /could not snapshot subscription auth safely/);
  assert.doesNotMatch(
    combined,
    /continuing with the local file|grok-ok|wrote refreshed|grok models check: ok/,
  );
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o644);
  assert.deepEqual(namesMatching(dir.storeDir, "auth.json.tmp."), []);
  assert.deepEqual(
    namesMatching(join(dir.home, ".grok"), "auth.json.tmp."),
    [],
  );
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(combined);
});

test("subscription auth sync script stays mode 644", () => {
  assert.equal(mode(lib), 0o644);
});

test("sourcing the lib clears auth state inherited from a parent shell", (t) => {
  const dir = workspace(t);
  const flags = [
    "GROK_AUTH_SNAPSHOT_PATH",
    "GROK_AUTH_STORE_SNAPSHOT_PATH",
    "GROK_AUTH_PROBE_OK",
    "GROK_AUTH_SIGNAL_RECEIVED",
    "GROK_AUTH_SIGNAL_NAME",
    "GROK_AUTH_LOCK_HELD",
    "GROK_AUTH_CHILD_PID",
    "GROK_AUTH_CHILD_SPAWNING",
    "GROK_AUTH_IN_FINISH",
    "GROK_AUTH_EXIT_STATUS",
  ];
  const exports = flags.map((name) => `export ${name}=1`).join("\n");
  const checks = flags
    .map(
      (name) =>
        `if declare -p "${name}" >/dev/null 2>&1; then echo "leaked ${name}"; fi`,
    )
    .join("\n");
  const result = runBash(
    dir,
    `${exports}
source "$GROK_AUTH_LIB"
${checks}
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.doesNotMatch(result.stdout, /leaked /);
  assert.equal(result.stdout.trim(), "");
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

