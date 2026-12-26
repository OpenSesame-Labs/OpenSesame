import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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
  refuseStoreMv,
  runBash,
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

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
  assert.match(
    kept.stderr,
    /kept rotated local auth; stale store was not copied/,
  );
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
