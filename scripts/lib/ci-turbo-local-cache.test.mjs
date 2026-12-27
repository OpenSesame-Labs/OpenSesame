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
import { describe, expect, it } from "vitest";
import {
  compactBuildArchives,
  taskArchiveFingerprint,
  turboLocalCacheKey,
} from "./ci-turbo-local-cache.mjs";

const env = {
  RUNNER_OS: "Linux",
  RUNNER_ARCH: "X64",
  GITHUB_SHA: "a".repeat(40),
};
const lock = { lockDigest: "abc123" };

it("keeps two revisions per build and preserves unknown or tied archives", () => {
  const dir = mkdtempSync(join(tmpdir(), "turbo-compact-"));
  try {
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
    const dir = mkdtempSync(join(tmpdir(), "ci-turbo-"));
    try {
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
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("guards both cache actions, snapshots around the build, and skips empty or identical saves", () => {
    const ci = readFileSync(
      new URL("../../.github/workflows/ci.yml", import.meta.url),
      "utf8",
    );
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
