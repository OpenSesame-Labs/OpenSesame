/** @vitest-environment jsdom */
import { createItem } from "@opensesame/vault-core";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  installEditorHarness,
  open,
  vault,
} from "./account-editor.test-support.js";
import { BACKUP_SETTINGS_TO, noBackupNoteSeams } from "./EditorActions.js";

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

  it("warns on a new secret that it is lost forever, and links to backups", () => {
    open("/vault/new/secret");
    expect(note()?.textContent).toMatch(/No backup is set up/);
    expect(note()?.textContent).toMatch(/gone forever/);
    const link = screen.getByRole("link", { name: "Set up a backup" });
    expect(link.getAttribute("href")).toBe(BACKUP_SETTINGS_TO);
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
    expect(screen.queryByRole("link", { name: "Set up a backup" })).toBeNull();
    expect(note()?.textContent).toMatch(/Export an encrypted copy/);
  });

  it("fails closed: an unreadable backup state still warns", () => {
    noBackupNoteSeams.backupConfigured = () => {
      throw new Error("storage unavailable");
    };
    open("/vault/new/secret");
    expect(note()).not.toBeNull();
  });
});
