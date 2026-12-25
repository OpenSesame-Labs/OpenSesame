import {
  readEditorPasswordCommitted,
  setEditorPasswordCommitted,
} from "@opensesame/app-core/tutorial/registry/state.js";
import {
  AUTHORED_GUIDE_LIMITS,
  type GuideProgram,
} from "@opensesame/guide-lang";
import type { GuideRuntime } from "@opensesame/guide-runtime";
import { afterEach, expect, it } from "vitest";
import { tourRunner } from "./tour-runner.js";

afterEach(() => {
  setEditorPasswordCommitted(false);
});

function runtime(): GuideRuntime {
  return {
    start: () =>
      Promise.resolve({ kind: "cancelled", goal: "none", reason: "user" }),
    restart: () => undefined,
    subscribe: () => () => undefined,
  } as unknown as GuideRuntime;
}

const program = { goal: "none", instructions: [] } as unknown as GuideProgram;

it("clears a committed password when a tour starts or restarts", async () => {
  const runner = tourRunner(runtime(), AUTHORED_GUIDE_LIMITS);
  setEditorPasswordCommitted(true);
  await runner.runGuide(program, "model");
  expect(readEditorPasswordCommitted()).toBe(false);

  setEditorPasswordCommitted(true);
  runner.restartGuide();
  expect(readEditorPasswordCommitted()).toBe(false);
});
