import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { NPM_PUBLISH } from "./npm-publish-names.mjs";
import {
  CLI_RELEASE_DIST_BUDGET_BYTES as budget,
  assertCliReleaseDistBudget as checkBudget,
  stageCliRelease,
} from "./prepare-cli-release.mjs";
import { stagePagesRelease } from "./prepare-pages-release.mjs";

const serve = "scripts/release/pages-pwa-serve.mjs";
const original = (path) => new URL(`../../${path}`, import.meta.url);
const read = (path) => fs.readFile(path, "utf8");

async function stage(t, build, { version, name, copy, files }) {
  const root = await fs.mkdtempDisposable(join(tmpdir(), "npm-release-test-"));
  t.after(() => root.remove());
  for (const file of [...copy, ...Object.keys(files)]) {
    const path = join(root.path, file);
    await fs.mkdir(dirname(path), { recursive: true });
    if (copy.includes(file)) await fs.copyFile(original(file), path);
    else await fs.writeFile(path, files[file]);
  }
  const dir = await build(version, { repositoryRoot: root.path });
  const manifest = JSON.parse(await read(join(dir, "package.json")));
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  assert.equal(manifest.publishConfig.access, "public");
  return { dir, manifest };
}

test("pages pwa serve binds PORT and optional HOST", async () => {
  const source = await read(original(serve));
  assert.match(source, /process\.env\.PORT \?\? "5180"/);
  assert.match(source, /process\.env\.HOST \?\? "localhost"/);
  assert.match(source, /server\.listen\(port, host/);
});

test("stagePagesRelease bundles dist and a local serve bin", async (t) => {
  const html = "<!doctype html><title>PWA</title>\n";
  const { dir, manifest } = await stage(t, stagePagesRelease, {
    version: "0.0.0-alpha.0",
    name: NPM_PUBLISH.webPwa.name,
    copy: [serve],
    files: {
      "apps/pages/package.json": '{"description":"fixture"}\n',
      "apps/pages/dist/index.html": html,
      "apps/pages/dist/manifest.webmanifest": '{"name":"OpenSesame"}\n',
    },
  });
  assert.equal(manifest.bin["opensesame-pages"], "bin/serve.mjs");
  assert.equal(await read(join(dir, "dist/index.html")), html);
  assert.equal(
    await read(join(dir, "bin/serve.mjs")),
    await read(original(serve)),
  );
});

const probe = "dist/cd-release-pack-probe";
const leaf = `${probe}/leaf.js`;
const cliName = "@opensesame-labs/cli";
const hasMaps = (paths) => paths.some((path) => path.endsWith(".map"));

/** A stray sourcemap in the staged dist must still stay out of the pack. */
async function checkPack(dir) {
  const stray = `${probe}/sneak.js.map`;
  await fs.writeFile(join(dir, stray), "{}\n");
  const args = ["pack", "--dry-run", "--json", "--ignore-scripts"];
  const cache = join(dirname(dir), ".npm-cache");
  const { stdout } = await promisify(execFile)("npm", args, {
    cwd: dir,
    env: { ...process.env, npm_config_cache: cache },
  });
  const packed = JSON.parse(stdout);
  const entry = Array.isArray(packed)
    ? packed.find((item) => item.name === cliName)
    : packed;
  assert.ok(entry);
  const paths = entry.files.map((file) => file.path);
  assert.equal(hasMaps(paths), false);
  assert.ok(paths.includes("dist/bin.js"));
  assert.ok(paths.includes(leaf));
  assert.equal(paths.includes(stray), false);
}

test("stageCliRelease writes a public publish manifest at the planned version", async (t) => {
  const { dir, manifest } = await stage(t, stageCliRelease, {
    version: "0.1.0-nightly.20261102",
    name: cliName,
    copy: ["packages/cli/package.json", "packages/cli/README.md"],
    files: {
      "packages/cli/dist/bin.js": "// stub\n",
      [`packages/cli/${leaf}`]: "keep\n",
      [`packages/cli/${leaf}.map`]: "{}\n",
    },
  });
  assert.equal(manifest.bin.opensesame, "dist/bin.js");
  assert.equal(manifest.publishConfig.provenance, true);
  assert.deepEqual(manifest.files, ["dist", "!dist/**/*.map"]);
  const entries = await fs.readdir(dir, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
  assert.equal(hasMaps(files), false);
  assert.ok(files.includes(join(dir, leaf)));
  let bytes = 0;
  for (const file of files) {
    if (file.startsWith(join(dir, "dist/")))
      bytes += (await fs.stat(file)).size;
  }
  assert.ok(bytes > 0);
  assert.ok(bytes <= budget);
  assert.throws(() => checkBudget(budget + 1), new RegExp(`over ${budget}`));
  assert.throws(() => checkBudget(1.5), /not a byte count/);
  await checkPack(dir);
});
