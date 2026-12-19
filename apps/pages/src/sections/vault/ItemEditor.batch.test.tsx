import { registerLegacyItemKinds } from "@opensesame/app-core/lib/contributions.test-support.js";
import { type VaultItem, createItem } from "@opensesame/vault-core";
/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import {
  batchNextPath,
  continueBatch,
  readBatchRun,
  recentBatchNames,
} from "./batch-add.js";
import { ItemEditor } from "./ItemEditor.js";

const original = { ...vaultHooksSeams };
const saveItem = vi.fn(async (_item: VaultItem) => undefined);
const folders = [{ id: "work", name: "Work", createdAt: "2026-01-01" }];
let revokeItemKinds: () => void;

beforeEach(() => {
  revokeItemKinds = registerLegacyItemKinds();
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ items: [createItem("note", "Existing")], folders }),
    useVaultStore: () => ({ saveItem }),
  });
});
afterEach(() => {
  revokeItemKinds();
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
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).not.toBe(
      "First",
    );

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
  });

  it("keeps the plain save landing on the item", async () => {
    open("/vault/new/note");
    await userEvent.type(screen.getByLabelText("Name"), "Solo");
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(await screen.findByText("saved")).toBeTruthy();
  });

  it("is not offered when editing an existing item", () => {
    const item = createItem("note", "Existing");
    Object.assign(vaultHooksSeams, {
      useVault: () => ({ items: [item], folders }),
      useVaultStore: () => ({ saveItem }),
    });
    open(`/vault/${item.id}/edit`);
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
      readBatchRun({ batch: { round: 1, saved: [{ id: 1 }] } }),
    ).toBeUndefined();
  });

  it("counts rounds and keeps the newest names first", () => {
    let run = continueBatch(undefined, { id: "a", name: "A" });
    for (const name of ["B", "C", "D"])
      run = continueBatch(run, { id: name.toLowerCase(), name });
    expect(readBatchRun({ batch: run })).toEqual(run);
    expect(run.round).toBe(4);
    expect(recentBatchNames(run).map((entry) => entry.name)).toEqual([
      "D",
      "C",
      "B",
    ]);
  });

  it("carries only the type and folder in the link", () => {
    expect(batchNextPath("note", null)).toBe("/vault/new/note");
    expect(batchNextPath("note", "work")).toBe("/vault/new/note?folder=work");
  });
});
