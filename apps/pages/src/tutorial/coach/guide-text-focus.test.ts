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
import {
  runningTourPresentIndex,
  runningTourProgram,
  tourRunner,
} from "../tour-runner.js";
import {
  focusGuideTextTarget,
  focusStepTextTarget,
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

      // The spotlight is the name field, but the beat waits on generate.
      // Activating the spotlight must not focus the following field.
      save.focus();
      reportGuideActivation("item.editor.name");
      expect(document.activeElement).toBe(save);
    } finally {
      detachUsername();
      detachSave();
    }
  });
});

const POINT_INPUT_TIMEOUT_PROGRAM = {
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
      kind: "focus",
      target: "item.editor.username",
      message: "Username.",
      side: "bottom",
    },
    {
      kind: "wait",
      subject: "state",
      predicate: "guide.text-ready.item.editor.username",
      expected: true,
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
      target: "item.copy-generated",
      event: "appear",
      timeoutMs: 60000,
    },
    {
      kind: "focus",
      target: "item.editor.save",
      message: "Save.",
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
      target: "item.editor.name",
      message: "Name again.",
      side: "bottom",
    },
    { kind: "success", message: "Saved." },
  ],
} as GuideProgram;

describe("spotlight clicks on point, input, and timeout beats", () => {
  it("does not focus the next field while that beat is still being edited", async () => {
    const gate = fakeRuntime();
    const pending = tourRunner(gate.runtime, AUTHORED_GUIDE_LIMITS).runGuide(
      POINT_INPUT_TIMEOUT_PROGRAM,
      "authored",
    );
    installGuideTextActivationFocus();
    const name = document.createElement("input");
    const username = document.createElement("input");
    const password = document.createElement("input");
    const save = document.createElement("input");
    name.value = "Ada";
    username.value = "ada";
    password.value = "secret";
    document.body.append(name, username, password, save);
    const detachName = mountGuideTarget("item.editor.name", name);
    const detachUsername = mountGuideTarget("item.editor.username", username);
    const detachPassword = mountGuideTarget("item.editor.password", password);
    const detachSave = mountGuideTarget("item.editor.save", save);
    try {
      const beats = planGuideSteps(POINT_INPUT_TIMEOUT_PROGRAM).beats;
      const point = beats.find(
        (beat) => beat.until === null && beat.target === "item.editor.name",
      );
      const input = beats.find(
        (beat) =>
          beat.until?.subject === "state" &&
          beat.target === "item.editor.username",
      );
      const timeout = beats.find(
        (beat) =>
          beat.until?.subject === "target" &&
          beat.until.event === "appear" &&
          beat.target === "item.editor.password",
      );
      const activate = beats.find(
        (beat) =>
          beat.until?.subject === "target" &&
          beat.until.event === "activate" &&
          beat.target === "item.editor.save",
      );
      if (!point || !input || !timeout || !activate) throw new Error("fixture");

      const stay = (
        beatPresent: number,
        field: HTMLElement,
        next: HTMLElement,
      ) => {
        gate.publish(beatPresent, "item.editor.name");
        field.focus();
        field.click();
        expect(document.activeElement).toBe(field);
        expect(document.activeElement).not.toBe(next);
      };
      stay(point.present, name, username);
      stay(input.present, username, password);
      stay(timeout.present, password, save);

      gate.publish(activate.present, "item.editor.save");
      save.focus();
      save.click();
      expect(document.activeElement).toBe(save);
      reportGuideActivation("editor.generate-password");
      expect(document.activeElement).toBe(name);
    } finally {
      detachName();
      detachUsername();
      detachPassword();
      detachSave();
      gate.finish();
    }
    await pending;
    await Promise.resolve();
  });
});

const REPEATED_NAME_PROGRAM = {
  version: GUIDE_LANG_VERSION,
  goal: "vault.item.first",
  instructions: [
    {
      kind: "focus",
      target: "item.editor.name",
      message: "Name.",
      side: "bottom",
    },
    {
      kind: "wait",
      subject: "target",
      target: "item.editor.name",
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
      kind: "focus",
      target: "item.editor.name",
      message: "Name again.",
      side: "bottom",
    },
    {
      kind: "wait",
      subject: "target",
      target: "item.editor.name",
      event: "activate",
      timeoutMs: 60000,
    },
    {
      kind: "focus",
      target: "item.editor.password",
      message: "Password.",
      side: "top",
    },
    { kind: "success", message: "Saved." },
  ],
} as GuideProgram;

