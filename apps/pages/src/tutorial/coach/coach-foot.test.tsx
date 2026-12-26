/** @vitest-environment jsdom */
/**
 * Next, pressed: one activation moves one step. A press is one activation
 * however many click events follow it, a press made before its step was
 * ready moves only that step, and a press released elsewhere is over.
 */

import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stubSupportController } from "../support-controller.test-support.js";
import { Foot } from "./CoachFoot.js";

const READY: GuideTourView = {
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
/** The same beat, still waiting for what it points at. */
const WAITING: GuideTourView = { ...READY, action: true };

/** Mount the foot with a controller whose Next is a spy. */
type Mounted = {
  readonly nextStep: ReturnType<typeof vi.fn>;
  readonly rerender: (tour: GuideTourView) => void;
  readonly unmount: () => void;
};

function mount(tour: GuideTourView): Mounted {
  const { support } = stubSupportController("/vault");
  const nextStep = vi.fn();
  support.nextStep = nextStep;
  const view = render(
    <Foot
      tour={tour}
      missing={false}
      support={support}
      primary={{ current: null }}
      firstVault={false}
      canBack
      requiredAction
      ready
    />,
  );
  return {
    nextStep,
    rerender: (next: GuideTourView) =>
      view.rerender(
        <Foot
          tour={next}
          missing={false}
          support={support}
          primary={{ current: null }}
          firstVault={false}
          canBack
          requiredAction
          ready
        />,
      ),
    unmount: view.unmount,
  };
}

const nextButton = (): HTMLButtonElement => {
  const next = document.querySelector<HTMLButtonElement>(".coach__btn--go");
  if (!next) throw new Error("fixture");
  return next;
};

/** The press-end notice is a task behind pointerup. */
async function released(): Promise<void> {
  await act(async () => {
    await new Promise<void>((done) => {
      setTimeout(done, 5);
    });
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(cleanup);

describe("the Next key, pressed", () => {
  it("moves a ready step once, however its click is detailed", () => {
    const { nextStep } = mount(READY);
    fireEvent.pointerDown(nextButton(), { button: 0 });
    expect(nextStep).toHaveBeenCalledOnce();
    // A click with no detail count still belongs to the press that made it.
    fireEvent.click(nextButton(), { detail: 0 });
    fireEvent.click(nextButton(), { detail: 1 });
    expect(nextStep).toHaveBeenCalledOnce();
  });

  it("is an activation of its own from the keyboard", () => {
    const { nextStep } = mount(READY);
    fireEvent.click(nextButton(), { detail: 0 });
    expect(nextStep).toHaveBeenCalledOnce();
  });

  it("moves only the step a waiting press was made on", async () => {
    const { nextStep, rerender } = mount(WAITING);
    fireEvent.pointerDown(nextButton(), { button: 0 });
    fireEvent.click(nextButton(), { detail: 1 });
    // The tour left that step by another road before the press settled.
    rerender({ ...READY, step: 3 });
    await flush();
    expect(nextStep).not.toHaveBeenCalled();
  });

  it("never finishes the walk from a waiting press", async () => {
    const { nextStep, rerender } = mount(WAITING);
    fireEvent.pointerDown(nextButton(), { button: 0 });
    fireEvent.click(nextButton(), { detail: 1 });
    // The closing card repeats the last step number.
    rerender({ ...READY, kind: "close" });
    await flush();
    expect(nextStep).not.toHaveBeenCalled();
  });

  it("lets a later activation take over from a waiting press", async () => {
    const { nextStep, rerender } = mount(WAITING);
    fireEvent.pointerDown(nextButton(), { button: 0 });
    fireEvent.click(nextButton(), { detail: 1 });
    rerender(READY);
    fireEvent.click(nextButton(), { detail: 0 });
    await flush();
    expect(nextStep).toHaveBeenCalledOnce();
  });

  it("still moves the same press when its step readies on blur", async () => {
    const { nextStep, rerender } = mount(WAITING);
    fireEvent.pointerDown(nextButton(), { button: 0 });
    rerender(READY);
    fireEvent.click(nextButton(), { detail: 1 });
    await flush();
    expect(nextStep).toHaveBeenCalledOnce();
  });

  it("ends a press released elsewhere, so the keyboard is not swallowed", async () => {
    const { nextStep, rerender } = mount(READY);
    fireEvent.pointerDown(nextButton(), { button: 0 });
    fireEvent.pointerUp(nextButton(), { button: 0 });
    // The step moved on that press; the person now presses Enter on Next.
    rerender({ ...READY, step: 3 });
    expect(nextStep).toHaveBeenCalledOnce();
    await released();
    fireEvent.click(nextButton(), { detail: 0 });
    expect(nextStep).toHaveBeenCalledTimes(2);
  });
});
