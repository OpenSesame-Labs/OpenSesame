import { registerLegacyItemKinds } from "@opensesame/app-core/lib/contributions.test-support.js";
import { type VaultItem, createItem } from "@opensesame/vault-core";
/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import {
  batchNextPath,
  continueBatch,
  readBatchRun,
  recentBatchIds,
} from "./batch-add.js";
import { ItemEditor } from "./ItemEditor.js";

const original = { ...vaultHooksSeams };
/** The vault as the editor sees it: every sealed item lands here. */
let items: VaultItem[] = [];
const saveItem = vi.fn(async (item: VaultItem) => {
  items = [...items.filter((entry) => entry.id !== item.id), item];
});
const folders = [{ id: "work", name: "Work", createdAt: "2026-01-01" }];
let revokeItemKinds: () => void;

beforeEach(() => {
  revokeItemKinds = registerLegacyItemKinds();
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ items, folders }),
    useVaultStore: () => ({ saveItem }),
  });
  items = [createItem("note", "Existing")];
});
afterEach(() => {
  revokeItemKinds();
  cleanup();
  Object.assign(vaultHooksSeams, original);
  vi.clearAllMocks();
});

/** What the router's history entry holds, as the browser would keep it. */
let historyState: unknown;
function HistoryProbe() {
  historyState = useLocation().state;
  return null;
}

function open(path: string) {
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
      </Routes>
    </MemoryRouter>,
  );
}

async function addAnother(name: string) {
  const field = screen.getByLabelText("Name");
  await userEvent.clear(field);
  await userEvent.type(field, name);
  await userEvent.click(
    screen.getByRole("button", { name: "Save and add another" }),
  );
}

describe("save and add another", () => {
  it("seals each draft and opens a fresh one of the same type and folder", async () => {
    open("/vault/new/note?folder=work");
    await addAnother("First");
    await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Saved First. 1 added in this run.",
      ),
    );
    expect(screen.queryByText("saved")).toBeNull();
    expect(screen.queryByDisplayValue("First")).toBeNull();

    await addAnother("Second");
    await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Saved Second. 2 added in this run. Before that: First.",
      ),
    );
    const sealed = saveItem.mock.calls.map(([item]) => item);
    expect(sealed.map((item) => [item.kind, item.name, item.folderId])).toEqual(
      [
        ["note", "First", "work"],
        ["note", "Second", "work"],
      ],
    );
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
    const { container } = open("/vault/new/note");
    const blocker = document.createElement("input");
    blocker.required = true;
    blocker.setAttribute("aria-label", "Blocker");
    container.querySelector("form")?.append(blocker);
    await userEvent.type(screen.getByLabelText("Name"), "Held");
    await userEvent.click(
      screen.getByRole("button", { name: "Save and add another" }),
    );
    expect(saveItem).not.toHaveBeenCalled();
    blocker.remove();
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(await screen.findByText("saved")).toBeTruthy();
  });

  it("keeps the plain save landing on the item", async () => {
    open("/vault/new/note");
    await userEvent.type(screen.getByLabelText("Name"), "Solo");
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(await screen.findByText("saved")).toBeTruthy();
  });

  it("is not offered when editing an existing item", () => {
    open(`/vault/${items[0]?.id}/edit`);
    expect(
      screen.queryByRole("button", { name: "Save and add another" }),
    ).toBeNull();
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
