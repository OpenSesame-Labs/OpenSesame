import { describe, expect, it, onTestFinished, vi } from "vitest";
import { phaseOptions } from "../verify-setup-tutorial-pause.mjs";
import { SETUP_PAUSE_INIT } from "./setup-pause-freeze.mjs";
import { collectHarnessFailures } from "./setup-pause-run-build.mjs";
import { stepChecks } from "./tutorial-measure.mjs";
import { createTutorialPageFactory } from "./tutorial-page.mjs";

const box = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

/** A healthy point step: the card clear of the ring, a pointer reaching the control. */
function checks(probe, { phone = false, ...overrides } = {}) {
  const step = {
    kind: "point",
    step: 2,
    target: "shell.lock",
    degraded: false,
    notOnScreen: false,
    text: "Press this.",
    textReadable: true,
    card: box(400, 300, 300, 120),
    ring: box(20, 20, 40, 40),
    control: box(26, 26, 28, 28),
    probe,
    go: box(600, 370, 80, 44),
    goReachable: true,
    goDisabled: false,
    viewport: { width: 1280, height: 900 },
    ...overrides,
  };
  return stepChecks(step, { phone });
}

const reach = (probe) =>
  checks(probe).find(([, what]) =>
    what.includes("reachable through the aperture"),
  );

const onControl = {
  visible: true,
  x: 40,
  y: 40,
  hit: "button.icon-btn",
  onControl: true,
  onCard: false,
  onDim: false,
};

describe("the lit control's reach", () => {
  it("passes when a pointer at its visible centre reaches the control", () => {
    expect(reach(onControl)[0]).toBe(true);
  });

  it.each([
    ["a toast over the control", { hit: "div.toast" }],
    ["the card", { onCard: true, hit: "section.coach__card" }],
    ["the dim", { onDim: true, hit: "div.coach__dim" }],
  ])("fails when %s is what a pointer reaches", (_name, change) => {
    const [ok, what] = reach({ ...onControl, onControl: false, ...change });
    expect(ok).toBe(false);
    expect(what).toContain("shell.lock");
  });

  const fails = (results, text) =>
    results.some(([ok, what]) => !ok && what.includes(text));

  it("fails when the registry's control is not in the page at all", () => {
    expect(fails(checks(null), "shell.lock")).toBe(true);
  });

  it("fails when no part of the control is visible inside the aperture", () => {
    expect(checks({ visible: false }).some(([ok]) => !ok)).toBe(true);
  });

  it("fails when a card clips its instruction", () => {
    const clipped = checks(onControl, { textReadable: false, phone: true });
    expect(fails(clipped, "instruction")).toBe(true);
  });

  it("asks nothing of the control for a step that points at nothing", () => {
    const say = { kind: "say", target: "", ring: null, control: null };
    expect(checks(null, say).every(([ok]) => ok)).toBe(true);
  });
});

it("records ResizeObserver delivery errors without suppressing other events", async () => {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  onTestFinished(() => vi.unstubAllGlobals());
  const page = {
    async exposeBinding(_name, handler) {
      target.__recordTutorialResizeError = () => handler({});
    },
  };
  const context = { addInitScript: async (init) => init() };
  const harness = { newPage: async () => ({ page, context }), record: vi.fn() };
  await createTutorialPageFactory({ browser: {}, devUrl: "", harness })(390);
  const error = (message) =>
    target.dispatchEvent(Object.assign(new Event("error"), { message }));
  error("Unrelated error");
  expect(harness.record).not.toHaveBeenCalled();
  error("ResizeObserver loop completed with undelivered notifications.");
  expect(harness.record).toHaveBeenCalledWith(
    "PAGE-ERROR",
    "ResizeObserver loop notification",
  );
});

it("serves main dist through the harness while branch uses dev URL", () => {
  const devUrl = "http://127.0.0.1:4173/";
  const origin = "https://opensesame-labs.github.io";
  const base = "/OpenSesame/";
  const options = (phase, url) => phaseOptions(phase, url, origin, base);
  const built = { devUrl: "", href: origin + base };
  expect(options("main", devUrl)).toEqual(built);
  expect(options("branch", devUrl)).toEqual({ devUrl, href: devUrl });
  expect(options("branch", "")).toEqual(built);
});

it("reduced motion stub matches reduce only", () => {
  const native = vi.fn((media) => ({ matches: false, media }));
  const window = { matchMedia: native };
  const math = { random: Math.random.bind(Math) };
  new Function("window", "Math", SETUP_PAUSE_INIT)(window, math);
  const matches = (query) => window.matchMedia(query).matches;
  expect(matches("(prefers-reduced-motion: reduce)")).toBe(true);
  expect(matches("(prefers-reduced-motion: no-preference)")).toBe(false);
  expect(matches("(min-width: 800px)")).toBe(false);
  expect(native.mock.calls).toEqual([["(min-width: 800px)"]]);
});

it("collectHarnessFailures surfaces dev URL hard faults", () => {
  const log = [
    ["PAGE-ERROR", "TypeError: boom"],
    ["MISSING-ASSET", "/assets/missing.js"],
    ["LOOPBACK-REQUEST", "GET http://127.0.0.1:9/secret"],
    ["PASS", "setup frame is visible"],
  ].map(([kind, detail]) => ({ kind, detail }));
  const failures = [];
  const harness = { log, failures: ["[dev] extra"] };
  collectHarnessFailures(harness, "branch", failures);
  expect(failures).toEqual([
    "[branch] PAGE-ERROR: TypeError: boom",
    "[branch] MISSING-ASSET: /assets/missing.js",
    "[branch] LOOPBACK-REQUEST: GET http://127.0.0.1:9/secret",
    "[branch] [dev] extra",
  ]);
  const missing = [];
  collectHarnessFailures(null, "branch", missing);
  expect(missing).toEqual([
    "[branch] PAGE-ERROR, MISSING-ASSET, and LOOPBACK-REQUEST were not observed",
  ]);
});
