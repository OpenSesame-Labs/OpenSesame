import { createHash } from "node:crypto";
import {
  appendFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { repoRootFromHere } from "./ci-affected-graph.mjs";
import { isJsonObject, isString } from "./json-boundary.mjs";

/**
 * @param {Record<string, string | undefined>} env
 * @param {{ lockDigest?: string }} [options]
 */
export function turboLocalCacheKey(env, options = {}) {
  const os = text(env.RUNNER_OS);
  const arch = text(env.RUNNER_ARCH);
  const sha = text(env.GITHUB_SHA);
  if (!os || !arch || !/^[a-f0-9]{40}$/.test(sha))
    throw new Error("Missing runner identity or source SHA");
  const digest =
    options.lockDigest ??
    createHash("sha256")
      .update(readFileSync(resolve(repoRootFromHere(), "package-lock.json")))
      .digest("hex")
      .slice(0, 16);
  const restorePrefix = `turbo-local-v2-${os}-${arch}-${digest}-`;
  return { key: restorePrefix + sha, restorePrefix };
}

function text(value) {
  return isString(value) ? value.trim() : "";
}

// Turbo names archives by task hash. Ignore mutable metadata and timestamps.
export function taskArchiveFingerprint(directory) {
  let files;
  try {
    files = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
  const archives = files
    .filter((entry) => entry.isFile() && entry.name.endsWith(".tar.zst"))
    .map((entry) => entry.name)
    .sort();
  return archives.length
    ? createHash("sha256").update(archives.join("\n")).digest("hex")
    : "";
}

// Each saved snapshot otherwise carries every previous revision of each task.
// Use only Turbo's task log to group archives. Unknown formats stay untouched.
function taskLog(path) {
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    if (!isJsonObject(data) || data.version !== 1 || !isJsonObject(data.files))
      return;
    const logs = Object.keys(data.files).filter((file) =>
      file.endsWith("/.turbo/turbo-build.log"),
    );
    if (logs.length === 1) return logs[0];
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
}

// A file that is already gone is fine; any other failure still throws.
function removeArchive(base) {
  for (const suffix of [".tar.zst", "-manifest.json", "-meta.json"])
    rmSync(base + suffix, { force: true });
}

export function compactBuildArchives(directory) {
  const groups = new Map();
  if (!taskArchiveFingerprint(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-f0-9]{16}\.tar\.zst$/.test(entry.name))
      continue;
    const base = resolve(directory, entry.name.slice(0, 16));
    const task = taskLog(base + "-manifest.json");
    if (!task) continue;
    const group = groups.get(task) ?? [];
    group.push({ base, time: statSync(base + ".tar.zst").mtimeMs });
    groups.set(task, group);
  }
  for (const group of groups.values()) {
    // Retain a fallback revision. Avoid guessing when timestamps tie.
    group.sort((a, b) => b.time - a.time);
    for (const archive of group.slice(2)) {
      if (archive.time >= group[1].time) continue;
      removeArchive(archive.base);
    }
  }
}

function main() {
  if (process.argv[2] === "compact") compactBuildArchives(".turbo/cache");
  if (process.argv[2] === "snapshot" || process.argv[2] === "compact") {
    const fingerprint = taskArchiveFingerprint(".turbo/cache");
    appendFileSync(process.env.GITHUB_OUTPUT, `archives=${fingerprint}\n`);
    return;
  }
  const { key, restorePrefix } = turboLocalCacheKey(process.env);
  const lines = [
    `turbo_local_cache_key=${key}`,
    `turbo_local_restore_prefix=${restorePrefix}`,
  ];
  const body = `${lines.join("\n")}\n`;
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, body);
  process.stdout.write(body);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
