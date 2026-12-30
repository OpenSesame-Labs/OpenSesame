import type { VaultItem } from "@opensesame/vault-core";
import {
  dropPack,
  importPackText,
  isPackLoaded,
  packEntries,
} from "@opensesame/vault-item-types";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { kvDelete, kvSet } from "../kv.js";
import { clearNotices } from "../notices.js";
import { disablePack, enablePack, packSeams } from "./installer.js";
import { PACKS_KEY, readStoredPacks } from "./persist.js";
import { restorePacks } from "./restore.js";
import {
  getPackSnapshot,
  isPackOn,
  resetPackStateForTests,
  setStatus,
  statusOf,
  subscribePackState,
} from "./state.js";
import { countPackItems, watchVaultTypes } from "./watch.js";

function waitForPack(id: string) {
  return new Promise<void>((resolve, reject) => {
    function check() {
      // A dependency can be on while its parent is still installing.
      const { pending, settled } = getPackSnapshot();
      if (pending || settled) return;
      const { phase, reason } = statusOf(id);
      if (phase !== "on" && phase !== "failed") return;
      stop();
      if (phase === "on") resolve();
      else reject(new Error(reason ?? `Failed to load ${id}`));
    }
    const stop = subscribePackState(check);
    onTestFinished(stop);
    check();
  });
}

function typed(typeId: string): VaultItem {
  return {
    kind: "typed",
    typeId,
    id: `${typeId}-1`,
    name: typeId,
    folderId: null,
    favorite: false,
    notes: "",
    fields: [],
    createdAt: "2026-10-04T00:00:00.000Z",
    updatedAt: "2026-10-04T00:00:00.000Z",
    deletedAt: null,
    values: {},
  };
}

function source(initial: VaultItem[]) {
  let items = initial;
  const listeners = new Set<() => void>();
  return {
    set(next: VaultItem[]) {
      items = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => ({ items }),
  };
}

beforeEach(() => {
  for (const entry of packEntries()) dropPack(entry.id);
  resetPackStateForTests();
  kvDelete(PACKS_KEY);
  clearNotices();
});

describe("watching the open vault", () => {
  it("counts items of pack types and ignores the rest", () => {
    expect(
      countPackItems([typed("wifi"), typed("wifi"), typed("community-thing")]),
    ).toEqual(new Map([["wifi", 2]]));
  });

  it("installs the type of an item it holds, without remembering a choice", async () => {
    const vault = source([typed("wifi")]);
    onTestFinished(watchVaultTypes(vault));
    await waitForPack("wifi");
    expect(isPackLoaded("wifi")).toBe(true);
    expect(getPackSnapshot().counts).toEqual(new Map([["wifi", 1]]));
    expect(readStoredPacks().get("wifi")).toBeUndefined();
  });

  it("picks up a type that arrives with a sync", async () => {
    const vault = source([]);
    onTestFinished(watchVaultTypes(vault));
    expect(isPackLoaded("server")).toBe(false);
    vault.set([typed("server")]);
    await waitForPack("server");
    expect(isPackLoaded("server")).toBe(true);
  });

  it("switches on the pack a switched-on pack needs", async () => {
    const vault = source([]);
    onTestFinished(watchVaultTypes(vault));
    expect(statusOf("password").phase).toBe("off");
    enablePack("account");
    await waitForPack("password");
  });

  it("brings Password to a vault whose Accounts were already on", async () => {
    enablePack("account", { keep: false });
    await waitForPack("account");
    // Accounts on alone, as a vault from before Password was a pack has it.
    expect(await disablePack("password")).toMatchObject({ ok: false });
    dropPack("password");
    setStatus("password", { phase: "off" });
    onTestFinished(watchVaultTypes(source([])));
    await waitForPack("password");
  });
});

function storeCopy(id: string, sha256: string, text: string) {
  const packs = { [id]: { sha256, text } };
  kvSet(PACKS_KEY, JSON.stringify({ v: 1, packs }));
}

describe("restoring packs at boot", () => {
  const sha = packEntries().find((entry) => entry.id === "wifi")?.sha256 ?? "";
  it("registers a stored pack from its copy with no request", async () => {
    const fetchText = vi.spyOn(packSeams, "fetchText");
    onTestFinished(() => {
      fetchText.mockRestore();
    });
    storeCopy("wifi", sha, await importPackText("wifi"));
    await restorePacks();
    expect(isPackLoaded("wifi")).toBe(true);
    expect(isPackOn("wifi")).toBe(true);
    expect(fetchText).not.toHaveBeenCalled();
  });

  it("refetches a copy whose digest is not the build's", async () => {
    storeCopy("wifi", "0".repeat(64), "old");
    await restorePacks();
    await waitForPack("wifi");
    expect(readStoredPacks().get("wifi")?.sha256).toBe(sha);
  });

  it("reports a stored copy that has been tampered with, loads nothing", async () => {
    storeCopy("wifi", sha, "{}");
    await restorePacks();
    expect(isPackLoaded("wifi")).toBe(false);
    expect(statusOf("wifi").phase).toBe("failed");
    expect(getPackSnapshot().settled).toBe(0);
  });

  it("forgets a pack this build no longer has", async () => {
    storeCopy("retired", "a", "{}");
    await restorePacks();
    expect(readStoredPacks().get("retired")).toBeUndefined();
  });

  it("starts with nothing on a device that has never switched one on", async () => {
    await restorePacks();
    expect(getPackSnapshot().pending).toBe(0);
    expect(Object.keys(getPackSnapshot().status)).toEqual([]);
  });
});
