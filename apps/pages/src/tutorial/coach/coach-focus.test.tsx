/** @vitest-environment jsdom */

import * as targets from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { type ReactElement, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { observeScrollIntent, useCoachFocus } from "./use-coach-behavior.js";
import { useCoachLayout } from "./use-coach-layout.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
  stepKey = "1:step:1",
  actionOnly = false,
  target = null,
  required,
}: {
  stepKey?: string;
  actionOnly?: boolean;
  target?: string | null;
  required?: boolean;
}): ReactElement {
  const card = useRef<HTMLElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useCoachFocus(true, stepKey, card, primary, { actionOnly, target, required });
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

  it("puts the caret in the optional name after the toolbar opens the editor", () => {
    const toolbar = outside("button");
    const field = document.createElement("input");
    document.body.append(field);
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(field);
    const { rerender } = render(<Card />);
    toolbar.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );
    toolbar.focus();
    rerender(
      <Card stepKey="name" target="item.editor.name" required={false} />,
    );
    expect(document.activeElement).toBe(field);
    field.remove();
    toolbar.remove();
  });

  it("selects the password suggestion once for replacement", () => {
    const field = document.createElement("input");
    field.type = "password";
    field.value = "suggestion";
    document.body.append(field);
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(field);
    const { rerender } = render(<Card target="item.editor.password" />);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([
      0,
      field.value.length,
    ]);
    field.setSelectionRange(1, 1);
    rerender(<Card target="item.editor.password" required={false} />);
    expect(field.selectionEnd).toBe(1);
    field.remove();
  });

  it("moves from Next to the username and keeps the caret as it becomes ready", () => {
    const field = document.createElement("input");
    document.body.append(field);
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(field);
    const { rerender } = render(<Card />);
    rerender(<Card stepKey="username" target="item.editor.username" />);
    expect(document.activeElement).toBe(field);
    field.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "x" }),
    );
    rerender(<Card stepKey="username" />);
    expect(document.activeElement).toBe(field);
    field.remove();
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

  it("returns to what the next screen had focused when the start is gone", () => {
    const trigger = outside("button");
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(null);
    const { rerender, unmount } = render(<Card stepKey="1" />);
    trigger.remove();
    const arrived = outside("button");
    rerender(<Card stepKey="2" />);
    expect(document.activeElement).not.toBe(arrived);
    unmount();
    expect(document.activeElement).toBe(arrived);
    arrived.remove();
  });

  it.each([
    [
      "sheet",
      '<div role="dialog" aria-modal="true"><button>Inside</button></div>',
    ],
    [
      "list",
      '<button aria-haspopup="listbox" aria-expanded="true" aria-controls="open-list"></button><section id="open-list"><input><button>Inside</button></section>',
    ],
  ])("goes into a %s the last step left open", (_what, markup) => {
    const trigger = outside("button");
    const open = document.createElement("div");
    open.innerHTML = markup;
    document.body.append(open);
    const { unmount } = render(<Card />);
    unmount();
    expect(document.activeElement?.textContent).toBe("Inside");
    open.remove();
    trigger.remove();
  });

  it("returns to the control inside the sheet the tour started from", () => {
    const sheet = document.createElement("div");
    sheet.setAttribute("aria-modal", "true");
    const trigger = outside("button");
    sheet.append(document.createElement("button"), trigger);
    document.body.append(sheet);
    trigger.focus();
    const { unmount } = render(<Card />);
    unmount();
    expect(document.activeElement).toBe(trigger);
    sheet.remove();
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
