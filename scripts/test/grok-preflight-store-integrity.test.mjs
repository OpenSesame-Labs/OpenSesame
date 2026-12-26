import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertNoSnapshots,
  assertNoTokenLeak,
  concurrentToken,
  lib,
  mockBin,
  mode,
  namesMatching,
  originalToken,
  rotatedToken,
  runBash,
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

test("persist clears a torn pin when local is still the write-back artifact", (t) => {
  const dir = workspace(t);
  const followupToken = '{"refresh_token":"followup-token"}';
  writeToken(dir.source, rotatedToken, 0o644);
  writeToken(dir.dest, rotatedToken);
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
  assert.equal(persisted.status, 0, `${persisted.stdout}\n${persisted.stderr}`);
  assert.match(persisted.stdout, /^0\n?$/);
  assert.doesNotMatch(
    persisted.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.doesNotMatch(
    persisted.stderr,
    /timed out waiting for the shared store lock/,
  );
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(`${dir.dest}.unpersisted-authoritative`), false);
  assertNoTokenLeak(`${persisted.stdout}${persisted.stderr}`);
});

test("torn follow-up is not published when the store moved forward", (t) => {
  const dir = workspace(t);
  const followupToken = '{"refresh_token":"followup-token"}';
  writeToken(dir.source, concurrentToken, 0o644);
  writeToken(dir.dest, followupToken);
  const marker = join(dir.tmp, "grok-started");
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, followupToken, { mode: 0o600 });
  writeFileSync(`${dir.dest}.unpersisted-authoritative`, rotatedToken, {
    mode: 0o600,
  });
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
  assert.match(
    blocked.stderr,
    /rotated auth is still only in the local file; not starting grok/,
  );
  assert.doesNotMatch(
    blocked.stderr,
    /adopted store copy over torn follow-up pin/,
  );
  assert.doesNotMatch(
    blocked.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), followupToken);
  assert.equal(readFileSync(pending.local, "utf8"), followupToken);
  assert.equal(
    readFileSync(`${dir.dest}.unpersisted-authoritative`, "utf8"),
    rotatedToken,
  );
  assert.equal(existsSync(pending.store), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${blocked.stdout}${blocked.stderr}`);
});

test("sync does not copy an empty store over local auth", (t) => {
  const dir = workspace(t);
  writeToken(dir.dest, rotatedToken);
  writeFileSync(dir.source, "");
  chmodSync(dir.source, 0o644);
  const result = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_sync_from_store_if_newer
status=$?
set -e
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^1\n?$/);
  assert.match(
    result.stderr,
    /empty or unreadable store is not newer; local auth was left in place/,
  );
  assert.doesNotMatch(result.stderr, /refreshed local from store copy/);
  assert.doesNotMatch(result.stderr, /installed local from store/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(readFileSync(dir.source, "utf8"), "");
  assert.deepEqual(
    namesMatching(join(dir.home, ".grok"), "auth.json.tmp."),
    [],
  );
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("prepare does not start grok when the shared store is truncated", (t) => {
  const dir = workspace(t);
  writeToken(dir.dest, rotatedToken);
  writeFileSync(dir.source, "");
  chmodSync(dir.source, 0o644);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, rotatedToken, { mode: 0o600 });
  writeFileSync(pending.store, originalToken, { mode: 0o600 });
  const marker = join(dir.tmp, "grok-started");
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
  assert.match(
    blocked.stderr,
    /empty or unreadable store is not newer; local auth was left in place/,
  );
  assert.match(blocked.stderr, /store to local copy failed; not starting grok/);
  assert.doesNotMatch(blocked.stderr, /refreshed local from store copy/);
  assert.doesNotMatch(
    blocked.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), "");
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(existsSync(`${dir.dest}.unpersisted-publish`), false);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${blocked.stdout}${blocked.stderr}`);
});

test("persist does not adopt an empty store over local auth", (t) => {
  const dir = workspace(t);
  writeToken(dir.dest, rotatedToken);
  writeFileSync(dir.source, "");
  chmodSync(dir.source, 0o644);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, rotatedToken, { mode: 0o600 });
  writeFileSync(pending.store, originalToken, { mode: 0o600 });
  const persisted = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_run_locked env \\
  GROK_AUTH_LIB="$GROK_AUTH_LIB" \\
  GROK_AUTH_WB_SRC="$GROK_SUBSCRIPTION_AUTH_DEST" \\
  GROK_AUTH_WB_DEST="$GROK_SUBSCRIPTION_AUTH_SOURCE" \\
  bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_persist_unpersisted_locked_body'
status=$?
set -e
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(persisted.status, 1, `${persisted.stdout}\n${persisted.stderr}`);
  assert.match(persisted.stdout, /^1\n?$/);
  assert.match(
    persisted.stderr,
    /empty or unreadable store is not newer; local auth was left in place/,
  );
  assert.doesNotMatch(
    persisted.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.doesNotMatch(persisted.stderr, /refreshed local from store copy/);
  assert.doesNotMatch(
    persisted.stderr,
    /timed out waiting for the shared store lock/,
  );
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), "");
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assertNoTokenLeak(`${persisted.stdout}${persisted.stderr}`);
});

