import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import {
  assertNoSnapshots,
  assertNoTokenLeak,
  concurrentToken,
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

test("store lock wait is short and overridable on the EXIT path", (t) => {
  const dir = workspace(t);
  const result = runBash(
    dir,
    `${sourceLib}
printf '%s\\n' "default=$(grok_auth_flock_wait)"
GROK_AUTH_IN_FINISH=1
printf '%s\\n' "finish=$(grok_auth_flock_wait)"
GROK_AUTH_FINISH_FLOCK_WAIT_SECONDS=7
printf '%s\\n' "override=$(grok_auth_flock_wait)"
GROK_AUTH_FINISH_FLOCK_WAIT_SECONDS=abc
printf '%s\\n' "invalid=$(grok_auth_flock_wait)"
unset GROK_AUTH_IN_FINISH
printf '%s\\n' "back=$(grok_auth_flock_wait)"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(
    result.stdout,
    /^default=60\nfinish=3\noverride=7\ninvalid=3\nback=60\n?$/,
  );
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("locked write-back returns failure when the store snapshot no longer matches", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const skipped = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_SOURCE"
set +e
grok_auth_run_locked env \\
  GROK_AUTH_LIB="$GROK_AUTH_LIB" \\
  GROK_AUTH_WB_SRC="$GROK_SUBSCRIPTION_AUTH_DEST" \\
  GROK_AUTH_WB_DEST="$GROK_SUBSCRIPTION_AUTH_SOURCE" \\
  GROK_AUTH_WB_STORE_SNAP="$GROK_AUTH_STORE_SNAPSHOT_PATH" \\
  bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_write_back_locked_body'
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
  assert.match(
    skipped.stderr,
    /shared store changed during run; skip write-back/,
  );
  assert.match(
    skipped.stderr,
    /reconciled local auth from the concurrent store/,
  );
  assert.doesNotMatch(skipped.stderr, /wrote refreshed/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${skipped.stdout}${skipped.stderr}`);
});

test("finish_exit fails when write-back skips after the store changes", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_SOURCE"
grok_auth_mark_probe_succeeded
exit 0
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken, CONCURRENT: concurrentToken },
  );
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(
    result.stderr,
    /shared store changed during run; skip write-back/,
  );
  assert.match(
    result.stderr,
    /reconciled local auth from the concurrent store/,
  );
  assert.match(result.stderr, /could not be written back to the store/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("finish_exit preserves non-zero exit when write-back succeeds", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
exit 42
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken },
  );
  assert.equal(result.status, 42, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /wrote refreshed/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("grok-headless exits non-zero when the store changes before write-back", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_SOURCE"
echo grok-ok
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
      CONCURRENT: concurrentToken,
    }),
  });
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /grok-ok/);
  assert.match(
    result.stderr,
    /shared store changed during run; skip write-back/,
  );
  assert.match(
    result.stderr,
    /reconciled local auth from the concurrent store/,
  );
  assert.match(result.stderr, /could not be written back to the store/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("write-back keeps a torn pin of different bytes when local already matches the store", (t) => {
  const dir = workspace(t);
  const followupToken = '{"refresh_token":"followup-token"}';
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, followupToken, { mode: 0o600 });
  const kept = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
grok_auth_mark_probe_succeeded
grok_auth_write_back_to_store
status=$?
grok_auth_cleanup_snapshot
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(kept.status, 0, `${kept.stdout}\n${kept.stderr}`);
  assert.match(kept.stdout, /^0\n?$/);
  assert.doesNotMatch(kept.stderr, /wrote refreshed|skip write-back/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(existsSync(pending.store), false);
  assert.equal(
    `${kept.stdout}${kept.stderr}`.includes("followup-token"),
    false,
  );

  const locked = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
set +e
grok_auth_run_locked env \\
  GROK_AUTH_LIB="$GROK_AUTH_LIB" \\
  GROK_AUTH_WB_SRC="$GROK_SUBSCRIPTION_AUTH_DEST" \\
  GROK_AUTH_WB_DEST="$GROK_SUBSCRIPTION_AUTH_SOURCE" \\
  GROK_AUTH_WB_STORE_SNAP="$GROK_AUTH_STORE_SNAPSHOT_PATH" \\
  bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_write_back_locked_body'
status=$?
set -e
grok_auth_cleanup_snapshot
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(locked.status, 0, `${locked.stdout}\n${locked.stderr}`);
  assert.match(locked.stdout, /^0\n?$/);
  assert.doesNotMatch(locked.stderr, /wrote refreshed|skip write-back/);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(existsSync(pending.store), false);
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(
    `${kept.stdout}${kept.stderr}${locked.stdout}${locked.stderr}`,
  );

  writeFileSync(pending.local, originalToken, { mode: 0o600 });
  const cleared = runBash(
    dir,
    `${sourceLib}
grok_auth_mark_probe_succeeded
grok_auth_write_back_to_store
status=$?
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(cleared.status, 0, `${cleared.stdout}\n${cleared.stderr}`);
  assert.equal(existsSync(pending.local), false);
  assert.equal(readFileSync(dir.dest, "utf8"), originalToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assertNoTokenLeak(`${cleared.stdout}${cleared.stderr}`);
});

test("sync keeps an unpersisted pair when the store to local move fails", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, concurrentToken);
  writeToken(dir.dest, rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, rotatedToken, { mode: 0o600 });
  writeFileSync(pending.store, originalToken, { mode: 0o600 });
  const path = mockBin(dir, {
    mv: `#!/bin/bash
real=/bin/mv
last=""
for arg in "$@"; do
  last="$arg"
done
if [[ "$last" == "$GROK_SUBSCRIPTION_AUTH_DEST" ]]; then
  printf '%s\\n' "mv: refusing local replace" >&2
  exit 1
fi
exec "$real" "$@"
`,
  });
  const failed = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_sync_from_store_if_newer
status=$?
set -e
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib, PATH: path },
  );
  assert.equal(failed.status, 1, `${failed.stdout}\n${failed.stderr}`);
  assert.match(failed.stdout, /^1\n?$/);
  assert.match(failed.stderr, /refusing local replace/);
  assert.doesNotMatch(failed.stderr, /refreshed local from store copy/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assertNoTokenLeak(`${failed.stdout}${failed.stderr}`);
});

test("probe with a missing snapshot pins the local rotation and does not report write-back success", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  const pinned = runBash(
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
  assert.equal(pinned.status, 1, `${pinned.stdout}\n${pinned.stderr}`);
  assert.match(pinned.stdout, /^1\n?$/);
  assert.doesNotMatch(pinned.stderr, /wrote refreshed/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  assertNoTokenLeak(`${pinned.stdout}${pinned.stderr}`);

  const kept = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(kept.status, 0, kept.stderr);
  assert.doesNotMatch(kept.stderr, /refreshed local from store copy/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assertNoTokenLeak(kept.stderr);

  const published = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_prepare_for_probe
printf '%s\\n' ready
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(published.status, 0, `${published.stdout}\n${published.stderr}`);
  assert.match(published.stdout, /^ready\n?$/);
  assert.match(published.stderr, /wrote refreshed local copy back to store/);
  assert.doesNotMatch(
    published.stderr,
    /rotated auth is still only in the local file/,
  );
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${published.stdout}${published.stderr}`);
});
