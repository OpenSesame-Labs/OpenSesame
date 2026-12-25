/** @vitest-environment jsdom */

import * as targets from "@opensesame/app-core/tutorial/registry/targets.js";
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
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import { type ReactElement, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachGuideTextReady,
  useGuideTextTarget,
} from "../registry/guide-text-ready.js";
import { stubSupportController } from "../support-controller.test-support.js";
import { tourRunner } from "../tour-runner.js";
import { Narration } from "./CoachHud.js";
import { Foot } from "./CoachParts.js";
import { focusGuideTextTarget } from "./guide-text-focus.js";
import {
  observeScrollIntent,
  useCoachFocus,
  useFirstVaultPinStep,
  useGuideTextReadyStep,
} from "./use-coach-behavior.js";
import { useCoachLayout } from "./use-coach-layout.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(["unlock.seal-pin-entry", "unlock.seal-pin-confirm"] as const)(
  "blocks only the first-vault %s step until its field is ready",
  async (target) => {
    const input = document.createElement("input");
    input.setAttribute("data-guide-pin-ready", "false");
    document.body.append(input);
    const detach = targets.mountGuideTarget(target, input);
    const tour: GuideTourView = {
      kind: "point",
      target,
      step: 1,
      count: 2,
      message: "Enter a PIN.",
      side: null,
      action: false,
      degraded: false,
      canBack: true,
    };
    const { result, rerender, unmount } = renderHook(
      ({ firstVault }) => useFirstVaultPinStep(tour, firstVault),
      { initialProps: { firstVault: true } },
    );
    expect(result.current.action).toBe(true);
    input.setAttribute("data-guide-pin-ready", "true");
    await waitFor(() => expect(result.current.action).toBe(false));
    input.setAttribute("data-guide-pin-ready", "false");
    await waitFor(() => expect(result.current.action).toBe(true));
    rerender({ firstVault: false });
    expect(result.current.action).toBe(false);
    unmount();
    detach();
    input.remove();
  },
);

it.each(["unlock.seal-pin-entry", "unlock.seal-pin-confirm"] as const)(
  "shows the live validation hint for %s without announcing it twice",
  async (target) => {
    const field = document.createElement("div");
    const input = document.createElement("input");
    const hint = document.createElement("p");
    input.setAttribute("data-guide-pin-ready", "false");
    input.setAttribute("aria-describedby", "pin-test-hint");
    hint.id = "pin-test-hint";
    hint.setAttribute("aria-live", "polite");
    hint.textContent = "PIN must be longer.";
    field.append(input, hint);
    document.body.append(field);
    const detach = targets.mountGuideTarget(target, input);
    const tour: GuideTourView = {
      kind: "point",
      target,
      step: 1,
      count: 2,
      message: "Enter a PIN.",
      side: null,
      action: false,
      degraded: false,
      canBack: true,
    };
    function PinNarration(): ReactElement {
      const guided = useFirstVaultPinStep(tour, true);
      return (
        <Narration
          id="coach-test"
          tour={guided}
          counter=""
          compactMissing={false}
        />
      );
    }
    const { container, unmount } = render(<PinNarration />);
    const text = () => container.querySelector(".coach__text");
    expect(text()?.textContent).toContain("PIN must be longer.");
    expect(text()?.getAttribute("aria-live")).toBe("off");
    expect(hint.getAttribute("aria-live")).toBe("polite");

    hint.textContent = "PIN cannot be a repeated character.";
    await waitFor(() =>
      expect(text()?.textContent).toContain(hint.textContent),
    );
    input.removeAttribute("aria-describedby");
    hint.remove();
    await waitFor(() => expect(text()?.textContent).toContain("Enter a PIN."));
    expect(text()?.getAttribute("aria-live")).toBe("polite");
    unmount();
    detach();
    field.remove();
  },
);

it("keeps Next blocked until a text field publishes ready", async () => {
  const input = document.createElement("input");
  input.setAttribute("data-guide-text-ready", "false");
  document.body.append(input);
  const detach = targets.mountGuideTarget("item.editor.name", input);
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  const { result, unmount } = renderHook(() => useGuideTextReadyStep(tour));
  expect(result.current.action).toBe(true);
  input.setAttribute("data-guide-text-ready", "true");
  await waitFor(() => expect(result.current.action).toBe(false));
  input.removeAttribute("data-guide-text-ready");
  await waitFor(() => expect(result.current.action).toBe(false));
  unmount();
  detach();
  input.remove();
});

