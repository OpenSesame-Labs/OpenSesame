import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

test("run_child does not leak a held store lock fd into the child", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const fdfile = join(dir.tmp, "held-child-fd");
  const result = runBash(
    dir,
    `${sourceLib}
grok_auth_hold_store_lock
set +e
grok_auth_run_child bash -c 'if [[ -e /dev/fd/9 || -e /proc/self/fd/9 ]]; then printf open > "$FDFILE"; else printf closed > "$FDFILE"; fi; exit 0'
rc=$?
set -e
printf '%s\\n' "rc=$rc"
printf '%s\\n' "held=\${GROK_AUTH_LOCK_HELD:-0}"
if [[ -e /dev/fd/9 || -e /proc/self/fd/9 ]]; then
  printf '%s\\n' parent-fd9-open
else
  printf '%s\\n' parent-fd9-closed
fi
if flock -n -- "$LOCK" true; then
  printf '%s\\n' unlocked
else
  printf '%s\\n' locked
fi
grok_auth_release_store_lock
exit 0
`,
    { GROK_AUTH_LIB: lib, LOCK: `${dir.source}.lock`, FDFILE: fdfile },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^rc=0\nheld=1\nparent-fd9-open\nlocked\n?$/);
  assert.equal(readFileSync(fdfile, "utf8"), "closed");
  assert.doesNotMatch(result.stderr, /Bad file descriptor/);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("headless clears an inherited rotation flag and still records a failed probe", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
if [[ "\${GROK_AUTH_ROTATION_PERSISTED:-}" == 1 ]]; then
  echo "flag inherited" >&2
  exit 3
fi
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
echo "probe failed" >&2
exit 9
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
      GROK_AUTH_ROTATION_PERSISTED: "1",
    }),
  });
  assert.equal(result.status, 9, `${result.stdout}\n${result.stderr}`);
  assert.doesNotMatch(result.stderr, /flag inherited/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("run_locked propagates the locked command status and does not call it a lock timeout", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_run_locked bash --noprofile --norc -c 'echo body-failed >&2; exit 3'
rc=$?
printf '%s\\n' "free=$rc"
grok_auth_hold_store_lock
grok_auth_run_locked bash --noprofile --norc -c 'echo held-body-failed >&2; exit 4'
rc=$?
printf '%s\\n' "held=$rc"
grok_auth_release_store_lock
exit 0
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^free=3\nheld=4\n?$/);
  assert.match(result.stderr, /body-failed/);
  assert.match(result.stderr, /held-body-failed/);
  assert.doesNotMatch(
    result.stderr,
    /timed out waiting for the shared store lock/,
  );
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("torn follow-up rotation is pinned and not adopted while the store holds the write-back", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, rotatedToken, 0o644);
  writeToken(dir.dest, rotatedToken);
  const followupToken = '{"refresh_token":"followup-token"}';
  const marker = join(dir.tmp, "grok-started");
  const pending = unpersistedPaths(dir.dest);
  const noted = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$FOLLOWUP" > "$GROK_SUBSCRIPTION_AUTH_DEST"
GROK_AUTH_ROTATION_PERSISTED=1
export GROK_AUTH_ROTATION_PERSISTED
grok_auth_pin_torn_local_rotation "$GROK_SUBSCRIPTION_AUTH_DEST" "$PENDING_LOCAL" "$PENDING_STORE"
status=$?
grok_auth_cleanup_snapshot
printf '%s\\n' "$status"
exit "$status"
`,
    {
      GROK_AUTH_LIB: lib,
      FOLLOWUP: followupToken,
      PENDING_LOCAL: pending.local,
      PENDING_STORE: pending.store,
    },
  );
  assert.equal(noted.status, 0, `${noted.stdout}\n${noted.stderr}`);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(existsSync(pending.store), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assertNoSnapshots(dir.tmp);
  assert.equal(
    `${noted.stdout}${noted.stderr}`.includes("followup-token"),
    false,
  );
  assertNoTokenLeak(`${noted.stdout}${noted.stderr}`);

  const path = mockBin(dir, {
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
  });
  const preserved = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
set +e
grok_auth_prepare_for_probe
rc=$?
set -e
printf '%s\\n' "$rc"
if [[ "$rc" -eq 0 ]]; then
  grok models
  printf '%s\\n' started
else
  printf '%s\\n' not-started
fi
exit "$rc"
`,
    { GROK_AUTH_LIB: lib, PATH: path, MARKER: marker },
  );
  assert.equal(preserved.status, 1, `${preserved.stdout}\n${preserved.stderr}`);
  assert.match(preserved.stdout, /^1\nnot-started\n?$/);
  assert.doesNotMatch(
    preserved.stderr,
    /adopted store copy over torn follow-up pin/,
  );
  assert.match(
    preserved.stderr,
    /rotated auth is still only in the local file/,
  );
  assert.doesNotMatch(
    preserved.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(existsSync(pending.store), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${preserved.stdout}${preserved.stderr}`);
});

test("torn pin is adopted when the follow-up did not refresh the local token", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, rotatedToken, 0o644);
  writeToken(dir.dest, rotatedToken);
  const marker = join(dir.tmp, "grok-started");
  const pending = unpersistedPaths(dir.dest);
  const noted = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
GROK_AUTH_ROTATION_PERSISTED=1
export GROK_AUTH_ROTATION_PERSISTED
grok_auth_pin_torn_local_rotation "$GROK_SUBSCRIPTION_AUTH_DEST" "$PENDING_LOCAL" "$PENDING_STORE"
status=$?
grok_auth_cleanup_snapshot
printf '%s\\n' "$status"
exit "$status"
`,
    {
      GROK_AUTH_LIB: lib,
      PENDING_LOCAL: pending.local,
      PENDING_STORE: pending.store,
    },
  );
  assert.equal(noted.status, 0, `${noted.stdout}\n${noted.stderr}`);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(existsSync(pending.store), false);
  assert.equal(
    readFileSync(`${dir.dest}.unpersisted-authoritative`, "utf8"),
    rotatedToken,
  );
  assert.equal(mode(`${dir.dest}.unpersisted-authoritative`), 0o600);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${noted.stdout}${noted.stderr}`);

  const path = mockBin(dir, {
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
  });
  const recovered = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_prepare_for_probe
printf '%s\\n' ready
grok models
printf '%s\\n' started
`,
    { GROK_AUTH_LIB: lib, PATH: path, MARKER: marker },
  );
  assert.equal(recovered.status, 0, `${recovered.stdout}\n${recovered.stderr}`);
  assert.match(recovered.stdout, /^ready\nstarted\n?$/);
  assert.match(recovered.stderr, /adopted store copy over torn follow-up pin/);
  assert.doesNotMatch(
    recovered.stderr,
    /rotated auth is still only in the local file/,
  );
  assert.doesNotMatch(
    recovered.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.equal(existsSync(marker), true);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${recovered.stdout}${recovered.stderr}`);
});

test("persist does not adopt a pinned follow-up rotation over the store write-back", (t) => {
  const dir = workspace(t);
  const followupToken = '{"refresh_token":"followup-token"}';
  writeToken(dir.source, rotatedToken, 0o644);
  writeToken(dir.dest, followupToken);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, followupToken, { mode: 0o600 });
  writeFileSync(`${dir.dest}.unpersisted-authoritative`, rotatedToken, {
    mode: 0o600,
  });
  const persisted = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_persist_unpersisted_rotation
rc=$?
set -e
printf '%s\\n' "$rc"
exit "$rc"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(persisted.status, 1, `${persisted.stdout}\n${persisted.stderr}`);
  assert.match(persisted.stdout, /^1\n?$/);
  assert.doesNotMatch(
    persisted.stderr,
    /adopted store copy over torn follow-up pin/,
  );
  assert.doesNotMatch(
    persisted.stderr,
    /timed out waiting for the shared store lock/,
  );
  assert.doesNotMatch(
    persisted.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(
    readFileSync(`${dir.dest}.unpersisted-authoritative`, "utf8"),
    rotatedToken,
  );
  assert.equal(existsSync(pending.store), false);
  assertNoTokenLeak(`${persisted.stdout}${persisted.stderr}`);
});
