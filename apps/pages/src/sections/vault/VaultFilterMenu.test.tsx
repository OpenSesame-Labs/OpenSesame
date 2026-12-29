/** @vitest-environment jsdom */
import {
  type Folder,
  type VaultItem,
  createItem,
  syncInstalledTypes,
} from "@opensesame/vault-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { VaultSection } from "../VaultSection.js";
import { BANK_LOCKER, makeBoxItem } from "./section-items.test-support.js";

const filterKey = () => screen.getByRole("button", { name: /^Filter — / });
const openFilters = () => fireEvent.click(filterKey());
const link = (name: RegExp) => screen.getByRole("link", { name });

function renderSection(
  filter = "",
  items: VaultItem[] = [],
  folders: Folder[] = [],
) {
  const initial = filter ? `/vault?f=${filter}` : "/vault";
  const state = { items, folders, header: null };
  Object.assign(vaultHooksSeams, {
    useVault: () => state,
    useVaultStore: () => ({ purgeItem: vi.fn(), trashItem: vi.fn() }),
    useCopySecret: () => vi.fn().mockResolvedValue("copied"),
  });
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/vault" element={<VaultSection />}>
          <Route index element={<div>welcome pane</div>} />
          <Route path=":itemId" element={<div>detail pane</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}
const original = { ...vaultHooksSeams };
afterEach(() => {
  cleanup();
  Object.assign(vaultHooksSeams, original);
});

function login(favorite = false) {
  return { ...createItem("account", "Webmail"), id: "itm_login", favorite };
}

describe("the vault filter key", () => {
  function show(filter = "") {
    renderSection(
      filter,
      [login(true)],
      [{ id: "fld_1", name: "Work", createdAt: "2026-08-01" }],
    );
    return filterKey();
  }
  it("names the filter in force and dots itself only when narrowed", () => {
    const all = show();
    expect(all.getAttribute("aria-label")).toBe("Filter — All items");
    expect(all.className).not.toContain("is-narrowed");
    cleanup();
    const favorites = show("favorites");
    expect(favorites.getAttribute("aria-label")).toBe("Filter — Favorites");
    expect(favorites.className).toContain("is-narrowed");
  });
  it("keeps every road the chip row carried, with its count", () => {
    fireEvent.click(show());
    const sheet = screen.getByRole("dialog", { name: "Filter items" });
    for (const road of ["All items", "Favorites", "Accounts", "Work", "Trash"])
      expect(sheet.textContent).toContain(road);
    expect(sheet.textContent).not.toContain("Passkeys");
    expect(sheet.querySelector('a[href="/vault/health"]')).toBeNull();
    expect(link(/Favorites/).getAttribute("href")).toBe("/vault?f=favorites");
  });
  it("names a filter in words when the vault holds none of its type", () => {
    expect(show("passkey").getAttribute("aria-label")).toBe(
      "Filter — Passkeys",
    );
  });
  it("closes the sheet when a road is taken", () => {
    fireEvent.click(show());
    fireEvent.click(link(/Trash/));
    expect(screen.queryByRole("dialog", { name: "Filter items" })).toBeNull();
  });
});

describe("the vault list for a type installed at runtime", () => {
  const name = "Box High Street";
  beforeEach(() => {
    syncInstalledTypes({ "safe-deposit": BANK_LOCKER });
  });
  afterEach(() => {
    syncInstalledTypes({});
  });
  function show(filter = "") {
    renderSection(filter, [login(), makeBoxItem(name)]);
  }
  it("gives the type its own filter road, under its own plural", () => {
    show();
    openFilters();
    expect(link(/Safe deposit boxes/)).toBeTruthy();
    expect(link(/Accounts/)).toBeTruthy();
  });
  it.each([
    [
      "filters on the type id, not on the storage discriminant",
      "safe-deposit",
      name,
      "Webmail",
    ],
    [
      "leaves a built-in filter selecting only its own items",
      "account",
      "Webmail",
      name,
    ],
  ])("%s", (_, filter, shown, hidden) => {
    show(filter);
    expect(screen.getByText(shown)).toBeTruthy();
    expect(screen.queryByText(hidden)).toBeNull();
  });
  it("offers no road for a type this vault holds no items of", () => {
    show();
    openFilters();
    expect(screen.queryByRole("link", { name: /Passkeys/ })).toBeNull();
  });
  it("still lists an item whose definition is not installed here", () => {
    const orphan = makeBoxItem(name);
    syncInstalledTypes({});
    renderSection("", [orphan]);
    expect(screen.getByText(name)).toBeTruthy();
    openFilters();
    expect(link(/safe-deposit/)).toBeTruthy();
  });
});
