import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";

const applyImport = vi.hoisted(() => vi.fn());

import { vaultHooksSeams } from "../../../lib/vault/hooks.js";

Object.assign(vaultHooksSeams, {
  useVault: () => ({ items: [], folders: [] }),
  useVaultStore: () => ({ applyImport, importSealed: vi.fn() }),
});

import { ImportKey } from "./ImportKey.js";

function makeFile(name: string, contents: string): File {
  const file = new File([contents], name, { type: "application/pdf" });
  Object.defineProperty(file, "text", {
    value: () => Promise.resolve(contents),
  });
  return file;
}

afterEach(() => {
  cleanup();
  applyImport.mockReset();
});

/**
 * Import is for exports and backups; keeping a file itself is a File item.
 * A file Import cannot read says so and points there, rather than leaving
 * the person on a list of password-manager formats.
 */
describe("Import sheet: a file that is not an export", () => {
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
      target: { files: [makeFile("passport-scan.pdf", "%PDF-1.4\n")] },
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
