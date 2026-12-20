/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import {
  closeExplanation,
  explainFocused,
} from "../../lib/explain/explain-store.js";
import { ContextMenuLayer } from "../context-menu/ContextMenuLayer.js";
import { withExplain } from "../context-menu/menu-model.js";
import { ExplainCard } from "./ExplainCard.js";

afterEach(() => {
  act(() => closeExplanation());
  cleanup();
});

function page() {
  return render(
    <MemoryRouter>
      <a
        href="/vault"
        role="treeitem"
        aria-label="Vault"
        data-explain="Your encrypted items."
      >
        vault/
      </a>
      <button type="button">Other</button>
      <ContextMenuLayer />
      <ExplainCard />
    </MemoryRouter>,
  );
}

describe("Explain: one way to ask any control what it is", () => {
  it("is the last entry of a control's context menu, and shows the sentence", () => {
    page();
    fireEvent.contextMenu(screen.getByText("vault/"));
    const menu = screen.getByRole("menu");
    const entries = within(menu).getAllByRole("menuitem");
    expect(entries.at(-1)?.getAttribute("aria-label")).toBe("Explain");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Explain" }));
    const card = screen.getByRole("note", { name: "About Vault" });
    expect(card.textContent).toContain("Your encrypted items.");
  });

  it("explains what holds the cursor, and Escape puts it away", () => {
    page();
    screen.getByRole("treeitem").focus();
    act(() => {
      explainFocused();
    });
    expect(screen.getByRole("note", { name: "About Vault" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("closes when the cursor moves to something else", () => {
    page();
    screen.getByRole("treeitem").focus();
    act(() => {
      explainFocused();
    });
    act(() => screen.getByRole("button", { name: "Other" }).focus());
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("leaves a key's own menu of choices alone", () => {
    page();
    const row = screen.getByRole("treeitem");
    const groups = [[{ id: "add", label: "Add", run: () => undefined }]];
    const opening = { clientX: 0, clientY: 0, preventDefault: () => {} };
    expect(withExplain({ ...opening, type: "click" }, row, groups)).toBe(
      groups,
    );
    expect(
      withExplain({ ...opening, type: "contextmenu" }, row, groups),
    ).toHaveLength(2);
  });
  it("a checkbox or a select gets the page's menu with Explain; a text field keeps the browser's", () => {
    render(
      <MemoryRouter>
        <input type="checkbox" aria-label="Sync" />
        <select aria-label="Lock after">
          <option>1 minute</option>
        </select>
        <input type="text" aria-label="Name" />
        <ContextMenuLayer />
        <ExplainCard />
      </MemoryRouter>,
    );
    for (const name of ["Sync", "Lock after"]) {
      fireEvent.contextMenu(screen.getByLabelText(name));
      const menu = screen.getByRole("menu");
      expect(
        within(menu).getByRole("menuitem", { name: "Explain" }),
      ).toBeTruthy();
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
    }
    fireEvent.contextMenu(screen.getByLabelText("Name"));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
