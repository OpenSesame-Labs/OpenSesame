import {
  WrongPasswordError,
  itemTypeRegistry,
  parseTotp,
  syncInstalledTypes,
  totpCode,
} from "@opensesame/vault-core";
import { beforeEach, describe, expect, it } from "vitest";
import { RESIDENT_ID } from "../item-kinds.test-support.js";
import { vfsFlush } from "../vfs.js";
import { sealTestVault } from "./passkey.test-support.js";
import { VaultStore } from "./store.js";
import { clearVault } from "./store-ops.fixture.js";

describe("vault session boundary", () => {
  beforeEach(async () => {
    syncInstalledTypes(undefined);
    await vfsFlush();
    clearVault();
  });

  it("installs item types only after the second step, and clears them on lock", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    const installed = await store.installItemTypeDefinition(RESIDENT_ID);
    expect(installed.ok).toBe(true);
    expect(itemTypeRegistry().has("resident-id")).toBe(true);
    const uri = await store.beginTotpEnrollment();
    const secret = new URL(uri).searchParams.get("secret") ?? "";
    await store.confirmTotpEnrollment(await totpCode(parseTotp(secret)));
    const selfId = store.getSnapshot().header?.unlocks?.totp?.selfItemId ?? "";
    await store.trashItem(selfId);
    store.lock();
    expect(itemTypeRegistry().has("resident-id")).toBe(false);

    const reopened = new VaultStore();
    await reopened.unlockWithPasskey();
    expect(reopened.getSnapshot().awaitingSecondStep).toBe(true);
    expect(itemTypeRegistry().has("resident-id")).toBe(false);
    await expect(reopened.confirmTotp("000000")).rejects.toBeInstanceOf(
      WrongPasswordError,
    );
    expect(itemTypeRegistry().has("resident-id")).toBe(false);
    await reopened.confirmTotp(await totpCode(parseTotp(secret)));
    expect(reopened.getSnapshot().status).toBe("unlocked");
    expect(itemTypeRegistry().has("resident-id")).toBe(true);
    reopened.lock();
    expect(itemTypeRegistry().has("resident-id")).toBe(false);
  });
});
