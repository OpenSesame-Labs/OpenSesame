/** @vitest-environment jsdom */

import { cxfExportSeams } from "@opensesame/app-core/lib/vault/export/cxf.js";
import type { VaultItem } from "@opensesame/vault-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const applyImport = vi.hoisted(() => vi.fn());
const exportSealedItems = vi.hoisted(() => vi.fn());
/** What the mocked vault lists, set per test. */
type ShownVault = { items: VaultItem[] };
const shown: ShownVault = { items: [] };

import { vaultHooksSeams } from "../../../lib/vault/hooks.js";

Object.assign(vaultHooksSeams, {
  useVault: () => ({
    items: shown.items,
    folders: [],
    status: "unlocked",
    guest: false,
    tomb: "personal",
    header: { unlocks: { passkey: {} } },
  }),
  useVaultStore: () => ({
    applyImport,
    exportSealedItems,
    importSealed: vi.fn(),
  }),
});

import { downloadSeams } from "../../../screens/capabilities/download.js";
import { makeAccount } from "../account.test-support.js";
import { makeDrop, makeNote } from "../section-items.test-support.js";
import { ImportKey, TypeImportKey } from "./ImportKey.js";
import { ImportSheet } from "./ImportSheet.js";
import { TypeExportKey } from "./TypeExport.js";

function makeFile(name: string, contents: string, type = "text/plain"): File {
  const file = new File([contents], name, { type });
  // jsdom's File does not implement Blob#text; the pipeline awaits it.
  Object.defineProperty(file, "text", {
    value: () => Promise.resolve(contents),
  });
  return file;
}

function open(onImported: () => void) {
  render(
    <ImportSheet
      file={makeFile("app.env", "API_KEY=sk-123\nOTHER_TOKEN=abc\n")}
      onRepick={() => undefined}
      onClose={() => undefined}
      onImported={onImported}
    />,
  );
}

