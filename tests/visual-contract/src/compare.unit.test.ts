import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { overlapCast } from "@opensesame/os-domain";
import type { Page, TestInfo } from "@playwright/test";
import { PNG } from "pngjs";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  BASELINE_DIR,
  MAX_CONTENT_DIFF_RATIO,
  MAX_DIFF_RATIO,
  OUTPUT_DIR,
  baselinePath,
  captureAndVerify,
  compareAgainstBaseline,
  comparePngBuffers,
  isUpdateMode,
  rebaseline,
} from "./compare.js";

function solidPng(
  width: number,
  height: number,
  red: number,
  green = red,
  blue = red,
) {
  const img = new PNG({ width, height });
  img.data.fill(Buffer.from([red, green, blue, 255]));
  return PNG.sync.write(img);
}

/** Baseline names unique to this run so concurrent work never collides. */
const RUN_ID = `unit-test-${process.pid}-${Date.now()}`;

/**
 * A white screen whose first `rows` rows are black content, and a capture
 * where the first `changed` content pixels turn white.
 */
function compareContent(
  name: string,
  size: number,
  rows: number,
  changed: number,
) {
  const draw = (flip: number) => {
    const img = new PNG({ width: size, height: size });
    img.data.fill(255);
    img.data.fill(Buffer.from([0, 0, 0, 255]), flip * 4, size * rows * 4);
    return PNG.sync.write(img);
  };
  return compare(name, draw(0), draw(changed));
}

function outputPath(name: string, kind: "actual" | "diff" | "captured") {
  return join(OUTPUT_DIR, `${name}-${kind}.png`);
}

function baselineName(suffix: string) {
  const name = `${RUN_ID}-${suffix}`;
  onTestFinished(() => {
    rmSync(baselinePath(name), { force: true });
    for (const kind of ["actual", "diff", "captured"] as const)
      rmSync(outputPath(name, kind), { force: true });
  });
  return name;
}

function makeBaseline(name: string, png: Buffer) {
  mkdirSync(BASELINE_DIR, { recursive: true });
  writeFileSync(baselinePath(name), png);
}

function makeCaptured(name: string, png: Buffer) {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const path = outputPath(name, "captured");
  writeFileSync(path, png);
  return path;
}

function compare(name: string, baseline: Buffer, captured: Buffer = baseline) {
  makeBaseline(name, baseline);
  return compareAgainstBaseline(name, makeCaptured(name, captured));
}

/** Minimal Page/TestInfo doubles: screenshot writes a real PNG to disk. */
function fakeHarness(name: string, png: Buffer) {
  const attachments: Array<{ name: string; path: string }> = [];
  const page: Page = overlapCast({
    screenshot: async ({ path }: { path: string }) => {
      writeFileSync(path, png);
      return png;
    },
  });
  const testInfo: TestInfo = overlapCast({
    annotations: [],
    attach: async (name: string, options: { path: string }) => {
      attachments.push({ name, path: options.path });
    },
  });
  const verify = () => captureAndVerify(page, name, testInfo);
  return { verify, testInfo, attachments };
}

function setUpdateMode(value: "1" | undefined) {
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  vi.stubEnv("VISUAL_UPDATE", value);
}

