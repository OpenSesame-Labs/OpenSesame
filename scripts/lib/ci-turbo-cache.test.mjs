import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRootFromHere } from "./ci-changed-areas.mjs";
import { turboCacheEnv } from "./ci-turbo-cache.mjs";
import {
  compactBuildArchives,
  taskArchiveFingerprint,
  turboLocalCacheKey,
} from "./ci-turbo-local-cache.mjs";

const token = "remote-cache-token";
const team = "opensesame";
const repository = "OpenSesame-Labs/OpenSesame";

function context(overrides = {}) {
  return {
    eventName: "push",
    repository,
    token,
    team,
    ...overrides,
  };
}

function runCache(overrides) {
  return spawnSync(
    process.execPath,
    [join(repoRootFromHere(), "scripts/lib/ci-turbo-cache.mjs")],
    {
      env: {
        ...process.env,
        GITHUB_REPOSITORY: repository,
        TURBO_TOKEN: token,
        TURBO_TEAM: team,
        ...overrides,
      },
      encoding: "utf8",
    },
  );
}
const ci = readFileSync(
  join(repoRootFromHere(), ".github/workflows/ci.yml"),
  "utf8",
);

function pullCache(headRepository) {
  return turboCacheEnv(context({ eventName: "pull_request", headRepository }));
}

