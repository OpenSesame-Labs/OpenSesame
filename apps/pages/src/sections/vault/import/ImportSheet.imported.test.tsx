/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const applyImport = vi.hoisted(() => vi.fn());

import { vaultHooksSeams } from "../../../lib/vault/hooks.js";

Object.assign(vaultHooksSeams, {
  useVault: () => ({ items: [], folders: [] }),
  useVaultStore: () => ({ applyImport, importSealed: vi.fn() }),
});

import { ImportKey } from "./ImportKey.js";
import { ImportSheet } from "./ImportSheet.js";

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
    expect(
      screen.getByRole("dialog", { name: "Import passwords" }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("link", { name: "Add as a file" }));
    expect(await screen.findByText("New file item")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Import passwords" })).toBe(
      null,
    );
    expect(applyImport).not.toHaveBeenCalled();
  });
});
