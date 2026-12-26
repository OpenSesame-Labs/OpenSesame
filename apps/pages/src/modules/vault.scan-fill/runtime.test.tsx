/** @vitest-environment jsdom */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  NO_SIDE_EFFECTS,
  expectLifecycle,
  importUnderSpies,
  runtimeOf,
} from "../runtime-test-kit.js";
import { scanFillAssetPaths } from "./ocr-runtime.js";
import type * as Runtime from "./runtime.js";

let runtime: typeof Runtime;

describe("vault.scan-fill runtime", () => {
  it("imports with no fetch, timer, DOM or storage side effect", async () => {
    const loaded = await importUnderSpies(() => import("./runtime.js"));
    runtime = loaded.module;
    expect(loaded.effects).toEqual(NO_SIDE_EFFECTS);
    expect(runtime.capabilityRuntime.capability).toBe("vault.scan-fill");
  });

  it("registers nothing and still hands back a disposable handle", async () => {
    await expectLifecycle(runtimeOf(runtime), {
      capability: "vault.scan-fill",
      kinds: [],
      count: 0,
    });
  });

  it("keeps tesseract behind a dynamic import and on same-origin paths", () => {
    // jsdom replaces import.meta.url with a non-file URL, so read by path.
    const moduleDir = existsSync(
      join(process.cwd(), "src/modules/vault.scan-fill/runtime.ts"),
    )
      ? join(process.cwd(), "src/modules/vault.scan-fill")
      : join(process.cwd(), "apps/pages/src/modules/vault.scan-fill");
    const runtimeSource = readFileSync(join(moduleDir, "runtime.ts"), "utf8");
    const ocrSource = readFileSync(join(moduleDir, "ocr-runtime.ts"), "utf8");
    expect(runtimeSource).not.toContain("tesseract");
    expect(ocrSource).toContain('import("tesseract.js")');
    expect(ocrSource).not.toMatch(/^import\s+.*tesseract/m);
    expect(scanFillAssetPaths("/OpenSesame/")).toEqual({
      workerPath: "/OpenSesame/scan-fill/worker.min.js",
      corePath: "/OpenSesame/scan-fill/tesseract-core-simd-lstm.wasm.js",
      langPath: "/OpenSesame/scan-fill",
    });
  });
});
