import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as nodeTest from "node:test";
import { fileURLToPath } from "node:url";

// quality:test loads this file with Vitest. The image pin also runs under node --test.
const { describe, it, expect } =
  process.env.VITEST === "true"
    ? await import("vitest")
    : {
        describe: nodeTest.describe,
        it: nodeTest.it,
        expect(actual) {
          return {
            toMatch: (expected) => assert.match(actual, expected),
            toBeGreaterThan: (expected) => {
              assert.ok(
                typeof actual === "number" && actual > expected,
                `expected ${actual} > ${expected}`,
              );
            },
            toBeUndefined: () => assert.equal(actual, undefined),
            not: {
              toMatch: (expected) => assert.doesNotMatch(actual, expected),
            },
          };
        },
      };

const root = resolveRoot();
const dockerfile = readFileSync(
  join(root, "ops/containers/control-plane/Dockerfile"),
  "utf8",
);

function resolveRoot() {
  return join(dirname(fileURLToPath(import.meta.url)), "../..");
}

describe("control-plane runtime image", () => {
  it("installs production dependencies only in the runtime-deps stage", () => {
    expect(dockerfile).toMatch(/AS runtime-deps/);
    expect(dockerfile).toMatch(/npm ci --omit=dev --ignore-scripts/);
    // Every package comes from package-lock.json with its integrity hash:
    // `npm install <pkg>` bypasses the lockfile (Scorecard Pinned-Dependencies).
    expect(dockerfile).not.toMatch(/npm (install|i|add)\b/);
    expect(dockerfile).toMatch(
      /find node_modules -name '\.package-lock\.json' -delete/,
    );
    expect(dockerfile).toMatch(
      /rm -rf node_modules\/@typescript node_modules\/typescript/,
    );
    // No dev install anywhere: the retired Debian build stage paid for one
    // and discarded the result, which is what pushed proof builds past the
    // ten-minute cap (docs/operators/ghcr-images.md).
    expect(dockerfile).not.toMatch(/npm ci --ignore-scripts/);
    expect(dockerfile).not.toMatch(/AS build\b/);
  });

  it("keys dependency layers on npm manifests, not on sources", () => {
    expect(dockerfile).toMatch(/AS manifests/);
    expect(dockerfile).toMatch(/COPY --from=manifests \/src \.\//);
    // The prune keeps only what `npm ci` reads: root manifests, patches for
    // patchedDependencies, the five workspace roots, and every workspace
    // package.json. The inner prune runs first; the root prune would delete
    // the workspace roots outright.
    expect(dockerfile).toMatch(
      /find apps packages examples tests tools -type f ! -name package\.json -delete/,
    );
    expect(dockerfile).toMatch(
      /find \. -mindepth 1 -maxdepth 1[\s\S]*! -name patches[\s\S]*-exec rm -rf -- \{\} \+/,
    );
    const inner = dockerfile.indexOf(
      "find apps packages examples tests tools -type f",
    );
    const root = dockerfile.indexOf("find . -mindepth 1 -maxdepth 1");
    expect(inner).toBeGreaterThan(-1);
    expect(root).toBeGreaterThan(inner);
    // Sources land after the install so editing them cannot invalidate the
    // dependency layers a warm proof run is expected to reuse.
    const install = dockerfile.indexOf("npm ci --omit=dev");
    const sources = dockerfile.indexOf("COPY packages ./packages");
    expect(install).toBeGreaterThan(-1);
    expect(sources).toBeGreaterThan(install);
  });

  it("serves traffic from digest-pinned alpine without apt", () => {
    expect(dockerfile).toMatch(
      /node:26-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5[\s\S]*AS runtime-deps/,
    );
    const afterDeps = dockerfile.split("AS runtime-deps")[1] ?? "";
    expect(afterDeps).toMatch(/adduser -D -u 10001 app/);
    expect(afterDeps).not.toMatch(/apt-get/);
    expect(dockerfile).not.toMatch(/apt-get|bookworm/);
  });

  it("still starts from TypeScript sources with tsx", () => {
    expect(dockerfile).toMatch(
      /ENTRYPOINT \["node", "--import", "tsx", "packages\/control-plane\/src\/server\.ts"\]/,
    );
    // The ENTRYPOINT loads tsx at runtime, so `npm ci --omit=dev` must install
    // it from the lockfile: it is a production dependency of the package.
    const manifest = JSON.parse(
      readFileSync(join(root, "packages/control-plane/package.json"), "utf8"),
    );
    expect(manifest.dependencies?.tsx).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.devDependencies?.tsx).toBeUndefined();
  });

  it("ships the spec data the server imports at module load", () => {
    // packages/log-scrub/src/scrub.ts imports spec/log-scrub/log-scrub.json;
    // the image exited with ERR_MODULE_NOT_FOUND before it listened without it.
    const scrub = readFileSync(
      join(root, "packages/log-scrub/src/scrub.ts"),
      "utf8",
    );
    expect(scrub).toMatch(/spec\/log-scrub\/log-scrub\.json/);
    expect(dockerfile).toMatch(/^COPY spec\/log-scrub \.\/spec\/log-scrub$/m);
    expect(dockerfile).toMatch(
      /^COPY --from=runtime-deps --chown=10001:10001 \/src\/spec\/log-scrub \.\/spec\/log-scrub$/m,
    );
  });
});
