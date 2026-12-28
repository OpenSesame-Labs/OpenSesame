// The proof jobs consume an already built dist. Select their transitive
// dependencies (including platform-specific sharp bindings) from the root lock.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isString } from "../lib/json-boundary.mjs";

export function evidenceManifest(mode, manifest, lock) {
  const names = ["playwright-core"];
  if (mode === "proof") names.push("@playwright/test", "sharp");
  else if (mode !== "smoke") throw new Error("Expected proof or smoke");
  const dependencies = {};
  for (const name of names) {
    const version = manifest.devDependencies[name];
    if (
      !isString(version) ||
      version !== lock.packages[""].devDependencies[name] ||
      version !== lock.packages[`node_modules/${name}`]?.version
    )
      throw new Error(`Missing or inconsistent evidence pin: ${name}`);
    dependencies[name] = version;
  }
  return { private: true, dependencies };
}

// npm 10 reifies unrelated lock entries even when the root no longer lists
// them. Keep the exact locked paths, including nested and optional packages.
export function evidenceLock(manifest, lock) {
  const packages = { "": manifest };
  function visit(parent, name) {
    let base = parent;
    let path;
    for (;;) {
      path = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
      if (Object.hasOwn(lock.packages, path)) break;
      if (!base) throw new Error(`Missing locked dependency: ${name}`);
      base = base.slice(0, Math.max(0, base.lastIndexOf("/node_modules/")));
    }
    if (Object.hasOwn(packages, path)) return;
    const entry = lock.packages[path];
    if (!entry.integrity || !entry.resolved?.startsWith("https://"))
      throw new Error(`Expected a locked registry package: ${path}`);
    packages[path] = entry;
    for (const child of Object.keys({
      ...entry.dependencies,
      ...entry.optionalDependencies,
      ...entry.peerDependencies,
    }))
      visit(path, child);
  }
  for (const name of Object.keys(manifest.dependencies)) visit("", name);
  return { lockfileVersion: lock.lockfileVersion, requires: true, packages };
}

export function verifyInstall(installed, lock, manifest) {
  for (const name of Object.keys(manifest.dependencies)) {
    if (!installed.packages[`node_modules/${name}`])
      throw new Error(`Missing evidence dependency: ${name}`);
  }
  for (const [path, entry] of Object.entries(installed.packages)) {
    const source = lock.packages[path];
    if (
      !source?.integrity ||
      entry.integrity !== source.integrity ||
      entry.version !== source.version ||
      entry.resolved !== source.resolved
    )
      throw new Error(`Evidence dependency differs from root lock: ${path}`);
  }
}

// The reduced npm install has no workspaces. Restore just the local script
// exports needed by the screenshot job after verifying registry packages.
export function linkPagesProof(modules) {
  const scope = join(modules, "@opensesame");
  mkdirSync(scope, { recursive: true });
  symlinkSync(resolve("apps/pages"), join(scope, "pages"), "dir");
}

function install(mode) {
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  const lock = read("package-lock.json");
  const manifest = evidenceManifest(mode, read("package.json"), lock);
  const prefix = mkdtempSync(join(tmpdir(), "pwa-evidence-"));
  const subset = evidenceLock(manifest, lock);
  writeFileSync(join(prefix, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(prefix, "package-lock.json"), JSON.stringify(subset));
  execFileSync(
    "npm",
    ["ci", "--ignore-scripts", "--include=optional", "--no-fund"],
    { cwd: prefix, stdio: "inherit" },
  );
  const modules = join(prefix, "node_modules");
  verifyInstall(read(join(modules, ".package-lock.json")), subset, manifest);
  if (mode === "proof") linkPagesProof(modules);
  symlinkSync(modules, "node_modules", "dir");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  install(process.argv[2]);
