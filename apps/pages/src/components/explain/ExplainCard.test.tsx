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
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeExplanation,
  explainFocused,
  explainTarget,
  explanationFor,
} from "../../lib/explain/explanation.js";
import { ContextMenuLayer } from "../context-menu/ContextMenuLayer.js";
import { ContextMenuList } from "../context-menu/ContextMenuList.js";
import { type MenuGroup, withExplain } from "../context-menu/menu-model.js";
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

// Reading a control's explanation from the markup alone.
describe("the explanation of a control", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function mount(html: string): HTMLElement {
    document.body.innerHTML = html;
    return document.body;
  }

  function byId(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!(element instanceof HTMLElement)) throw new Error(`no #${id}`);
    return element;
  }

  describe("explainTarget", () => {
    it("lands on the control around what was pointed at", () => {
      mount(
        '<a href="/vault" id="row" role="treeitem"><span id="in">vault/</span></a>',
      );
      expect(explainTarget(document.getElementById("in"))?.id).toBe("row");
    });

    it("is nothing for plain text, a menu or the explanation itself", () => {
      mount(
        '<p id="p">text</p><div class="ctxmenu"><button id="m">Open</button></div><div class="explain-card"><button id="c">x</button></div>',
      );
      expect(explainTarget(document.getElementById("p"))).toBeNull();
      expect(explainTarget(document.getElementById("m"))).toBeNull();
      expect(explainTarget(document.getElementById("c"))).toBeNull();
    });
  });

  describe("explanationFor", () => {
    it("reads the authored sentence first, keeping the row's key", () => {
      mount(
        '<a href="/vault" id="r" role="treeitem" aria-label="Vault" aria-description="Press g then v" data-explain="Your encrypted items.">vault/</a>',
      );
      const row = byId("r");
      expect(explanationFor(row)).toEqual({
        subject: "Vault",
        text: "Your encrypted items. Press g then v.",
        keys: undefined,
      });
    });

    it("explains a directory row by its role when nothing is authored", () => {
      mount(
        '<a href="/x" id="r" role="treeitem" aria-expanded="false" aria-label="Grants">grants</a>',
      );
      const row = byId("r");
      expect(explanationFor(row).text).toBe(
        "Grants is a directory. Right arrow opens it; Enter goes there.",
      );
    });

    it("adds a tooltip that says more than the name", () => {
      mount(
        '<button id="b" aria-label="Revoke" title="Revoke every session">x</button>',
      );
      const button = byId("b");
      expect(explanationFor(button)).toMatchObject({
        subject: "Revoke",
        text: "Revoke. Revoke every session.",
      });
    });

    it("says a switch's state and how to change it", () => {
      mount(
        '<button id="s" role="switch" aria-checked="true" aria-label="Sync">s</button>',
      );
      expect(explanationFor(byId("s")).text).toBe(
        "Sync is on. Space changes it.",
      );
    });
  });
});

const shared = vi.fn();
const groups: MenuGroup[] = [
  [
    { id: "open", label: "Open", run: vi.fn() },
    {
      id: "share",
      label: "Share",
      run: vi.fn(),
      submenu: [[{ id: "drop", label: "Temporary drop", run: shared }]],
    },
  ],
];

describe("a phone's action sheet", () => {
  it("drills into a submenu: the parent's rows stand down and a back row names it", () => {
    render(
      <ContextMenuList
        groups={groups}
        label="Actions"
        className="ctxmenu ctxmenu--sheet"
        sheet
        onClose={vi.fn()}
      />,
    );
    const list = screen.getByRole("menu", { name: "Actions" });
    expect(list.classList.contains("is-drilled")).toBe(false);
    expect(screen.queryByRole("button", { name: /^Back from/ })).toBeNull();

    fireEvent.click(screen.getByRole("menuitem", { name: /Share/ }));
    expect(list.classList.contains("is-drilled")).toBe(true);
    expect(
      screen.getByRole("menuitem", { name: "Temporary drop" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back from Share" }));
    expect(list.classList.contains("is-drilled")).toBe(false);
    expect(
      screen.queryByRole("menuitem", { name: "Temporary drop" }),
    ).toBeNull();
  });

  it("a floating menu keeps its submenu beside the row, with no back row", () => {
    render(
      <ContextMenuList groups={groups} label="Actions" onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /Share/ }));
    expect(screen.queryByRole("button", { name: /^Back from/ })).toBeNull();
    expect(
      screen
        .getByRole("menu", { name: "Actions" })
        .classList.contains("is-drilled"),
    ).toBe(false);
  });
});
