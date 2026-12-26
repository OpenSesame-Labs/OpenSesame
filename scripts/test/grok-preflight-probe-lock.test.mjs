import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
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
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

test("prepare drops the store lock and snapshot files when snapshot fails", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
mktemp() {
  case "\${1-}" in
    *grok-auth-store-snap*) return 1 ;;
  esac
  command mktemp "$@"
}
set +e
grok_auth_prepare_for_probe
status=$?
set -e
printf '%s\\n' "$status"
printf '%s\\n' "held=\${GROK_AUTH_LOCK_HELD:-0}"
if flock -n -- "$LOCK" true; then
  printf '%s\\n' unlocked
else
  printf '%s\\n' locked
fi
exit "$status"
`,
    { GROK_AUTH_LIB: lib, LOCK: `${dir.source}.lock` },
  );
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^1\nheld=0\nunlocked\n?$/);
  assert.match(result.stderr, /snapshot failed; not starting grok/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("prepare releases the store lock and keeps snapshots for finish_exit write-back", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_prepare_for_probe
printf '%s\\n' "held=\${GROK_AUTH_LOCK_HELD:-0}"
if [[ -n "\${GROK_AUTH_SNAPSHOT_PATH:-}" && -f "$GROK_AUTH_SNAPSHOT_PATH" && -f "$GROK_AUTH_STORE_SNAPSHOT_PATH" ]]; then
  printf '%s\\n' snaps-kept
else
  printf '%s\\n' snaps-missing
fi
if flock -n -- "$LOCK" true; then
  printf '%s\\n' unlocked
else
  printf '%s\\n' locked
fi
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
grok_auth_mark_probe_succeeded
exit 0
`,
    { GROK_AUTH_LIB: lib, LOCK: `${dir.source}.lock`, ROTATED: rotatedToken },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^held=0\nsnaps-kept\nunlocked\n?$/);
  assert.match(result.stderr, /wrote refreshed local copy back to store/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(mode(dir.source), 0o600);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("prepare drops the store lock when a signal is flagged after hold", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const result = runBash(
    dir,
    `${sourceLib}
grok_auth_sync_from_store_if_newer() {
  GROK_AUTH_SIGNAL_RECEIVED=1
  return 0
}
set +e
grok_auth_prepare_for_probe
rc=$?
set -e
printf '%s\\n' "$rc"
printf '%s\\n' "held=\${GROK_AUTH_LOCK_HELD:-0}"
printf '%s\\n' "snap=\${GROK_AUTH_SNAPSHOT_PATH-unset}"
if flock -n -- "$LOCK" true; then
  printf '%s\\n' unlocked
else
  printf '%s\\n' locked
fi
exit "$rc"
`,
    { GROK_AUTH_LIB: lib, LOCK: `${dir.source}.lock` },
  );
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^1\nheld=0\nsnap=unset\nunlocked\n?$/);
  assert.match(result.stderr, /not starting grok/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("headless does not hold the store lock while grok runs", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
if flock -n -- "$LOCK" true; then
  printf '%s\\n' lock-free
else
  printf '%s\\n' lock-held
fi
if compgen -G "$TMPDIR/grok-auth-snap.*" >/dev/null; then
  printf '%s\\n' snaps-kept
else
  printf '%s\\n' snaps-missing
fi
printf '%s' "$ROTATED" > "$GROK_SUBSCRIPTION_AUTH_DEST"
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
      LOCK: `${dir.source}.lock`,
      ROTATED: rotatedToken,
    }),
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /lock-free/);
  assert.match(result.stdout, /snaps-kept/);
  assert.match(result.stdout, /grok-ok/);
  assert.doesNotMatch(result.stdout, /lock-held/);
  assert.equal(readFileSync(dir.source, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});

test("run_child spawns after prepare releases the store lock", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken);
  writeToken(dir.dest, originalToken);
  const marker = join(dir.tmp, "child-ran");
  const fdfile = join(dir.tmp, "child-fd");
  const result = runBash(
    dir,
    `${sourceLib}
trap grok_auth_finish_exit EXIT
grok_auth_prepare_for_probe
printf '%s\\n' "prep=$?"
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
set +e
grok_auth_run_child bash -c 'printf ran > "$MARKER"; if [[ -e /dev/fd/9 || -e /proc/self/fd/9 ]]; then printf open > "$FDFILE"; else printf closed > "$FDFILE"; fi; exit 0'
rc=$?
set -e
printf '%s\\n' "rc=$rc"
exit 0
`,
    {
      GROK_AUTH_LIB: lib,
      LOCK: `${dir.source}.lock`,
      MARKER: marker,
      FDFILE: fdfile,
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(
    result.stdout,
    /^prep=0\nheld=0\nparent-fd9-closed\nunlocked\nrc=0\n?$/,
  );
  assert.equal(readFileSync(marker, "utf8"), "ran");
  assert.equal(readFileSync(fdfile, "utf8"), "closed");
  assert.doesNotMatch(result.stderr, /Bad file descriptor/);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${result.stdout}${result.stderr}`);
});
