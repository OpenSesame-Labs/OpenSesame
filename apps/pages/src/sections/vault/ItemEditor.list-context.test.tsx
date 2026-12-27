/** @vitest-environment jsdom */
import { registerLegacyItemKinds } from "@opensesame/app-core/lib/contributions.test-support.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { emitVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type Folder,
  type VaultItem,
  createItem,
} from "@opensesame/vault-core";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import {
  listContext,
  vaultListPath,
  withoutListContext,
} from "../../lib/vault-list-path.js";
import { makeAccount } from "./account.test-support.js";
import {
  batchNextPath,
  continueBatch,
  readBatchRun,
  recentBatchIds,
} from "./EditorActions.js";
import { ItemEditor } from "./ItemEditor.js";
import { persistEditorDraft } from "./item-editor-persist.js";

const original = { ...vaultHooksSeams };
const saveItem = vi.fn<(item: VaultItem, folder?: Folder) => Promise<void>>();
const existing = createItem("note", "Existing note");
const folders = [{ id: "work", name: "Work", createdAt: "2026-01-01" }];

let revokeItemKinds: () => void;
beforeEach(() => {
  revokeItemKinds = registerLegacyItemKinds();
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ items: [existing], folders }),
    useVaultStore: () => ({ saveItem }),
  });
});
afterEach(() => {
  revokeItemKinds();
  cleanup();
  Object.assign(vaultHooksSeams, original);
  vi.clearAllMocks();
});

