import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { ALWAYS_ON_TITLES } from "./always-on.mjs";
import { reviewCaptureDir } from "./review-captures.mjs";
import { textCounts } from "./round8-profile-capture.mjs";
import {
  P8_1_AFTER,
  P8_1_BEFORE,
  REPO,
  selectedFeatures,
  shasFor,
} from "./round8-profile-plan.mjs";
import {
  customProfileEvidenceSteps,
  shotsPrecedeCoreRemediation,
} from "./setup-profile-evidence-order.mjs";

test("both galleries are the default plan", () => {
  assert.deepEqual(selectedFeatures(undefined), ["p8-1", "p8-2"]);
  assert.deepEqual(selectedFeatures(""), ["p8-1", "p8-2"]);
});

test("ROUND8_ONLY selects one gallery", () => {
  assert.deepEqual(selectedFeatures("p8-1"), ["p8-1"]);
  assert.deepEqual(selectedFeatures("p8-2"), ["p8-2"]);
});

test("an unknown ROUND8_ONLY is refused", () => {
  assert.throws(
    () => selectedFeatures("p8-3"),
    /ROUND8_ONLY must be p8-1 or p8-2/,
  );
});

test("p8-1 builds the before and after trees", () => {
  assert.deepEqual(shasFor(["p8-1"], "tip-sha"), [P8_1_BEFORE, P8_1_AFTER]);
});

test("p8-2 reuses the p8-1 after build as its before", () => {
  assert.deepEqual(shasFor(["p8-2"], "tip-sha"), [P8_1_AFTER, "tip-sha"]);
});

test("both galleries dedupe the shared middle build", () => {
  assert.deepEqual(shasFor(["p8-1", "p8-2"], "tip-sha"), [
    P8_1_BEFORE,
    P8_1_AFTER,
    "tip-sha",
  ]);
});

test("a tip equal to the p8-1 after build is not listed twice", () => {
  assert.deepEqual(shasFor(["p8-2"], P8_1_AFTER), [P8_1_AFTER]);
});

test("REPO is the repository root", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(REPO, "package.json"), "utf8"),
  );
  assert.equal(manifest.name, "opensesame");
  assert.equal(manifest.private, true);
  assert.equal(manifest.packageManager?.startsWith("npm"), true);
});

test("textCounts counts each phrase separately", () => {
  const text = [
    "Any browser with the link",
    "This browser",
    "Only this browser can open this drop",
    "Any browser with the link",
  ].join(" ");
  assert.deepEqual(textCounts(text), { any: 2, here: 1, warning: 1 });
});

test("textCounts of an empty region is all zero", () => {
  assert.deepEqual(textCounts(""), { any: 0, here: 0, warning: 0 });
});

test("custom vault shots precede the core-type remediation", () => {
  const offered = customProfileEvidenceSteps(1);
  expect(shotsPrecedeCoreRemediation(offered)).toBe(true);
  expect(offered.indexOf("applied")).toBeLessThan(
    offered.indexOf("enable-core"),
  );
  expect(offered.indexOf("features")).toBeLessThan(
    offered.indexOf("enable-core"),
  );
  expect(customProfileEvidenceSteps(0)).toEqual(["applied", "features"]);
  expect(
    shotsPrecedeCoreRemediation(["enable-core", "applied", "features"]),
  ).toBe(false);
});

test("writes to the gitignored artifacts directory by default", () => {
  expect(reviewCaptureDir({})).toBe(`${REPO}/artifacts/impeccable-review/`);
});

test("writes the committed review set only when asked to refresh it", () => {
  expect(reviewCaptureDir({ UPDATE_REVIEW_CAPTURES: "1" })).toBe(
    `${REPO}/apps/pages/.impeccable/review/`,
  );
  expect(reviewCaptureDir({ UPDATE_REVIEW_CAPTURES: "0" })).toBe(
    `${REPO}/artifacts/impeccable-review/`,
  );
});

test("names exactly the always-on descriptors of the catalog", () => {
  const source = ["catalog-always-on.ts", "catalog-always-on-local.ts"]
    .map((file) =>
      fs.readFileSync(
        new URL(
          `../../../../packages/app-core/src/lib/capabilities/${file}`,
          import.meta.url,
        ),
        "utf8",
      ),
    )
    .join("\n");
  const titles = [...source.matchAll(/alwaysOn\(\s*"[^"]+",\s*"([^"]+)"/g)].map(
    (match) => match[1],
  );
  expect(new Set(titles)).toEqual(ALWAYS_ON_TITLES);
});
