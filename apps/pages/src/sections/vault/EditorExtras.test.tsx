/** @vitest-environment jsdom */
import { createItem } from "@opensesame/vault-core";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  installEditorHarness,
  open,
  saveItem,
  vault,
} from "./account-editor.test-support.js";
import {
  BACKUP_SETTINGS_TO,
  NoBackupNote,
  noBackupNoteSeams,
  takeSaveThen,
} from "./EditorActions.js";
import { ItemEditor } from "./ItemEditor.js";

describe("account editor: optional fields", () => {
  installEditorHarness();

  it("Add notes reveals the notes field and focuses it", async () => {
    open("/vault/new/account");
    expect(screen.queryByLabelText("Notes")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add notes" }));
    // The revealed field takes focus in the same commit, as the static
    // contract's tab-order walk measures in the production build.
    expect(document.activeElement).toBe(screen.getByLabelText("Notes"));
  });
});

const SAVE_THEN_BACKUP_LABEL = "Save, then set up a backup";

describe("item editor: no backup is set up", () => {
  installEditorHarness();
  const originalSeams = { ...noBackupNoteSeams };
  let configured = false;
  let drawn = true;
  const listeners = new Set<() => void>();
  const note = () => screen.queryByTestId("no-backup-note");

  beforeEach(() => {
    configured = false;
    drawn = true;
    listeners.clear();
    Object.assign(noBackupNoteSeams, {
      backupConfigured: () => configured,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      useBackupsDrawn: () => drawn,
    });
  });
  afterAll(() => Object.assign(noBackupNoteSeams, originalSeams));

  it("warns on a new secret that it is lost forever", () => {
    open("/vault/new/secret");
    expect(note()?.textContent).toMatch(/No backup is set up/);
    expect(note()?.textContent).toMatch(/gone forever/);
  });

  it("saves the draft before it opens backup settings", async () => {
    render(
      <MemoryRouter initialEntries={["/vault/new/secret"]}>
        <Routes>
          <Route path="/vault/new/:kind?" element={<ItemEditor mode="new" />} />
          <Route path="/settings/integrations" element={<p>backups page</p>} />
          <Route path="*" element={<p>somewhere else</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.clear(screen.getByLabelText("Secret value"));
    await userEvent.type(screen.getByLabelText("Secret value"), "s3cret");
    await userEvent.click(
      screen.getByRole("button", { name: "Save, then set up a backup" }),
    );
    expect(await screen.findByText("backups page")).toBeTruthy();
    expect(saveItem).toHaveBeenCalledTimes(1);
    expect(saveItem.mock.calls[0]?.[0]).toMatchObject({
      kind: "secret",
      value: "s3cret",
    });
    expect(BACKUP_SETTINGS_TO).toMatch(/^\/settings\/integrations#/);
  });

  it("says nothing once a backup is configured", () => {
    configured = true;
    open("/vault/new/secret");
    expect(note()).toBeNull();
  });

  it("withdraws the moment a backup is enabled", () => {
    open("/vault/new/account");
    expect(note()).not.toBeNull();
    configured = true;
    act(() => {
      for (const listener of listeners) listener();
    });
    expect(note()).toBeNull();
  });

  it("does not repeat the warning while editing a saved item", () => {
    const saved = { ...createItem("secret", "API key"), id: "itm_saved" };
    vault.current = { items: [saved], folders: [] };
    open("/vault/itm_saved/edit");
    expect(screen.getByLabelText("Secret value")).toBeTruthy();
    expect(note()).toBeNull();
  });

  it("never warns a guest vault, which is ephemeral by design", () => {
    vault.current = { items: [], folders: [], guest: true };
    open("/vault/new/secret");
    expect(note()).toBeNull();
  });

  it("points at an export when this device draws no backups section", () => {
    drawn = false;
    open("/vault/new/secret");
    expect(
      screen.queryByRole("button", { name: "Save, then set up a backup" }),
    ).toBeNull();
    expect(note()?.textContent).toMatch(/Export an encrypted copy/);
  });

  it("fails closed: an unreadable backup state still warns", () => {
    noBackupNoteSeams.backupConfigured = () => {
      throw new Error("storage unavailable");
    };
    open("/vault/new/secret");
    expect(note()).not.toBeNull();
  });

  it("records no destination when the browser rejects a field", async () => {
    const submitted: string[] = [];
    render(
      <MemoryRouter>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitted.push(takeSaveThen(event.currentTarget) ?? "item");
          }}
        >
          <input aria-label="Publisher URL" type="url" required />
          <NoBackupNote />
          <button type="submit">Save item</button>
        </form>
      </MemoryRouter>,
    );
    const key = screen.getByRole("button", { name: SAVE_THEN_BACKUP_LABEL });
    await userEvent.click(key);
    expect(submitted).toEqual([]);
    await userEvent.type(
      screen.getByLabelText("Publisher URL"),
      "https://a.example",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save item" }));
    expect(submitted).toEqual(["item"]);
  });

  it("cannot start a second save while one is sealing", () => {
    render(
      <MemoryRouter>
        <form>
          <NoBackupNote busy />
        </form>
      </MemoryRouter>,
    );
    const key = screen.getByRole("button", { name: SAVE_THEN_BACKUP_LABEL });
    expect((key as HTMLButtonElement).disabled).toBe(true);
  });
});