test("persist still adopts a readable non-empty store that moved forward", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, concurrentToken, 0o644);
  writeToken(dir.dest, rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, rotatedToken, { mode: 0o600 });
  writeFileSync(pending.store, originalToken, { mode: 0o600 });
  const persisted = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_run_locked env \\
  GROK_AUTH_LIB="$GROK_AUTH_LIB" \\
  GROK_AUTH_WB_SRC="$GROK_SUBSCRIPTION_AUTH_DEST" \\
  GROK_AUTH_WB_DEST="$GROK_SUBSCRIPTION_AUTH_SOURCE" \\
  bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_persist_unpersisted_locked_body'
status=$?
set -e
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(persisted.status, 0, `${persisted.stdout}\n${persisted.stderr}`);
  assert.match(persisted.stdout, /^0\n?$/);
  assert.doesNotMatch(
    persisted.stderr,
    /empty or unreadable store is not newer/,
  );
  assert.equal(readFileSync(dir.source, "utf8"), concurrentToken);
  assert.equal(readFileSync(dir.dest, "utf8"), concurrentToken);
  assert.equal(mode(dir.dest), 0o600);
  assert.equal(existsSync(pending.local), false);
  assert.equal(existsSync(pending.store), false);
  assertNoTokenLeak(`${persisted.stdout}${persisted.stderr}`);
});

test("sync and persist leave local auth in place when the store is not readable", (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("chmod 000 does not deny read when the suite runs as root");
    return;
  }
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, rotatedToken);
  const pending = unpersistedPaths(dir.dest);
  writeFileSync(pending.local, rotatedToken, { mode: 0o600 });
  writeFileSync(pending.store, originalToken, { mode: 0o600 });
  chmodSync(dir.source, 0o000);
  const synced = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_run_locked env \\
  GROK_AUTH_LIB="$GROK_AUTH_LIB" \\
  GROK_AUTH_SYNC_SRC="$GROK_SUBSCRIPTION_AUTH_SOURCE" \\
  GROK_AUTH_SYNC_DEST="$GROK_SUBSCRIPTION_AUTH_DEST" \\
  bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_sync_locked_body'
status=$?
set -e
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(synced.status, 1, `${synced.stdout}\n${synced.stderr}`);
  assert.match(synced.stdout, /^1\n?$/);
  assert.match(
    synced.stderr,
    /shared store is not readable; rotated local auth was left in place/,
  );
  assert.doesNotMatch(synced.stderr, /refreshed local from store copy/);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(statSync(dir.source).size, originalToken.length);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assertNoTokenLeak(`${synced.stdout}${synced.stderr}`);

  const persisted = runBash(
    dir,
    `${sourceLib}
set +e
grok_auth_run_locked env \\
  GROK_AUTH_LIB="$GROK_AUTH_LIB" \\
  GROK_AUTH_WB_SRC="$GROK_SUBSCRIPTION_AUTH_DEST" \\
  GROK_AUTH_WB_DEST="$GROK_SUBSCRIPTION_AUTH_SOURCE" \\
  bash --noprofile --norc -c 'source "$GROK_AUTH_LIB"; grok_auth_persist_unpersisted_locked_body'
status=$?
set -e
printf '%s\\n' "$status"
exit "$status"
`,
    { GROK_AUTH_LIB: lib },
  );
  assert.equal(persisted.status, 1, `${persisted.stdout}\n${persisted.stderr}`);
  assert.match(persisted.stdout, /^1\n?$/);
  assert.match(
    persisted.stderr,
    /shared store is not readable; rotated local auth was left in place/,
  );
  assert.doesNotMatch(
    persisted.stderr,
    /wrote refreshed local copy back to store/,
  );
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(statSync(dir.source).size, originalToken.length);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assertNoTokenLeak(`${persisted.stdout}${persisted.stderr}`);
  chmodSync(dir.source, 0o600);
});
