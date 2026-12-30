/** @vitest-environment jsdom */

import {
  discardPendingImport,
  holdPendingImport,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Route, Routes, useNavigationType } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerContributedShell,
  renderShell,
  resetShellRender,
  vault,
} from "../components/app-shell.test-harness.js";
import { ContextMenuLayer } from "../components/context-menu/ContextMenuLayer.js";
import { createKeymapHandler } from "../lib/keymap.js";
import { stubScreen } from "../lib/use-narrow.test-support.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { VaultSection } from "./VaultSection.js";
import { slideZones } from "./vault/add-slide.js";
import { ItemDetail } from "./vault/ItemDetail.js";
import { VaultTransferKeys } from "./vault/VaultActions.js";
import "./vault/commands.test-support.js";
import { makeAccount } from "./vault/section-items.test-support.js";
import { vaultTreeSeams } from "./vault/VaultTree.js";

Object.assign(vaultHooksSeams, { useCopySecret: () => vi.fn() });
Object.assign(vaultTreeSeams, {
  activeTomb: () => "personal",
  loadCollapsed: async (): Promise<string[]> => [],
  saveCollapsed: async () => undefined,
});

/** The vault section inside the real shell, so the rail and the pane are both drawn. */
function renderVault(path: string, detail = <ItemDetail />) {
  return renderShell(
    path,
    <>
      <ContextMenuLayer />
      <VaultTransferKeys />
      <Routes>
        <Route
          path="/vault"
          element={
            <>
              <VaultSection />
              <Arrival />
            </>
          }
        >
          <Route index element={<div>welcome pane</div>} />
          <Route path=":itemId" element={detail} />
        </Route>
      </Routes>
    </>,
  );
}

function drawn(selector: string): HTMLElement {
  const element = document.querySelector(selector);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`nothing drawn at ${selector}`);
  }
  return element;
}

function Arrival() {
  return <output data-testid="arrival">{useNavigationType()}</output>;
}

const pane = () => drawn(".vault").getAttribute("data-pane");
const link = (name: string) => screen.getByRole("link", { name });
const href = (name: string) => link(name).getAttribute("href");
const allItems = () => screen.getByRole("treeitem", { name: "all" });
const firstItem = () => drawn('.vault__list [role="treeitem"]');
const newPassword = { name: "Add your first password" };
const importPasswords = { name: "Import passwords instead" };
const importFile = () => new File(["API_KEY=sk-123\n"], "app.env");
const trees = () => screen.queryAllByRole("tree", { name: "Sections" });

const IMPORT = { name: "Import items" };

async function follow(
  target: HTMLElement,
  destination: string,
  arrival?: string,
) {
  fireEvent.click(target);
  await waitFor(() => expect(pane()).toBe(destination));
  if (arrival) expect(screen.getByTestId("arrival").textContent).toBe(arrival);
}

function setupVault(narrow: boolean) {
  let revoke: readonly (() => void)[] = [];
  beforeEach(() => {
    revoke = registerContributedShell();
    vault.items = [makeAccount({ id: "itm_1", name: "GitHub" })];
    vault.folders = [];
    stubScreen({ narrow, coarse: narrow });
  });
  afterEach(() => {
    resetShellRender();
    for (const undo of revoke) undo();
    vi.unstubAllGlobals();
  });
}

// Wait for the saved collapse state before using the list's keyboard shortcuts.
async function openList() {
  renderVault("/vault?f=all");
  await act(async () => undefined);
}

