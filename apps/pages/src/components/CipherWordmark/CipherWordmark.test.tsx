/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { createRef, useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CipherWordmark, type CipherWordmarkHandle } from "./CipherWordmark.js";
import * as cipher from "./cipher.js";
import * as particles from "./particles.js";

const { FRAME_MS, MIN_STEPS, MAX_STEPS, cipherReel } = cipher;
const { DRAW_CALIBRATION } = particles;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function shortRun() {
  const slots = cipher.createSlotRuns(["O", "P"], () => 0);
  return { slots, runs: [{ t0: 0, slots }] };
}

const midpoint = (slot: cipher.SlotRun) =>
  (slot.delay + Math.floor(slot.duration / 2)) * FRAME_MS;
const gray = (tone: number): [number, number, number] => [tone, tone, tone];

describe("the name", () => {
  it("is OPEN SESAME with the letter O, uppercase, one space", () => {
    expect(cipher.DISPLAY_WORD).toBe("OPEN SESAME");
    expect(cipher.DISPLAY_WORD).toHaveLength(11);
  });
});

describe("cipherReel", () => {
  it("is uppercase hex then locks on the target glyph", () => {
    const reel = cipherReel(0, "O", MAX_STEPS);
    expect(reel).toHaveLength(MAX_STEPS + 1);
    expect(reel.endsWith("O")).toBe(true);
    expect(
      [...reel.slice(0, -1)].every((glyph) => cipher.CIPHER.includes(glyph)),
    ).toBe(true);
  });

  it("is deterministic per slot", () => {
    expect(cipherReel(3, "N", 8)).toBe(cipherReel(3, "N", 8));
    expect(cipherReel(0, "O", 8)).not.toBe(cipherReel(1, "P", 8));
  });
});

describe("createSlotRuns", () => {
  it("staggers non-space slots in sequence and skips the space", () => {
    const random = vi.fn(() => 0.999).mockReturnValueOnce(0);
    const runs = cipher.createSlotRuns(["N", " ", "S"], random);
    expect(runs[0].delay).toBe(0);
    expect(runs[0].duration).toBe(MIN_STEPS);
    expect(runs[1].duration).toBe(0);
    expect(runs[2].delay).toBe(MIN_STEPS);
    expect(runs[2].duration).toBe(MAX_STEPS);
  });
});

describe("pruneRuns", () => {
  it("keeps the newest completed run for settled redraws", () => {
    const { slots, runs } = shortRun();
    const kept = cipher.pruneRuns(runs, (slots[1].steps + 5) * FRAME_MS);
    expect(kept).toHaveLength(1);
    expect(kept[0].slots[0].letter).toBe("O");
    expect(kept[0].slots[1].letter).toBe("P");
  });
});

describe("brightness cursor (not a border)", () => {
  it("marks exactly one active cell while decrypting, then none when settled", () => {
    const { slots, runs } = shortRun();
    for (const [time, active] of [
      [(slots[0].delay + 1) * FRAME_MS, 0],
      [midpoint(slots[1]), 1],
      [(slots[1].steps + 2) * FRAME_MS, -1],
    ]) {
      expect(cipher.slotState(runs, 0, time).cursor).toBe(active === 0);
      expect(cipher.slotState(runs, 1, time).cursor).toBe(active === 1);
      expect(cipher.cursorSlot(runs, time)).toBe(active);
    }
  });

  it("uses a stronger plate boost on light ink (dark theme)", () => {
    const boost = (tone: number, active = true) =>
      particles.cursorBoostFor(gray(tone), DRAW_CALIBRATION, active);
    expect(boost(20)).toBe(DRAW_CALIBRATION.cursorBoostLight);
    expect(boost(230)).toBe(DRAW_CALIBRATION.cursorBoostDark);
    expect(boost(20, false)).toBe(1);
  });
});

