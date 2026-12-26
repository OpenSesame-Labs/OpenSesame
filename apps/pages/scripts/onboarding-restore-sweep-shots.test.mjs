import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const source = readFileSync(
  new URL("./onboarding-restore-sweep-shots.mjs", import.meta.url),
  "utf8",
);

describe("onboarding restore sweep shots", () => {
  it("installs OPFS for every WebKit walk and passkey mocks when sealing", () => {
    assert.match(
      source,
      /if \(webkitDevice\) \{\s*await context\.addInitScript\(memoryOpfs\);\s*if \(webkitPasskeySeal\) await context\.addInitScript\(webkitPasskeyMocks\);\s*\}/,
    );
    assert.match(source, /const webkitPasskeySeal = webkitDevice;/);
    assert.doesNotMatch(
      source,
      /const webkitPasskeySeal = webkitDevice && PHASE === "after"/,
    );
  });

  it("closes the browser and the loopback server after the walk", () => {
    const launchAt = source.indexOf("const browser = webkitDevice");
    const tryAt = source.indexOf("try {", launchAt);
    const finallyAt = source.indexOf("} finally {", launchAt);
    assert.ok(launchAt > source.indexOf("serveLoopbackDist"));
    assert.ok(tryAt > launchAt);
    assert.ok(finallyAt > tryAt);
    const tail = source.slice(finallyAt);
    assert.ok(tail.includes("await browser.close()"));
    assert.ok(tail.includes("await closeServer()"));
  });
});