describe("the vault on a phone", () => {
  setupVault(true);
  it("keeps the section tree and list mounted while an item loads", () => {
    const pending = new Promise<void>(() => {});
    function Waiting(): never {
      throw pending;
    }
    renderVault("/vault/itm_1", <Waiting />);
    expect(trees()).toHaveLength(1);
    expect(drawn(".vault__list").textContent).toContain("GitHub");
    expect(drawn(".vault__detail .vault-skeleton__content")).toBeTruthy();
  });

  it("opens on the one section tree, and the keyboard is on it", async () => {
    renderVault("/vault");
    expect(pane()).toBe("tree");
    // The rail is not drawn below the breakpoint: the vault pane carries the
    // tree, so two trees never share the page.
    expect(trees()).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(trees()[0]));
  });

  it("a filter in the address is the list, with a key back to the tree", () => {
    renderVault("/vault?f=all");
    expect(pane()).toBe("list");
    expect(href("Back to sections")).toBe("/vault");
  });

  it("a trailing slash on the vault root still opens the section tree", () => {
    renderVault("/vault/");
    expect(pane()).toBe("tree");
    expect(trees()).toHaveLength(1);
  });

  it("an item is the buffer, and Back returns to the list it came from", () => {
    renderVault("/vault/itm_1?f=login");
    expect(pane()).toBe("detail");
    expect(href("Back to list")).toBe("/vault?f=login");
  });

  it("an item reached with no filter goes back to the list of everything", () => {
    renderVault("/vault/itm_1");
    expect(href("Back to all items")).toBe("/vault?f=all");
  });

  it("the tree is the sections and nothing else: no strip of keys, no tool rows", () => {
    renderVault("/vault");
    const tree = drawn(".vault__tree");
    expect(tree.querySelector(".vtree__pathbar")).toBeNull();
    expect(tree.querySelector(".vtools")).toBeNull();
    for (const name of ["Import into vault", "Export vault"]) {
      expect(tree.querySelector(`[aria-label="${name}"]`)).toBeNull();
    }
  });

  it("Add is one button: a sharp + with no ellipsis and no button beside it", () => {
    renderVault("/vault?f=all");
    const add = drawn(".vault > .fab");
    const plus = within(add).getByRole("link", { name: "New item" });
    expect(plus.getAttribute("href")).toMatch(/^\/vault\/new/);
    expect(within(add).queryAllByRole("button")).toEqual([]);
    expect(
      screen.queryByRole("button", { name: "More ways to add" }),
    ).toBeNull();
  });

  it("leaves the whole vault's import and export off the Add button", () => {
    renderVault("/vault?f=all");
    fireEvent.contextMenu(link("New item"));
    expect(screen.queryAllByRole("menuitem")).toEqual([]);
    expect(slideZones().up).toBeUndefined();
    expect(slideZones().down).toBeUndefined();
  });

  it("the list's header is back and the view it shows, named; nothing else is a key", () => {
    renderVault("/vault?f=all");
    const bar = drawn(".vault__list .vtree__pathbar");
    const { getByRole } = within(bar);
    const view = getByRole("button", { name: /^Filter — / });
    expect(view.textContent).toBe("All items");
    expect(getByRole("link", { name: "Back to sections" })).toBeTruthy();
    // New is the corner button; the vault's Import and Export are beside its
    // name in the app header; search is the prompt. None is repeated here.
    for (const name of ["New item", "Import into vault", "Export vault"]) {
      expect(bar.querySelector(`[aria-label="${name}"]`)).toBeNull();
    }
    expect(bar.querySelector('[title="Search (/)"]')).toBeNull();
  });

  it("the corner button is the list's alone: the tree's create road is New vault", () => {
    renderVault("/vault");
    expect(pane()).toBe("tree");
    // No + on the vault-selection level: there it read as "new vault" while
    // it made an item. The row that does make a vault says so.
    expect(document.querySelector(".fab")).toBeNull();
    expect(screen.queryByRole("link", { name: "New item" })).toBeNull();
    expect(href("New vault")).toBe("/settings/vaults");
    cleanup();
    renderVault("/vault?f=all");
    expect(document.querySelectorAll(".fab")).toHaveLength(1);
    for (const path of ["/vault?f=trash", "/vault/itm_1?f=all"]) {
      cleanup();
      renderVault(path);
      expect(document.querySelector(".fab")).toBeNull();
    }
  });

  it("a truly empty vault initializes the first-item walkthrough offer; an empty filter never does", async () => {
    vault.items = [];
    renderVault("/vault?f=all");
    expect(screen.getByRole("link", newPassword)).toBeTruthy();
    expect(await screen.findByRole("button", importPasswords)).toBeTruthy();
    cleanup();

    vault.items = [makeAccount({ id: "itm_1", name: "GitHub" })];
    renderVault("/vault?f=favorites");
    expect(screen.queryByRole("link", newPassword)).toBeNull();
    expect(screen.queryByRole("button", importPasswords)).toBeNull();
  });

  it("the empty vault's import offer hands its file to the Import key the phone mounts", async () => {
    vault.items = [];
    renderVault("/vault?f=all");
    fireEvent.click(await screen.findByRole("button", importPasswords));
    fireEvent.click(
      await screen.findByRole("button", { name: "Choose the exported file" }),
    );
    // The offer's own picker: the sheet that opens is the Import key's, so
    // it is not inside the empty state the import is about to end.
    const offer = drawn(".empty__first");
    fireEvent.change(within(offer).getByLabelText("Choose a file to import"), {
      target: { files: [importFile()] },
    });
    const sheet = await screen.findByRole("dialog", IMPORT);
    expect(offer.contains(sheet)).toBe(false);
  });

  it("a file chosen at the door opens its sheet on the tree a new vault lands on", async () => {
    vault.items = [];
    holdPendingImport(importFile());
    try {
      renderVault("/vault");
      // The tree draws no Add button; the header's Import key takes the file.
      expect(pane()).toBe("tree");
      expect(document.querySelector(".fab")).toBeNull();
      expect(await screen.findByRole("dialog", IMPORT)).toBeTruthy();
    } finally {
      discardPendingImport();
    }
  });

  it("a search left in the address narrows the list and rides back from an item", () => {
    renderVault("/vault?f=all&q=git");
    expect(pane()).toBe("list");
    expect(screen.queryByRole("textbox", { name: /search/i })).toBeNull();
    expect(
      document.querySelector(".vault__status-meta")?.textContent,
    ).toContain("/git");
    cleanup();
    renderVault("/vault/itm_1?q=git");
    // A narrowed list is not "all items", so the key says "list".
    expect(href("Back to list")).toBe("/vault?q=git&f=all");
  });

  it("the Back keys pop the history, so the system Back button is not sent back in", async () => {
    renderVault("/vault");
    await act(async () => undefined);
    await follow(allItems(), "list", "PUSH");
    await follow(link("Back to sections"), "tree", "POP");
    await follow(allItems(), "list");
    await follow(firstItem(), "detail");
    await follow(link("Back to all items"), "list", "POP");
  });

  it("a link into the middle replaces on the way up, since nothing is below it", async () => {
    await openList();
    await follow(link("Back to sections"), "tree", "REPLACE");
  });

  it("the / key writes the search verb into the real prompt rather than opening a box", async () => {
    await openList();
    const prompt = openSearch();
    await waitFor(() => expect(prompt).toHaveProperty("value", "/? "));
    expect(document.activeElement).toBe(prompt);
    expect(screen.queryByLabelText("Search items")).toBeNull();
  });

  function openSearch() {
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    act(() => handler(new KeyboardEvent("keydown", { key: "/" })));
    const prompt = screen.getByRole("combobox", { name: "Command" });
    if (!(prompt instanceof HTMLInputElement))
      throw new Error("the command prompt is not a text field");
    return prompt;
  }

  async function typeSearch(words: string) {
    const prompt = openSearch();
    await waitFor(() => expect(prompt.value).toBe("/? "));
    fireEvent.change(prompt, { target: { value: `/? ${words}` } });
    return prompt;
  }

  it("a search typed on the list ends when the tree comes back, so all shows every item", async () => {
    await openList();
    const prompt = await typeSearch("zzz");
    expect(screen.queryAllByText("GitHub")).toHaveLength(0);
    await follow(link("Back to sections"), "tree");
    await waitFor(() => expect(prompt.value).toBe(""));
    await follow(allItems(), "list");
    expect(screen.getAllByText("GitHub").length).toBeGreaterThan(0);
  });

  it("an item opened from a search comes back to that same search", async () => {
    await openList();
    const prompt = await typeSearch("git");
    await follow(firstItem(), "detail");
    await follow(link("Back to all items"), "list");
    expect(prompt.value).toBe("/? git");
  });

  it("the tree's all entry names the list, so tapping it leaves the tree", () => {
    renderVault("/vault");
    expect(allItems().getAttribute("href")).toBe("/vault?f=all");
  });
});

