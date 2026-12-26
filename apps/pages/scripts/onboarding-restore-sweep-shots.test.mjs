import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const source = readFileSync(
  new URL("./onboarding-restore-sweep-shots.mjs", import.meta.url),
  "utf8",
);

describe("onboarding restore sweep shots", () => {
  it("installs passkey mocks for every WebKit walk, including before", () => {
    assert.doesNotMatch(
      source,
      /if \(webkitPasskeySeal\) await context\.addInitScript\(webkitPasskeyMocks\)/,
    );
    assert.match(
      source,
      /if \(webkitDevice\) \{\s*await context\.addInitScript\(memoryOpfs\);\s*await context\.addInitScript\(webkitPasskeyMocks\);\s*\}/,
    );
  });

  it("launches the browser inside the close of the loopback server", () => {
    const assignAt = source.indexOf("browser = webkitDevice");
    const tryAt = source.lastIndexOf("try {", assignAt);
    const finallyAt = source.indexOf("} finally {", assignAt);
    assert.ok(assignAt > tryAt);
    assert.ok(assignAt - tryAt < 40);
    assert.ok(finallyAt > assignAt);
    const tail = source.slice(finallyAt);
    assert.ok(tail.includes("if (browser) await browser.close()"));
    assert.ok(tail.includes("await closeServer()"));
    assert.ok(source.indexOf("serveLoopbackDist") < tryAt);
  });
});