/** Where the editor sent the person, path and query both. */
function Landed() {
  const location = useLocation();
  return <output>{`${location.pathname}${location.search}`}</output>;
}

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/vault/new/:kind?" element={<ItemEditor mode="new" />} />
        <Route
          path="/vault/:itemId/edit"
          element={<ItemEditor mode="edit" />}
        />
        <Route path="*" element={<Landed />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function saveNamed(name: string) {
  await userEvent.clear(screen.getByLabelText("Name"));
  await userEvent.type(screen.getByLabelText("Name"), name);
  await userEvent.click(screen.getByRole("button", { name: "Save item" }));
  await waitFor(() => expect(saveItem).toHaveBeenCalledOnce());
  return saveItem.mock.calls[0][0];
}

async function landed(): Promise<string | null> {
  return (await screen.findByRole("status")).textContent;
}

describe("saving keeps the list it was made from", () => {
  it("lands on the new item with the list filter still chosen", async () => {
    open("/vault/new/note?f=note");
    // The filter names a list; it is not a value the link fills in.
    expect(screen.queryByText(/Link values were refused/)).toBeNull();
    const saved = await saveNamed("Wifi");
    expect(await landed()).toBe(`/vault/${saved.id}?f=note`);
  });

  it("keeps a folder and filter, and files the item in the folder", async () => {
    open("/vault/new?folder=work&f=favorites");
    const saved = await saveNamed("Door code");
    expect(saveItem.mock.calls[0][0]).toMatchObject({ folderId: "work" });
    expect(await landed()).toBe(`/vault/${saved.id}?f=favorites&folder=work`);
  });

  it("lands on the bare item when no list was chosen", async () => {
    open("/vault/new/note");
    const saved = await saveNamed("Plain");
    expect(await landed()).toBe(`/vault/${saved.id}`);
  });

  it("returns an edit to the list it was opened from", async () => {
    open(`/vault/${existing.id}/edit?f=note`);
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(await landed()).toBe(`/vault/${existing.id}?f=note`);
  });
});

describe("a draft the person was taken away from", () => {
  const snapshot = vaultStore.getSnapshot();
  let status: "unlocked" | "locked" = "unlocked";
  let tomb = snapshot.tomb;
  /** The real store telling its listeners that something changed. */
  const tell = () => vaultStore.setPrefs({});
  beforeEach(() => {
    status = "unlocked";
    tomb = snapshot.tomb;
    clearNotices();
    vi.spyOn(vaultStore, "getSnapshot").mockImplementation(() => ({
      ...snapshot,
      status,
      tomb,
    }));
  });
  afterEach(() => {
    emitVaultLock();
    vi.restoreAllMocks();
  });

  let follow: (to: string) => void = () => {};
  function Away() {
    const navigate = useNavigate();
    follow = (to) => void navigate(to);
    return (
      <button type="button" onClick={() => void navigate("/identity")}>
        elsewhere
      </button>
    );
  }
  function begin(path = "/vault/new/note") {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Away />
        <Routes>
          <Route path="/vault/new/:kind?" element={<ItemEditor mode="new" />} />
          <Route
            path="/vault/:itemId/edit"
            element={<ItemEditor mode="edit" />}
          />
          <Route path="*" element={<Landed />} />
        </Routes>
      </MemoryRouter>,
    );
  }
  const rename = async (name: string) => {
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), name);
  };
  const leave = () =>
    userEvent.click(screen.getByRole("button", { name: "elsewhere" }));
  const resume = () => act(() => follow(listNotices()[0]?.open?.to ?? ""));

  it("is kept, and put back with what was typed", async () => {
    begin();
    await rename("Wifi");
    await leave();
    expect(listNotices()).toHaveLength(1);
    // Nothing the person typed is in the notice, which outlives the form.
    expect(JSON.stringify(listNotices())).not.toContain("Wifi");
    resume();
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "Wifi");
    await waitFor(() => expect(listNotices()).toEqual([]));
    // Left again untouched, it is still theirs.
    await leave();
    expect(listNotices()).toHaveLength(1);
    resume();
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await landed();
    expect(saveItem.mock.calls[0]?.[0].name).toBe("Wifi");
    expect(listNotices()).toEqual([]);
  });

  it("puts an edit back on the item it began from", async () => {
    begin(`/vault/${existing.id}/edit`);
    await rename("Renamed");
    await leave();
    resume();
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "Renamed");
  });

  it("keeps an edit made only with a button", async () => {
    begin(`/vault/${existing.id}/edit`);
    await userEvent.click(screen.getByRole("button", { name: "Pin item" }));
    await leave();
    resume();
    await userEvent.click(screen.getByRole("button", { name: "Unpin item" }));
    cleanup();

    // Pressed twice, the item is as it was: there is nothing to keep.
    clearNotices();
    begin(`/vault/${existing.id}/edit`);
    await userEvent.click(screen.getByRole("button", { name: "Pin item" }));
    await userEvent.click(screen.getByRole("button", { name: "Unpin item" }));
    await leave();
    expect(listNotices()).toEqual([]);
  });

  it("keeps the new folder a typed path names, and saves into it", async () => {
    begin();
    await rename("Travel/Wifi");
    await leave();
    resume();
    expect(screen.getByLabelText("Folder")).toHaveProperty("value", "Travel/");
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    await landed();
    const [item, folder] = saveItem.mock.calls[0] ?? [];
    expect(folder).toMatchObject({ name: "Travel" });
    expect(item).toMatchObject({ name: "Wifi", folderId: folder?.id });
  });

  it("is dropped by a Cancel that takes the form away at once", async () => {
    begin();
    await rename("Dropped");
    const cancel = screen.getByRole("link", { name: "Cancel" });
    // The shipped renderer answers on the link itself, before the form hears.
    cancel.addEventListener("click", () => act(() => follow("/identity")));
    cancel.click();
    expect(listNotices()).toEqual([]);
  });

  it("leaves nothing behind when untouched, cancelled or locked", async () => {
    begin();
    await leave();
    expect(listNotices()).toEqual([]);
    cleanup();

    begin();
    await rename("Dropped");
    await userEvent.click(screen.getByRole("link", { name: "Cancel" }));
    expect(listNotices()).toEqual([]);
    cleanup();

    begin();
    await rename("Locked away");
    status = "locked";
    await leave();
    expect(listNotices()).toEqual([]);
  });

  it("is not kept by a form that was open while another vault took over", async () => {
    begin();
    await rename("Wifi");
    tomb = "another-vault";
    await leave();
    expect(listNotices()).toEqual([]);
  });

  it("is never opened in another vault, even by its own link", async () => {
    begin();
    await rename("Wifi");
    await leave();
    const back = listNotices()[0]?.open?.to ?? "";
    tomb = "another-vault";
    act(() => follow(back));
    expect(screen.getByLabelText("Name")).not.toHaveProperty("value", "Wifi");
  });

  it("is forgotten, notice and all, when a new vault takes this session's key", async () => {
    begin();
    await rename("Wifi");
    await leave();
    const back = listNotices()[0]?.open?.to ?? "";
    const home = tomb;
    act(tell);
    expect(listNotices()).toHaveLength(1);
    tomb = "another-vault";
    act(tell);
    expect(listNotices()).toEqual([]);
    tomb = home;
    act(() => follow(back));
    expect(screen.getByLabelText("Name")).not.toHaveProperty("value", "Wifi");
  });

  it("is gone once the vault locks", async () => {
    begin();
    await rename("Wifi");
    await leave();
    const back = listNotices()[0]?.open?.to ?? "";
    act(() => emitVaultLock());
    expect(listNotices()).toEqual([]);
    act(() => follow(back));
    expect(screen.getByLabelText("Name")).not.toHaveProperty("value", "Wifi");
  });
});

