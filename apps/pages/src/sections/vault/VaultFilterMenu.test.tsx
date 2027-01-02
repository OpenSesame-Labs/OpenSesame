/** @vitest-environment jsdom */
import { registerLegacyItemKinds } from "@opensesame/app-core/lib/contributions.test-support.js";
import {
  type Folder,
  type VaultItem,
  createItem,
  syncInstalledTypes,
} from "@opensesame/vault-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { VaultSection, VaultWelcome } from "../VaultSection.js";
import {
  BANK_LOCKER,
  makeAccount,
  makeBoxItem,
} from "./section-items.test-support.js";
import { WelcomeKeys, welcomeKeys, welcomeTouch } from "./WelcomeKeys.js";

const filterKey = () => screen.getByRole("button", { name: /^Filter — / });
const openFilters = () => fireEvent.click(filterKey());
const link = (name: RegExp) => screen.getByRole("link", { name });

function renderAt(filter: string, children: ReactNode) {
  const initial = filter ? `/vault?f=${filter}` : "/vault";
  render(<MemoryRouter initialEntries={[initial]}>{children}</MemoryRouter>);
}

function renderSection(
  filter = "",
  items: VaultItem[] = [],
  folders: Folder[] = [],
) {
  const state = { items, folders, header: null };
  Object.assign(vaultHooksSeams, {
    useVault: () => state,
    useVaultStore: () => ({ purgeItem: vi.fn(), trashItem: vi.fn() }),
    useCopySecret: () => vi.fn().mockResolvedValue("copied"),
  });
  renderAt(
    filter,
    <Routes>
      <Route path="/vault" element={<VaultSection />}>
        <Route index element={<div>welcome pane</div>} />
        <Route path=":itemId" element={<div>detail pane</div>} />
      </Route>
    </Routes>,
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
    const passkey = show("passkey");
    expect(passkey.getAttribute("aria-label")).toBe("Filter — Passkeys");
  });
  it("closes the sheet when a road is taken", () => {
    fireEvent.click(show());
    fireEvent.click(link(/Trash/));
    expect(screen.queryByRole("dialog", { name: "Filter items" })).toBeNull();
  });
});

describe("the vault list for a type installed at runtime", () => {
  const name = "Box High Street";
  function installedBox() {
    syncInstalledTypes({ "safe-deposit": BANK_LOCKER });
    onTestFinished(() => syncInstalledTypes({}));
    return makeBoxItem(name);
  }
  function show(filter = "") {
    renderSection(filter, [login(), installedBox()]);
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
    const orphan = installedBox();
    syncInstalledTypes({});
    renderSection("", [orphan]);
    expect(screen.getByText(name)).toBeTruthy();
    openFilters();
    expect(link(/safe-deposit/)).toBeTruthy();
  });
});

const emptyTrashKeys = "r restore · X delete · ? keys";
const trashKeys = "enter open · r restore · X delete · / search · ? keys";
const trashTouch = "hold or swipe a row to restore or delete";
function welcomePage(items: VaultItem[] = [makeAccount()]) {
  onTestFinished(registerLegacyItemKinds());
  const state = { items };
  Object.assign(vaultHooksSeams, { useVault: () => state });
  return (filter = "") => {
    renderAt(filter, <VaultWelcome />);
    return document.querySelector(".buffer__line")?.textContent;
  };
}
const keyLine = () => document.querySelector(".buffer__keys");
const keys = () => keyLine()?.querySelector(".buffer__keys-keys")?.textContent;
const touch = () =>
  keyLine()?.querySelector(".buffer__keys-touch")?.textContent;

describe("the buffer states what the list beside it holds", () => {
  it("names the filter the list is showing", () => {
    const welcome = welcomePage();
    expect(welcome("certificate")).toBe("no certificates yet");
    cleanup();
    expect(welcome("login")).toBe("1 item · accounts");
  });
  it("says the trash is empty rather than that nothing is sealed", () => {
    const welcome = welcomePage();
    expect(welcome("trash")).toBe("trash is empty");
    expect(screen.queryByText("nothing saved yet")).toBeNull();
    expect(keyLine()?.textContent).toBe(emptyTrashKeys);
  });
  it("hands a populated trash restore and delete", () => {
    const deleted = makeAccount({ deletedAt: "2026-08-10T00:00:00Z" });
    const welcome = welcomePage([deleted]);
    expect(welcome("trash")).toBe("1 item · trash");
    expect(keys()).toBe(trashKeys);
    expect(touch()).toBe(trashTouch);
  });
});

it("explains where the first saved item will appear", () => {
  const welcome = welcomePage([]);
  expect(welcome()).toBe("Vault unlocked");
  expect(screen.getByText(/Choose New item/)).toBeTruthy();
});

describe("WelcomeKeys", () => {
  it("keeps the desktop line exactly as it was", () => {
    expect(welcomeKeys(false, true)).toBe("n new · import · ? keys");
    expect(welcomeKeys(false, false)).toBe(
      "enter open · n new · / search · ? keys",
    );
    expect(welcomeKeys(true, true)).toBe(emptyTrashKeys);
    expect(welcomeKeys(true, false)).toBe(trashKeys);
  });
  it("draws both voices where a finger has its own", () => {
    const keyboardWords = /\b(enter|esc|keys?|press)\b|\bn new\b|\/ search|\?/i;
    for (const [inTrash, empty] of [
      [false, true],
      [false, false],
      [true, false],
    ] as const) {
      render(<WelcomeKeys inTrash={inTrash} empty={empty} />);
      expect(keys()).toBe(welcomeKeys(inTrash, empty));
      expect(touch()).toBe(welcomeTouch(inTrash, empty));
      expect(touch()).not.toMatch(keyboardWords);
      cleanup();
    }
  });
  it("names the touch road for each state", () => {
    expect(welcomeTouch(false, true)).toBe("tap + to add an item, or import");
    expect(welcomeTouch(false, false)).toBe("hold or swipe a row for actions");
    expect(welcomeTouch(true, false)).toBe(trashTouch);
  });
  it("goes quiet on a phone where there is nothing to do", () => {
    render(<WelcomeKeys inTrash empty />);
    expect(keyLine()?.className).toContain("buffer__keys--keys");
    expect(keyLine()?.textContent).toBe(emptyTrashKeys);
    expect(document.querySelector(".buffer__keys-touch")).toBeNull();
  });
});
