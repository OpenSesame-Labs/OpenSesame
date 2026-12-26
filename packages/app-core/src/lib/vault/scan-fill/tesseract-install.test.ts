/**
 * `.npmrc` sets `ignore-scripts=true`, so tesseract.js's
 * `opencollective-postinstall` never runs when this repo is installed.
 * The lockfile still records the script. This test does not execute it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../../../..");

describe("tesseract install scripts", () => {
  it("keeps opencollective-postinstall from running in this repo", () => {
    const npmrc = readFileSync(join(root, ".npmrc"), "utf8");
    expect(npmrc).toMatch(/^ignore-scripts=true$/m);

    const lock = JSON.parse(
      readFileSync(join(root, "package-lock.json"), "utf8"),
    ) as {
      packages: Record<
        string,
        {
          hasInstallScript?: boolean;
          dependencies?: Record<string, string>;
        }
      >;
    };
    const locked = lock.packages["node_modules/tesseract.js"];
    expect(locked?.hasInstallScript).toBe(true);
    expect(locked?.dependencies?.["opencollective-postinstall"]).toBeTruthy();

    const installed = JSON.parse(
      readFileSync(
        join(root, "node_modules/tesseract.js/package.json"),
        "utf8",
      ),
    ) as { scripts?: { postinstall?: string } };
    expect(installed.scripts?.postinstall).toBe(
      "opencollective-postinstall || true",
    );
  });
});
