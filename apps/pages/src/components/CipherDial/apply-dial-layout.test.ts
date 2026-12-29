/** @vitest-environment jsdom */
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, expect, it, vi } from "vitest";
import { measureAndPaintDial } from "./apply-dial-layout.js";

import { paintDialStaticFrame } from "./draw-rings.js";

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
  const paneBounds = vi
    .spyOn(pane, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 1663, 946));
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue(
    new DOMRect(293, 284, 352, 380),
  );
  const notesBounds = vi
    .spyOn(notes, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(831.5, 0, 831.5, 946));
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
  const { layout, ink } = result;
  const frame = {
    layout,
    ink,
    rings: layout.rings,
    lit: 1,
    overlay,
    ringCanvasRefs: refs.ringCanvasRefs,
    reuseRings: true,
  };
  contextFor(ring).drawImage.mockClear();
  contextFor(overlay).fillText.mockClear();
  paintDialStaticFrame(frame);
  expect(contextFor(ring).drawImage).not.toHaveBeenCalled();
  expect(contextFor(overlay).fillText).toHaveBeenCalled();
  layout.rings[0].to++;
  paintDialStaticFrame(frame);
  expect(contextFor(ring).drawImage).toHaveBeenCalled();
});
