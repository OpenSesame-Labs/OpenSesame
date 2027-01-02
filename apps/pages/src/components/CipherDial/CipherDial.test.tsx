/** @vitest-environment jsdom */
import { overlapCast } from "@opensesame/os-domain";
import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CipherDial } from "./CipherDial.js";
import { OUTER_BEZEL_CLEARANCE, PLAIN, RING_COUNT } from "./constants.js";
import { type QuietRect, type RingSpec, computeDialLayout } from "./layout.js";
import { QUIET_FEATHER, QUIET_RING_KEEP, buildQuietMask } from "./mask.js";
import { ensureRingAtlas } from "./ring-atlas.js";
import { alignRings } from "./ring-motion.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function rect(x: number, y: number, w: number, h: number) {
  return { x, y, w, h };
}

function dial(
  w: number,
  h: number,
  card: QuietRect,
  notes: QuietRect | null = rect(w / 2, 0, w / 2, h),
  narrow = false,
) {
  return computeDialLayout({ w, h, card, notes, narrow, nowMs: 0 });
}

describe("computeDialLayout", () => {
  it("places eleven rings on the column divider in wide layout", () => {
    const layout = dial(1200, 800, rect(80, 40, 400, 500));
    expect(layout.rings).toHaveLength(RING_COUNT);
    expect(layout.cx).toBe(600);
    expect(PLAIN.startsWith("OPEN")).toBe(true);
    // Notes are not a quiet zone on wide — rings meet the divider.
    expect(layout.quiet).toEqual([{ x: 80, y: 40, w: 400, h: 500 }]);
  });

  it("matches the approved mid-height semicircle at the desktop reference size", () => {
    const layout = dial(1663, 946, rect(293, 284, 352, 380));
    const bezel = layout.outer + layout.dr * 0.6 + OUTER_BEZEL_CLEARANCE;
    expect(layout.cx).toBe(831.5);
    expect(layout.cy).toBeCloseTo(466.4, 0);
    expect(bezel).toBeCloseTo(440, 0);
    expect(layout.cy - bezel).toBeCloseTo(26.5, 0);
    expect(layout.cy + bezel).toBeCloseTo(906.3, 0);
    expect(layout.rings).toHaveLength(RING_COUNT);
    expect(new Set(layout.rings.map((ring) => ring.dir)).size).toBe(2);
  });

  it.each([
    { w: 1100, h: 1600, divider: 550 },
    { w: 1280, h: 500, divider: 640 },
  ])(
    "fits the dial inside wide windows with different aspect ratios ($w × $h)",
    ({ w, h, divider }) => {
      const layout = dial(
        w,
        h,
        rect(40, 80, 352, 380),
        rect(divider, 0, w - divider, h),
      );
      const bezel = layout.outer + layout.dr * 0.6 + OUTER_BEZEL_CLEARANCE;
      expect(layout.cx - bezel).toBeGreaterThanOrEqual(0);
      expect(layout.cy - bezel).toBeGreaterThanOrEqual(0);
      expect(layout.cy + bezel).toBeLessThanOrEqual(h);
      expect(layout.dr).toBeGreaterThan(0);
      expect(layout.fs).toBeGreaterThan(0);
    },
  );

  it("never quiets the notes pane — opaque notes sit above the dial", () => {
    const notes = rect(0, 520, 390, 280);
    const card = rect(20, 40, 350, 420);
    const wide = dial(1200, 800, card, notes);
    const phone = dial(390, 800, card, notes, true);
    expect(wide.quiet).toEqual([card]);
    expect(phone.quiet).toEqual([card]);
    // Narrow corner dial stays in the empty band (lock-v5-mobile geometry).
    expect(phone.cx).toBe(-18);
    expect(phone.cy).toBeGreaterThan(card.y + card.h);
  });
});

describe("alignRings", () => {
  it("schedules staggered motion toward each ring target", () => {
    const layout = dial(800, 600, rect(40, 20, 320, 400));
    alignRings(layout.rings, 1000, 780);
    expect(layout.rings[0].t0).toBe(1000);
    expect(layout.rings.at(-1)?.dur).toBeGreaterThan(layout.rings[0].dur);
  });
});

describe("CipherDial", () => {
  it("renders decorative canvases", () => {
    const paneRef = createRef<HTMLDivElement>();
    const cardRef = createRef<HTMLDivElement>();
    const notesRef = createRef<HTMLElement>();
    const { container } = render(
      <div ref={paneRef} style={{ width: 400, height: 300 }}>
        <div ref={cardRef} style={{ width: 200, height: 200 }} />
        <CipherDial
          paneRef={paneRef}
          cardRef={cardRef}
          notesRef={notesRef}
          phase="idle"
          alignStartMs={null}
          lit={0}
        />
      </div>,
    );
    expect(container.querySelector(".cipher-dial")).toBeTruthy();
    expect(container.querySelectorAll("canvas").length).toBeGreaterThan(2);
  });
});

const maskCard = rect(100, 200, 300, 150);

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

function stubRing(cipher = ["A", "B"]): RingSpec {
  canvas();
  const [ring] = dial(800, 600, maskCard, null).rings;
  if (!ring) throw new Error("Expected a dial ring");
  return { ...ring, fs: 12, alpha: 0.15, cipher };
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
  const q = stubRing(["A", "B", "A"]);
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
  buildQuietMask(800, 600, [maskCard], soft);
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
