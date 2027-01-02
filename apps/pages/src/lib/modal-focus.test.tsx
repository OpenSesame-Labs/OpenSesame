/** @vitest-environment jsdom */
import * as ui from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactElement, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstControl, keyboardIsIdle, landFocus } from "./focus.js";
import { useModalFocus } from "./modal-focus.js";
import { byId, useFocusAfter } from "./use-focus-after.js";

afterEach(() => {
  ui.cleanup();
  document.body.replaceChildren();
});

const namedButton = (name: string) => ui.screen.getByRole("button", { name });
const focused = (target: HTMLElement) =>
  expect(document.activeElement).toBe(target);

function Modal({ missing = false, fallback = true }) {
  const sheet = useRef<HTMLDivElement>(null);
  const initial = useRef<HTMLInputElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useModalFocus(true, sheet, initial, () => {}, fallback ? close : undefined);
  return (
    <div ref={sheet}>
      <button ref={close} type="button">
        Close
      </button>
      <input ref={missing ? null : initial} aria-label="Field" />
    </div>
  );
}

describe("useModalFocus arrival", () => {
  it("focuses the requested element", () => {
    ui.render(<Modal />);
    focused(ui.screen.getByLabelText("Field"));
  });

  it("falls back when the requested ref holds no element", () => {
    ui.render(<Modal missing />);
    focused(namedButton("Close"));
  });

  it("leaves focus alone when there is no element and no fallback", () => {
    ui.render(<Modal missing fallback={false} />);
    focused(document.body);
  });
});

function withCoach(sheet: ReactElement, background = false) {
  const user = userEvent.setup();
  ui.render(
    <>
      {sheet}
      {background && <button type="button">Background command</button>}
      <div className="coach">
        <button type="button">Next</button>
      </div>
    </>,
  );
  return async (target: HTMLElement, shift = false) => {
    await user.tab({ shift });
    focused(target);
  };
}

describe("useModalFocus Tab cycle", () => {
  it.each([
    ["lets Tab reach an open tutorial coach and come back to the sheet", false],
    [
      "crosses both boundaries when the shell draws controls between them",
      true,
    ],
  ] as const)("%s", async (_, background) => {
    const tab = withCoach(<Modal />, background);
    const field = ui.screen.getByRole("textbox", { name: "Field" });
    const next = namedButton("Next");
    focused(field);
    await tab(next);
    await tab(namedButton("Close"));
    await tab(next, true);
    await tab(field, true);
  });

  it("skips controls a closed details or hidden subtree holds", async () => {
    function Sheet() {
      const sheet = useRef<HTMLDivElement>(null);
      const first = useRef<HTMLElement>(null);
      useModalFocus(true, sheet, first, () => {});
      return (
        <div ref={sheet}>
          <details>
            <summary ref={first}>Connection setup</summary>
            <select aria-label="Output token parameter">
              <option>max_tokens</option>
            </select>
          </details>
          <div hidden>
            <button type="button">Hidden</button>
          </div>
          <button type="button">Save</button>
        </div>
      );
    }
    const tab = withCoach(<Sheet />);
    expect(document.activeElement?.textContent).toBe("Connection setup");
    await tab(namedButton("Save"));
    await tab(namedButton("Next"));
  });
});

function controls() {
  document.body.innerHTML = `
    <button type="button" id="landing">Landing</button>
    <input aria-label="Elsewhere" />`;
  const input = ui.screen.getByLabelText("Elsewhere");
  return { button: namedButton("Landing"), input };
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
    focused(input);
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
  const fields = controls();
  const hook = ui.renderHook(useFocusAfter, { initialProps: true });
  ui.act(() => hook.result.current(target));
  return { ...fields, settle: () => hook.rerender(false) };
}

it("lands focus on the named control once the change settles, when focus was lost", () => {
  const { button, settle } = requestFocus();
  focused(document.body);
  settle();
  focused(button);
});

it("leaves focus where the person moved it while the change was in flight", () => {
  const { input, settle } = requestFocus();
  input.focus();
  settle();
  focused(input);
});

it("asks a lookup for its target only once the change settles", () => {
  let landing: HTMLElement | null = null;
  const lookup = vi.fn(() => landing);
  const { button, settle } = requestFocus(lookup);
  expect(lookup).not.toHaveBeenCalled();
  landing = button;
  settle();
  expect(lookup).toHaveBeenCalledOnce();
  focused(landing);
});
