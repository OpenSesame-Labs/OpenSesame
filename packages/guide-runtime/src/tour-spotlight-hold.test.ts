import type { GuideInstruction, GuideProgram } from "@opensesame/guide-lang";
import { GUIDE_LANG_VERSION } from "@opensesame/guide-lang";
import { describe, expect, it } from "vitest";
import { createTestClock } from "./clock.js";
import {
  createFakeRoutes,
  createFakeState,
  createFakeTargets,
  createRecordingRenderer,
} from "./fakes.js";
import { createGuideRuntime } from "./runtime.js";
import { TOUR_APPEAR_GRACE_MS } from "./tour.js";

function program(instructions: readonly GuideInstruction[]): GuideProgram {
  return {
    version: GUIDE_LANG_VERSION,
    goal: "vault.item.create",
    instructions,
  };
}

const NAME_THEN_USERNAME: readonly GuideInstruction[] = [
  {
    kind: "focus",
    target: "item.editor.name",
    message: "Type a name for this account.",
    side: null,
  },
  {
    kind: "wait",
    subject: "state",
    predicate: "guide.text-ready.item.editor.name",
    expected: true,
    timeoutMs: 60000,
  },
  {
    kind: "focus",
    target: "item.editor.name",
    message: "Type your username or email.",
    side: null,
  },
  { kind: "success", message: "Done." },
  { kind: "end" },
];

describe("spotlight hold", () => {
  it("holds Next and text-ready while a spotlight target is still missing", async () => {
    const clock = createTestClock();
    const state = createFakeState([
      ["guide.text-ready.item.editor.name", false],
    ]);
    const runtime = createGuideRuntime({
      renderer: createRecordingRenderer(),
      targets: createFakeTargets(["item.editor.name"], []),
      routes: createFakeRoutes(["/vault"], "/vault"),
      state,
      clock,
    });
    void runtime.start(program(NAME_THEN_USERNAME), { mode: "tour" });
    await clock.advance(0);
    await clock.advance(TOUR_APPEAR_GRACE_MS);
    expect(runtime.snapshot().tour).toMatchObject({
      step: 1,
      action: true,
      degraded: true,
      target: "item.editor.name",
    });
    runtime.next();
    await clock.advance(0);
    expect(runtime.snapshot().tour).toMatchObject({
      step: 1,
      action: true,
      target: "item.editor.name",
    });
    state.set("guide.text-ready.item.editor.name", true);
    await clock.advance(0);
    expect(runtime.snapshot().tour).toMatchObject({
      step: 1,
      action: false,
      target: "item.editor.name",
    });
    runtime.next();
    await clock.advance(0);
    expect(runtime.snapshot().tour).toMatchObject({ step: 2 });
  });
});
