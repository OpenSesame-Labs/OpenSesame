/** @vitest-environment jsdom */

import {
  beginMakingVault,
  discardPendingImport,
  holdPendingImport,
  peekPendingImport,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImportKey } from "./ImportKey.js";
import { makeFile } from "./import-file.test-support.js";

const applyImport = vi.hoisted(() => vi.fn());
const importSealed = vi.hoisted(() => vi.fn());

import { STALE_BUILD } from "@opensesame/app-core/lib/chunk-load.js";
import { vaultHooksSeams } from "../../../lib/vault/hooks.js";

Object.assign(vaultHooksSeams, {
  useVault: () => ({ items: [], folders: [] }),
  useVaultStore: () => ({ applyImport, importSealed }),
});

import { pwaUpdateSeams } from "../../../lib/pwa-update.js";
import { ImportSheet } from "./ImportSheet.js";

const update = vi.fn(async () => undefined);
const original = { ...pwaUpdateSeams };

async function restore(pin: string) {
  render(
    <ImportSheet
      file={makeFile("backup.json", PIN_BACKUP)}
      onRepick={() => undefined}
      onClose={() => undefined}
    />,
  );
  await userEvent.type(await screen.findByLabelText("PIN"), pin);
  await userEvent.click(screen.getByRole("button", { name: "Restore items" }));
}

const PIN_BACKUP = JSON.stringify({
  format: "opensesame-offline-backup",
  v: 1,
  projectId: null,
  exportedAt: "2026-10-11T04:54:40.456Z",
  vault: {
    header: {
      v: 1,
      createdAt: "2026-10-11T04:18:54.410Z",
      unlocks: {
        pin: {
          kdf: { alg: "PBKDF2-SHA256", saltB64: "c2FsdA==", iterations: 1000 },
          wrap: { ivB64: "aXY=", ctB64: "Y3Q=" },
        },
      },
    },
    body: { ivB64: "aXY=", ctB64: "Y3Q=" },
  },
  syncBlobs: [],
  deploymentSealUsed: false,
});

describe("a restore from a page the host has since replaced", () => {
  beforeEach(() => {
    Object.assign(pwaUpdateSeams, {
      serviceWorkerContainer: () => ({
        getRegistration: async () => ({ update }),
      }),
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    Object.assign(pwaUpdateSeams, original);
  });

  it("says the page is out of date, never the browser's own words, and asks for the new build", async () => {
    importSealed.mockRejectedValue(
      new TypeError(
        "Failed to fetch dynamically imported module: https://example.test/OpenSesame/assets/device-identity-carry-Bvwzak28.js",
      ),
    );
    await restore("48291037");
    expect(await screen.findByRole("img", { name: STALE_BUILD })).toBeTruthy();
    expect(screen.queryByText(/dynamically imported/)).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("does not ask for a new build when the PIN was simply wrong", async () => {
    importSealed.mockRejectedValue(new Error("Wrong PIN."));
    await restore("00000000");
    expect(await screen.findByRole("img", { name: "Wrong PIN." })).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });
});

describe("a file chosen at the door, once the vault it was for is open", () => {
  beforeEach(() => {
    applyImport.mockResolvedValue(2);
  });

  afterEach(() => {
    cleanup();
    discardPendingImport();
    vi.clearAllMocks();
  });

  it("keeps the file across remounts during passkey setup", async () => {
    const done = beginMakingVault();
    const file = makeFile("app.env", "API_KEY=sk-123\n");
    holdPendingImport(file);
    try {
      render(<ImportKey />).unmount();
      expect(peekPendingImport()).toBe(file);
      render(<ImportKey />);
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      act(done);
    }
    expect(
      await screen.findByRole("dialog", { name: "Import items" }),
    ).toBeTruthy();
    expect(peekPendingImport()).toBeNull();
  });
  it("opens the Import sheet on it without another choice", async () => {
    holdPendingImport(makeFile("app.env", "API_KEY=sk-123\nOTHER_TOKEN=abc\n"));
    render(<ImportKey />);

    expect(
      await screen.findByRole("dialog", { name: "Import items" }),
    ).toBeTruthy();
    expect(
      await screen.findByRole("combobox", { name: "Read it as" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Import 2 items/i }),
    ).toBeTruthy();
    // Taken, not copied: a later Import key does not open it a second time.
    expect(peekPendingImport()).toBeNull();
  });

  it("writes nothing until the sheet's own commit is pressed", async () => {
    holdPendingImport(makeFile("app.env", "API_KEY=sk-123\n"));
    render(<ImportKey />);
    await screen.findByRole("combobox", { name: "Read it as" });
    expect(applyImport).not.toHaveBeenCalled();
  });

  it("opens when a launch or share hands over a file while mounted", async () => {
    render(<ImportKey />);
    holdPendingImport(makeFile("app.env", "API_KEY=sk-123\n"));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Import items" })).toBeTruthy(),
    );
  });

  it("leaves the key as it was when nothing waits", () => {
    render(<ImportKey />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Import into vault" }),
    ).toBeTruthy();
  });
});
