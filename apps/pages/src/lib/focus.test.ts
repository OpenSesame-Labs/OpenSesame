/** @vitest-environment jsdom */
import { act, cleanup, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstControl, keyboardIsIdle, landFocus } from "./focus.js";
import { byId, useFocusAfter } from "./use-focus-after.js";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function controls() {
  document.body.innerHTML = `
    <button type="button" id="landing">Landing</button>
    <input aria-label="Elsewhere" />`;
  return {
    button: screen.getByRole("button", { name: "Landing" }),
    input: screen.getByLabelText("Elsewhere"),
  };
}

describe("keyboardIsIdle", () => {
  it("is idle on body and after the focused element leaves the document", () => {
    expect(keyboardIsIdle()).toBe(true);
    const { button } = controls();
    button.focus();
    expect(keyboardIsIdle()).toBe(false);
    button.remove();
    expect(keyboardIsIdle()).toBe(true);
  });
});

describe("landFocus", () => {
  it("lands on a live control and reports it", () => {
    const { input } = controls();
    expect(landFocus(input)).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it("refuses nothing, a detached node, and a disabled control", () => {
    expect(landFocus(null)).toBe(false);
    expect(landFocus(document.createElement("button"))).toBe(false);
    const { button } = controls();
    button.setAttribute("disabled", "");
    expect(landFocus(button)).toBe(false);
    expect(keyboardIsIdle()).toBe(true);
  });
});

describe("firstControl", () => {
  it("skips disabled controls and negative tab stops", () => {
    document.body.innerHTML = `
      <div id="root">
        <button disabled>no</button>
        <div tabindex="-1">no</div>
        <a>no href</a>
        <a href="#x" id="yes">yes</a>
        <button id="later">later</button>
      </div>`;
    expect(firstControl(document.getElementById("root"))?.id).toBe("yes");
    expect(firstControl(null)).toBeNull();
  });
});

function requestFocus(target = byId("landing")) {
  const { button, input } = controls();
  const hook = renderHook(useFocusAfter, { initialProps: true });
  act(() => hook.result.current(target));
  return { button, input, settle: () => hook.rerender(false) };
}

it("lands focus on the named control once the change settles, when focus was lost", () => {
  const { button, settle } = requestFocus();
  expect(document.activeElement).toBe(document.body);
  settle();
  expect(document.activeElement).toBe(button);
});

it("leaves focus where the person moved it while the change was in flight", () => {
  const { input, settle } = requestFocus();
  input.focus();
  settle();
  expect(document.activeElement).toBe(input);
});

it("asks a lookup for its target only once the change settles", () => {
  let landing: HTMLElement | null = null;
  const lookup = vi.fn(() => landing);
  const { button, settle } = requestFocus(lookup);
  expect(lookup).not.toHaveBeenCalled();
  landing = button;
  settle();
  expect(lookup).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(landing);
});
