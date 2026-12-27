// The proof jobs consume an already built dist. Let npm select their transitive
// dependencies (including platform-specific sharp bindings) from the root lock.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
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

function install(mode) {
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  const lock = read("package-lock.json");
  const manifest = evidenceManifest(mode, read("package.json"), lock);
  const prefix = mkdtempSync(join(tmpdir(), "pwa-evidence-"));
  lock.packages[""] = manifest;
  writeFileSync(join(prefix, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(prefix, "package-lock.json"), JSON.stringify(lock));
  execFileSync(
    "npm",
    ["ci", "--ignore-scripts", "--include=optional", "--no-fund"],
    { cwd: prefix, stdio: "inherit" },
  );
  const modules = join(prefix, "node_modules");
  verifyInstall(read(join(modules, ".package-lock.json")), lock, manifest);
  symlinkSync(modules, "node_modules", "dir");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  install(process.argv[2]);
