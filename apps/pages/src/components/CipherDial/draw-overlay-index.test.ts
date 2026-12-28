import { overlapCast } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import { OUTER_BEZEL_CLEARANCE } from "./constants.js";
import { drawOrnamentOuterScale } from "./draw-ornament.js";
import { drawOverlay } from "./draw-overlay-index.js";
import { LIGHT_INK_ALPHA_SCALE, inkAlpha } from "./ink.js";
import { computeDialLayout } from "./layout.js";

function context() {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
  };
}

const layout = () =>
  computeDialLayout({
    w: 1663,
    h: 946,
    card: { x: 293, y: 284, w: 352, h: 380 },
    notes: { x: 831.5, y: 0, w: 831.5, h: 946 },
    narrow: false,
    nowMs: 0,
  });

describe("cipher readout", () => {
  it("leaves the idle form free of foreground index lines and letters", () => {
    const g = context();
    const dial = layout();
    drawOverlay(overlapCast(g), dial, dial.rings, 0, [245, 245, 245], 1);
    expect(g.clearRect).toHaveBeenCalledWith(0, 0, 1663, 946);
    expect(g.stroke).not.toHaveBeenCalled();
    expect(g.fillText).not.toHaveBeenCalled();
  });

  it("still lights the decoded readout during successful alignment", () => {
    const g = context();
    const dial = layout();
    drawOverlay(overlapCast(g), dial, dial.rings, 1, [245, 245, 245], 1);
    expect(g.stroke).toHaveBeenCalled();
    expect(g.fillText).toHaveBeenCalled();
  });
});

describe("inkAlpha", () => {
  it("leaves dark ink alphas unchanged (light theme)", () => {
    expect(inkAlpha([15, 15, 15], 0.15)).toBe("rgba(15,15,15,0.15)");
  });

  it("lifts light ink alphas for dark theme readability", () => {
    expect(inkAlpha([240, 240, 240], 0.15)).toBe(
      `rgba(240,240,240,${Math.min(1, 0.15 * LIGHT_INK_ALPHA_SCALE)})`,
    );
  });

  it("clamps scaled light ink to 1", () => {
    expect(inkAlpha([240, 240, 240], 0.5)).toBe("rgba(240,240,240,1)");
  });
});

it("encloses the moving cipher with smooth hairlines instead of compass labels and teeth", () => {
  const g = {
    beginPath: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fillText: vi.fn(),
    fill: vi.fn(),
  };
  drawOrnamentOuterScale(overlapCast(g), 831.5, 466.4, 423.9, [245, 245, 245]);
  const radii = g.arc.mock.calls.map((call) => call[2]);
  expect(radii).toEqual([423.9, 426.9, 423.9 + OUTER_BEZEL_CLEARANCE]);
  expect(g.fillText).not.toHaveBeenCalled();
  expect(g.fill).not.toHaveBeenCalled();
});
