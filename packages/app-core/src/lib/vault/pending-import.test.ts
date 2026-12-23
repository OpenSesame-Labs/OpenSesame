/** @vitest-environment jsdom */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reloadIsHeld } from "../dirty-edit.js";
import {
  beginMakingVault,
  discardDoorPendingImport,
  holdPendingImport,
  offerRecoveryKey,
  peekPendingImport,
  pendingImportSource,
  recoveryKeyOffered,
  recoveryQuestionOpen,
  settleRecoveryOffer,
  subscribeRecoveryOffer,
  takePendingImport,
  vaultJustCreated,
} from "./pending-import.js";
import { vaultStore } from "./store.js";

afterEach(() => {
  takePendingImport();
});

function file(name: string): File {
  return new File(["x"], name, { type: "text/plain" });
}

describe("pending import", () => {
  it("drops the door's file when an existing vault is locked", () => {
    holdPendingImport(file("door.env"));
    discardDoorPendingImport();
    expect(peekPendingImport()).toBeNull();
  });

  it("keeps a launch or share file until the vault opens", () => {
    for (const source of ["launch", "share"] as const) {
      const held = file(`${source}.env`);
      holdPendingImport(held, source);
      discardDoorPendingImport();
      expect(peekPendingImport()).toBe(held);
      expect(pendingImportSource()).toBe(source);
      expect(takePendingImport()).toBe(held);
    }
  });
});

const snapshot = vaultStore.getSnapshot();
const statusIs = (status: typeof snapshot.status) =>
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({ ...snapshot, status });

afterEach(() => {
  vi.restoreAllMocks();
  settleRecoveryOffer();
});

describe("the recovery key offer", () => {
  it("is not made for a vault that did not open", () => {
    statusIs("locked");
    offerRecoveryKey();
    expect(recoveryKeyOffered()).toBe(false);
  });

  it("is on its way from the moment a vault is being made", () => {
    const heard = vi.fn();
    const stop = subscribeRecoveryOffer(heard);
    const done = beginMakingVault();
    // The vault can be open and on screen before the question is asked.
    expect(vaultJustCreated()).toBe(true);
    expect(recoveryQuestionOpen()).toBe(true);
    expect(reloadIsHeld()).toBe(true);
    done();
    expect(vaultJustCreated()).toBe(false);
    expect(recoveryQuestionOpen()).toBe(false);
    expect(reloadIsHeld()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stands until it is answered, and the vault stays new after that", () => {
    statusIs("unlocked");
    const heard = vi.fn();
    const stop = subscribeRecoveryOffer(heard);
    offerRecoveryKey();
    expect(recoveryKeyOffered()).toBe(true);
    settleRecoveryOffer();
    expect(recoveryKeyOffered()).toBe(false);
    expect(vaultJustCreated()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });
});