it("notices a ready flag set after the field is mounted", async () => {
  const input = document.createElement("input");
  document.body.append(input);
  const detach = targets.mountGuideTarget("item.editor.name", input);
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  const { result, unmount } = renderHook(() => useGuideTextReadyStep(tour));
  expect(result.current.action).toBe(false);
  input.setAttribute("data-guide-text-ready", "false");
  await waitFor(() => expect(result.current.action).toBe(true));
  input.setAttribute("data-guide-text-ready", "true");
  await waitFor(() => expect(result.current.action).toBe(false));
  unmount();
  detach();
  input.remove();
});

it("publishes data-guide-text-ready before guide subscribers run", () => {
  let ready: string | null = null;
  const stop = targets.subscribeToGuideTargets(() => {
    ready =
      targets
        .resolveGuideTargetElement("item.editor.name")
        ?.getAttribute("data-guide-text-ready") ?? null;
  });
  function Field(): ReactElement {
    const ref = useGuideTextTarget<HTMLInputElement>("item.editor.name");
    return <input ref={ref} />;
  }
  const { unmount } = render(<Field />);
  expect(ready).toBe("false");
  unmount();
  stop();
});

it("does not move an action step when Next is pressed", () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: true,
    degraded: false,
    canBack: true,
  };
  const { unmount } = render(
    <Foot
      tour={tour}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction={true}
      ready
    />,
  );
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  expect(next?.getAttribute("aria-disabled")).toBe("true");
  next?.click();
  expect(nextStep).not.toHaveBeenCalled();
  unmount();
});

it("still advances when the step is satisfied and blur drops the Next click", () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const field = document.createElement("input");
  field.value = "Ada";
  document.body.append(field);
  field.focus();
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  const { unmount } = render(
    <Foot
      tour={tour}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction={true}
      ready
    />,
  );
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  expect(next.getAttribute("aria-disabled")).toBeNull();
  field.addEventListener("blur", () => {
    next.remove();
  });
  const proceeded = fireEvent.pointerDown(next, { button: 0 });
  expect(proceeded).toBe(false);
  if (proceeded && document.activeElement === field) field.blur();
  if (next.isConnected) fireEvent.click(next, { detail: 1 });
  expect(nextStep).toHaveBeenCalledOnce();
  unmount();
  field.remove();
});

it("advances once when pointerdown already moved a satisfied step and click still fires", () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  const { unmount } = render(
    <Foot
      tour={tour}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction={true}
      ready
    />,
  );
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  fireEvent.pointerDown(next, { button: 0 });
  fireEvent.click(next, { detail: 1 });
  expect(nextStep).toHaveBeenCalledOnce();
  unmount();
});

it("advances the same Next press when blur readies a prefilled field before click", () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const blocked: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: true,
    degraded: false,
    canBack: true,
  };
  const { rerender, unmount } = render(
    <Foot
      tour={blocked}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction={true}
      ready
    />,
  );
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  expect(next.getAttribute("aria-disabled")).toBe("true");
  fireEvent.pointerDown(next, { button: 0 });
  expect(nextStep).not.toHaveBeenCalled();
  rerender(
    <Foot
      tour={{ ...blocked, action: false }}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction={true}
      ready
    />,
  );
  fireEvent.click(next, { detail: 1 });
  expect(nextStep).toHaveBeenCalledOnce();
  unmount();
});

it("advances one Next press when a prefilled field publishes ready on blur", async () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const field = document.createElement("input");
  field.value = "Ada";
  document.body.append(field);
  const release = attachGuideTextReady("item.editor.name", field);
  const detach = targets.mountGuideTarget("item.editor.name", field);
  field.focus();
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  function Harness(): ReactElement {
    const guided = useGuideTextReadyStep(tour);
    return (
      <Foot
        tour={guided}
        missing={false}
        support={support}
        primary={{ current: null }}
        firstVault={false}
        canBack
        requiredAction={true}
        ready
      />
    );
  }
  const { unmount } = render(<Harness />);
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  expect(next.getAttribute("aria-disabled")).toBe("true");
  fireEvent.pointerDown(next, { button: 0 });
  expect(nextStep).not.toHaveBeenCalled();
  field.dispatchEvent(new FocusEvent("blur"));
  next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  expect(nextStep).toHaveBeenCalledOnce();
  unmount();
  release();
  detach();
  field.remove();
});

