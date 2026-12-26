import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const lib = join(root, "scripts/dev/grok-subscription-auth-sync.sh");
export const originalToken = '{"refresh_token":"original-token"}';
export const rotatedToken = '{"refresh_token":"rotated-token"}';
export const concurrentToken = '{"refresh_token":"concurrent-token"}';
// Real coreutils only. Cloud/agent shells may prepend a PATH shim that
// refuses mv when GROK_SUBSCRIPTION_AUTH_* is set (see refuseStoreToLocalCp).
export const basePath =
  "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

export function mode(path) {
  return statSync(path).mode & 0o777;
}

export function namesMatching(dir, prefix) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith(prefix));
}

export function assertNoSnapshots(tmp) {
  assert.deepEqual(namesMatching(tmp, "grok-auth-snap."), []);
  assert.deepEqual(namesMatching(tmp, "grok-auth-store-snap."), []);
}

export function assertNoTokenLeak(text) {
  assert.equal(text.includes("original-token"), false);
  assert.equal(text.includes("rotated-token"), false);
  assert.equal(text.includes("concurrent-token"), false);
}

export function workspace(t) {
  const tmpBase = tmpdir();
  mkdirSync(tmpBase, { recursive: true });
  const rootDir = mkdtempSync(join(tmpBase, "grok-auth-"));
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

export function envFor(dir, extra = {}) {
  return {
    TMPDIR: dir.tmp,
    GROK_SUBSCRIPTION_AUTH_SOURCE: dir.source,
    GROK_SUBSCRIPTION_AUTH_DEST: dir.dest,
    ...extra,
    HOME: dir.home,
    PATH: extra.PATH ?? basePath,
  };
}

export function runBash(dir, script, extraEnv = {}) {
  return spawnSync("bash", ["--noprofile", "--norc", "-c", script], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: envFor(dir, extraEnv),
  });
}

export function writeToken(path, body, fileMode = 0o600) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, body);
  chmodSync(path, fileMode);
}

export function mockBin(dir, files) {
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
export const refuseStoreToLocalCp = `#!/bin/bash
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

export const sourceLib = 'source "$GROK_AUTH_LIB"';

export function unpersistedPaths(dest) {
  return {
    local: `${dest}.unpersisted-rotation`,
    store: `${dest}.unpersisted-store`,
  };
}

export const refuseStoreMv = `#!/bin/bash
real=/bin/mv
for arg in "$@"; do
  if [[ "$arg" == "$GROK_SUBSCRIPTION_AUTH_SOURCE" ]]; then
    printf '%s\\n' "mv: refusing store write-back" >&2
    exit 1
  fi
done
exec "$real" "$@"
`;

export function sidecarJunk(home) {
  return readdirSync(join(home, ".grok")).filter(
    (name) =>
      name.includes(".hold") ||
      name.includes(".bak.") ||
      name.includes(".tmp."),
  );
}

// Fails the live store-sidecar rename and the store auth rename. Temp names
// such as *.unpersisted-store.tmp.<pid> still use /bin/mv.
export const failLiveStoreSidecarMv = `#!/bin/bash
real=/bin/mv
dest=""
for arg in "$@"; do
  if [[ "$arg" == "--" || "$arg" == -* ]]; then
    continue
  fi
  dest="$arg"
done
if [[ "$dest" == "$GROK_SUBSCRIPTION_AUTH_SOURCE" ]]; then
  printf '%s\\n' "mv: refusing store write-back" >&2
  exit 1
fi
case "$dest" in
  *.unpersisted-store)
    printf '%s\\n' "mv: refusing live store sidecar" >&2
    exit 1
    ;;
esac
exec "$real" "$@"
`;
