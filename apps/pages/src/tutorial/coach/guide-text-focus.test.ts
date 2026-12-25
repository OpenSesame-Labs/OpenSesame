/** @vitest-environment jsdom */

import {
  mountGuideTarget,
  reportGuideActivation,
} from "@opensesame/app-core/tutorial/registry/targets.js";
import {
  AUTHORED_GUIDE_LIMITS,
  GUIDE_LANG_VERSION,
  type GuideProgram,
} from "@opensesame/guide-lang";
import {
  type GuideOutcome,
  type GuideRuntime,
  type GuideRuntimeObserver,
  type GuideRuntimeSnapshot,
  type GuideTourView,
  planGuideSteps,
} from "@opensesame/guide-runtime";
import { afterEach, describe, expect, it } from "vitest";
import { tourRunner } from "../tour-runner.js";
import {
  focusGuideTextTarget,
  installGuideTextActivationFocus,
  isGuideTextControl,
} from "./guide-text-focus.js";

afterEach(() => {
  document.body.replaceChildren();
});

describe("focusGuideTextTarget", () => {
  it("focuses an input and selects its text", () => {
    const input = document.createElement("input");
    input.value = "Account";
    document.body.append(input);
    const detach = mountGuideTarget("item.editor.name", input);
    expect(focusGuideTextTarget("item.editor.name")).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
    detach();
  });

  it("selects the contents of a contenteditable field", () => {
    const field = document.createElement("div");
    field.setAttribute("contenteditable", "true");
    field.textContent = "hello";
    document.body.append(field);
    const detach = mountGuideTarget("item.editor.name", field);
    expect(isGuideTextControl(field)).toBe(true);
    expect(focusGuideTextTarget("item.editor.name")).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(document.getSelection()?.toString()).toBe("hello");
    detach();
  });

  it("leaves a button alone", () => {
    const button = document.createElement("button");
    button.textContent = "New item";
    document.body.append(button);
    const detach = mountGuideTarget("vault.create", button);
    button.focus();
    expect(isGuideTextControl(button)).toBe(false);
    expect(focusGuideTextTarget("vault.create")).toBe(false);
    expect(document.activeElement).toBe(button);
    detach();
  });

  it("returns false when the target is not mounted", () => {
    expect(focusGuideTextTarget("item.editor.username")).toBe(false);
  });
});

const DUPLICATE_TARGET_PROGRAM = {
  version: GUIDE_LANG_VERSION,
  goal: "vault.item.first",
  instructions: [
    {
      kind: "focus",
      target: "item.editor.name",
      message: "Name it.",
      side: "bottom",
    },
    {
      kind: "wait",
      subject: "target",
      target: "editor.generate-password",
      event: "activate",
      timeoutMs: 60000,
    },
    {
      kind: "focus",
      target: "item.editor.username",
      message: "Username.",
      side: "bottom",
    },
    {
      kind: "wait",
      subject: "target",
      target: "item.editor.username",
      event: "activate",
      timeoutMs: 60000,
    },
    {
      kind: "focus",
      target: "item.editor.password",
      message: "Password.",
      side: "top",
    },
    {
      kind: "wait",
      subject: "target",
      target: "editor.generate-password",
      event: "activate",
      timeoutMs: 60000,
    },
    {
      kind: "focus",
      target: "item.editor.save",
      message: "Save.",
      side: "top",
    },
    { kind: "success", message: "Saved." },
  ],
} as GuideProgram;

function tourView(target: string): GuideTourView {
  return {
    step: 1,
    count: 4,
    kind: "point",
    message: target,
    target,
    side: null,
    action: true,
    degraded: false,
    canBack: true,
  };
}

describe("installGuideTextActivationFocus", () => {
  const listeners = new Set<GuideRuntimeObserver>();
  let finish: (outcome: GuideOutcome) => void = () => {};
  let outcome = Promise.resolve<GuideOutcome>({
    kind: "completed",
    goal: "vault.item.first",
  });

  function publish(index: number, target: string): void {
    const snapshot: GuideRuntimeSnapshot = {
      status: "waiting",
      goal: "vault.item.first",
      index,
      total: DUPLICATE_TARGET_PROGRAM.instructions.length,
      runId: 1,
      message: null,
      error: null,
      tour: tourView(target),
    };
    for (const listener of listeners) listener.onSnapshot(snapshot);
  }

  afterEach(async () => {
    finish({ kind: "completed", goal: "vault.item.first" });
    await outcome;
    await Promise.resolve();
    listeners.clear();
    document.body.replaceChildren();
  });

  it("focuses the successor of the presenting beat when the target id repeats", () => {
    const runtime = {
      start: () => {
        outcome = new Promise<GuideOutcome>((resolve) => {
          finish = resolve;
        });
        return outcome;
      },
      next() {},
      back() {},
      restart() {},
      pause() {},
      cancel() {},
      snapshot() {
        throw new Error("unused");
      },
      subscribe(observer: GuideRuntimeObserver) {
        listeners.add(observer);
        return () => listeners.delete(observer);
      },
    } as GuideRuntime;
    installGuideTextActivationFocus();
    tourRunner(runtime, AUTHORED_GUIDE_LIMITS).runGuide(
      DUPLICATE_TARGET_PROGRAM,
      "authored",
    );
    const username = document.createElement("input");
    const save = document.createElement("input");
    document.body.append(username, save);
    let detachUsername = (): void => {};
    let detachSave = (): void => {};
    try {
      detachUsername = mountGuideTarget("item.editor.username", username);
      detachSave = mountGuideTarget("item.editor.save", save);
      const beats = planGuideSteps(DUPLICATE_TARGET_PROGRAM).beats;
      const claiming = beats.filter(
        (beat) =>
          beat.until?.subject === "target" &&
          beat.until.event === "activate" &&
          beat.until.target === "editor.generate-password",
      );
      const later = claiming[1];
      const earlier = claiming[0];
      if (!later || !earlier) throw new Error("fixture");

      publish(later.present, "item.editor.password");
      reportGuideActivation("editor.generate-password");
      expect(document.activeElement).toBe(save);

      save.focus();
      publish(earlier.present, "item.editor.name");
      reportGuideActivation("editor.generate-password");
      expect(document.activeElement).toBe(username);
    } finally {
      detachUsername();
      detachSave();
    }
  });
});
