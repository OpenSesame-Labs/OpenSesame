/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CeremonySheet } from "./CeremonySheet.js";
import { CeremonyShell } from "./CeremonyShell.js";

afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole("button", { name });

function alternative(id: string, label: string, body: string) {
  return { id, label, icon: null, render: () => <p>{body}</p> };
}

function renderShell(over: Partial<ComponentProps<typeof CeremonyShell>> = {}) {
  return render(
    <CeremonyShell
      ok
      top="Reachable"
      name="127.0.0.1:18787"
      facts={[
        { key: "Round trip", value: "12 ms" },
        { key: "Route", value: "direct" },
      ]}
      primary={{ label: "Re-probe", onClick: () => {} }}
      alts={[
        alternative("one", "First alternative", "first body"),
        alternative("two", "Second alternative", "second body"),
      ]}
      {...over}
    />,
  );
}

describe("CeremonyShell", () => {
  function openFirst() {
    const view = renderShell();
    const row = button(/First alternative/);
    fireEvent.click(row);
    return { row, container: view.container };
  }

  it("states what was found, with its facts", () => {
    renderShell();
    for (const text of ["Reachable", "127.0.0.1:18787", "Round trip", "12 ms"])
      expect(screen.getByText(text)).toBeTruthy();
  });

  it("renders facts as direct dt/dd children of the list", () => {
    // Wrapping a pair would break the two-column grid shared with the machine card.
    const { container } = renderShell();
    const list = container.querySelector("dl");
    const tags = [...(list?.children ?? [])].map((node) => node.tagName);
    expect(tags).toEqual(["DT", "DD", "DT", "DD"]);
  });

  it("keeps every alternative collapsed until asked", () => {
    renderShell();
    expect(screen.queryByText("first body")).toBeNull();
    expect(screen.queryByText("second body")).toBeNull();
  });

  it("expands an alternative in place", () => {
    openFirst();
    expect(screen.getByText("first body")).toBeTruthy();
    const row = button(/First alternative/);
    expect(row.getAttribute("aria-expanded")).toBe("true");
  });

  it("shows one alternative at a time", () => {
    openFirst();
    fireEvent.click(button(/Second alternative/));
    expect(screen.queryByText("first body")).toBeNull();
    expect(screen.getByText("second body")).toBeTruthy();
  });

  it("closes an open alternative when its row is clicked again", () => {
    const { row } = openFirst();
    fireEvent.click(row);
    expect(screen.queryByText("first body")).toBeNull();
  });

  it("never renders a link — a ceremony that navigates has given up", () => {
    const { container } = openFirst();
    expect(container.querySelector("a")).toBeNull();
  });

  it("turns the card amber when the news is bad", () => {
    const { container } = renderShell({ ok: false, top: "Not answering" });
    expect(container.querySelector(".found--attn")).toBeTruthy();
  });

  it("disables the primary while it is busy, and says so", () => {
    const onClick = vi.fn();
    renderShell({ primary: { label: "Probing…", onClick, busy: true } });
    const busy = button("Probing…");
    expect(busy.hasAttribute("disabled")).toBe(true);
    fireEvent.click(busy);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("offers a secondary beside the primary when there are two front doors", () => {
    const onSecond = vi.fn();
    renderShell({
      secondary: { label: "Continue as guest", onClick: onSecond },
    });
    fireEvent.click(button("Continue as guest"));
    expect(onSecond).toHaveBeenCalledTimes(1);
  });

  it("draws the primary as the .go square with its verb beside it, never a text slab", () => {
    const { container } = renderShell();
    const key = button("Re-probe");
    expect(key.className).toBe("go");
    expect(key.getAttribute("title")).toBe("Re-probe");
    // The reader already heard the verb as the key's name.
    expect(key.textContent).toBe("");
    const verb = container.querySelector(".go-verb");
    expect(verb?.textContent).toBe("Re-probe");
    expect(verb?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".btn")).toBeNull();
  });

  it("draws an ask plain: no wash, an ordinary square with the bin on it, never red", () => {
    const { container } = renderShell({
      ok: false,
      top: undefined,
      primary: { label: "Delete vault", tone: "danger", onClick: () => {} },
    });
    expect(container.querySelector(".found--ask")).toBeTruthy();
    expect(container.querySelector(".found--attn")).toBeNull();
    const key = button("Delete vault");
    expect(key.className).toBe("go");
    expect(key.querySelector("svg")).toBeTruthy();
    expect(container.querySelector("[class*='--danger']")).toBeNull();
  });

  it("draws a secondary as an icon key beside the primary", () => {
    const more = vi.fn();
    renderShell({
      primary: { label: "Download", onClick: () => {} },
      secondary: { label: "Copy link", onClick: more },
    });
    const key = button("Copy link");
    expect(key.className).toBe("icon-btn");
    expect(key.textContent).toBe("");
    fireEvent.click(key);
    expect(more).toHaveBeenCalledTimes(1);
  });

  it("keeps the words on a key whose words are the thing chosen", () => {
    const choice = { choice: true, onClick: () => {} };
    renderShell({
      primary: { ...choice, label: "Recovery key" },
      secondary: { ...choice, label: "Continue as guest" },
    });
    const road = button("Continue as guest");
    expect(road.className).toBe("btn choice");
    expect(road.textContent).toBe("Continue as guest");
    expect(button("Recovery key").className).toBe("btn btn--primary choice");
  });

  it("drops the or-rule when there are no alternatives", () => {
    const { container } = renderShell({ alts: [] });
    expect(container.querySelector(".or")).toBeNull();
  });
});

describe("CeremonySheet", () => {
  const defaults = { title: "Sheet", mark: null };
  const closeKeys = () => screen.getAllByRole("button", { name: "Close" });
  const iconKey = (keys = closeKeys()) =>
    keys.find((key) => key.classList.contains("icon-btn"));
  const fieldLabel = "Return code";

  type SheetProps = ComponentProps<typeof CeremonySheet>;
  function renderSheet(props: Partial<SheetProps> = {}) {
    const sheet = { ...defaults, children: <p>card</p>, ...props };
    const onClose = vi.fn();
    render(<CeremonySheet {...sheet} onClose={onClose} />);
    return onClose;
  }

  it("frames a ceremony as a named dialog", () => {
    renderSheet({
      title: "Turn on travel mode",
      mark: <span>mark</span>,
      children: <p>the card</p>,
    });
    const dialog = screen.getByRole("dialog", { name: "Turn on travel mode" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByText("the card")).toBeTruthy();
  });

  it("carries no caption: nothing under the title, no foot", () => {
    renderSheet();
    expect(document.querySelector(".sheet__head p")).toBeNull();
    expect(document.querySelector(".sheet__foot")).toBeNull();
  });

  it("closes from the close key, the scrim and Escape, and takes focus in", () => {
    const onClose = renderSheet();
    const close = closeKeys();
    expect(document.activeElement).toBe(iconKey(close));
    for (const key of close) fireEvent.click(key);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  function openWithFocus(attached: boolean) {
    const field = createRef<HTMLInputElement>();
    const ref = attached ? field : undefined;
    renderSheet({
      initialFocus: field,
      children: <input aria-label={fieldLabel} ref={ref} />,
    });
  }

  it("lands on the field it was asked to, when that field is drawn", () => {
    openWithFocus(true);
    expect(document.activeElement).toBe(screen.getByLabelText(fieldLabel));
  });

  it("falls back to the close key when the requested field is not drawn", () => {
    openWithFocus(false);
    const close = iconKey();
    expect(close).toBeTruthy();
    expect(document.activeElement).toBe(close);
  });

  it("keeps focus in the field being typed in when its parent re-renders", () => {
    // The parent hands a new onClose on every render, as a panel's does.
    function Harness() {
      const [text, setText] = useState("");
      return (
        <CeremonySheet {...defaults} onClose={() => setText("")}>
          <input
            aria-label={fieldLabel}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </CeremonySheet>
      );
    }
    render(<Harness />);
    const field = screen.getByLabelText(fieldLabel);
    field.focus();
    for (const value of ["A", "AB"])
      fireEvent.change(field, { target: { value } });
    expect(document.activeElement).toBe(field);
    if (!(field instanceof HTMLInputElement)) {
      throw new Error("Return code is not an input");
    }
    expect(field.value).toBe("AB");
  });
});