it("advances the first Next when blur readies text before React commits", () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  const field = document.createElement("input");
  field.value = "Ada";
  document.body.append(field);
  const release = attachGuideTextReady("item.editor.name", field);
  const detach = targets.mountGuideTarget("item.editor.name", field);
  field.focus();
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  function Harness(): ReactElement {
    const guided = useGuideTextReadyStep(tour);
    return (
      <Foot
        tour={guided}
        missing={false}
        support={support}
        primary={{ current: null }}
        firstVault={false}
        canBack
        requiredAction={true}
        ready
      />
    );
  }
  const { unmount } = render(<Harness />);
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  expect(next.getAttribute("aria-disabled")).toBe("true");
  support.nextStep = () => {
    expect(next.getAttribute("aria-disabled")).toBe("true");
    nextStep();
  };
  fireEvent.pointerDown(next, { button: 0 });
  field.dispatchEvent(new FocusEvent("blur"));
  expect(next.getAttribute("aria-disabled")).toBe("true");
  next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  expect(nextStep).toHaveBeenCalledOnce();
  unmount();
  release();
  detach();
  field.remove();
});

it("reads text-ready on the next frame when blur lands after the Next click", () => {
  const frames: FrameRequestCallback[] = [];
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const field = document.createElement("input");
  field.value = "Ada";
  document.body.append(field);
  const release = attachGuideTextReady("item.editor.name", field);
  const detach = targets.mountGuideTarget("item.editor.name", field);
  field.focus();
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  function Harness(): ReactElement {
    const guided = useGuideTextReadyStep(tour);
    return (
      <Foot
        tour={guided}
        missing={false}
        support={support}
        primary={{ current: null }}
        firstVault={false}
        canBack
        requiredAction={true}
        ready
      />
    );
  }
  const { unmount } = render(<Harness />);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  try {
    const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
    if (!next) throw new Error("fixture");
    expect(next.getAttribute("aria-disabled")).toBe("true");
    fireEvent.pointerDown(next, { button: 0 });
    next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(nextStep).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    field.dispatchEvent(new FocusEvent("blur"));
    expect(next.getAttribute("aria-disabled")).toBe("true");
    frames[0]?.(0);
    expect(nextStep).toHaveBeenCalledOnce();
    expect(next.getAttribute("aria-disabled")).toBe("true");
  } finally {
    unmount();
    release();
    detach();
    field.remove();
    vi.unstubAllGlobals();
  }
});

function holdTour(
  program: GuideProgram,
  present: number,
  target: string,
): { finish: () => void; pending: Promise<GuideOutcome> } {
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
  const pending = tourRunner(runtime, AUTHORED_GUIDE_LIMITS).runGuide(
    program,
    "authored",
  );
  const snapshot: GuideRuntimeSnapshot = {
    status: "waiting",
    goal: program.goal,
    index: present,
    total: program.instructions.length,
    runId: 1,
    message: null,
    error: null,
    tour: {
      kind: "point",
      target,
      step: 1,
      count: 2,
      message: "",
      side: null,
      action: true,
      degraded: false,
      canBack: true,
    },
  };
  for (const listener of listeners) listener.onSnapshot(snapshot);
  return {
    finish: () => finishRun({ kind: "completed", goal: program.goal }),
    pending,
  };
}

it("does not skip a prefilled password when blur publishes text-ready", async () => {
  const program = {
    version: GUIDE_LANG_VERSION,
    goal: "vault.item.first",
    instructions: [
      {
        kind: "focus",
        target: "item.editor.password",
        message: "Type a password, or tap generate to make one.",
        side: "top",
      },
      {
        kind: "wait",
        subject: "state",
        predicate: "editor.password.committed",
        expected: true,
        timeoutMs: 60000,
      },
      {
        kind: "focus",
        target: "item.editor.username",
        message: "Username.",
        side: "bottom",
      },
      { kind: "success", message: "Saved." },
    ],
  } as GuideProgram;
  const present = planGuideSteps(program).beats[0]?.present;
  if (present === undefined) throw new Error("fixture");
  const held = holdTour(program, present, "item.editor.password");
  const password = document.createElement("input");
  const username = document.createElement("input");
  password.value = "secret";
  document.body.append(password, username);
  const release = attachGuideTextReady("item.editor.password", password);
  const detachPassword = targets.mountGuideTarget(
    "item.editor.password",
    password,
  );
  const detachUsername = targets.mountGuideTarget(
    "item.editor.username",
    username,
  );
  password.focus();
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.password",
    step: 1,
    count: 2,
    message: "Type a password, or tap generate to make one.",
    side: null,
    action: true,
    degraded: false,
    canBack: true,
  };
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  try {
    const { unmount } = render(
      <Foot
        tour={tour}
        missing={false}
        support={support}
        primary={{ current: null }}
        firstVault={false}
        canBack
        requiredAction={true}
        ready
      />,
    );
    const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
    if (!next) throw new Error("fixture");
    fireEvent.pointerDown(next, { button: 0 });
    password.dispatchEvent(new FocusEvent("blur"));
    next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    for (const frame of frames) frame(0);
    expect(nextStep).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(username);
    unmount();
  } finally {
    vi.unstubAllGlobals();
    release();
    detachPassword();
    detachUsername();
    password.remove();
    username.remove();
    held.finish();
  }
  await held.pending;
  await Promise.resolve();
});

