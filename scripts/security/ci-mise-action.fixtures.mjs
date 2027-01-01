/**
 * Shared readers for the `ci-mise-action*.test.mjs` files: the workflow
 * directory, the YAML parser, the pinned mise-action reference, and the
 * text of a step's `run`.
 */
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readString } from "../lib/json-boundary.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const workflowDir = join(root, ".github/workflows");
export const { parse } = createRequire(import.meta.url)("yaml");

// Reviewed 2026-12-23: v5.6.2 (Dependabot #3106); tag SHA checked against
// refs/tags/v5.6.2 on github.com/jdx/mise-action.
const previousMise = "jdx/mise-action@409a78585f16b1cb5a75497118d8054c35839b01";

// Verified against refs/tags/v5.7.0. Each workflow has one exact pin.
const updatedMise = "jdx/mise-action@c722c743dbd892aaee8cd40b27c07c71f159aa28";
const updatedWorkflows = new Set([
  "autofill-browser.yml",
  "candidate-build.yml",
  "cd-headless-browser-benchmark.yml",
  "cd-npm-publish-proof.yml",
  "cd-promotion-gates-proof.yml",
  "ci-advisory.yml",
  "ci-coverage.yml",
  "ci-dev-checks.yml",
  "ci-prerelease-checks.yml",
  "ci-release-checks.yml",
  "ci.yml",
  "codeql.yml",
]);

export function isMiseAction(uses) {
  return uses === previousMise || uses === updatedMise;
}

export function misePin(name) {
  return updatedWorkflows.has(name)
    ? updatedMise + " # v5.7.0"
    : previousMise + " # v5.6.2";
}

export function workflows() {
  return readdirSync(workflowDir)
    .filter((name) => name.endsWith(".yml"))
    .sort()
    .map((name) => ({
      name,
      text: readFileSync(join(workflowDir, name), "utf8"),
    }));
}

export function runText(step) {
  return readString(step?.run) ?? "";
}
