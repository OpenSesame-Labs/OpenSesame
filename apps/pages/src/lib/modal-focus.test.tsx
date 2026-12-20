/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type RefObject, useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useModalFocus } from "./modal-focus.js";

afterEach(cleanup);

type Wanted = "field" | "absent";

function Modal({ wanted, fallback }: { wanted: Wanted; fallback: boolean }) {
  const sheet = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const absent = useRef<HTMLInputElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const initial: RefObject<HTMLElement | null> =
    wanted === "field" ? field : absent;
  useModalFocus(true, sheet, initial, () => {}, fallback ? close : undefined);
  return (
    <div ref={sheet}>
      <button ref={close} type="button">
        Close
      </button>
      <input ref={field} aria-label="Field" />
    </div>
  );
}

describe("useModalFocus arrival", () => {
  it("focuses the requested element", () => {
    render(<Modal wanted="field" fallback />);
    expect(document.activeElement).toBe(screen.getByLabelText("Field"));
  });

  it("falls back when the requested ref holds no element", () => {
    render(<Modal wanted="absent" fallback />);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Close" }),
    );
  });

  it("leaves focus alone when there is no element and no fallback", () => {
    render(<Modal wanted="absent" fallback={false} />);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("useModalFocus Tab cycle", () => {
  it("lets Tab reach an open tutorial coach and come back to the sheet", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Modal wanted="field" fallback />
        <div className="coach">
          <button type="button">Next</button>
        </div>
      </>,
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Next" }),
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Close" }),
    );
  });

  it("crosses both boundaries when the shell draws controls between them", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Modal wanted="field" fallback />
        <button type="button">Background command</button>
        <div className="coach">
          <button type="button">Next</button>
        </div>
      </>,
    );
    const field = screen.getByRole("textbox", { name: "Field" });
    const next = screen.getByRole("button", { name: "Next" });
    const close = screen.getByRole("button", { name: "Close" });
    expect(document.activeElement).toBe(field);
    await user.tab();
    expect(document.activeElement).toBe(next);
    await user.tab();
    expect(document.activeElement).toBe(close);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(next);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(field);
  });

  it("skips controls a closed details or hidden subtree holds", async () => {
    const user = userEvent.setup();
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
    render(
      <>
        <Sheet />
        <div className="coach">
          <button type="button">Next</button>
        </div>
      </>,
    );
    expect(document.activeElement?.textContent).toBe("Connection setup");
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Save" }),
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Next" }),
    );
  });
});
