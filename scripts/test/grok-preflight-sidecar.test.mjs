import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertNoSnapshots,
  assertNoTokenLeak,
  basePath,
  envFor,
  failLiveStoreSidecarMv,
  lib,
  mockBin,
  mode,
  namesMatching,
  originalToken,
  refuseStoreMv,
  root,
  rotatedToken,
  runBash,
  sidecarJunk,
  sourceLib,
  unpersistedPaths,
  workspace,
  writeToken,
} from "./grok-preflight-fixtures.mjs";

test("prepare does not start grok while a rotated token is still only local", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const marker = join(dir.tmp, "grok-started");
  const pending = unpersistedPaths(dir.dest);
  const path = mockBin(dir, {
    mv: refuseStoreMv,
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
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
  assert.match(
    blocked.stderr,
    /rotated auth is still only in the local file; not starting grok/,
  );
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
  assert.deepEqual(
    namesMatching(join(dir.home, ".grok"), "auth.json.tmp."),
    [],
  );
  assertNoTokenLeak(`${persisted.stdout}${persisted.stderr}`);
});

test("envFor pins HOME and honors an explicit PATH in extra", () => {
  const dir = {
    home: "/home/pin",
    tmp: "/tmp/pin",
    source: "/store/auth.json",
    dest: "/home/pin/.grok/auth.json",
  };
  const overridden = envFor(dir, {
    HOME: "/wrong-home",
    PATH: "/mock-bin",
    TMPDIR: "/custom-tmp",
  });
  assert.equal(overridden.HOME, dir.home);
  assert.equal(overridden.PATH, "/mock-bin");
  assert.equal(overridden.TMPDIR, "/custom-tmp");
  const pinned = envFor(dir, { HOME: "/wrong-home", OTHER: "1" });
  assert.equal(pinned.HOME, dir.home);
  assert.equal(pinned.PATH, basePath);
  assert.equal(pinned.OTHER, "1");
});

test("partial sidecar mv does not leave a torn pair or let prepare start grok", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const pending = unpersistedPaths(dir.dest);
  const marker = join(dir.tmp, "grok-started");
  const path = mockBin(dir, {
    mv: failLiveStoreSidecarMv,
    grok: '#!/bin/bash\nprintf started > "$MARKER"\nexit 0\n',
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
    { GROK_AUTH_LIB: lib, PATH: path, ROTATED: rotatedToken, MARKER: marker },
  );
  assert.equal(failed.status, 1, `${failed.stdout}\n${failed.stderr}`);
  assert.match(failed.stderr, /could not be written back to the store/);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.equal(mode(pending.local), 0o600);
  assert.equal(mode(pending.store), 0o600);
  assert.deepEqual(sidecarJunk(dir.home), []);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(failed.stderr);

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
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(dir.dest, "utf8"), rotatedToken);
  assert.equal(readFileSync(dir.source, "utf8"), originalToken);
  assert.equal(readFileSync(pending.local, "utf8"), rotatedToken);
  assert.equal(readFileSync(pending.store, "utf8"), originalToken);
  assert.deepEqual(sidecarJunk(dir.home), []);
  assertNoSnapshots(dir.tmp);
  assertNoTokenLeak(`${blocked.stdout}${blocked.stderr}`);
});

test("redact_error_line strips bearer tokens, JWTs, and sk- keys", (t) => {
  const dir = workspace(t);
  const result = runBash(
    dir,
    `${sourceLib}
printf '%s\n' "Authorization: Bearer super-secret-token eyJaaa.bbb.ccc sk-abcdef123456" | grok_auth_redact_error_line
printf '\n'
printf '%s\n' "prefix $XAI_API_KEY tail" | grok_auth_redact_error_line
printf '\n'
`,
    {
      GROK_AUTH_LIB: lib,
      XAI_API_KEY: "runtime-key-must-not-reach-grok",
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Bearer \[redacted\]/);
  assert.match(result.stdout, /prefix \[redacted\] tail/);
  assert.equal(result.stdout.includes("super-secret-token"), false);
  assert.equal(result.stdout.includes("eyJaaa"), false);
  assert.equal(result.stdout.includes("sk-abcdef123456"), false);
  assert.equal(
    result.stdout.includes("runtime-key-must-not-reach-grok"),
    false,
  );
  assert.equal(result.stdout.length <= 500 * 2 + 4, true);
});

test("grok-preflight redacts resolve stderr before printing", (t) => {
  const dir = workspace(t);
  writeToken(dir.source, originalToken, 0o644);
  writeToken(dir.dest, originalToken);
  const count = join(dir.tmp, "grok-count-redact");
  const path = mockBin(dir, {
    git: "#!/bin/bash\nexit 0\n",
    grok: `#!/bin/bash
n=0
if [[ -f "$COUNT" ]]; then n=$(cat "$COUNT"); fi
n=$((n + 1))
printf '%s' "$n" > "$COUNT"
if [[ "$n" -eq 1 ]]; then
  echo listed
  exit 0
fi
printf '%s\\n' "Authorization: Bearer super-secret-token" >&2
printf '%s\\n' "sk-abcdef123456" >&2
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
      COUNT: count,
    }),
  });
  assert.equal(result.status, 9, `${result.stdout}\n${result.stderr}`);
  const combined = `${result.stdout}${result.stderr}`;
  assert.match(combined, /model resolution failed after the auth write-back/);
  assert.match(combined, /Bearer \[redacted\]/);
  assert.match(combined, /\[redacted\]/);
  assert.equal(combined.includes("super-secret-token"), false);
  assert.equal(combined.includes("sk-abcdef123456"), false);
  assert.doesNotMatch(combined, /grok subscription: ok/);
  assertNoTokenLeak(combined);
});
