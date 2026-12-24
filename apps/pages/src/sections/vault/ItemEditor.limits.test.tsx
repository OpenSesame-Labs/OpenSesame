/** @vitest-environment jsdom */
import { registerLegacyItemKinds } from "@opensesame/app-core/lib/contributions.test-support.js";
import { switchCredentialPacksOn } from "@opensesame/app-core/lib/type-packs/credential-packs.test-support.js";
import { FIELD_LIMITS } from "@opensesame/app-core/lib/vault/field-limits.js";
import { type VaultItem, createItem } from "@opensesame/vault-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect } from "react";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectInTray } from "../../components/tray.test-support.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { noBackupNoteSeams } from "./EditorActions.js";
import { ItemEditor } from "./ItemEditor.js";

const original = { ...vaultHooksSeams };
const saveItem = vi.fn();
let revokeKinds: () => void;
let revokePacks: () => void;

beforeEach(() => {
  revokeKinds = registerLegacyItemKinds();
  revokePacks = switchCredentialPacksOn();
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ items: [], folders: [] }),
    useVaultStore: () => ({ saveItem }),
  });
});

describe("a new item draft", () => {
  it("saves a name entered as soon as the editor appears", async () => {
    function NameOnArrival() {
      useLayoutEffect(() => {
        fireEvent.change(screen.getByLabelText("Name"), {
          target: { value: "Service secret" },
        });
      }, []);
      return null;
    }
    await act(async () => {
      render(
        <MemoryRouter initialEntries={["/vault/new/secret"]}>
          <Routes>
            <Route
              path="/vault/new/:kind"
              element={<ItemEditor mode="new" />}
            />
            <Route path="/vault/:itemId" element={<span>Saved</span>} />
          </Routes>
          <NameOnArrival />
        </MemoryRouter>,
      );
    });
    expect(field("Name").value).toBe("Service secret");
    await userEvent.type(field("Secret value"), "example");
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(saveItem).toHaveBeenCalled());
    expect(saveItem.mock.calls[0]?.[0].name).toBe("Service secret");
  });
});
afterEach(() => {
  revokeKinds();
  revokePacks();
  cleanup();
  Object.assign(vaultHooksSeams, original);
  vi.clearAllMocks();
});

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/vault/new/:kind?" element={<ItemEditor mode="new" />} />
        <Route
          path="/vault/:itemId/edit"
          element={<ItemEditor mode="edit" />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

const field = (label: string | RegExp) =>
  screen.getByLabelText<HTMLInputElement>(label);

describe("the most an item's fields hold", () => {
  it("caps free-form fields at the shared limits", async () => {
    open("/vault/new/account?uri=https://example.com");
    expect(field("Username / ID").maxLength).toBe(FIELD_LIMITS.line);
    expect(field("Address 1").maxLength).toBe(FIELD_LIMITS.uri);
    await userEvent.click(screen.getByRole("button", { name: "Add notes" }));
    expect(field("Notes").maxLength).toBe(FIELD_LIMITS.text);
    await userEvent.click(
      screen.getByRole("button", { name: "Add custom field" }),
    );
    expect(field("Field name").maxLength).toBe(FIELD_LIMITS.label);
    expect(field("Field value").maxLength).toBe(FIELD_LIMITS.text);
  });

  it("holds a card number to what a card scheme issues", async () => {
    open("/vault/new/card");
    await userEvent.type(field(/^Number$/i), "1".repeat(30));
    expect(field(/^Number$/i).value.replace(/\s/g, "")).toHaveLength(
      FIELD_LIMITS.cardNumber,
    );
  });

  it("stops a name growing past the limit as it is typed or pasted", async () => {
    open("/vault/new/note");
    await userEvent.clear(field("Name"));
    await userEvent.click(field("Name"));
    await userEvent.paste("n".repeat(FIELD_LIMITS.name + 40));
    expect(field("Name").value).toHaveLength(FIELD_LIMITS.name);
  });

  it("will not write back a stored name past the limit, and says which", async () => {
    const long = {
      ...createItem("note", "n".repeat(FIELD_LIMITS.name + 10)),
      id: "itm_long",
    };
    Object.assign(vaultHooksSeams, {
      useVault: () => ({ items: [long], folders: [] }),
    });
    open(`/vault/${long.id}/edit`);
    await userEvent.click(field("Name"));
    await userEvent.tab();
    await expectInTray(`at most ${FIELD_LIMITS.name} characters`);
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(saveItem).not.toHaveBeenCalled();
  });

  it("lets a name already over the limit be shortened one key at a time", async () => {
    const long = {
      ...createItem("note", "n".repeat(FIELD_LIMITS.name + 10)),
      id: "itm_long",
    };
    Object.assign(vaultHooksSeams, {
      useVault: () => ({ items: [long], folders: [] }),
    });
    open(`/vault/${long.id}/edit`);
    await userEvent.type(field("Name"), "{Backspace}");
    // Taken as made: nothing past the cursor is cut away on its behalf.
    expect(field("Name").value).toHaveLength(FIELD_LIMITS.name + 9);
    await userEvent.type(field("Name"), "x");
    expect(field("Name").value).toHaveLength(FIELD_LIMITS.name);
  });
});

// "Save and add another": a run of new items, one keystroke each.
describe("a run of new items", () => {
  // A backup is set up, so the no-backup note does not draw a second status.
  const backupConfigured = noBackupNoteSeams.backupConfigured;
  /** The vault as the editor sees it: every sealed item lands here. */
  let runItems: VaultItem[] = [];
  const saveRunItem = vi.fn(async (item: VaultItem) => {
    runItems = [...runItems.filter((entry) => entry.id !== item.id), item];
  });
  const runFolders = [{ id: "work", name: "Work", createdAt: "2026-01-01" }];

  beforeEach(() => {
    noBackupNoteSeams.backupConfigured = () => true;
    Object.assign(vaultHooksSeams, {
      useVault: () => ({ items: runItems, folders: runFolders }),
      useVaultStore: () => ({ saveItem: saveRunItem }),
    });
    runItems = [createItem("note", "Existing")];
  });
  afterEach(() => {
    noBackupNoteSeams.backupConfigured = backupConfigured;
    cleanup();
    vi.clearAllMocks();
  });

  /** What the router's history entry holds, as the browser would keep it. */
  let historyState: unknown;
  let go: ReturnType<typeof useNavigate>;
  function HistoryProbe() {
    historyState = useLocation().state;
    go = useNavigate();
    return (
      <>
        <Link to="/vault/new">New item</Link>
        <Link to="/vault/new/card">New card</Link>
        <Link to="/elsewhere">Leave</Link>
      </>
    );
  }

  function openRun(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <HistoryProbe />
        <Routes>
          <Route path="/vault/new/:kind?" element={<ItemEditor mode="new" />} />
          <Route
            path="/vault/:itemId/edit"
            element={<ItemEditor mode="edit" />}
          />
          <Route path="/vault/:itemId" element={<div>saved</div>} />
          <Route path="/elsewhere" element={<div>elsewhere</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  async function addAnother(name: string) {
    const nameField = screen.getByLabelText("Name");
    await userEvent.clear(nameField);
    await userEvent.type(nameField, name);
    await userEvent.click(
      screen.getByRole("button", { name: "Save and add another" }),
    );
  }

  describe("save and add another", () => {
    it("seals each draft and opens a fresh one of the same type and folder", async () => {
      openRun("/vault/new/note?folder=work");
      await addAnother("First");
      await waitFor(() => expect(saveRunItem).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toBe(
          "Saved First. 1 added in this run.",
        ),
      );
      expect(screen.queryByText("saved")).toBeNull();
      expect(screen.queryByDisplayValue("First")).toBeNull();

      await addAnother("Second");
      await waitFor(() => expect(saveRunItem).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toBe(
          "Saved Second. 2 added in this run. Before that: First.",
        ),
      );
      const sealed = saveRunItem.mock.calls.map(([item]) => item);
      expect(
        sealed.map((item) => [item.kind, item.name, item.folderId]),
      ).toEqual([
        ["note", "First", "work"],
        ["note", "Second", "work"],
      ]);
      expect(sealed[0]?.id).not.toBe(sealed[1]?.id);
      expect(
        screen.getByRole("link", { name: "Second" }).getAttribute("href"),
      ).toBe(`/vault/${sealed[1]?.id}`);
      // History is browser storage the vault does not seal: ids only.
      expect(historyState).toEqual({
        batch: { round: 2, saved: [sealed[0]?.id, sealed[1]?.id] },
      });
      expect(JSON.stringify(historyState)).not.toMatch(/First|Second/);
    });

    it("does not carry the intent past a submit the browser refused", async () => {
      const { container } = openRun("/vault/new/note");
      const blocker = document.createElement("input");
      blocker.required = true;
      blocker.setAttribute("aria-label", "Blocker");
      container.querySelector("form")?.append(blocker);
      await userEvent.type(screen.getByLabelText("Name"), "Held");
      await userEvent.click(
        screen.getByRole("button", { name: "Save and add another" }),
      );
      expect(saveRunItem).not.toHaveBeenCalled();
      blocker.remove();
      await userEvent.click(screen.getByRole("button", { name: "Save item" }));
      expect(await screen.findByText("saved")).toBeTruthy();
    });

    it("keeps the plain save landing on the item", async () => {
      openRun("/vault/new/note");
      await userEvent.type(screen.getByLabelText("Name"), "Solo");
      await userEvent.click(screen.getByRole("button", { name: "Save item" }));
      expect(await screen.findByText("saved")).toBeTruthy();
    });

    it("is not offered when editing an existing item", () => {
      openRun(`/vault/${runItems[0]?.id}/edit`);
      expect(
        screen.queryByRole("button", { name: "Save and add another" }),
      ).toBeNull();
    });
  });

  // A sealed draft keeps its id, so typing into it again overwrites the item.
  describe("New item pressed around a save", () => {
    /** Hold the vault write open until the returned key is pressed. */
    function holdSave() {
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const write = saveRunItem.getMockImplementation();
      saveRunItem.mockImplementationOnce(async (item) => {
        await held;
        await write?.(item);
      });
      return async () => act(async () => release());
    }

    async function nameAndSave(name: string) {
      const field = screen.getByLabelText("Name");
      await userEvent.clear(field);
      await userEvent.type(field, name);
      await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    }

    async function expectSecondItem() {
      expect(screen.queryByDisplayValue("First")).toBeNull();
      await nameAndSave("Second");
      expect(await screen.findByText("saved")).toBeTruthy();
      const names = runItems.map((item) => item.name);
      expect(names).toEqual(["Existing", "First", "Second"]);
    }

    it("opens a fresh draft when pressed while the save is running", async () => {
      const release = holdSave();
      openRun("/vault/new");
      await nameAndSave("First");
      await userEvent.click(screen.getByRole("link", { name: "New item" }));
      await release();
      expect(screen.queryByText("saved")).toBeNull();
      await expectSecondItem();
    });

    it("opens a fresh draft when it overtakes the move to the saved item", async () => {
      openRun("/vault/new");
      const overtake = () => queueMicrotask(() => void go("/vault/new"));
      document.addEventListener("os-edit-committed", overtake, { once: true });
      await nameAndSave("First");
      await waitFor(() => expect(runItems).toHaveLength(2));
      // The item is written a tick before the form is renewed.
      await waitFor(() =>
        expect(screen.queryByDisplayValue("First")).toBeNull(),
      );
      await expectSecondItem();
    });

    it("leaves a draft of another type alone when the save lands", async () => {
      const release = holdSave();
      openRun("/vault/new/note");
      await nameAndSave("First");
      await userEvent.click(screen.getByRole("link", { name: "New card" }));
      const field = screen.getByLabelText("Name");
      await userEvent.clear(field);
      await userEvent.type(field, "Typed meanwhile");
      await release();
      expect(runItems).toHaveLength(2);
      expect(screen.getByDisplayValue("Typed meanwhile")).toBeTruthy();
    });

    it("does not pull the person back once they have left", async () => {
      const release = holdSave();
      openRun("/vault/new/note");
      await nameAndSave("First");
      await userEvent.click(screen.getByRole("link", { name: "Leave" }));
      await release();
      expect(runItems).toHaveLength(2);
      expect(screen.getByText("elsewhere")).toBeTruthy();
    });

    it("keeps what was typed when nothing has been saved", async () => {
      openRun("/vault/new");
      const field = screen.getByLabelText("Name");
      await userEvent.clear(field);
      await userEvent.type(field, "Half written");
      await userEvent.click(screen.getByRole("link", { name: "New item" }));
      expect(screen.getByDisplayValue("Half written")).toBeTruthy();
    });
  });
});
