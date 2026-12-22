#!/usr/bin/env node
/**
 * Mobile first-vault / setup tutorial evidence per install profile.
 *
 * Builds each install profile walk (`minimal-local`, `default`, `custom`,
 * `full` — the same `resolveWalks` set as the checklist), then walks the
 * mobile first-vault tutorial on each build at a phone viewport
 * (390×844, touch) with `runFirstVaultPass`, saving a PNG per coach beat.
 * The gate guide names the setup road that matches each profile build
 * (minimal-local → Minimal, full → Full, custom stock build → Custom via
 * `VITE_GATE_SETUP_ROAD`, default stock → Default). minimal-local has no
 * account item type, so its walk turns on the Account pack where the stock
 * builds go straight to the shell guide.
 *
 *   npm run capture:mobile-tutorial-profiles -w @opensesame/pages
 *
 * Output lands in
 * `<workspace>/work/mobile-tutorial-evidence/pr-<pr>-shots-<head8>/<phase>/<profile>/`
 * where `<head8>` is the built tree's `git rev-parse --short=8 HEAD` — the
 * merge commit for the default `after` phase, main's head for `before`.
 *
 * Two phases, two runs:
 *
 *   after   — the current tree (default). Run after the merge commits.
 *   before  — a pristine `origin/main` checkout:
 *               node scripts/capture-mobile-tutorial-profile-evidence.mjs \
 *                 --phase before --tree /path/to/main-checkout
 *             `--tree` needs its own `npm ci`: the root `node_modules`
 *             symlinks `@opensesame/*` at this repo's packages, which would
 *             leak the merged sources into a main build.
 *
 * `VERIFY_SKIP_BUILD=1` reuses `dist-profiles/mobile-tutorial-<build>/`.
 * `MOBILE_TUTORIAL_OUT` overrides the output root.
 *
 * The dist is served at `localhost`, not `127.0.0.1`: browsers refuse WebAuthn
 * ceremonies on a raw IP origin, and two of the walk's roads seal the first
 * vault with a passkey, so the walk must stand on a DNS hostname.
 *
 * The four profiles must not produce byte-identical shot sets: a profile
 * build that did not take (four identical digests) fails the run.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findChromium } from "./duress/find-chromium.mjs";
import {
  createHarness,
  serveLoopbackDist,
} from "./lib/static-origin-harness.mjs";
import { runBeforeMobileBaseline } from "./lib/tutorial-before-mobile-baseline.mjs";
import { createTutorialPageFactory } from "./lib/tutorial-page.mjs";
import {
  buildDist,
  resolveWalks,
} from "./lib/verification-checklist-profiles.mjs";
import { BASE } from "./lib/verification-checklist-shot.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultPagesRoot = path.join(here, "..");
const workspaceRoot = path.resolve(defaultPagesRoot, "../..");

function argValue(name) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const phase =
  argValue("--phase") ?? process.env.MOBILE_TUTORIAL_PHASE ?? "after";
const tree = path.resolve(
  argValue("--tree") ??
    process.env.MOBILE_TUTORIAL_TREE ??
    path.resolve(defaultPagesRoot, "../.."),
);
const pagesRoot =
  tree === path.resolve(defaultPagesRoot, "../..")
    ? defaultPagesRoot
    : path.join(tree, "apps", "pages");
const scriptsDir = path.join(pagesRoot, "scripts");
const profilesDir = path.join(pagesRoot, "capability-profiles");

const head = execFileSync(
  "git",
  ["-C", tree, "rev-parse", "--short=8", "HEAD"],
  {
    encoding: "utf8",
  },
).trim();
const prLabel = process.env.MOBILE_TUTORIAL_PR ?? "2878";
const outRoot =
  process.env.MOBILE_TUTORIAL_OUT ??
  path.join(
    workspaceRoot,
    "work",
    "mobile-tutorial-evidence",
    `pr-${prLabel}-shots-${head}`,
  );
const outDir = path.join(outRoot, phase);

const discovery = findChromium();
if (!discovery.path) throw new Error("no chromium for mobile tutorial capture");
process.env.PLAYWRIGHT_CHROMIUM = discovery.path;
const { chromium } = await import("playwright");

function pngFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...pngFiles(full));
    else if (entry.endsWith(".png")) out.push(full);
  }
  return out.sort();
}

function digestFile(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function profileDigest(dir) {
  const lines = pngFiles(dir).map(
    (file) => `${digestFile(file)}  ${path.relative(dir, file)}`,
  );
  return {
    count: lines.length,
    composite: createHash("sha256").update(lines.join("\n")).digest("hex"),
    files: lines,
  };
}

const beforeSpawnEnv =
  phase === "before" && path.resolve(tree) !== path.resolve(workspaceRoot)
    ? {
        NODE_PATH: [
          path.join(workspaceRoot, "node_modules"),
          process.env.NODE_PATH ?? "",
        ]
          .filter(Boolean)
          .join(path.delimiter),
      }
    : {};

const browser = await chromium.launch({
  executablePath: discovery.path,
  headless: true,
});
const walks = resolveWalks(profilesDir);
if (walks.length === 0) {
  console.error("[mobile-tutorial] no capability profile walks resolved");
  process.exit(1);
}
const built = new Set();
const manifests = [];
const failures = [];

for (const walk of walks) {
  console.log(
    `\n[mobile-tutorial] ${phase} ${walk.name} (${walk.note || "fixture build"})`,
  );
  const dist = path.join(
    pagesRoot,
    "dist-profiles",
    `mobile-tutorial-${walk.buildKey}`,
  );
  // default and custom share the stock build; a buildKey already built in
  // this run is reused rather than rebuilt.
  const reuseBuild = built.has(walk.buildKey);
  const skipWasSet = process.env.VERIFY_SKIP_BUILD === "1";
  if (reuseBuild) process.env.VERIFY_SKIP_BUILD = "1";
  try {
    buildDist({
      appRoot: pagesRoot,
      scriptsDir,
      outDir: dist,
      capabilityProfile: walk.capabilityProfile,
      viteEnv: walk.viteEnv,
      spawnEnv: beforeSpawnEnv,
    });
  } finally {
    if (reuseBuild) {
      if (skipWasSet) process.env.VERIFY_SKIP_BUILD = "1";
      else delete process.env.VERIFY_SKIP_BUILD;
    }
  }
  built.add(walk.buildKey);
  delete process.env.TUTORIALS_KEYBOARD_VIEWPORT;
  delete process.env.TUTORIALS_RECOVERY;
  delete process.env.TUTORIALS_PEPPER_BACK;
  delete process.env.TUTORIALS_GENERATION_FAILURE;

  // The passkey road needs a DNS hostname: browsers refuse WebAuthn on a raw
  // IP origin, and two of this walk's roads seal with a passkey. The bytes are
  // the same; only the host the person stands on changes.
  const server = await serveLoopbackDist({
    dist,
    base: BASE,
    host: "localhost",
  });
  const profileOut = path.join(outDir, walk.name);
  mkdirSync(profileOut, { recursive: true });
  const harness = createHarness({
    dist,
    origin: server.origin,
    base: BASE,
    out: profileOut,
  });
  const localFailures = [];
  const check = (ok, what) => {
    if (!ok) localFailures.push(what);
  };
  try {
    const newPage = createTutorialPageFactory({ browser, devUrl: "", harness });
    if (phase === "before") {
      await runBeforeMobileBaseline({
        newPage,
        origin: server.origin,
        base: BASE,
        out: profileOut,
        walk,
      });
    } else {
      const { runFirstVaultPass } = await import(
        "./lib/tutorial-first-vault.mjs"
      );
      await runFirstVaultPass({
        newPage,
        width: 390,
        origin: server.origin,
        base: BASE,
        check,
        phone: true,
        out: profileOut,
        keepShots: true,
        setupChoice: walk.setupChoice,
      });
    }
  } finally {
    await server.close();
  }
  const digest = profileDigest(profileOut);
  for (const file of pngFiles(profileOut)) {
    if (path.basename(file).includes("failure")) {
      localFailures.push(`failure screenshot retained: ${path.basename(file)}`);
    }
  }
  manifests.push({
    phase,
    profile: walk.name,
    buildKey: walk.buildKey,
    dir: profileOut,
    pngCount: digest.count,
    files: digest.files,
    sha256: digest.composite,
    walkFailures: localFailures,
  });
  failures.push(...localFailures.map((what) => `${walk.name}: ${what}`));
  console.log(
    `[mobile-tutorial] ${walk.name}: ${digest.count} PNGs, composite ${digest.composite.slice(0, 16)}…`,
  );
}

await browser.close();

mkdirSync(outDir, { recursive: true });
const composites = manifests.map((manifest) => manifest.sha256);
const unique = new Set(composites);
const report = [
  `phase: ${phase}`,
  `tree: ${tree} (${head})`,
  `profiles: ${walks.map((walk) => walk.name).join(", ")}`,
  `unique composite digests: ${unique.size} of ${manifests.length}`,
  "",
  ...manifests.flatMap((manifest) => [
    `## ${manifest.profile} → ${manifest.sha256} (${manifest.pngCount} PNGs)`,
    ...manifest.files,
    "",
  ]),
];
writeFileSync(path.join(outDir, "cross-profile-hashes.txt"), report.join("\n"));
writeFileSync(
  path.join(outDir, "manifest.json"),
  JSON.stringify({ phase, tree, head, manifests }, null, 2),
);

if (unique.size === manifests.length && manifests.length > 1) {
  console.log(
    `\n[mobile-tutorial] all ${manifests.length} profile shot sets are distinct`,
  );
} else if (manifests.length > 1) {
  failures.push(
    `expected ${manifests.length} distinct profile shot sets, got ${unique.size} unique composite digests`,
  );
}

if (failures.length > 0) {
  console.error(`\n[mobile-tutorial] FAILURES:\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`[mobile-tutorial] evidence → ${outDir}`);
