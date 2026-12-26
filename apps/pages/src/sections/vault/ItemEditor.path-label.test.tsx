import {
  type Folder,
  type VaultItem,
  createItem,
} from "@opensesame/vault-core";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
/** @vitest-environment jsdom */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { renderEditor } from "./item-editor-render.test-support.js";

type VaultFixture = { current: { items: VaultItem[]; folders: Folder[] } };

const vault = vi.hoisted(
  (): VaultFixture => ({ current: { items: [], folders: [] } }),
);
const saveItem = vi.hoisted(() =>
  vi.fn<(item: VaultItem, folder?: Folder) => Promise<void>>(),
);

const originalVaultHooksSeams = { ...vaultHooksSeams };
Object.assign(vaultHooksSeams, {
  useVault: () => vault.current,
  useVaultStore: () => ({ saveItem }),
  useCopySecret: () => vi.fn().mockResolvedValue("copied"),
});
afterAll(() => Object.assign(vaultHooksSeams, originalVaultHooksSeams));

const WORK: Folder = { id: "work", name: "Work", createdAt: "2026-01-01" };

/** A note whose stored title is exactly what its first line derives. */
function titledNote(name: string, notes: string): VaultItem {
  const note = createItem("note", name);
  note.id = "itm_note";
  note.notes = notes;
  note.folderId = WORK.id;
  return note;
}

function saved(): VaultItem {
  const item = saveItem.mock.calls[0]?.[0];
  if (!item) throw new Error("missing saved vault item");
  return item;
}

describe("ItemEditor — an implicit title is a label, not a path", () => {
  beforeEach(() => {
    vault.current = { items: [], folders: [WORK] };
    saveItem.mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("keeps a note's folder when its implicit title has a slash", async () => {
    vault.current.items = [titledNote("Milk/eggs", "Milk/eggs\nand bread")];
    renderEditor("/vault/itm_note/edit");
    const name = screen.getByLabelText(/^Name$/i);
    expect(name).toHaveProperty("value", "");
    expect(name.getAttribute("placeholder")).toBe("Milk/eggs");
    await userEvent.click(name);
    await userEvent.tab();
    expect(name).toHaveProperty("value", "");
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saved()).toMatchObject({ name: "Milk/eggs", folderId: "work" });
    expect(saveItem.mock.calls[0]?.[1]).toMatchObject(WORK);
  });

  it("keeps an implicit title with a leading slash and a dot segment as it is", async () => {
    vault.current.items = [titledNote("../drafts/To do", "../drafts/To do\n")];
    renderEditor("/vault/itm_note/edit");
    await userEvent.click(screen.getByLabelText(/^Name$/i));
    await userEvent.tab();
    expect(screen.queryByText(/above the vault root/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saved()).toMatchObject({
      name: "../drafts/To do",
      folderId: "work",
    });
  });

  it("keeps the derived account and passkey titles out of the path as before", async () => {
    const passkey = createItem("passkey", "example.com/ada");
    passkey.id = "itm_passkey";
    passkey.rpId = "example.com";
    passkey.username = "ada";
    passkey.folderId = WORK.id;
    vault.current.items = [passkey];
    renderEditor("/vault/itm_passkey/edit");
    await userEvent.click(screen.getByLabelText(/^Name$/i));
    await userEvent.tab();
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saved()).toMatchObject({
      name: "example.com/ada",
      folderId: "work",
    });
  });

  it("still files a typed path under its folder", async () => {
    renderEditor("/vault/new/note");
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Work/Packing list");
    await userEvent.tab();
    expect(screen.getByLabelText(/^Name$/i)).toHaveProperty(
      "value",
      "Packing list",
    );
    await userEvent.type(
      screen.getByLabelText(/^Notes$/i),
      "Packing list for the trip",
    );
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saved()).toMatchObject({ name: "Packing list", folderId: "work" });
  });

  it("lets a typed title replace the label, slash and all", async () => {
    vault.current.items = [titledNote("Milk/eggs", "Milk/eggs\nand bread")];
    renderEditor("/vault/itm_note/edit");
    await userEvent.type(screen.getByLabelText(/^Name$/i), "Shopping");
    await userEvent.tab();
    await userEvent.click(screen.getByRole("button", { name: /Save item/i }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saved()).toMatchObject({ name: "Shopping", folderId: "work" });
  });
});