describe("the Import sheet tells whoever opened it when the items are in the vault", () => {
  beforeEach(() => {
    applyImport.mockResolvedValue(2);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("calls back once, after the merge has been written, and not before", async () => {
    const onImported = vi.fn();
    open(onImported);
    const commit = await screen.findByRole("button", {
      name: /Import 2 items/i,
    });
    expect(onImported).not.toHaveBeenCalled();
    await userEvent.click(commit);
    expect(await screen.findByText("Imported")).toBeTruthy();
    expect(applyImport).toHaveBeenCalledTimes(1);
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it("does not call back when the merge was refused", async () => {
    applyImport.mockRejectedValue(new Error("The vault is locked."));
    const onImported = vi.fn();
    open(onImported);
    await userEvent.click(
      await screen.findByRole("button", { name: /Import 2 items/i }),
    );
    await screen.findByRole("img", { name: /locked/i });
    expect(onImported).not.toHaveBeenCalled();
  });

  it("is optional: a sheet opened without it imports as before", async () => {
    render(
      <ImportSheet
        file={makeFile("app.env", "API_KEY=sk-123\n")}
        onRepick={() => undefined}
        onClose={() => undefined}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /Import 1 item/i }),
    );
    expect(await screen.findByText("Imported")).toBeTruthy();
  });
});

describe("a type's own Import and Export, in that type's list", () => {
  afterEach(() => {
    cleanup();
    shown.items = [];
    vi.restoreAllMocks();
  });

  it("narrows the picker to the type's files and lands only that type", async () => {
    render(
      <MemoryRouter>
        <TypeImportKey typeId="account" label="Accounts" />
      </MemoryRouter>,
    );
    const key = screen.getByRole("button", { name: "Import accounts" });
    expect(key.getAttribute("title")).toBe("Import accounts");
    const input = screen.getByLabelText<HTMLInputElement>(
      "Choose a file to import",
    );
    expect(input.accept).toContain(".csv");
    expect(input.accept).not.toContain(".env");
    fireEvent.change(input, {
      target: { files: [makeFile("app.env", "API_KEY=sk-123\n")] },
    });
    expect(
      await screen.findByRole("dialog", { name: "Import accounts" }),
    ).toBeTruthy();
    expect(
      await screen.findByRole("img", { name: "That file holds no accounts." }),
    ).toBeTruthy();
  });

  it("draws no Import for a type no import can land", () => {
    const { container } = render(
      <TypeImportKey typeId="certificate" label="Certificates" />,
    );
    expect(container.childElementCount).toBe(0);
  });

  it("writes only that type's items, and only once the person understands it is plain", async () => {
    shown.items = [
      makeNote({ id: "itm_note", name: "Wifi at home", notes: "hunter2" }),
      makeAccount({ id: "itm_acct", name: "GitHub" }),
    ];
    const save = vi
      .spyOn(downloadSeams, "save")
      .mockResolvedValue("downloaded");
    const build = vi.spyOn(cxfExportSeams, "buildCxfExport");
    render(<TypeExportKey typeId="note" label="Secure notes" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Export secure notes" }),
    );
    const sheet = screen.getByRole("dialog", { name: "Export secure notes" });
    await userEvent.click(
      screen.getByRole("radio", {
        name: "Plain CXF, for another password manager",
      }),
    );
    const commit = screen.getByRole("button", { name: "Save plain file" });
    expect(commit.hasAttribute("disabled")).toBe(true);
    expect(sheet.textContent).toContain("CXF, not encrypted");
    // The sheet has its counts, and no plain document exists yet.
    expect(build).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("checkbox", {
        name: "I understand this file is not encrypted",
      }),
    );
    await userEvent.click(commit);
    expect(save).toHaveBeenCalledTimes(1);
    const [name, text] = save.mock.calls[0] ?? [];
    expect(name).toMatch(/^opensesame-note-\d{4}-\d{2}-\d{2}\.cxf\.json$/);
    expect(text).toContain("Wifi at home");
    expect(text).not.toContain("GitHub");
    expect(await screen.findByText("Saved")).toBeTruthy();
  });
  it("saves an encrypted file of that type's items by default", async () => {
    shown.items = [
      makeNote({ id: "itm_note", name: "Wifi at home", notes: "hunter2" }),
      makeAccount({ id: "itm_acct", name: "GitHub" }),
    ];
    exportSealedItems.mockResolvedValue('{"format":"opensesame-vault-export"}');
    const save = vi
      .spyOn(downloadSeams, "save")
      .mockResolvedValue("downloaded");
    render(<TypeExportKey typeId="note" label="Secure notes" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Export secure notes" }),
    );
    const sheet = screen.getByRole("dialog", { name: "Export secure notes" });
    expect(sheet.textContent).toContain("the passkey");
    expect(screen.queryByRole("checkbox")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Save encrypted file" }),
    );
    expect(exportSealedItems).toHaveBeenCalledWith(new Set(["itm_note"]));
    const [name, text] = save.mock.calls[0] ?? [];
    expect(name).toMatch(/^opensesame-note-encrypted-\d{4}-\d{2}-\d{2}\.json$/);
    expect(text).toBe('{"format":"opensesame-vault-export"}');
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("says what CXF cannot carry instead of saving an empty file", async () => {
    shown.items = [makeDrop({ id: "itm_drop", name: "Handoff" })];
    const save = vi.spyOn(downloadSeams, "save");
    render(<TypeExportKey typeId="drop" label="Drops" />);
    await userEvent.click(screen.getByRole("button", { name: "Export drops" }));
    await userEvent.click(
      screen.getByRole("radio", {
        name: "Plain CXF, for another password manager",
      }),
    );
    expect(
      screen.getByRole("img", { name: "CXF cannot carry drops." }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Save plain file" }),
    ).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});

/**
 * Import is for exports and backups; keeping a file itself is a File item.
 * A file Import cannot read says so and points there, rather than leaving
 * the person on a list of password-manager formats.
 */
describe("Import sheet: a file that is not an export", () => {
  afterEach(() => {
    cleanup();
    applyImport.mockReset();
  });

  it("points to the File item and closes behind the pointer", async () => {
    render(
      <MemoryRouter initialEntries={["/vault"]}>
        <Routes>
          <Route path="/vault" element={<ImportKey />} />
          <Route path="/vault/new/file" element={<p>New file item</p>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Choose a file to import"), {
      target: {
        files: [makeFile("passport-scan.pdf", "%PDF-1.4\n", "application/pdf")],
      },
    });
    expect(await screen.findByText("Not recognised")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Import items" })).toBeTruthy();
    await userEvent.click(screen.getByRole("link", { name: "Add as a file" }));
    expect(await screen.findByText("New file item")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Import items" })).toBe(null);
    expect(applyImport).not.toHaveBeenCalled();
  });
});