describe("visual-contract compare unit", () => {
  describe("baselinePath", () => {
    it("resolves names into tests/visual-contract/baselines", () => {
      expect(baselinePath("home")).toBe(join(BASELINE_DIR, "home.png"));
    });
  });

  describe("compareAgainstBaseline", () => {
    it("throws with remediation guidance when no baseline exists", () => {
      const name = baselineName("missing");
      const captured = makeCaptured(name, solidPng(4, 4, 10));
      expect(() => compareAgainstBaseline(name, captured)).toThrow(
        /No visual-contract baseline.*VISUAL_UPDATE=1/s,
      );
    });

    it("matches an identical capture and writes no inspection artifacts", () => {
      const name = baselineName("match");
      const result = compare(name, solidPng(8, 8, 64));

      expect(result.matched).toBe(true);
      expect(result.diffPixelCount).toBe(0);
      expect(existsSync(outputPath(name, "actual"))).toBe(false);
      expect(existsSync(outputPath(name, "diff"))).toBe(false);
    });

    it("dimension mismatch copies the raw capture but produces no diff PNG", () => {
      const name = baselineName("dims");
      const capturedPng = solidPng(4, 4, 32);
      const result = compare(name, solidPng(8, 8, 32), capturedPng);

      expect(result.matched).toBe(false);
      expect(result.diffPixelCount).toBe(-1);
      expect(result.diffPng).toBeUndefined();
      const actual = outputPath(name, "actual");
      expect(readFileSync(actual)).toEqual(capturedPng);
      expect(existsSync(outputPath(name, "diff"))).toBe(false);
    });

    it("past-budget pixel drift writes both a diff PNG and the actual capture", () => {
      const name = baselineName("drift");
      const capturedPng = solidPng(8, 8, 255);
      const result = compare(name, solidPng(8, 8, 0), capturedPng);

      expect(result.matched).toBe(false);
      expect(result.diffRatio).toBeGreaterThan(MAX_DIFF_RATIO);
      const diff = outputPath(name, "diff");
      const actual = outputPath(name, "actual");
      // The written diff round-trips as a PNG of the original dimensions.
      const diffImg = PNG.sync.read(readFileSync(diff));
      expect(diffImg.width).toBe(8);
      expect(diffImg.height).toBe(8);
      expect(readFileSync(actual)).toEqual(capturedPng);
    });

    it("within-budget drift still matches", () => {
      const name = baselineName("tolerant");
      // A 16x16 screen whose top five rows are content (80 pixels): one
      // flipped pixel inside them is 0.39% of the frame and 1.25% of the
      // content, under both budgets.
      const result = compareContent(name, 16, 5, 1);

      expect(result.diffPixelCount).toBeGreaterThanOrEqual(0);
      expect(result.diffRatio).toBeLessThanOrEqual(MAX_DIFF_RATIO);
      expect(result.contentDiffRatio).toBeLessThanOrEqual(
        MAX_CONTENT_DIFF_RATIO,
      );
      expect(result.matched).toBe(true);
    });

    it("fails a change a mostly-empty screen would hide in the whole frame", () => {
      const name = baselineName("sparse");
      // One content row on a 32x32 screen, five of its pixels changed: 0.49%
      // of the frame, inside 1.5%, but 5 of 32 content pixels, far past 5%.
      const result = compareContent(name, 32, 1, 5);

      expect(result.diffRatio).toBeLessThanOrEqual(MAX_DIFF_RATIO);
      expect(result.contentPixels).toBe(32);
      expect(result.contentDiffRatio).toBeGreaterThan(MAX_CONTENT_DIFF_RATIO);
      expect(result.matched).toBe(false);
    });
  });

  describe("rebaseline", () => {
    it("copies the capture over the checked-in baseline path", () => {
      const name = baselineName("rebaseline");
      const png = solidPng(4, 4, 99);
      const captured = makeCaptured(name, png);

      rebaseline(name, captured);

      expect(readFileSync(baselinePath(name))).toEqual(png);
    });
  });

  describe("captureAndVerify", () => {
    it("attaches the capture and passes when the screenshot matches", async () => {
      const name = baselineName("verify-ok");
      const png = solidPng(8, 8, 128);
      makeBaseline(name, png);
      const { verify, testInfo, attachments } = fakeHarness(name, png);

      await verify();

      expect(attachments).toEqual([
        { name, path: join(OUTPUT_DIR, `${name}-captured.png`) },
      ]);
      expect(
        testInfo.annotations.some((a) => a.type === "visual-rebaseline"),
      ).toBe(false);
    });

    it("VISUAL_UPDATE=1 rebaselines instead of comparing and annotates the run", async () => {
      const name = baselineName("verify-update");
      const png = solidPng(4, 4, 7);
      const { verify, testInfo } = fakeHarness(name, png);
      setUpdateMode("1");
      await verify();

      expect(readFileSync(baselinePath(name))).toEqual(png);
      const annotations = testInfo.annotations;
      expect(annotations).toHaveLength(1);
      const annotation = annotations[0];
      expect(annotation?.type).toBe("visual-rebaseline");
      expect(annotation?.description).toContain(`${name}.png`);
    });

    it("fails the test and attaches the diff when drift exceeds the budget", async () => {
      const name = baselineName("verify-drift");
      makeBaseline(name, solidPng(8, 8, 0));
      const { verify, attachments } = fakeHarness(name, solidPng(8, 8, 255));

      // @playwright/test's expect fails the contract with an assertion error.
      await expect(verify()).rejects.toThrowError();

      const diff = outputPath(name, "diff");
      expect(attachments.map((a) => a.name)).toEqual([name, `${name}-diff`]);
      expect(attachments[1]?.path).toBe(diff);
    });

    it("reports a dimension mismatch without attaching a diff", async () => {
      const name = baselineName("verify-dims");
      makeBaseline(name, solidPng(8, 8, 32));
      const { verify, attachments } = fakeHarness(name, solidPng(4, 4, 32));

      await expect(verify()).rejects.toThrowError();

      expect(attachments.map((a) => a.name)).toEqual([name]);
      expect(existsSync(outputPath(name, "diff"))).toBe(false);
    });

    it("propagates the missing-baseline error before any assertion", async () => {
      const name = baselineName("verify-missing");
      const { verify, attachments } = fakeHarness(name, solidPng(4, 4, 1));

      await expect(verify()).rejects.toThrow(/No visual-contract baseline/);
      // The capture itself is still attached for debugging.
      expect(attachments.map((a) => a.name)).toEqual([name]);
    });
  });

  describe("comparePngBuffers (edge cases)", () => {
    it("exposes a diff PNG whose dimensions match the inputs", () => {
      const a = solidPng(6, 3, 10);
      const b = solidPng(6, 3, 200);
      const result = comparePngBuffers(a, b);
      expect(result.diffPng).toBeDefined();
      if (!result.diffPng) throw new Error("expected diff PNG");
      const diff = PNG.sync.read(result.diffPng);
      expect(diff.width).toBe(6);
      expect(diff.height).toBe(3);
      expect(result.totalPixels).toBe(18);
    });

    it("treats width-only mismatches as dimension failures", () => {
      const result = comparePngBuffers(solidPng(8, 8, 1), solidPng(4, 8, 1));
      expect(result.matched).toBe(false);
      expect(result.diffPixelCount).toBe(-1);
      expect(result.totalPixels).toBe(64);
    });

    it("rejects corrupt PNG buffers instead of returning a bogus result", () => {
      const valid = solidPng(4, 4, 1);
      const garbage = Buffer.from("not a png at all");
      expect(() => comparePngBuffers(valid, garbage)).toThrow();
    });
  });
});

