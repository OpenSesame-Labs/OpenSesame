import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertNoSnapshots,
  assertNoTokenLeak,
  concurrentToken,
  lib,
  mockBin,
  mode,
  originalToken,
  rotatedToken,
  runBash,
  sidecarJunk,
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

test("prepare publishes a deferred local-only pin when the store is still stale", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, rotatedToken, { mode: 0o600 });
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
  });
  const published = runBash(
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
  assert.equal(published.status, 0, `${published.stdout}\n${published.stderr}`);
  assert.match(published.stdout, /^ready\nstarted\n?$/);
  assert.match(published.stderr, /restored rotated local auth from snapshot/);
  assert.match(published.stderr, /wrote refreshed local copy back to store/);
  assert.doesNotMatch(
    published.stderr,
    /rotated auth is still only in the local file/,
  );
  assert.doesNotMatch(
    published.stderr,
    /adopted store copy over torn follow-up pin/,
  );
  assert.equal(existsSync(marker), true);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${published.stdout}${published.stderr}`);
});

test("persist records a full pair while the rotation flag is set and the next prepare publishes it", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const saved = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
GROK_AUTH_ROTATION_PERSISTED=1
export GROK_AUTH_ROTATION_PERSISTED
set +e
grok_auth_persist_unpersisted_rotation
status=$?
set -e
grok_auth_cleanup_snapshot
unset GROK_AUTH_ROTATION_PERSISTED
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken },
  );
  assert.equal(saved.status, 1, `${saved.stdout}\n${saved.stderr}`);
  assert.match(saved.stdout, /^1\n?$/);
  assert.doesNotMatch(saved.stderr, /wrote refreshed local copy back to store/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${saved.stdout}${saved.stderr}`);

  const blocked = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
set +e
grok_auth_prepare_for_probe
rc=$?
set -e
printf '%s\\n' "$rc"
exit "$rc"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(blocked.status, 1, `${blocked.stdout}\n${blocked.stderr}`);
  assert.match(blocked.stderr, /rotated auth is still only in the local file/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  writeFileSync(`${dir.dest}.unpersisted-publish`, "1\n", { mode: 0o600 });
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
  assert.match(published.stderr, /wrote refreshed local copy back to store/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(existsSync(pending.local), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${published.stdout}${published.stderr}`);
});

test("persist keeps a torn pin when the store snapshot does not match", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const followupToken = '{"refresh_token":"followup-token"}';
  const pending = unpersistedPaths(dir.dest);
  const marker = join(dir.tmp, "grok-started");
  const saved = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$FOLLOWUP" > "$GROK_SUBSCRIPTION_AUTH_DEST"
printf '%s' "$CONCURRENT" > "$GROK_SUBSCRIPTION_AUTH_SOURCE"
GROK_AUTH_ROTATION_PERSISTED=1
export GROK_AUTH_ROTATION_PERSISTED
set +e
grok_auth_persist_unpersisted_rotation
status=$?
set -e
grok_auth_cleanup_snapshot
unset GROK_AUTH_ROTATION_PERSISTED
printf '%s\\n' "$status"
exit "$status"
`,
    {
      GROK_AUTH_LIB: lib,
      FOLLOWUP: followupToken,
      CONCURRENT: concurrentToken,
    },
  );
  assert.equal(saved.status, 1, `${saved.stdout}\n${saved.stderr}`);
  assert.match(saved.stdout, /^1\n?$/);
  assert.doesNotMatch(saved.stderr, /wrote refreshed local copy back to store/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(existsSync(pending.store), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assertNoSnapshots(dir.tmp);
  assert.equal(
    `${saved.stdout}${saved.stderr}`.includes("followup-token"),
    false,
  );
  assertNoTokenLeak(`${saved.stdout}${saved.stderr}`);

  const path = mockBin(dir, {
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
  });
  const blocked = runBash(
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
  assert.equal(blocked.status, 1, `${blocked.stdout}\n${blocked.stderr}`);
  assert.match(blocked.stdout, /^1\nnot-started\n?$/);
  assert.match(blocked.stderr, /rotated auth is still only in the local file/);
  assert.doesNotMatch(
    blocked.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${blocked.stdout}${blocked.stderr}`);
});

test("record retries publish when the store file disappeared but the snapshot remains", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const recorded = runBash(
    dir,
    `${sourceLib}
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
rm -f -- "$GROK_SUBSCRIPTION_AUTH_SOURCE"
GROK_AUTH_PROBE_OK=1
export GROK_AUTH_PROBE_OK
grok_auth_record_unpersisted_rotation
status=$?
unset GROK_AUTH_PROBE_OK
grok_auth_cleanup_snapshot
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken },
  );
  assert.equal(recorded.status, 0, `${recorded.stdout}\n${recorded.stderr}`);
  assert.match(recorded.stdout, /^0\n?$/);
  assert.equal(existsSync(dir.source), false);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  assert.deepEqual(sidecarJunk(dir.home), []);
  assertNoTokenLeak(`${recorded.stdout}${recorded.stderr}`);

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
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assert.deepEqual(sidecarJunk(dir.home), []);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${published.stdout}${published.stderr}`);
});

test("failed probe after local rotation leaves a sidecar and sync does not stomp it", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const failed = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_snapshot_local >/dev/null
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
exit 3
`,
    { GROK_AUTH_LIB: lib, ROTATED: rotatedToken },
  );
  assert.equal(failed.status, 3, `${failed.stdout}\n${failed.stderr}`);
  assert.doesNotMatch(failed.stderr, /wrote refreshed/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  const publishMarker = `${dir.dest}.unpersisted-publish`;
  assert.equal(existsSync(publishMarker), true);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${failed.stdout}${failed.stderr}`);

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
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(existsSync(publishMarker), true);
  const published = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_persist_unpersisted_rotation
status=$?
set -e
printf '%s\\n' "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(published.status, 0, published.stderr);
  assert.match(published.stdout, /^0\n?$/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assert.equal(existsSync(publishMarker), false);
  assertNoTokenLeak(`${kept.stderr}${published.stderr}`);
});