it("does not skip a prefilled password when blur lands after the Next click", async () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const password = document.createElement("input");
  const username = document.createElement("input");
  password.value = "secret";
  document.body.append(password, username);
  const release = attachGuideTextReady("item.editor.password", password);
  const detachPassword = targets.mountGuideTarget(
    "item.editor.password",
    password,
  );
  const detachUsername = targets.mountGuideTarget(
    "item.editor.username",
    username,
  );
  password.focus();
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.password",
    step: 4,
    count: 6,
    message: "Type a password, or tap generate to make one.",
    side: null,
    action: true,
    degraded: false,
    canBack: true,
  };
  const frames: FrameRequestCallback[] = [];
  const { unmount } = render(
    <Foot
      tour={tour}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction={true}
      ready
    />,
  );
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  try {
    const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
    if (!next) throw new Error("fixture");
    fireEvent.pointerDown(next, { button: 0 });
    next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    password.dispatchEvent(new FocusEvent("blur"));
    for (const frame of frames) frame(0);
    expect(nextStep).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(username);
  } finally {
    unmount();
    vi.unstubAllGlobals();
    release();
    detachPassword();
    detachUsername();
    password.remove();
    username.remove();
  }
});

it("still advances a prefilled text step when blur publishes guide text-ready", async () => {
  const program = {
    version: GUIDE_LANG_VERSION,
    goal: "vault.item.first",
    instructions: [
      {
        kind: "focus",
        target: "item.editor.name",
        message: "Type a name for this account.",
        side: "bottom",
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
        target: "item.editor.username",
        message: "Username.",
        side: "bottom",
      },
      { kind: "success", message: "Saved." },
    ],
  } as GuideProgram;
  const present = planGuideSteps(program).beats[0]?.present;
  if (present === undefined) throw new Error("fixture");
  const held = holdTour(program, present, "item.editor.name");
  const name = document.createElement("input");
  const username = document.createElement("input");
  name.value = "Ada";
  document.body.append(name, username);
  const release = attachGuideTextReady("item.editor.name", name);
  const detachName = targets.mountGuideTarget("item.editor.name", name);
  const detachUsername = targets.mountGuideTarget(
    "item.editor.username",
    username,
  );
  name.focus();
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 1,
    count: 2,
    message: "Type a name for this account.",
    side: null,
    action: true,
    degraded: false,
    canBack: true,
  };
  try {
    const { unmount } = render(
      <Foot
        tour={tour}
        missing={false}
        support={support}
        primary={{ current: null }}
        firstVault={false}
        canBack
        requiredAction={true}
        ready
      />,
    );
    const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
    if (!next) throw new Error("fixture");
    fireEvent.pointerDown(next, { button: 0 });
    name.dispatchEvent(new FocusEvent("blur"));
    next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(nextStep).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(username);
    unmount();
  } finally {
    release();
    detachName();
    detachUsername();
    name.remove();
    username.remove();
    held.finish();
  }
  await held.pending;
  await Promise.resolve();
});

it("does not advance an action whose text field was already ready", () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const field = document.createElement("input");
  field.value = "Ada";
  document.body.append(field);
  const release = attachGuideTextReady("item.editor.password", field);
  const detach = targets.mountGuideTarget("item.editor.password", field);
  field.dispatchEvent(new FocusEvent("blur"));
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.password",
    step: 4,
    count: 6,
    message: "Type a password, or tap generate to make one.",
    side: null,
    action: true,
    degraded: false,
    canBack: true,
  };
  const { unmount } = render(
    <Foot
      tour={tour}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction={true}
      ready
    />,
  );
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  fireEvent.pointerDown(next, { button: 0 });
  next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  expect(nextStep).not.toHaveBeenCalled();
  unmount();
  release();
  detach();
  field.remove();
});

