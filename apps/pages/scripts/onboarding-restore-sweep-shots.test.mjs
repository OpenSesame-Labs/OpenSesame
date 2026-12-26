import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("./onboarding-restore-sweep-shots.mjs", import.meta.url),
  "utf8",
);

describe("onboarding restore sweep shots", () => {
  it("installs passkey mocks for every WebKit walk, including before", () => {
    expect(source).not.toMatch(
      /if \(webkitPasskeySeal\) await context\.addInitScript\(webkitPasskeyMocks\)/,
    );
    expect(source).toMatch(
      /if \(webkitDevice\) \{\s*await context\.addInitScript\(memoryOpfs\);\s*await context\.addInitScript\(webkitPasskeyMocks\);\s*\}/,
    );
  });

  it("launches the browser inside the close of the loopback server", () => {
    const assignAt = source.indexOf("browser = webkitDevice");
    const tryAt = source.lastIndexOf("try {", assignAt);
    const finallyAt = source.indexOf("} finally {", assignAt);
    expect(assignAt).toBeGreaterThan(tryAt);
    expect(assignAt - tryAt).toBeLessThan(40);
    expect(finallyAt).toBeGreaterThan(assignAt);
    const tail = source.slice(finallyAt);
    expect(tail).toContain("if (browser) await browser.close()");
    expect(tail).toContain("await closeServer()");
    expect(source.indexOf("serveLoopbackDist")).toBeLessThan(tryAt);
  });
});