describe("list context", () => {
  it("keeps only the keys that name a list", () => {
    expect(listContext("?f=note&name=Wifi&folder=work&q=door")).toBe(
      "?f=note&folder=work&q=door",
    );
    expect(listContext("?name=Wifi")).toBe("");
    expect(listContext("")).toBe("");
  });

  it("leaves a creation link's prefill and folder, without the list keys", () => {
    const rest = withoutListContext(
      new URLSearchParams("f=note&q=door&folder=work&name=Wifi"),
    );
    expect(rest.toString()).toBe("folder=work&name=Wifi");
  });

  it("goes back to the chosen list on a phone and a desktop", () => {
    expect(vaultListPath("?f=note", true)).toBe("/vault?f=note");
    expect(vaultListPath("", true)).toBe("/vault?f=all");
    expect(vaultListPath("?f=note", false)).toBe("/vault?f=note");
  });
});

describe("batch run state", () => {
  it("ignores state that is not a run", () => {
    expect(readBatchRun(undefined)).toBeUndefined();
    expect(readBatchRun({ batch: { round: "1", saved: [] } })).toBeUndefined();
    expect(
      readBatchRun({ batch: { round: 1, saved: [{ id: "a" }] } }),
    ).toBeUndefined();
  });

  it("counts rounds and keeps the newest ids first", () => {
    let run = continueBatch(undefined, "a");
    for (const id of ["b", "c", "d"]) run = continueBatch(run, id);
    expect(readBatchRun({ batch: run })).toEqual(run);
    expect(run.round).toBe(4);
    expect(recentBatchIds(run)).toEqual(["d", "c", "b"]);
  });

  it("carries only the type and folder in the link", () => {
    expect(batchNextPath("note", null)).toBe("/vault/new/note");
    expect(batchNextPath("note", "work")).toBe("/vault/new/note?folder=work");
  });
});

describe("password change suggestions from the full editor", () => {
  it.each([
    { change: true, succeeds: true },
    { change: false, succeeds: true },
    { change: true, succeeds: false },
  ])(
    "reports only a saved password change for %o",
    async ({ change, succeeds }) => {
      const originalAccount = makeAccount({ password: "original" });
      const draft = makeAccount({ password: change ? "updated" : "original" });
      const write = vi.fn(async () => {
        if (!succeeds) throw new Error("save failed");
      });
      const result = await persistEditorDraft({
        draft,
        existing: originalAccount,
        items: [originalAccount],
        writer: { saveItem: write, saveItems: vi.fn() },
        locate: () => ({ name: "Renamed", folderId: null }),
        pendingDeliveryId: undefined,
        issuanceKey: "",
        rememberIssued: vi.fn(),
        clearDelivery: vi.fn(),
      });
      expect(write).toHaveBeenCalledTimes(1);
      expect(result).toEqual(
        succeeds
          ? {
              ok: true,
              id: originalAccount.id,
              folderId: null,
              ...(change && { passwordUpdated: true }),
            }
          : { ok: false, message: "save failed" },
      );
    },
  );
});