it("keeps Next blocked when blur leaves an empty field unready", async () => {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const field = document.createElement("input");
  document.body.append(field);
  const release = attachGuideTextReady("item.editor.name", field);
  const detach = targets.mountGuideTarget("item.editor.name", field);
  field.focus();
  const tour: GuideTourView = {
    kind: "point",
    target: "item.editor.name",
    step: 2,
    count: 4,
    message: "Type a name for this account.",
    side: null,
    action: false,
    degraded: false,
    canBack: true,
  };
  function Harness(): ReactElement {
    const guided = useGuideTextReadyStep(tour);
    return (
      <Foot
        tour={guided}
        missing={false}
        support={support}
        primary={{ current: null }}
        firstVault={false}
        canBack
        requiredAction={true}
        ready
      />
    );
  }
  const { unmount } = render(<Harness />);
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  fireEvent.pointerDown(next, { button: 0 });
  field.dispatchEvent(new FocusEvent("blur"));
  next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(next.getAttribute("aria-disabled")).toBe("true");
  expect(nextStep).not.toHaveBeenCalled();
  unmount();
  release();
  detach();
  field.remove();
});

it("focuses the current text target from the coach effect", () => {
  const input = document.createElement("input");
  input.value = "Account";
  document.body.append(input);
  const detach = targets.mountGuideTarget("item.editor.name", input);
  expect(focusGuideTextTarget("item.editor.name")).toBe(true);
  expect(document.activeElement).toBe(input);
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe("Account".length);
  detach();
  input.remove();
});

it.each(["touch", "wheel", "drag"])(
  "distinguishes %s scrolling inside the coach from scrolling the page",
  (kind) => {
    const coach = document.createElement("div");
    coach.className = "coach";
    const text = document.createElement("p");
    coach.append(text);
    document.body.append(coach);
    const stop = vi.fn();
    const detach = observeScrollIntent(stop, () => null);
    const move = (node: Element) => {
      if (kind === "wheel") {
        node.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      } else {
        const event = new Event(
          kind === "touch" ? "touchmove" : "pointermove",
          {
            bubbles: true,
          },
        );
        Object.defineProperties(event, {
          touches: { value: [{}] },
          pointerType: { value: "mouse" },
          buttons: { value: 1 },
        });
        node.dispatchEvent(event);
      }
    };
    move(text);
    expect(stop).not.toHaveBeenCalled();
    move(document.body);
    expect(stop).toHaveBeenCalledOnce();
    detach();
    coach.remove();
  },
);

function Card({
  actionOnly = false,
  target = null,
}: {
  actionOnly?: boolean;
  target?: string | null;
}): ReactElement {
  const card = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useCoachFocus(true, "1:step:1", card, primary, actionOnly, target);
  return (
    <section ref={card}>
      {/* The exit key is found by its data attribute, as the real Head's
          key renders it — copy never decides where focus lands. */}
      <button type="button" aria-label="Exit tutorial" data-coach-exit="" />
      <button type="button" ref={primary}>
        Next
      </button>
    </section>
  );
}

function outside<K extends "input" | "button">(
  tag: K,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  document.body.appendChild(element);
  element.focus();
  return element;
}

