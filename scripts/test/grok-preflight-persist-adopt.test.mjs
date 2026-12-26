import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

test("store-changed write-back adopts the concurrent store and the next prepare is not wedged", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const marker = join(dir.tmp, "grok-started");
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
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${skipped.stdout}${skipped.stderr}`);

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
  assert.equal(existsSync(marker), true);
  assert.doesNotMatch(
    recovered.stderr,
    /rotated auth is still only in the local file/,
  );
  assert.doesNotMatch(recovered.stderr, /kept rotated local auth/);
  assert.doesNotMatch(recovered.stderr, /wrote refreshed/);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${recovered.stdout}${recovered.stderr}`);
});
