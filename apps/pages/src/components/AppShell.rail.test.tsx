/** @vitest-environment jsdom */
import {
  foldersForKind,
  uniqueFolderKind,
} from "@opensesame/app-core/components/vault-rail-model.js";
import { createItem } from "@opensesame/vault-core";
import { fireEvent, screen } from "@testing-library/react";
import { Link } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  filterLink,
  registerContributedShell,
  renderShell,
  resetShellRender,
  seedVault,
  selected,
  vault,
} from "./app-shell.test-harness.js";
import { nextSectionOpen, rowSelected } from "./PageTreeBranch.js";
import { selectedRailPath } from "./rail-path.js";
import { railMoveNavigates as navigates } from "./useRailKeyboard.js";

function press(target: HTMLElement, ...keys: string[]) {
  for (const key of keys) fireEvent.keyDown(target, { key });
}

const allFilter = (root: HTMLElement) => filterLink(root, "/vault", "all");
function expectActive(root: HTMLElement, filter: string, label: string) {
  const link = filterLink(root, `/vault?f=${filter}`, label);
  expect(link.className).toContain("is-active");
}

describe("AppShell rail navigation", () => {
  let revokeShell: readonly (() => void)[] = [];
  beforeEach(() => {
    revokeShell = registerContributedShell();
    seedVault();
  });
  afterEach(() => {
    resetShellRender();
    for (const revoke of revokeShell) revoke();
    revokeShell = [];
  });
  it("collapses and reopens a section with the arrow keys", () => {
    const { container } = renderShell("/vault?f=favorites");
    const tree = screen.getByRole("tree", { name: "Sections" });
    const row = screen.getByRole("treeitem", { name: "Vault" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(row.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    const first = allFilter(container);
    expect(tree.getAttribute("aria-activedescendant")).toBe(first.id);
    expect(first.getAttribute("aria-selected")).toBe("true");
  });
  it("collapses and reopens a page subtree with the arrow keys", () => {
    renderShell("/access?view=grants");
    const tree = screen.getByRole("tree", { name: "Sections" });
    const grants = screen.getByRole("treeitem", { name: "Grants" });
    const access = screen.getByRole("treeitem", { name: "Access" });
    tree.focus();
    expect(grants.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(tree, { key: "ArrowUp" });
    expect(access.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(grants.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(grants.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(grants.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("grants-tree")).toBeNull();
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(grants.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("grants-tree")).toBeTruthy();
  });
  it("counts live items, favourites, trash, and kinds in the vault filters", () => {
    const { container } = renderShell("/vault");
    const all = filterLink(container, "/vault", "all");
    expect(all.textContent).toContain("2");
    const favorites = filterLink(container, "/vault?f=favorites", "favorites");
    expect(favorites.textContent).toContain("1");
    const logins = filterLink(container, "/vault?f=account", "accounts");
    expect(logins.textContent).toContain("2");
    const cards = filterLink(container, "/vault?f=card", "cards");
    expect(cards.textContent).toContain("-");
    // `trash/` is a hidden entry: listed once the rail shows hidden items.
    expect(container.querySelector('a[href="/vault?f=trash"]')).toBeNull();
  });
  it("lists folders with their live item counts", () => {
    const { container } = renderShell("/vault");
    fireEvent.click(screen.getByRole("treeitem", { name: "accounts" }));
    const folder = filterLink(container, "/vault?f=account&folder=f1", "Work");
    // Only the live account counts; the deleted card does not.
    expect(folder.textContent).toContain("1");
    expect(folder.closest("#account-tree")).toBeTruthy();
  });
  it("marks the active filter from the query string", () => {
    const { container } = renderShell("/vault?f=favorites");
    expectActive(container, "favorites", "favorites");
    expect(allFilter(container).className).not.toContain("is-active");
  });
  it("marks the active folder and deactivates 'all'", () => {
    const { container } = renderShell("/vault?folder=f1");
    fireEvent.click(screen.getByRole("treeitem", { name: "accounts" }));
    expect(
      container.querySelector('a[href="/vault?f=account&folder=f1"]'),
    ).toBeTruthy();
    expect(allFilter(container).className).not.toContain("is-active");
  });
  it("marks 'all' active only with no filter at all", () => {
    const { container } = renderShell("/vault");
    expect(allFilter(container).className).toContain("is-active");
    expect(container.querySelector('a[href="/vault/health"]')).toBeNull();
  });
  it("keeps password health out of the tree; on its page the cursor stands on the vault row", () => {
    const onVault = renderShell("/vault");
    expect(
      onVault.container.querySelector('a[href="/vault/health"]'),
    ).toBeNull();
    onVault.unmount();

    const onHealth = renderShell("/vault/health");
    const tree = screen.getByRole("tree", { name: "Sections" });
    expect(allFilter(onHealth.container).className).not.toContain("is-active");
    const cursor = document.getElementById(
      tree.getAttribute("aria-activedescendant") ?? "",
    );
    expect(cursor?.getAttribute("aria-label")).toBe("Vault");
  });
  it("handles vaults with no folders and no items", () => {
    vault.items = [];
    vault.folders = [];
    const { container } = renderShell("/vault");
    expect(allFilter(container).textContent).toContain("-");
  });
  it("captures section shortcuts before the tree can stop propagation", () => {
    renderShell(
      "/vault",
      <button type="button" onKeyDown={(event) => event.stopPropagation()}>
        tree row
      </button>,
    );
    const row = screen.getByRole("button", { name: "tree row" });
    row.focus();
    press(row, "g", "s");
    expect(selected("Settings")).toBe("true");
    press(row, "g", "v");
    expect(selected("Vault")).toBe("true");
    fireEvent.keyDown(row, { key: "j" });
    expect(selected("Vault")).toBe("false");
  });
  it("keeps a pending g when the location moves before its second key", () => {
    // A plan change or a navigation hands the shell a new `navigate`; the
    // chord typed across it still lands.
    renderShell("/vault", <Link to="/settings">elsewhere</Link>);
    const body = document.body;
    fireEvent.keyDown(body, { key: "g" });
    fireEvent.click(screen.getByRole("link", { name: "elsewhere" }));
    expect(selected("Settings")).toBe("true");
    fireEvent.keyDown(body, { key: "v" });
    expect(selected("Vault")).toBe("true");
  });
  it("keeps a pending g across a remount of the shell", () => {
    // A capability's wrapper arriving above the shell remounts it.
    const first = renderShell("/settings");
    fireEvent.keyDown(document.body, { key: "g" });
    first.unmount();
    renderShell("/settings");
    fireEvent.keyDown(document.body, { key: "v" });
    expect(selected("Vault")).toBe("true");
  });
  it("moves the rail cursor with arrows and j/k", () => {
    const { container } = renderShell("/vault");
    const tree = screen.getByRole("tree", { name: "Sections" });
    tree.focus();
    for (const [key, filter, label] of [
      ["ArrowDown", "favorites", "favorites"],
      ["j", "account", "accounts"],
      ["ArrowUp", "favorites", "favorites"],
    ] as const) {
      press(tree, key);
      expectActive(container, filter, label);
    }
  });
  it("walks off the open vault directory onto the next section", () => {
    const { container } = renderShell("/vault?f=trash");
    const tree = screen.getByRole("tree", { name: "Sections" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(tree.querySelector('a[href="/connections"]')?.className).toContain(
      "is-active",
    );
    expect(allFilter(container).closest(".railtree__kids")).toBeTruthy();
    expect(document.getElementById("connections-tree")).toBeNull();
    press(tree, "5", "j");
    const wallet = screen.getByRole("treeitem", { name: "Wallet" });
    expect(wallet.getAttribute("aria-selected")).toBe("true");
    expect(wallet.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(wallet.getAttribute("aria-selected")).toBe("true");
  });
  it("arrows move the rail when the vault tree is not focused", () => {
    const { container } = renderShell("/vault");
    fireEvent.keyDown(window, { key: "ArrowDown", bubbles: true });
    expectActive(container, "favorites", "favorites");
  });
  it("repeats a rail motion by a vim count", () => {
    const { container } = renderShell("/vault");
    fireEvent.click(screen.getByRole("treeitem", { name: "accounts" }));
    const tree = screen.getByRole("tree", { name: "Sections" });
    tree.focus();
    press(tree, "1", "j");
    expectActive(container, "account&folder=f1", "Work");
    press(tree, "1", "j");
    expectActive(container, "passkey", "passkeys");
    fireEvent.keyDown(tree, { key: "0" });
    expect(screen.getByRole("treeitem", { name: "Vault" }).className).toContain(
      "is-active",
    );
  });
});

describe("vault rail folders", () => {
  const folders = [
    { id: "work", name: "Work", createdAt: "2026-01-01" },
    { id: "empty", name: "Empty", createdAt: "2026-01-01" },
  ];
  const work = { folderId: "work" };
  const deletedAt = "2026-01-02";
  const account = { ...createItem("account"), ...work };
  const items = [
    account,
    { ...createItem("note"), ...work },
    { ...createItem("account"), deletedAt, folderId: "empty" },
  ];

  it("places a folder under each kind that has a live item in it", () => {
    for (const kind of ["account", "note"]) {
      const matches = foldersForKind(kind, items, folders);
      expect(matches.map((folder) => folder.id)).toEqual(["work"]);
    }
    expect(foldersForKind("card", items, folders)).toEqual([]);
  });

  it("does not infer a kind when a folder holds more than one", () => {
    for (const { id } of folders)
      expect(uniqueFolderKind(items, id)).toBeNull();
  });

  it("infers account when that is the only live kind in the folder", () => {
    const onlyAccount = [
      account,
      { ...createItem("card"), ...work, deletedAt },
    ];
    // The rail names a kind only while that kind is installed.
    const installed = [
      { id: "account", segment: "accounts", label: "Account", order: 0 },
    ];
    expect(uniqueFolderKind(onlyAccount, "work", installed)).toBe("account");
    expect(uniqueFolderKind(onlyAccount, "work")).toBeNull();
  });
});

const catalog = "/connections#catalog";
const github = `${catalog}-github`;
const encryption = `${catalog}-encryption`;

describe("shared rail branch helpers", () => {
  it("seeds open only by flipping the current section", () => {
    for (const expanded of [true, false]) {
      expect(nextSectionOpen(true, expanded)).toBe(!expanded);
      expect(nextSectionOpen(false, expanded)).toBe(true);
    }
  });

  it("selects a row by href or preview path", () => {
    const href = "/vault?f=login";
    const connector = { href: "/connections/github", selectTo: github };
    expect(rowSelected(href, { href })).toBe(true);
    expect(rowSelected(github, connector)).toBe(true);
    expect(rowSelected("/vault", { href: "/settings" })).toBe(false);
  });
});

describe("the rail path for password health", () => {
  const pathFor = (path: string, filter = "all") =>
    selectedRailPath(path, "", null, filter, null, "general");

  it("stands on the health page while that report is open", () => {
    expect(pathFor("/vault/health")).toBe("/vault/health");
    expect(pathFor("/vault/health/", "favorites")).toBe("/vault/health");
  });

  it("keeps a vault filter on its own row", () => {
    expect(pathFor("/vault")).toBe("/vault");
    expect(pathFor("/vault", "favorites")).toBe("/vault?f=favorites");
  });
});

it("keeps canonical share URLs and legacy access routes on the actual rail entry", () => {
  const record = (path: string, hash: string, view: string | null = null) =>
    selectedRailPath(path, hash, view, "all", null, "general");
  expect(record("/access", "#identity-shares/share-1", "grants")).toBe(
    "/access?view=grants#share-share-1",
  );
  expect(record("/access/sessions", "#local-sessions/session-1")).toBe(
    "/access?view=sessions#local-sessions",
  );
  expect(record("/wallet/budgets", "#budget-1")).toBe(
    "/wallet/budgets#budget-1",
  );
});

function row(level: number, expanded?: boolean) {
  const node = document.createElement("a");
  node.setAttribute("aria-level", String(level));
  if (expanded !== undefined)
    node.setAttribute("aria-expanded", String(expanded));
  return node;
}

describe("railMoveNavigates", () => {
  function preview(section: string, phone?: boolean) {
    const root = `/${section}`;
    const sessions = `${root}?view=sessions`;
    return navigates(row(2, false), row(1), sessions, root, phone);
  }

  it("does not index the catalog while a group is collapsed", () => {
    expect(navigates(row(3, false), row(3), encryption, catalog)).toBe(false);
  });

  it.each(["access", "identity"])(
    "keeps a collapsed %s view in the phone tree until expansion",
    (section) => expect(preview(section, true)).toBe(false),
  );

  it.each(["access", "identity", "vault"])(
    "preserves ordinary %s query previews outside a phone record tree",
    (section) => expect(preview(section)).toBe(true),
  );

  it("previews an expanded view", () => {
    const sessions = "/access?view=sessions";
    const grants = "/access?view=grants";
    expect(navigates(row(2, true), row(2), sessions, grants)).toBe(true);
  });

  it("previews a leaf once its group is expanded", () => {
    expect(navigates(row(4), row(3, true), github, encryption)).toBe(true);
  });

  it("still opens a collapsed section that is a different page", () => {
    const dest = row(1, false);
    expect(navigates(dest, row(2), "/connections", "/vault?f=trash")).toBe(
      true,
    );
  });
});
