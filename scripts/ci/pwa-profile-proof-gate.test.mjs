import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import {
  assertFullProfileProof,
  assertProfileProof,
  stitchPanels,
} from "./pwa-profile-proof-gate.mjs";
import {
  FULL_INSTALL_PROFILE_PROOF_NAME,
  walksForProof,
} from "./pwa-profile-proof-select.mjs";

const profiles = [
  ["minimal-local", "minimal", 1],
  ["default", "stock", 4],
  ["custom", "stock", undefined],
  ["full", "full", 9],
];

function sample() {
  return profiles.map(([profile, distDigest, switchesOn], index) => ({
    profile,
    setupChoice: profile,
    buildKey: profile,
    distDigest,
    pngHash: `p${index + 1}`,
    distinguishHash: `d${index + 1}`,
    choiceHash: `c${index + 1}`,
    distinguish: profile === "custom" ? "setup-capabilities" : "features",
    switchesOn,
    ceremonyReached: profile === "custom",
  }));
}

function fullEntry() {
  return sample().find((entry) => entry.profile === "full");
}

test("profile proof accepts four distinct walks on three builds", () => {
  assert.doesNotThrow(() => assertProfileProof(sample()));
});

test("full profile proof accepts one full walk", () => {
  assert.doesNotThrow(() => assertFullProfileProof([fullEntry()]));
});

test("full profile proof rejects wrong profile name", () => {
  const wrong = { ...fullEntry(), profile: "default" };
  assert.throws(() => assertFullProfileProof([wrong]), /expected profile full/);
});

test("full profile proof rejects missing screenshot fields", () => {
  for (const field of [
    "pngHash",
    "choiceHash",
    "distDigest",
    "distinguishHash",
  ]) {
    const incomplete = { ...fullEntry(), [field]: "" };
    assert.throws(
      () => assertFullProfileProof([incomplete]),
      new RegExp(`missing ${field}`),
    );
  }
});

test("shared profile PNGs fail with both names and the hash", () => {
  const entries = sample();
  entries[1].pngHash = entries[2].pngHash;
  assert.throws(
    () => assertProfileProof(entries),
    /profile PNG: default and custom both hash p3/,
  );
});

test("stitch stacks both panels into a taller png", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pwa-proof-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  async function panel(name, height, background) {
    const path = join(dir, name);
    const create = { width: 8, height, channels: 3, background };
    await sharp({ create }).png().toFile(path);
    return path;
  }

  const top = await panel("top.png", 4, "#112233");
  async function stitch(name, color) {
    const bottom = await panel(`bottom-${name}`, 6, color);
    const out = join(dir, name);
    await stitchPanels(
      [
        { path: top, label: "Front door" },
        { path: bottom, label: "Features" },
      ],
      out,
    );
    const stitched = await sharp(out).metadata();
    assert.equal(stitched.width, 8);
    assert.ok((stitched.height ?? 0) > 10);
    return readFile(out);
  }

  const first = await stitch("out.png", "#aabbcc");
  const second = await stitch("again.png", "#c81414");
  assert.notDeepEqual(first, second);
});

const walks = profiles.map(([name]) => ({ name }));

test("an empty profile request keeps every walk for local runs", () => {
  for (const request of [undefined, "", "  "]) {
    assert.deepEqual(walksForProof(walks, request), walks);
  }
});

test("a named profile request keeps that walk", () => {
  assert.deepEqual(walksForProof(walks, "default"), [{ name: "default" }]);
  assert.deepEqual(walksForProof(walks, " full "), [{ name: "full" }]);
});

test("CD constant names the full profile", () => {
  assert.equal(FULL_INSTALL_PROFILE_PROOF_NAME, "full");
});

test("assert module does not import sharp", () => {
  const source = readFileSync(
    new URL("./pwa-profile-proof-assert.mjs", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /from "sharp"/);
});

/** One job's lines, up to the job that follows it in the file. */
function jobText(workflow, job, next) {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  const end = workflow.indexOf(`\n  ${next}:\n`, start + 1);
  assert.ok(start >= 0 && end > start, `${job} must come before ${next}`);
  return workflow.slice(start, end);
}

function fullProfileWorkflow(name) {
  const file = new URL(`../../.github/workflows/${name}.yml`, import.meta.url);
  const text = readFileSync(file, "utf8");
  assert.match(text, /PWA_PROFILE_PROOF_NAME: full/);
  assert.doesNotMatch(
    text,
    /profile: \[minimal-local, default, custom, full\]/,
  );
  assert.doesNotMatch(text, /proof-gate:/);
  return text;
}

test("cd-pwa proves the full install profile only", () => {
  const text = fullProfileWorkflow("cd-pwa");
  assert.match(text, /name: Build install profile \(full\)/);
  assert.match(text, /name: Build full install profile dist/);
  assert.match(text, /PWA_PROFILE_PROOF_DIST:/);
  assert.match(text, /name: pwa-profile-proof-\$\{\{ github\.run_id \}\}/);
  assert.match(text, /pwa-full-profile-dist-\$\{\{ github\.run_id \}\}/);
  assert.match(
    text,
    /timeout-minutes: 10\n {4}env:\n {6}PWA_PROFILE_PROOF_NAME: full/s,
  );
  const build = jobText(text, "build", "npm_preview");
  assert.doesNotMatch(build, /needs:.*proof/);
  const preview = jobText(text, "npm_preview", "deploy");
  const deploy = jobText(text, "deploy", "preview_smoke");
  assert.match(preview, /needs: \[main_ci, build, proof\]/);
  assert.match(deploy, /needs: \[main_ci, build, proof\]/);
  const profile = jobText(text, "build_full_profile", "proof");
  assert.doesNotMatch(profile, /needs:|continue-on-error:/);
  assert.match(
    profile,
    /run: node scripts\/ci\/pwa-full-profile-dist-build\.mjs/,
  );
  const proof = jobText(text, "proof", "build");
  assert.match(proof, /needs: \[main_ci, build_full_profile\]/);
  assert.match(
    proof,
    /run: node scripts\/release\/cd-resolve-main-ci-run\.mjs[\s\S]+actions\/download-artifact@/,
  );
  assert.doesNotMatch(proof, /playwright install --with-deps/);
  const smoke = jobText(text, "preview_smoke", "production");
  assert.match(smoke, /timeout-minutes: 30/);
  assert.match(
    text,
    /needs: \[main_ci, proof, build, deploy, npm_preview, preview_smoke\]/,
  );
  assert.match(text, /ci-pages-build\.mjs/);
  assert.doesNotMatch(text, /npm run build -w @opensesame\/pages/);
});

test("pull-request profile proof uses the full profile only", () => {
  const text = fullProfileWorkflow("cd-pwa-profile-proof");
  assert.match(text, /name: Install-profile screenshot \(full\)/);
  assert.match(text, /timeout-minutes: 60/);
  assert.match(text, /bash scripts\/lib\/install-mise-locked\.sh node@24/);
  assert.match(
    text,
    /actions\/cache\/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9/,
  );
  assert.doesNotMatch(text, /jdx\/mise-action/);
  assert.doesNotMatch(text, /actions\/cache\/save@/);
  assert.doesNotMatch(text, /cache:\s*true/);
});