describe("CipherWordmark", () => {
  it("renders a canvas and publishes slot timings", () => {
    const { container } = render(<CipherWordmark static />);
    expect(
      container.querySelector("canvas.cipher-wordmark__canvas"),
    ).toBeTruthy();
    const root = container.querySelector(".cipher-wordmark");
    expect(root?.getAttribute("data-cipher-timings")).toBeTruthy();
  });

  it("keeps a settled wordmark's field shimmering; only reduced motion holds it", () => {
    const raf = vi.spyOn(globalThis, "requestAnimationFrame");
    render(<CipherWordmark static reducedMotion={false} />);
    expect(raf).toHaveBeenCalled();
    raf.mockClear();
    render(<CipherWordmark static reducedMotion />);
    expect(raf).not.toHaveBeenCalled();
  });

  it("exposes replay on the ref", () => {
    const ref = createRef<CipherWordmarkHandle>();
    render(<CipherWordmark ref={ref} />);
    expect(ref.current?.replay).toBeTypeOf("function");
    ref.current?.replay();
  });
});

it("uses the vector mark without a canvas for the lightweight hero", () => {
  const { container } = render(<CipherWordmark lightweight size={32} />);
  expect(container.querySelector("svg")).toBeTruthy();
  expect(container.querySelector("canvas")).toBeNull();
});

it("has its size as soon as it is drawn, not the 300 by 150 default", () => {
  let width = "";
  // Capture first paint after child layout effects and before passive effects.
  function AtPaint() {
    useLayoutEffect(() => {
      width = document.querySelector("canvas")?.style.width ?? "";
    }, []);
    return <CipherWordmark size={16} static />;
  }
  render(<AtPaint />);
  expect(Number.parseFloat(width)).toBeGreaterThan(0);
});

// The Pages test host installs the 2D context. Each case gets its own canvas.
function drawing() {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) throw new Error("2d context required");
  const letters = cipher.DISPLAY_WORD.split("");
  const draw = (em: number, timeMs = 0, tone = 23, frozenField = false) => {
    const layout = particles.layoutWordmark(ctx, letters, em, 0, 4, true);
    const slots = cipher.createSlotRuns(letters, Math.random);
    particles.drawWordmark({
      ctx,
      layout,
      runs: [{ t0: 0, slots }],
      timeMs,
      dpr: 1,
      pad: 4,
      inkRgb: gray(tone),
      calibration: DRAW_CALIBRATION,
      frozenField,
      showMark: true,
      slit: "#8f8f8f",
      showCursor: true,
    });
    return { layout, slots };
  };
  return { ctx, draw };
}

describe("drawWordmark", () => {
  it("never uses strokeRect for the brightness cursor, at any size", () => {
    const { ctx, draw } = drawing();
    const strokeRect = vi.spyOn(ctx, "strokeRect");
    const mid = midpoint(draw(72, 0, 20).slots[0]);
    draw(72, mid, 20);
    draw(72, 60_000, 230, true);
    for (const em of [28, 12]) draw(em, mid, 20);
    expect(strokeRect).not.toHaveBeenCalled();
  });

  it("paints the mark's slit in the slit colour, never the ink", () => {
    const { ctx, draw } = drawing();
    const fills: string[] = [];
    vi.spyOn(ctx, "fillRect").mockImplementation(() => {
      fills.push(String(ctx.fillStyle));
    });
    draw(28, 60_000, 23, true);
    expect(fills.at(-1)).toBe("#8f8f8f");
    expect(fills.at(-2)).toBe("rgb(23,23,23)");
  });

  it("draws the particle field at the chrome's 16px and never letters alone", () => {
    const { ctx, draw } = drawing();
    const fillText = vi.spyOn(ctx, "fillText");
    const arc = vi.spyOn(ctx, "arc");
    const rect = vi.spyOn(ctx, "rect");
    expect(draw(16).layout.em).toBe(16);
    expect(fillText).not.toHaveBeenCalled();
    expect(arc.mock.calls.length + rect.mock.calls.length).toBeGreaterThan(0);
  });

  it("lays a smaller em out at the field's 16px floor", () => {
    const { draw } = drawing();
    expect(particles.FIELD_MIN_EM).toBe(16);
    for (const em of [12, 0]) expect(draw(em).layout.em).toBe(16);
    expect(draw(37).layout.em).toBe(37);
  });

  it("gives every slot a mask for every cipher glyph, so no slot draws blank mid-decode", () => {
    const { layout } = drawing().draw(72);
    for (const q of layout.slots) {
      if (q.space) continue;
      for (const ch of cipher.CIPHER) expect(q.masks.has(ch)).toBe(true);
    }
  });
});
