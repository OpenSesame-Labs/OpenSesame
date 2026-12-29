import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "vitest";
import { pruneHardenedFiles } from "./hardened-public-files.mjs";

const sdk = (version) =>
  `apps/pages/public/static-auth/${version}/opensesame-auth.min.js`;
const state = {
  publicFiles: [
    { path: "auth/linear.html", capability: "connectors.external" },
    { path: "auth.js", capability: "identity.site-broker" },
  ],
  isExcluded: (capability) => capability === "connectors.external",
};
let dist;

function release(version, published) {
  writeFileSync(
    join(dist, "static-auth/manifest.json"),
    JSON.stringify({
      version,
      artifacts: [
        ...published.map((each) => ({ path: sdk(each) })),
        { path: "apps/pages/public/auth.js" },
      ],
    }),
  );
}

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), "hardened-"));
  for (const dir of ["auth", "static-auth/1.0.2", "static-auth/1.0.10"])
    mkdirSync(join(dist, dir), { recursive: true });
  for (const file of ["auth/linear.html", "auth.js"])
    writeFileSync(join(dist, file), "x");
  release("1.0.10", ["1.0.10", "1.0.2"]);
});
afterEach(() => rmSync(dist, { recursive: true, force: true }));

test("drops excluded files and every SDK release but the current one", () => {
  pruneHardenedFiles(state, dist);
  assert.equal(existsSync(join(dist, "auth/linear.html")), false);
  assert.equal(existsSync(join(dist, "auth.js")), true);
  assert.equal(existsSync(join(dist, "static-auth/1.0.2")), false);
  assert.equal(existsSync(join(dist, "static-auth/1.0.10")), true);
  const kept = JSON.parse(
    readFileSync(join(dist, "static-auth/manifest.json"), "utf8"),
  );
  assert.deepEqual(
    kept.artifacts.map(({ path }) => path),
    [sdk("1.0.10"), "apps/pages/public/auth.js"],
  );
});

test("refuses a build that would ship no current SDK release", () => {
  release("1.0.11", ["1.0.11"]);
  assert.throws(() => pruneHardenedFiles(state, dist), /no SDK release/);
  assert.equal(existsSync(join(dist, "static-auth/1.0.2")), true);
});