describe("the card's first move of focus", () => {
  it("focuses Exit when a compact action step hides Next", () => {
    const { getByRole } = render(<Card actionOnly />);
    expect(document.activeElement).toBe(
      getByRole("button", { name: "Exit tutorial" }),
    );
  });

  it("focuses the required button instead of a disabled Next", () => {
    const launcher = outside("button");
    const target = document.createElement("button");
    document.body.append(target);
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(target);
    render(<Card target="unlock.setup" />);
    expect(document.activeElement).toBe(target);
    target.remove();
    launcher.remove();
  });

  it("takes it from the page body", () => {
    const { getByRole } = render(<Card />);
    expect(document.activeElement).toBe(getByRole("button", { name: "Next" }));
  });

  it("takes it from the launcher that started the tour", () => {
    const launcher = outside("button");
    launcher.className = "support-launch";
    const { getByRole } = render(<Card />);
    expect(document.activeElement).toBe(getByRole("button", { name: "Next" }));
    launcher.remove();
  });

  it("takes it from a non-text control, as a person-started tour does", () => {
    const row = outside("button");
    const { getByRole } = render(<Card />);
    expect(document.activeElement).toBe(getByRole("button", { name: "Next" }));
    row.remove();
  });

  it("leaves it with someone typing in the page", () => {
    const field = outside("input");
    const { getByRole } = render(<Card />);
    expect(document.activeElement).toBe(field);
    expect(document.activeElement).not.toBe(
      getByRole("button", { name: "Next" }),
    );
    field.remove();
  });

  it("takes it from the Support panel's own field", () => {
    const panel = document.createElement("section");
    panel.setAttribute("aria-label", "Support");
    const field = document.createElement("input");
    panel.appendChild(field);
    document.body.appendChild(panel);
    field.focus();
    const { getByRole } = render(<Card />);
    expect(document.activeElement).toBe(getByRole("button", { name: "Next" }));
    panel.remove();
  });
});

describe("returning focus when the tutorial closes", () => {
  it("returns to Support when focus started on the body", () => {
    const launcher = outside("button");
    launcher.blur();
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(launcher);
    expect(document.activeElement).toBe(document.body);
    const { unmount } = render(<Card />);
    unmount();
    expect(document.activeElement).toBe(launcher);
    launcher.remove();
  });

  it("returns to Support when the original control is removed", () => {
    const launcher = outside("button");
    const trigger = outside("button");
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(launcher);
    const { unmount } = render(<Card />);
    trigger.remove();
    unmount();
    expect(document.activeElement).toBe(launcher);
    launcher.remove();
  });

  it("returns to Support when the original control can no longer be focused", () => {
    const launcher = outside("button");
    const trigger = outside("button");
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(launcher);
    const { unmount } = render(<Card />);
    trigger.disabled = true;
    unmount();
    expect(document.activeElement).toBe(launcher);
    trigger.remove();
    launcher.remove();
  });

  it("returns to Support when the original control is hidden", () => {
    const launcher = outside("button");
    const trigger = outside("button");
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(launcher);
    const { unmount } = render(<Card />);
    trigger.style.opacity = "0";
    unmount();
    expect(document.activeElement).toBe(launcher);
    trigger.remove();
    launcher.remove();
  });

  it("leaves the keyboard on what the person moved it to", () => {
    const trigger = outside("button");
    const { unmount } = render(<Card />);
    const chosen = outside("input");
    unmount();
    expect(document.activeElement).toBe(chosen);
    trigger.remove();
    chosen.remove();
  });

  it.each([
    ["in view", 40, true],
    ["above the screen", -40, false],
  ])("returns to a usable control %s", (_where, bottom, preventScroll) => {
    const launcher = outside("button");
    const trigger = outside("button");
    trigger.getBoundingClientRect = () => new DOMRect(0, bottom - 20, 20, 20);
    const focus = vi.spyOn(trigger, "focus");
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(launcher);
    const { unmount } = render(<Card />);
    unmount();
    expect(document.activeElement).toBe(trigger);
    // A control in view is focused where it is; the page does not jump to it.
    expect(focus).toHaveBeenCalledWith({ preventScroll });
    trigger.remove();
    launcher.remove();
  });
});

it("reveals newly opened password options once, without taking focus", () => {
  const tour = {
    kind: "point",
    target: "editor.password-options",
    side: "top",
    message: "Open Password options.",
    step: 4,
    count: 8,
    action: true,
    degraded: false,
    canBack: true,
  } satisfies GuideTourView;
  const trigger = document.createElement("button");
  const checkbox = document.createElement("label");
  const reveal = vi.fn();
  checkbox.scrollIntoView = reveal;
  checkbox.getBoundingClientRect = () => new DOMRect(10, 1200, 180, 48);
  document.body.append(trigger, checkbox);
  trigger.focus();
  const { unmount } = renderHook(() =>
    useCoachLayout(1, tour, { current: null }, true),
  );
  let unbind = () => {};
  try {
    act(() => {
      unbind = targets.mountGuideTarget("editor.pepper-options", checkbox);
      const detach = targets.mountGuideTarget(
        "editor.generate-password",
        trigger,
      );
      detach();
    });
    expect(reveal).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(trigger);
  } finally {
    unmount();
    unbind();
    trigger.remove();
    checkbox.remove();
  }
});
