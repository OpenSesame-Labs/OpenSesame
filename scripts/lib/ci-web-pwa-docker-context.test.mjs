import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as nodeTest from "node:test";
import ignore from "@balena/dockerignore";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

// quality:test loads this file with Vitest. The CD contract also runs under node --test.
const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

const root = repoRootFromHere();
const alpine =
  "node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33";
const dockerfile = (name) =>
  readFileSync(join(root, "ops/containers", name, "Dockerfile"), "utf8");
const cli = dockerfile("cli");

function checkImage(source, stages) {
  it("builds on bookworm-slim and serves on digest-pinned alpine", () => {
    assert.match(source, /^FROM .*node:26-bookworm-slim@\S+ AS build$/m);
    const runtimes = source
      .split(/^FROM /m)
      .filter((block) => block.startsWith(alpine));
    assert.deepEqual(
      runtimes.map((block) => block.split(/\r?\n/)[0]),
      stages,
    );
    for (const runtime of runtimes) {
      assert.doesNotMatch(runtime, /apt-get/);
      assert.match(runtime, /adduser -D -u 10001 app/);
    }
  });
}

describe("web-pwa runtime image", () => {
  checkImage(dockerfile("web-pwa"), [
    `${alpine} AS runtime-from-prebuilt`,
    `${alpine} AS runtime`,
  ]);
});

describe("cli runtime image", () => {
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
    assert.match(cli, /npm ci --omit=dev --ignore-scripts/);
    assert.match(cli, /find node_modules -name '\.package-lock\.json' -delete/);
    assert.match(
      cli,
      /rm -rf node_modules\/@typescript node_modules\/typescript/,
    );
  });
});

describe("web-pwa Docker context", () => {
  it("keeps a prepared Tailscale distribution marker in the repo-root context", () => {
    // Two digest segments under the native distribution cache.
    const hash = "0".repeat(64);
    const probe = `.cache/pwa-tailscale-native-http/distributions/${hash}/${hash}/.docker-context-probe`;
    // Docker matches .dockerignore case-sensitively; the library default does not.
    const context = ignore({ ignorecase: false }).add(
      readFileSync(join(root, ".dockerignore"), "utf8"),
    );
    assert.equal(
      context.ignores(probe),
      false,
      `repo-root Docker context excludes ${probe}`,
    );
  });
});