function fakeRuntime(): {
  runtime: GuideRuntime;
  publish: (index: number, target: string | null) => void;
  finish: () => void;
} {
  const listeners = new Set<GuideRuntimeObserver>();
  let finishRun: (outcome: GuideOutcome) => void = () => {};
  const runtime = {
    start: () =>
      new Promise<GuideOutcome>((resolve) => {
        finishRun = resolve;
      }),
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
  return {
    runtime,
    publish(index, target) {
      const snapshot: GuideRuntimeSnapshot = {
        status: target === null ? "idle" : "waiting",
        goal: target === null ? null : "vault.item.first",
        index,
        total: REPEATED_NAME_PROGRAM.instructions.length,
        runId: 1,
        message: null,
        error: null,
        tour: target === null ? null : tourView(target),
      };
      for (const listener of listeners) listener.onSnapshot(snapshot);
    },
    finish: () => finishRun({ kind: "completed", goal: "vault.item.first" }),
  };
}

describe("adjacent tour focus", () => {
  it("follows the presenting beat when an earlier beat shares the target", async () => {
    const gate = fakeRuntime();
    const pending = tourRunner(gate.runtime, AUTHORED_GUIDE_LIMITS).runGuide(
      REPEATED_NAME_PROGRAM,
      "authored",
    );
    const username = document.createElement("input");
    const password = document.createElement("input");
    document.body.append(username, password);
    const detachUsername = mountGuideTarget("item.editor.username", username);
    const detachPassword = mountGuideTarget("item.editor.password", password);
    try {
      const names = planGuideSteps(REPEATED_NAME_PROGRAM).beats.filter(
        (beat) => beat.target === "item.editor.name",
      );
      const later = names[1];
      if (!later) throw new Error("fixture");
      gate.publish(later.present, "item.editor.name");
      const tour = { ...tourView("item.editor.name"), step: 1 };
      expect(focusStepTextTarget(tour, 1)).toBe(true);
      expect(document.activeElement).toBe(password);
    } finally {
      detachUsername();
      detachPassword();
      gate.finish();
    }
    await pending;
    await Promise.resolve();
  });

  it("keeps the gate beat when the shell runner snapshots idle", async () => {
    const gate = fakeRuntime();
    const shell = fakeRuntime();
    const gatePending = tourRunner(
      gate.runtime,
      AUTHORED_GUIDE_LIMITS,
    ).runGuide(REPEATED_NAME_PROGRAM, "authored");
    const username = document.createElement("input");
    const password = document.createElement("input");
    document.body.append(username, password);
    const detachUsername = mountGuideTarget("item.editor.username", username);
    const detachPassword = mountGuideTarget("item.editor.password", password);
    let shellPending = Promise.resolve<GuideOutcome>({
      kind: "completed",
      goal: "vault.item.first",
    });
    try {
      const names = planGuideSteps(REPEATED_NAME_PROGRAM).beats.filter(
        (beat) => beat.target === "item.editor.name",
      );
      const later = names[1];
      if (!later) throw new Error("fixture");
      gate.publish(later.present, "item.editor.name");
      shellPending = tourRunner(shell.runtime, AUTHORED_GUIDE_LIMITS).runGuide(
        DUPLICATE_TARGET_PROGRAM,
        "authored",
      );
      shell.publish(0, null);
      expect(runningTourProgram()).toBe(REPEATED_NAME_PROGRAM);
      expect(runningTourPresentIndex()).toBe(later.present);
      const tour = { ...tourView("item.editor.name"), step: 1 };
      expect(focusStepTextTarget(tour, 1)).toBe(true);
      expect(document.activeElement).toBe(password);
    } finally {
      detachUsername();
      detachPassword();
      shell.finish();
      gate.finish();
    }
    await shellPending;
    await gatePending;
    await Promise.resolve();
  });

  it("keeps the later run's cursor when the same program settles twice", async () => {
    const listeners = new Set<GuideRuntimeObserver>();
    const pending: Array<(outcome: GuideOutcome) => void> = [];
    const runtime = {
      start: () =>
        new Promise<GuideOutcome>((resolve) => {
          pending.push(resolve);
        }),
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
    const runner = tourRunner(runtime, AUTHORED_GUIDE_LIMITS);
    const first = runner.runGuide(REPEATED_NAME_PROGRAM, "authored");
    const second = runner.runGuide(REPEATED_NAME_PROGRAM, "authored");
    const later = planGuideSteps(REPEATED_NAME_PROGRAM).beats.filter(
      (beat) => beat.target === "item.editor.name",
    )[1];
    if (!later) throw new Error("fixture");
    const snapshot: GuideRuntimeSnapshot = {
      status: "waiting",
      goal: "vault.item.first",
      index: later.present,
      total: REPEATED_NAME_PROGRAM.instructions.length,
      runId: 2,
      message: null,
      error: null,
      tour: tourView("item.editor.name"),
    };
    for (const listener of listeners) listener.onSnapshot(snapshot);
    expect(listeners.size).toBe(1);
    expect(runningTourProgram()).toBe(REPEATED_NAME_PROGRAM);
    expect(runningTourPresentIndex()).toBe(later.present);

    const stale: GuideRuntimeSnapshot = {
      ...snapshot,
      status: "done",
      runId: 1,
      tour: null,
    };
    for (const listener of listeners) listener.onSnapshot(stale);
    expect(runningTourPresentIndex()).toBe(later.present);

    const finishFirst = pending[0];
    if (!finishFirst) throw new Error("fixture");
    finishFirst({ kind: "completed", goal: "vault.item.first" });
    await first;
    await Promise.resolve();
    expect(runningTourProgram()).toBe(REPEATED_NAME_PROGRAM);
    expect(runningTourPresentIndex()).toBe(later.present);
    expect(listeners.size).toBe(1);

    const finishSecond = pending[1];
    if (!finishSecond) throw new Error("fixture");
    finishSecond({ kind: "completed", goal: "vault.item.first" });
    await second;
    await Promise.resolve();
    expect(runningTourProgram()).toBeNull();
    expect(runningTourPresentIndex()).toBeNull();
    expect(listeners.size).toBe(0);
  });
});
