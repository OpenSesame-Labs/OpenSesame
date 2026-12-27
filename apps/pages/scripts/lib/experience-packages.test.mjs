import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { experiencePackages } from "./experience-packages.mjs";

describe("experience packages", () => {
  it("walks every block when nothing is named", () => {
    for (const value of [undefined, "", " , "]) {
      expect(experiencePackages(value)("@opensesame/pages")).toBe(true);
    }
  });

  it("walks only the named packages' blocks", () => {
    const reached = experiencePackages(
      "@opensesame/pages, @opensesame/database",
    );
    expect(reached("@opensesame/pages")).toBe(true);
    expect(reached("@opensesame/database")).toBe(true);
    expect(reached("@opensesame/app-core")).toBe(false);
  });
});

describe("experience browser preflight", () => {
  const here = import.meta.dirname;
  const entry = join(here, "..", "verify-experience.mjs");
  it("reports a missing explicit build instead of silently skipping browser coverage", () => {
    const result = spawnSync(process.execPath, [entry], {
      cwd: here,
      encoding: "utf8",
      env: {
        ...process.env,
        EXPERIENCE_PACKAGES: "browser-only",
        OPENSESAME_VERIFY_PAGES: "1",
        PAGES_VERIFY_DIST: "nonexistent-test-build",
      },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(join(here, "nonexistent-test-build"));
  });
});
