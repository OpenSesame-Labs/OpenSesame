/** @vitest-environment jsdom */

import * as targets from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { type ReactElement, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoachFocus } from "./use-coach-behavior.js";
import { useCoachLayout } from "./use-coach-layout.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

  it("returns to the original control when it is still usable", () => {
    const launcher = outside("button");
    const trigger = outside("button");
    vi.spyOn(targets, "resolveGuideTargetElement").mockReturnValue(launcher);
    const { unmount } = render(<Card />);
    unmount();
    expect(document.activeElement).toBe(trigger);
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
      unbind = targets.mountGuideTarget("editor.pepper", checkbox);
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
