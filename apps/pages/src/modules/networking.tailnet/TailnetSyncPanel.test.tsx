/** @vitest-environment jsdom */

import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import type { TailnetSyncState } from "@opensesame/app-core/lib/tailnet-sync/observer.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureLinkedPairing } from "../../lib/pairing-link.js";
import { stubPointer } from "../../lib/use-narrow.test-support.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { TailnetSyncPanel, tailnetPanelSeams } from "./TailnetSyncPanel.js";

const OFF: TailnetSyncState = {
  phase: "off",
  drive: null,
  lastSyncedAt: null,
  error: null,
};

/** A stand-in observer: the panel's state, and a record of what it asked. */
const observer = (() => {
  const listeners = new Set<() => void>();
  let state = OFF;
  return {
    set(next: Partial<TailnetSyncState>) {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    },
    reset() {
      state = OFF;
    },
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pairTailnetDrive: vi.fn<(code: string) => Promise<"paired" | "adopted">>(),
    syncTailnetNow:
      vi.fn<(request?: { interactive?: boolean }) => Promise<void>>(),
    forgetTailnetDrive: vi.fn<() => Promise<void>>(),
  };
})();

const originalPanelSeams = { ...tailnetPanelSeams };
const originalHooks = { ...vaultHooksSeams };
const session = { status: "unlocked" as const, guest: false };

beforeEach(() => {
  observer.reset();
  observer.pairTailnetDrive.mockReset().mockResolvedValue("paired");
  observer.syncTailnetNow.mockReset().mockResolvedValue(undefined);
  observer.forgetTailnetDrive.mockReset().mockResolvedValue(undefined);
  session.guest = false;
  Object.assign(vaultHooksSeams, {
    useVault: () => ({ ...vaultStore.getSnapshot(), ...session }),
  });
  Object.assign(tailnetPanelSeams, {
    state: observer.state,
    subscribe: observer.subscribe,
    pair: observer.pairTailnetDrive,
    sync: observer.syncTailnetNow,
    forget: observer.forgetTailnetDrive,
  });
  window.history.replaceState(null, "", "/settings/features/networking");
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  clearNotices();
  Object.assign(vaultHooksSeams, originalHooks);
  Object.assign(tailnetPanelSeams, originalPanelSeams);
});

describe("TailnetSyncPanel", () => {
  it("keeps Close focused on touch when the pairing sheet opens", () => {
    stubPointer(true);
    render(<TailnetSyncPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Pair with a drive" }));
    expect(document.activeElement).toBe(
      within(screen.getByRole("dialog")).getByTitle("Close"),
    );
  });

  it("pairs from a pasted code in a sheet the row's key opens", async () => {
    render(<TailnetSyncPanel />);
    expect(screen.queryByLabelText("Pairing code")).toBeNull();
    const open = screen.getByRole("button", { name: "Pair with a drive" });
    expect(open.textContent).toBe("");
    fireEvent.click(open);
    const field = screen.getByLabelText("Pairing code");
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: " opensesame-drive:v1:abc " } });
    fireEvent.click(
      screen.getByRole("button", { name: "Pair with this drive" }),
    );
    await waitFor(() =>
      expect(observer.pairTailnetDrive).toHaveBeenCalledWith(
        " opensesame-drive:v1:abc ",
      ),
    );
  });

  it("opens the ceremony with the code boot took from a pairing link", () => {
    window.history.replaceState(
      null,
      "",
      "/settings/features/networking#pair-drive=opensesame-drive:v1:xyz",
    );
    captureLinkedPairing();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/settings/features/networking");
    render(<TailnetSyncPanel />);
    expect(
      screen.getByRole("dialog", { name: "Pair with a drive" }),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Pairing code").value).toBe(
      "opensesame-drive:v1:xyz",
    );
  });

  it("offers a guest to set the device up from the drive", () => {
    session.guest = true;
    render(<TailnetSyncPanel />);
    fireEvent.click(
      screen.getByRole("button", { name: "Set this device up from the drive" }),
    );
    // The sheet's own key says the same.
    expect(
      screen.getAllByRole("button", {
        name: "Set this device up from the drive",
      }),
    ).toHaveLength(2);
  });

  it("says why a pairing failed, where it was asked", async () => {
    observer.pairTailnetDrive.mockRejectedValue(
      new Error("That snapshot belongs to another vault"),
    );
    render(<TailnetSyncPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Pair with a drive" }));
    fireEvent.change(screen.getByLabelText("Pairing code"), {
      target: { value: "x" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Pair with this drive" }),
    );
    await waitFor(() =>
      expect(
        listNotices().some(
          (notice) =>
            notice.kind === "status" && notice.body.includes("another vault"),
        ),
      ).toBe(true),
    );
    // The ceremony stays open: nothing was paired. Its focus is trapped, so
    // the bell is out of reach: the sentence is read in the sheet as well.
    const dialog = screen.getByRole("dialog", { name: "Pair with a drive" });
    expect(within(dialog).getAllByText(/another vault/).length).toBeGreaterThan(
      0,
    );
    expect(
      within(dialog).getByRole("img", {
        name: "That snapshot belongs to another vault",
      }),
    ).toBeTruthy();
  });

  it("shows a paired drive with its state as a glyph and two keys", async () => {
    render(<TailnetSyncPanel />);
    act(() =>
      observer.set({
        phase: "idle",
        drive: { label: "Desk", url: "https://desk.tail1.ts.net" },
        lastSyncedAt: "2026-09-24T10:00:00.000Z",
      }),
    );
    expect(screen.getByText("Desk")).toBeTruthy();
    expect(screen.getByText("desk.tail1.ts.net")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(
      /^In step at /,
    );
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    // A person pressed it: the browser may ask for local network access.
    await waitFor(() =>
      expect(observer.syncTailnetNow).toHaveBeenCalledWith({
        interactive: true,
      }),
    );
    const stop = await screen.findByRole("button", {
      name: "Stop syncing this vault",
    });
    await waitFor(() => expect(stop.hasAttribute("disabled")).toBe(false));
    fireEvent.click(stop);
    await waitFor(() =>
      expect(observer.forgetTailnetDrive).toHaveBeenCalledOnce(),
    );
    expect(screen.queryByLabelText("Pairing code")).toBeNull();
  });

  it("marks a failed sync with the reason as its label", () => {
    observer.set({
      phase: "error",
      drive: { label: "", url: "https://desk.tail1.ts.net" },
      error: "The drive no longer knows this device's key. Pair again.",
    });
    render(<TailnetSyncPanel />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain(
      "Pair again",
    );
    expect(screen.getAllByText("desk.tail1.ts.net")).toHaveLength(2);
  });

  it("marks a pass waiting on the browser as a warning that says what to do", () => {
    observer.set({
      phase: "blocked",
      drive: { label: "Desk", url: "https://desk.tail1.ts.net" },
      error:
        "Sync is waiting for local network access. Sync now, and allow it when the browser asks.",
    });
    const { container } = render(<TailnetSyncPanel />);
    const mark = screen.getByRole("img");
    expect(mark.getAttribute("aria-label")).toMatch(/allow it when/);
    expect(container.querySelector(".status-mark--warn")).toBe(mark);
  });
});
