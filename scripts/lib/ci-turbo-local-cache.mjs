import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { repoRootFromHere } from "./ci-affected-graph.mjs";
import { isString } from "./json-boundary.mjs";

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

function main() {
  if (process.argv[2] === "snapshot") {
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
