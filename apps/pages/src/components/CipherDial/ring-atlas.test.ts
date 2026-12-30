/** @vitest-environment jsdom */
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type RingSpec, computeDialLayout } from "./layout.js";
import { QUIET_FEATHER, QUIET_RING_KEEP, buildQuietMask } from "./mask.js";
import { ensureRingAtlas } from "./ring-atlas.js";

const card = { x: 100, y: 200, w: 300, h: 150 };

// jsdom needs a 2D context for both the glyph sheet and the mask.
function canvas() {
  const fades: { rect: number[]; style: string }[] = [];
  const clearRect = vi.fn();
  function context(): CanvasRenderingContext2D {
    const ctx = {
      scale: vi.fn(),
      fillText: vi.fn(),
      clearRect,
      fillStyle: "",
      globalCompositeOperation: "source-over",
      save() {},
      restore() {
        ctx.globalCompositeOperation = "source-over";
      },
      fillRect(...rect: number[]) {
        if (ctx.globalCompositeOperation === "destination-out")
          fades.push({ rect, style: ctx.fillStyle });
      },
    };
    return overlapCast(ctx);
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    context,
  );
  return { fades, clearRect };
}

afterEach(() => {
  vi.restoreAllMocks();
});

function stubRing(): RingSpec {
  canvas();
  const [ring] = computeDialLayout({
    w: 800,
    h: 600,
    card,
    notes: null,
    narrow: false,
    nowMs: 0,
  }).rings;
  if (!ring) throw new Error("Expected a dial ring");
  return { ...ring, fs: 12, alpha: 0.15, cipher: ["A", "B"] };
}

describe("ensureRingAtlas", () => {
  it("rebakes when ink changes after a theme switch", () => {
    const q = stubRing();
    ensureRingAtlas(q, [15, 15, 15], 1);
    const first = q.atlas;
    expect(q.atlasInk).toBe("15,15,15");
    ensureRingAtlas(q, [15, 15, 15], 1);
    expect(q.atlas).toBe(first);
    ensureRingAtlas(q, [240, 240, 240], 1);
    expect(q.atlas).not.toBe(first);
    expect(q.atlasInk).toBe("240,240,240");
  });
});

it("packs repeated characters once and rebakes at the new pixel ratio", () => {
  const q = stubRing();
  q.cipher = ["A", "B", "A"];
  const create = vi.spyOn(document, "createElement");
  ensureRingAtlas(q, [15, 15, 15], 1);
  expect(create).toHaveBeenCalledExactlyOnceWith("canvas");
  const first = q.atlas;
  expect(first?.offsets.size).toBe(2);
  expect(first?.offsets.get("A")).toBe(1);
  expect(first?.offsets.get("B")).toBe(19);
  expect(first?.sheet.width).toBe(36);
  ensureRingAtlas(q, [15, 15, 15], 1.5);
  expect(q.atlas).not.toBe(first);
  expect(q.atlas?.cell).toBe(24);
});

function draw(soft: boolean) {
  const ops = canvas();
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:,");
  buildQuietMask(800, 600, [card], soft);
  return ops;
}

describe("buildQuietMask", () => {
  it("fades the rings under the card instead of cutting them out", () => {
    const { fades, clearRect } = draw(true);
    expect(clearRect).not.toHaveBeenCalled();
    expect(fades.length).toBeGreaterThan(1);
    expect(fades[0]?.rect).toEqual([
      100 - QUIET_FEATHER,
      200 - QUIET_FEATHER,
      300 + QUIET_FEATHER * 2,
      150 + QUIET_FEATHER * 2,
    ]);
    const match = /rgba\(0, 0, 0, ([\d.]+)\)/.exec(fades[0]?.style ?? "");
    const alpha = Number(match?.[1]);
    expect((1 - alpha) ** fades.length).toBeCloseTo(QUIET_RING_KEEP, 5);
  });

  it("still clears the cipher key's overlay outright", () => {
    const { fades, clearRect } = draw(false);
    expect(clearRect).toHaveBeenCalledOnce();
    expect(fades).toHaveLength(0);
  });
});
