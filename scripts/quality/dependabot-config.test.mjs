import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const config = readFileSync(join(root, ".github/dependabot.yml"), "utf8");

function entries() {
  return config
    .split(/\n(?= {2}- package-ecosystem: )/)
    .slice(1)
    .map((text) => ({
      ecosystem: text.match(/package-ecosystem: (\S+)/)[1],
      directory: text.match(/directory: (\S+)/)[1],
      text,
    }));
}

test("dependabot npm workspaces use a single root directory entry", () => {
  const npm = entries().filter((entry) => entry.ecosystem === "npm");
  assert.equal(npm.length, 1);
  assert.equal(npm[0].directory, "/");
  assert.match(config, /npm workspaces use ONE root entry at \/ /);
  assert.match(config, /root package-lock\.json/);
  assert.match(config, /Do not add per-package directories/);
});

test("dependabot groups declare wildcard patterns", () => {
  const grouped = entries().filter((entry) =>
    ["npm", "cargo", "github-actions"].includes(entry.ecosystem),
  );
  assert.deepEqual(
    grouped.map((entry) => `${entry.ecosystem} ${entry.directory}`),
    ["cargo /", "cargo /tests/fuzz/cargo", "npm /", "github-actions /"],
  );
  for (const entry of grouped) {
    assert.match(entry.text, /patterns:\n\s+- "\*"/, entry.ecosystem);
  }
});

// `ignore.versions` also filters security updates, so an open range could hide
// a fix. @ai-sdk/openai-compatible is the one reviewed major-line exception.
test("npm version ignores name exact releases", () => {
  const [npm] = entries().filter((entry) => entry.ecosystem === "npm");
  const ignores = [
    ...npm.text.matchAll(
      /- dependency-name: "?([^"\n]+)"?\n\s+versions:\n((?:\s+- "[^"]+"\n)+)/g,
    ),
  ].map(([, name, versions]) => [
    name,
    [...versions.matchAll(/- "([^"]+)"/g)].map(([, version]) => version),
  ]);
  assert.ok(ignores.length > 1);
  for (const [name, versions] of ignores) {
    if (name === "@ai-sdk/openai-compatible") continue;
    for (const version of versions)
      assert.match(version, /^\d+\.\d+\.\d+$/, name);
  }
});

test("dependabot delays every version update by a seven-day cooldown", () => {
  const all = entries();
  assert.ok(all.length >= 9);
  for (const entry of all) {
    assert.match(
      entry.text,
      /\n {4}cooldown:\n {6}default-days: 7\n/,
      `${entry.ecosystem} ${entry.directory}`,
    );
  }
});

test("dependabot watches the base image of every tracked product Dockerfile", () => {
  const docker = entries()
    .filter((entry) => entry.ecosystem === "docker")
    .map((entry) => entry.directory);
  assert.deepEqual(docker, [
    "/.devcontainer",
    "/ops/compose",
    "/ops/containers/cli",
    "/ops/containers/control-plane",
    "/ops/containers/web-pwa",
  ]);
  for (const directory of docker) {
    const dockerfile = readFileSync(
      join(root, directory, "Dockerfile"),
      "utf8",
    );
    assert.match(dockerfile, /^FROM \S+@sha256:[a-f0-9]{64}/m, directory);
  }
});