describe("PACT — visual-contract compare", () => {
  const square = ([red, green, blue]: readonly [number, number?, number?]) =>
    solidPng(8, 8, red, green, blue);

  it("property: identical buffers match inside the budget", () => {
    const png = square([32]);
    const result = comparePngBuffers(png, png);
    expect(result.matched).toBe(true);
    expect(result.diffPixelCount).toBe(0);
    expect(result.diffRatio).toBe(0);
  });

  it.each([
    [
      "retains v7 detection when v8 considers a color shift below threshold",
      [118, 30, 44],
      [112, 0, 6],
      64,
    ],
    ["detects a dark color shift that v8 treats as significant", [0], [25], 64],
    ["allows a small color shift below both thresholds", [128], [135], 0],
  ] as const)("%s", (_, a, b, pixels) => {
    const result = comparePngBuffers(square(a), square(b));
    expect(result.matched).toBe(pixels === 0);
    expect(result.diffPixelCount).toBe(pixels);
  });

  it("adversarial: dimension mismatch fails closed without claiming a pixel ratio", () => {
    const result = comparePngBuffers(square([32]), solidPng(4, 4, 32));
    expect(result.matched).toBe(false);
    expect(result.diffPixelCount).toBe(-1);
    expect(result.diffRatio).toBe(1);
  });

  it("chaos: a fully inverted capture exceeds MAX_DIFF_RATIO", () => {
    const result = comparePngBuffers(square([0]), square([255]));
    expect(result.matched).toBe(false);
    expect(result.diffRatio).toBeGreaterThan(MAX_DIFF_RATIO);
  });

  it("contract: rebaseline is opt-in via VISUAL_UPDATE=1", () => {
    setUpdateMode(undefined);
    expect(isUpdateMode()).toBe(false);
    vi.stubEnv("VISUAL_UPDATE", "1");
    expect(isUpdateMode()).toBe(true);
  });
});
