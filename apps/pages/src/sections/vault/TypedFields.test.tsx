import { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { generateItemFormat, syncInstalledTypes } from "@opensesame/vault-core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
/** @vitest-environment jsdom */
import { MemoryRouter, Route, Routes } from "react-router";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { expectInTray } from "../../components/tray.test-support.js";
import { ItemDetail } from "./ItemDetail.js";
import {
  installEditorVault,
  listedKeys,
  open as renderEditor,
  saveItem,
  vault,
} from "./item-editor-render.test-support.js";

import { BANK_LOCKER, makeBoxItem } from "./section-items.test-support.js";

/**
 * The generic ceremony, end to end (ADR 0087).
 *
 * A type this build has never heard of is installed at runtime, and the editor
 * and the detail view draw it from its definition alone — no per-type code, no
 * rebuild. The concealment rules are checked here too, because the renderer is
 * the last place a declared secret could escape into the clear.
 */

// The renderer uses the store's real scope contract; only UI saves are recorded.
const store = new VaultStore();
const saveItemSpy = vi.spyOn(store, "saveItem").mockImplementation(saveItem);

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function renderDetail(itemId: string) {
  return render(
    <MemoryRouter initialEntries={[`/vault/${itemId}`]}>
      <Routes>
        <Route path="/vault/:itemId" element={<ItemDetail />} />
        <Route path="*" element={<div>navigated away</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  saveItem.mockReset();
  syncInstalledTypes({ "safe-deposit": BANK_LOCKER });
});

afterEach(() => {
  syncInstalledTypes({});
});

installEditorVault({ store });
afterAll(() => {
  saveItemSpy.mockRestore();
});

describe("the editor for a type installed at runtime", () => {
  it("offers the type in the picker beside the built-in ones", async () => {
    renderEditor("/vault/new");
    const options = await listedKeys("Type");
    expect(options).toContain("safe-deposit");
    expect(options).toContain("secret");
  });

  it.each([
    [
      "names a recognised format without revealing the value",
      "api-credential",
      "API key",
    ],
    [
      "names a provider key on an API-key credential",
      "api-key",
      "X-Api-Key value",
    ],
  ] as const)("%s", async (_, kind, label) => {
    const token = generateItemFormat(kind, {
      formatId: `${kind}:supabase-pat`,
    });
    if (!token?.canonical)
      throw new Error("Expected a synthetic Supabase token");
    renderEditor(`/vault/new/${kind}`);
    if (kind === "api-credential")
      fireEvent.click(screen.getByRole("button", { name: "Add api key" }));
    change(label, token.canonical);
    expect(
      await screen.findByText(
        "Recognised format: Supabase personal access token",
      ),
    ).toBeTruthy();
    if (kind === "api-credential")
      expect(screen.queryByDisplayValue(token.canonical)).toBeTruthy();
  });

  it("draws the fields the definition declares, with no per-type code", () => {
    renderEditor("/vault/new/safe-deposit");
    expect(screen.queryByLabelText("Type")).toBeNull();
    expect(screen.getByText("Box")).toBeTruthy();
    expect(screen.getByLabelText("Branch *")).toBeTruthy();
    expect(screen.queryByLabelText("Box number")).toBeNull();
    expect(screen.queryByLabelText("Key code")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add box number" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Box number"));
  });

  it("conceals a concealed field until it is revealed", () => {
    renderEditor("/vault/new/safe-deposit");
    fireEvent.click(screen.getByRole("button", { name: "Add key code" }));
    const keyCode = screen.getByLabelText("Key code");
    expect(keyCode.getAttribute("type")).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Reveal key code" }));
    expect(screen.getByLabelText("Key code").getAttribute("type")).toBe("text");
  });

  it("opens saved optional values and preserves them during unrelated edits", async () => {
    const item = makeBoxItem();
    vault.current.items = [item];
    renderEditor(`/vault/${item.id}/edit`);
    expect(screen.getByLabelText<HTMLInputElement>("Key code").value).toBe(
      "8891",
    );
    change("Name", "Renamed");
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saveItem.mock.calls[0]?.[0]).toMatchObject({
      name: "Renamed",
      values: { keyCode: "8891", boxNumber: "114" },
    });
  });

  it("reveals and focuses repeating and composite optional inputs", () => {
    renderEditor("/vault/new/safe-deposit");
    fireEvent.click(screen.getByRole("button", { name: "Add alias" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Alias 1"));
    change("Alias 1", "Spare");
    fireEvent.click(screen.getByRole("button", { name: "Add endpoint" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Host"));
    expect(screen.getByLabelText<HTMLInputElement>("Alias 1").value).toBe(
      "Spare",
    );
  });

  it("refuses to save with a required field empty, as the star promises", async () => {
    renderEditor("/vault/new/safe-deposit");
    change("Name", "Deposit box");
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await expectInTray("Fill in Branch before saving.");
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("saves the values under the type id", async () => {
    renderEditor("/vault/new/safe-deposit");
    fireEvent.click(screen.getByRole("button", { name: "Add key code" }));
    change("Name", "Deposit box");
    change("Branch *", "High Street");
    change("Key code", "8891");
    fireEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    const saved = saveItem.mock.calls[0]?.[0];
    expect(saved?.kind).toBe("typed");
    if (saved?.kind !== "typed") return;
    expect(saved.typeId).toBe("safe-deposit");
    expect(saved.values.branch).toBe("High Street");
    expect(saved.values.keyCode).toBe("8891");
  });
});

describe("the detail view for a type installed at runtime", () => {
  it("shows the declared fields and the type's own title", () => {
    vault.current = { items: [makeBoxItem()], folders: [] };
    renderDetail("itm_box");
    expect(screen.getByText("Safe deposit box")).toBeTruthy();
    expect(screen.getByText("High Street")).toBeTruthy();
    expect(screen.getByText("114")).toBeTruthy();
  });

  it("never renders a concealed value until it is revealed", () => {
    vault.current = { items: [makeBoxItem()], folders: [] };
    renderDetail("itm_box");
    expect(screen.queryByText("8891")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reveal key code" }));
    expect(screen.getByText("8891")).toBeTruthy();
  });

  it("keeps an item whose definition is gone, and conceals every value", () => {
    const item = makeBoxItem();
    syncInstalledTypes({});
    vault.current = { items: [item], folders: [] };
    renderDetail("itm_box");
    expect(screen.getByText("Stored fields")).toBeTruthy();
    // Every value is still there, and none of it is on screen un-revealed:
    // without the definition there is no way to know which were concealed.
    expect(screen.queryByText("High Street")).toBeNull();
    expect(screen.queryByText("8891")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reveal branch" }));
    expect(screen.getByText("High Street")).toBeTruthy();
  });
});