describe("the vault on a desktop", () => {
  setupVault(false);
  it("has one tree, the rail's, and none in the vault pane", () => {
    renderVault("/vault");
    expect(trees()).toHaveLength(1);
    expect(document.querySelector(".vault__tree [role='tree']")).toBeNull();
    expect(screen.getByText("welcome pane")).toBeTruthy();
  });

  it("an item goes back to the vault itself", () => {
    renderVault("/vault/itm_1");
    expect(href("Back to all items")).toBe("/vault");
  });
});

describe("an empty vault on a phone (ADR 0221)", () => {
  setupVault(true);

  function firstRoad(path: string, pane: string) {
    vault.items = [];
    renderShell(
      path,
      <Routes>
        <Route path="/vault" element={<VaultSection />}>
          <Route index element={<div>welcome pane</div>} />
        </Route>
      </Routes>,
    );
    expect(screen.queryByText("welcome pane")).toBeNull();
    expect(screen.getAllByRole("link", newPassword)).toHaveLength(1);
    const road = screen.getByRole("link", newPassword);
    const section = road.closest(".vault__tree, .vault__list");
    expect(section?.className).toContain(pane);
    return road;
  }

  it("draws the first-run roads on the section tree it lands on", () => {
    const road = firstRoad("/vault", "vault__tree");
    const tree = screen.getByRole("tree", { name: "Sections" });
    expect(document.activeElement).toBe(tree);
    expect(drawn(".vault__tree").firstElementChild).toBe(
      road.closest(".empty__first"),
    );
  });

  it("draws them once: both panes are mounted, one copy exists", () => {
    firstRoad("/vault?f=all", "vault__list");
  });
});