describe("turboCacheEnv", () => {
  it("writes the remote cache when a same-repository run has a token", () => {
    expect(pullCache(repository)).toEqual({
      TURBO_TOKEN: token,
      TURBO_REMOTE_CACHE_READ_ONLY: "false",
      TURBO_TEAM: team,
    });
    expect(turboCacheEnv(context({ eventName: "merge_group" }))).toMatchObject({
      TURBO_REMOTE_CACHE_READ_ONLY: "false",
    });
  });

  it("is read-only for a fork pull request even when a token is present", () => {
    expect(pullCache("other/OpenSesame")).toEqual({
      TURBO_TOKEN: token,
      TURBO_REMOTE_CACHE_READ_ONLY: "true",
      TURBO_TEAM: team,
    });
  });

  it("is read-only when the token secret is missing", () => {
    for (const tokenValue of [undefined, "", "   "]) {
      expect(
        turboCacheEnv(context({ token: tokenValue }))
          .TURBO_REMOTE_CACHE_READ_ONLY,
      ).toBe("true");
    }
    expect(turboCacheEnv(context({ token: undefined })).TURBO_TOKEN).toBe("");
    expect(
      turboCacheEnv({
        event_name: "pull_request",
        repository,
        event: {
          pull_request: { head: { repo: { full_name: repository } } },
        },
        secrets: {},
        vars: { TURBO_TEAM: team },
      }),
    ).toMatchObject({
      TURBO_TOKEN: "",
      TURBO_REMOTE_CACHE_READ_ONLY: "true",
      TURBO_TEAM: team,
    });
  });

  it("treats a pull request with no head repository as read-only", () => {
    expect(
      turboCacheEnv(context({ eventName: "pull_request" }))
        .TURBO_REMOTE_CACHE_READ_ONLY,
    ).toBe("true");
  });

  it("does not print the token when invoked without GITHUB_ENV", () => {
    const result = runCache({ GITHUB_ENV: "", GITHUB_EVENT_NAME: "push" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("TURBO_TOKEN=set");
    expect(result.stdout).not.toContain(token);
    expect(result.stderr ?? "").not.toContain(token);
  });
});

describe("ci.yml remote cache wiring", () => {
  it("sets the three cache variables and keeps fork pulls read-only", () => {
    expect(ci).toContain("TURBO_TOKEN: ${{ secrets.TURBO_TOKEN }}");
    expect(ci).toContain("TURBO_TEAM: ${{ vars.TURBO_TEAM }}");
    expect(ci).toContain("TURBO_REMOTE_CACHE_READ_ONLY:");
    expect(ci).toContain(
      "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository",
    );
    expect(ci).toContain("node scripts/lib/ci-turbo-cache.mjs");
    expect(ci).not.toContain("node scripts/lib/ci-turbo-base.mjs");
    expect(ci).toContain("node scripts/lib/ci-turbo-local-cache.mjs");
    expect(ci).not.toContain("TURBO_COMPARISON_REF:");
  });
});

const scratch = [];
function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}
afterEach(() => {
  for (const directory of scratch.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("appends the cache env file without echoing the token", () => {
  const directory = tempDir("turbo-cache-env-");
  const file = join(directory, "github-env");
  const result = runCache({
    GITHUB_ENV: file,
    GITHUB_EVENT_NAME: "pull_request",
    HEAD_REPOSITORY: "other/OpenSesame",
  });
  expect(result.status).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr ?? "").not.toContain(token);
  expect(readFileSync(file, "utf8")).toBe(
    `TURBO_TOKEN=${token}\nTURBO_REMOTE_CACHE_READ_ONLY=true\nTURBO_TEAM=${team}\n`,
  );
});

const env = {
  RUNNER_OS: "Linux",
  RUNNER_ARCH: "X64",
  GITHUB_SHA: "a".repeat(40),
};
const lock = { lockDigest: "abc123" };

it("keeps two revisions per build and preserves unknown or tied archives", () => {
  const dir = tempDir("turbo-compact-");
  const entries = ["pages", "cli", "pages", "pages", "cli", "cli", "unknown"];
  for (const [i, task] of entries.entries()) {
    const base = join(dir, String(i).repeat(16));
    writeFileSync(base + ".tar.zst", "archive");
    utimesSync(base + ".tar.zst", 1, i === 4 ? 1 : i);
    writeFileSync(base + "-meta.json", "{}");
    writeFileSync(
      base + "-manifest.json",
      task === "unknown"
        ? "invalid"
        : JSON.stringify({
            version: 1,
            files: { [task + "/.turbo/turbo-build.log"]: {} },
          }),
    );
  }
  compactBuildArchives(dir);
  const files = readdirSync(dir);
  expect(files).toHaveLength(18);
  expect(files.some((name) => name.startsWith("0"))).toBe(false);
});

describe("turboLocalCacheKey", () => {
  it("isolates immutable revisions and restores only same-platform, same-lock seeds", () => {
    const first = turboLocalCacheKey(env, lock);
    const second = turboLocalCacheKey(
      { ...env, GITHUB_SHA: "b".repeat(40) },
      lock,
    );
    expect(first.restorePrefix).toBe("turbo-local-v2-Linux-X64-abc123-");
    expect(first.key).toBe(first.restorePrefix + env.GITHUB_SHA);
    expect(second.restorePrefix).toBe(first.restorePrefix);
    expect(second.key).not.toBe(first.key);
    for (const other of [
      turboLocalCacheKey({ ...env, RUNNER_OS: "macOS" }, lock),
      turboLocalCacheKey({ ...env, RUNNER_ARCH: "ARM64" }, lock),
      turboLocalCacheKey(env, { lockDigest: "def456" }),
    ])
      expect(other.key.startsWith(first.restorePrefix)).toBe(false);
    expect(() =>
      turboLocalCacheKey({ ...env, GITHUB_SHA: "" }, lock),
    ).toThrow();
  });

  it("distinguishes new task archives from metadata rewrites and empty builds", () => {
    const dir = tempDir("ci-turbo-");
    expect(taskArchiveFingerprint(join(dir, "missing"))).toBe("");
    writeFileSync(join(dir, "a-meta.json"), "{}");
    expect(taskArchiveFingerprint(dir)).toBe("");
    writeFileSync(join(dir, "a.tar.zst"), "A");
    const first = taskArchiveFingerprint(dir);
    expect(first).not.toBe("");
    writeFileSync(join(dir, "a-meta.json"), '{"duration":1}');
    expect(taskArchiveFingerprint(dir)).toBe(first);
    writeFileSync(join(dir, "b.tar.zst"), "B");
    expect(taskArchiveFingerprint(dir)).not.toBe(first);
  });

  it("guards both cache actions, snapshots around the build, and skips empty or identical saves", () => {
    const job = ci
      .split("\n  typescript-build:\n")[1]
      .split("\n  rust-build:\n")[0];
    const steps = job.split(/\n {6}- /);
    const cache = steps.filter((step) => step.includes("path: .turbo/cache"));
    expect(cache).toHaveLength(2);
    const [restore, save] = cache;
    for (const action of cache) {
      expect(action).toContain("env.TRUSTED_CACHE_SAVE == 'true'");
      expect(action).toContain(
        "key: ${{ steps.turbo_local_meta.outputs.turbo_local_cache_key }}",
      );
    }
    expect(restore).toContain("uses: actions/cache/restore@");
    expect(restore).toContain(
      "restore-keys: ${{ steps.turbo_local_meta.outputs.turbo_local_restore_prefix }}",
    );
    expect(job.split("id: turbo_after")[1]).toContain(
      "ci-turbo-local-cache.mjs compact",
    );
    expect(save).toContain("uses: actions/cache/save@");
    expect(save).toContain("steps.turbo_restore.outputs.cache-hit != 'true'");
    expect(save).toContain("steps.turbo_after.outputs.archives != ''");
    expect(save).toContain(
      "steps.turbo_after.outputs.archives != steps.turbo_before.outputs.archives",
    );
    const order = [
      restore,
      "id: turbo_before",
      "ci-affected-builds.mjs run-ts",
      "id: turbo_after",
      save,
    ].map((s) => job.indexOf(s));
    expect(order.every((n, i) => n >= 0 && (!i || n > order[i - 1]))).toBe(
      true,
    );
  });
});
