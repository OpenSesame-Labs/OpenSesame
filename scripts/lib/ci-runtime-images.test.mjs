import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as nodeTest from "node:test";
import ignore from "@balena/dockerignore";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

// quality:test uses Vitest and the CD contracts also run under node --test.
const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;
const root = repoRootFromHere();
const read = (path) => readFileSync(join(root, path), "utf8");
const image = (name) => read(`ops/containers/${name}/Dockerfile`);
const alpine =
  "node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33";

function matches(source, ...patterns) {
  for (const pattern of patterns) assert.match(source, pattern);
}
function productionInstall(source) {
  matches(
    source,
    /npm ci --omit=dev --ignore-scripts/,
    /find node_modules -name '\.package-lock\.json' -delete/,
    /rm -rf node_modules\/@typescript node_modules\/typescript/,
  );
}

function checkRuntime(source) {
  assert.match(source, /adduser -D -u 10001 app/);
  assert.doesNotMatch(source, /apt-get/);
}

function checkImage(source, stages) {
  it("builds on bookworm-slim and serves on digest-pinned alpine", () => {
    assert.match(source, /^FROM .*node:26-bookworm-slim@\S+ AS build$/m);
    const runtimes = source
      .split(/^FROM /m)
      .filter((block) => block.startsWith(alpine));
    const headers = runtimes.map((block) => block.split(/\r?\n/)[0]);
    assert.deepEqual(headers, stages);
    for (const runtime of runtimes) checkRuntime(runtime);
  });
}

describe("web-pwa runtime image", () => {
  checkImage(image("web-pwa"), [
    `${alpine} AS runtime-from-prebuilt`,
    `${alpine} AS runtime`,
  ]);
});

describe("cli runtime image", () => {
  const cli = image("cli");
  checkImage(cli, [alpine]);
  it("keeps source and release payloads out of both install layers", () => {
    const [builder, runtime] = cli.split(alpine);
    assert.match(
      builder,
      /COPY --from=manifests[\s\S]*npm ci --ignore-scripts[\s\S]*cp -a --no-preserve=ownership[\s\S]*npm rebuild --workspaces --ignore-scripts --offline/,
    );
    assert.doesNotMatch(builder, /COPY \. \./);
    assert.match(
      runtime,
      /release\/package.json[\s\S]*npm-shrinkwrap.json[\s\S]*npm ci --omit=dev --ignore-scripts[\s\S]*--chown=10001:10001 .*release\/ \.\//,
    );
  });

  it("strips nested lockfiles and typescript after production install", () => {
    productionInstall(cli);
  });
});

describe("control-plane runtime image", () => {
  const source = image("control-plane");
  it("installs production dependencies only in the runtime-deps stage", () => {
    assert.match(source, /AS runtime-deps/);
    productionInstall(source);
    // Lockfile installs only, with no dev install or retired Debian build stage.
    assert.doesNotMatch(source, /npm (install|i|add)\b/);
    assert.doesNotMatch(source, /npm ci --ignore-scripts/);
    assert.doesNotMatch(source, /AS build\b/);
  });
  it("keys dependency layers on npm manifests, not on sources", () => {
    matches(
      source,
      /AS manifests/,
      /COPY --from=manifests \/src \.\//,
      /find apps packages examples tests tools -type f ! -name package\.json -delete/,
      /find \. -mindepth 1 -maxdepth 1[\s\S]*! -name patches[\s\S]*-exec rm -rf -- \{\} \+/,
    );
    // Prune workspace files before the root, then install before copying sources.
    for (const [first, second] of [
      [
        "find apps packages examples tests tools -type f",
        "find . -mindepth 1 -maxdepth 1",
      ],
      ["npm ci --omit=dev", "COPY packages ./packages"],
    ]) {
      const start = source.indexOf(first);
      assert.ok(start >= 0, first);
      assert.ok(source.indexOf(second) > start, second);
    }
  });
  it("serves traffic from digest-pinned alpine without apt", () => {
    assert.ok(source.includes(`FROM ${alpine} AS runtime-deps`));
    checkRuntime(source.split("AS runtime-deps")[1] ?? "");
    assert.doesNotMatch(source, /apt-get|bookworm/);
  });
  it("still starts from TypeScript sources with tsx", () => {
    assert.match(
      source,
      /ENTRYPOINT \["node", "--import", "tsx", "packages\/control-plane\/src\/server\.ts"\]/,
    );
    const manifest = JSON.parse(read("packages/control-plane/package.json"));
    assert.match(manifest.dependencies?.tsx, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.devDependencies?.tsx, undefined);
  });
  it("ships the spec data the server imports at module load", () => {
    const scrub = read("packages/log-scrub/src/scrub.ts");
    assert.match(scrub, /spec\/log-scrub\/log-scrub\.json/);
    matches(
      source,
      /^COPY spec\/log-scrub \.\/spec\/log-scrub$/m,
      /^COPY --from=runtime-deps --chown=10001:10001 \/src\/spec\/log-scrub \.\/spec\/log-scrub$/m,
    );
  });
});

describe("web-pwa Docker context", () => {
  it("keeps a prepared Tailscale distribution marker in the repo-root context", () => {
    const hash = "0".repeat(64);
    const probe = `.cache/pwa-tailscale-native-http/distributions/${hash}/${hash}/.docker-context-probe`;
    // Docker matches case-sensitively.
    const context = ignore({ ignorecase: false }).add(read(".dockerignore"));
    assert.equal(context.ignores(probe), false, `Excluded: ${probe}`);
  });
});
