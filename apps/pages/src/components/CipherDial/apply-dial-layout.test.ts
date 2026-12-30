/** @vitest-environment jsdom */
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { measureAndPaintDial } from "./apply-dial-layout.js";
import { OUTER_BEZEL_CLEARANCE } from "./constants.js";
import { drawOrnamentOuterScale } from "./draw-ornament.js";
import { drawOverlay } from "./draw-overlay-index.js";
import { paintDialStaticFrame } from "./draw-rings.js";
import { LIGHT_INK_ALPHA_SCALE, inkAlpha } from "./ink.js";
import { computeDialLayout } from "./layout.js";

function recordingContext() {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    scale: vi.fn(),
    fillText: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
  };
}

const contexts = new WeakMap<
  HTMLCanvasElement,
  ReturnType<typeof recordingContext>
>();
function contextFor(canvas: HTMLCanvasElement) {
  let context = contexts.get(canvas);
  if (!context) {
    context = recordingContext();
    contexts.set(canvas, context);
  }
  return context;
}

afterEach(() => vi.restoreAllMocks());

const desktop = {
  w: 1663,
  h: 946,
  card: { x: 293, y: 284, w: 352, h: 380 },
  notes: { x: 831.5, y: 0, w: 831.5, h: 946 },
};

function bounds(
  element: HTMLElement,
  { x = 0, y = 0, w, h }: { x?: number; y?: number; w: number; h: number },
) {
  return vi
    .spyOn(element, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(x, y, w, h));
}

function fixture() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    function (this: HTMLCanvasElement) {
      return overlapCast(contextFor(this));
    },
  );
  const pane = document.createElement("div");
  const card = document.createElement("div");
  const notes = document.createElement("aside");
  const ring = document.createElement("canvas");
  const overlay = document.createElement("canvas");
  const paneBounds = bounds(pane, desktop);
  bounds(card, desktop.card);
  const notesBounds = bounds(notes, desktop.notes);
  const refs = {
    pane,
    card,
    notes,
    fixed: null,
    overlay,
    ringLayer: null,
    ringCanvasRefs: new Map([[0, ring]]),
  };
  return { refs, paneBounds, notesBounds, ring, overlay };
}

it("repaints static glyphs immediately after a resize clears the canvases", () => {
  const { refs, paneBounds, notesBounds, ring } = fixture();
  const first = measureAndPaintDial(refs);
  expect(contextFor(ring).drawImage).toHaveBeenCalled();
  contextFor(ring).drawImage.mockClear();
  paneBounds.mockReturnValue(new DOMRect(0, 0, 1366, 768));
  notesBounds.mockReturnValue(new DOMRect(683, 0, 683, 768));
  const resized = measureAndPaintDial(refs, first?.layout.rings);
  expect(resized?.layout.w).toBe(1366);
  expect(contextFor(ring).drawImage).toHaveBeenCalled();
});

it("retains the current alignment illumination when relayout repaints", () => {
  const { refs, overlay } = fixture();
  measureAndPaintDial(refs, undefined, 1);
  expect(contextFor(overlay).fillText).toHaveBeenCalled();
});

it("bounds high-density phone layers and keeps desktop resolution", () => {
  vi.stubGlobal("devicePixelRatio", 3);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:,");
  try {
    const { refs, paneBounds, notesBounds, ring, overlay } = fixture();
    paneBounds.mockReturnValue(new DOMRect(0, 0, 390, 844));
    notesBounds.mockReturnValue(new DOMRect(0, 600, 390, 244));
    const layout = measureAndPaintDial(refs)?.layout;
    expect(overlay.width).toBe(585);
    expect(overlay.height).toBe(1266);
    const q = layout?.rings[0];
    if (!q) throw new Error("Missing first ring");
    expect(ring.width).toBe(Math.round((q.bx1 - q.bx0) * 1.5));
    paneBounds.mockReturnValue(new DOMRect(0, 0, 1200, 844));
    measureAndPaintDial(refs);
    expect(overlay.width).toBe(3600);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("updates illumination without repainting unchanged static glyphs", () => {
  const { refs, ring, overlay } = fixture();
  const result = measureAndPaintDial(refs);
  if (!result) throw new Error("Expected dial layout");
  const { rings } = result.layout;
  const frame = { ...refs, ...result, rings, lit: 1, reuseRings: true };
  contextFor(ring).drawImage.mockClear();
  contextFor(overlay).fillText.mockClear();
  paintDialStaticFrame(frame);
  expect(contextFor(ring).drawImage).not.toHaveBeenCalled();
  expect(contextFor(overlay).fillText).toHaveBeenCalled();
  rings[0].to++;
  paintDialStaticFrame(frame);
  expect(contextFor(ring).drawImage).toHaveBeenCalled();
});

describe("cipher readout", () => {
  it.each([
    [
      "leaves the idle form free of foreground index lines and letters",
      0,
      false,
    ],
    ["still lights the decoded readout during successful alignment", 1, true],
  ] as const)("%s", (_, lit, visible) => {
    const g = recordingContext();
    const dial = computeDialLayout({ ...desktop, narrow: false, nowMs: 0 });
    drawOverlay(overlapCast(g), dial, dial.rings, lit, [245, 245, 245], 1);
    expect(g.clearRect).toHaveBeenCalledWith(0, 0, 1663, 946);
    expect(g.stroke.mock.calls.length > 0).toBe(visible);
    expect(g.fillText.mock.calls.length > 0).toBe(visible);
  });
});

describe("inkAlpha", () => {
  const lifted = Math.min(1, 0.15 * LIGHT_INK_ALPHA_SCALE);
  it.each([
    ["leaves dark ink alphas unchanged (light theme)", 15, 0.15, 0.15],
    ["lifts light ink alphas for dark theme readability", 240, 0.15, lifted],
    ["clamps scaled light ink to 1", 240, 0.5, 1],
  ] as const)("%s", (_, tone, alpha, expected) => {
    expect(inkAlpha([tone, tone, tone], alpha)).toBe(
      `rgba(${tone},${tone},${tone},${expected})`,
    );
  });
});

it("encloses the moving cipher with smooth hairlines instead of compass labels and teeth", () => {
  const g = recordingContext();
  drawOrnamentOuterScale(overlapCast(g), 831.5, 466.4, 423.9, [245, 245, 245]);
  const radii = g.arc.mock.calls.map((call) => call[2]);
  expect(radii).toEqual([423.9, 426.9, 423.9 + OUTER_BEZEL_CLEARANCE]);
  expect(g.fillText).not.toHaveBeenCalled();
  expect(g.fill).not.toHaveBeenCalled();
});
