import { overlapCast } from "@opensesame/os-domain";
import { createItem } from "@opensesame/vault-core";
import { beforeEach, describe, expect, it } from "vitest";
import { generateAgeKeyPair } from "../../age-keys.js";
import { kvDelete, kvGet } from "../../kv.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
} from "../../vfs.js";
import { sealTestVault } from "../passkey.test-support.js";
import { ATTEMPTS_KEY, VaultStore } from "../store.js";
import { LEGACY_PREFS_KEY } from "../tomb-migration.js";
import { ProtectionError } from "./errors.js";

const HEADER_KEY = tombFileKey(PERSONAL_TOMB, HEADER_PATH);
const BODY_KEY = tombFileKey(PERSONAL_TOMB, BODY_PATH);

async function clearVaultSurface(): Promise<void> {
  await vfsFlush();
  kvDelete(ATTEMPTS_KEY);
  kvDelete(HEADER_KEY);
  kvDelete(BODY_KEY);
  kvDelete(tombFileKey(PERSONAL_TOMB, MIGRATION_MARKER_PATH));
  kvDelete(tombFileKey(PERSONAL_TOMB, INDEX_PATH));
  kvDelete(LEGACY_PREFS_KEY);
}

describe("VaultProtectionBrowserService", () => {
  beforeEach(async () => {
    await clearVaultSurface();
  });

  it("projects legacy protection on unlock without rewriting wrap bytes (KP-01)", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    const wrapBefore = store.getSnapshot().header?.unlocks?.passkey;
    expect(wrapBefore).toBeDefined();
    const kdfBefore = store.getSnapshot().header?.kdf?.saltB64;
    store.lock();

    const unlocked = new VaultStore();
    await unlocked.unlockWithPasskey();
    expect(unlocked.getSnapshot().header?.protection).toBeDefined();
    expect(
      unlocked.protection
        .listProtectors()
        .some((r) => r.kind === "webauthn-prf"),
    ).toBe(true);
    expect(unlocked.getSnapshot().header?.unlocks?.passkey).toEqual(wrapBefore);
    expect(unlocked.getSnapshot().header?.kdf?.saltB64).toBe(kdfBefore);

    // SAFETY: header JSON is opaque bootstrap metadata; only wrap/kdf fields are read.
    const persisted: {
      unlocks?: { passkey?: unknown };
      kdf?: { saltB64?: string };
      protection?: object;
    } = overlapCast(JSON.parse(kvGet(HEADER_KEY) ?? "{}"));
    expect(persisted.unlocks?.passkey).toEqual(wrapBefore);
    expect(persisted.kdf?.saltB64).toBe(kdfBefore);
    expect(persisted.protection).toBeDefined();
  });

  it("persists recovery-key through lock/reload and opens the same root (KP-10)", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    const note = createItem("note", "canary");
    note.notes = "kp-10 payload";
    await store.saveItem(note);

    const candidate = await store.protection.enrollCandidate("recovery-key");
    expect(candidate.recoverySecret).toBeTruthy();
    await store.protection.commitEnrollment(candidate.operationId);
    expect(
      store.protection.listProtectors().some((r) => r.kind === "recovery-key"),
    ).toBe(true);

    const wrapCt = store.getSnapshot().header?.wrap?.ctB64;
    store.lock();

    const reloaded = new VaultStore();
    await reloaded.unlockWithPasskey();
    expect(reloaded.getSnapshot().items.some((i) => i.name === "canary")).toBe(
      true,
    );
    expect(reloaded.getSnapshot().header?.wrap?.ctB64).toBe(wrapCt);

    const recoverySecret = candidate.recoverySecret;
    if (!recoverySecret) {
      throw new Error("expected recovery secret");
    }
    const opened = await reloaded.protection.openRecoveryKey(recoverySecret);
    expect(opened.byteLength).toBe(32);
    opened.fill(0);
  });

  it("leaves the previous vault usable when enrollment is canceled", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    store.lock();
    await store.unlockWithPasskey();
    const before = store.protection.listProtectors().map((r) => r.protectorId);
    const wrapBefore = store.getSnapshot().header?.unlocks?.passkey;
    expect(wrapBefore).toBeDefined();

    const candidate = await store.protection.enrollCandidate("recovery-key");
    store.protection.cancelPendingOps();
    await expect(
      store.protection.commitEnrollment(candidate.operationId),
    ).rejects.toBeInstanceOf(ProtectionError);

    expect(store.protection.listProtectors().map((r) => r.protectorId)).toEqual(
      before,
    );
    expect(store.getSnapshot().header?.unlocks?.passkey).toEqual(wrapBefore);
    store.lock();
    const again = new VaultStore();
    await again.unlockWithPasskey();
    expect(again.getSnapshot().status).toBe("unlocked");
    expect(
      again.protection.listProtectors().some((r) => r.kind === "recovery-key"),
    ).toBe(false);
  });

  it("refuses guest enrollment into another vault (KP-17)", async () => {
    const member = new VaultStore();
    await sealTestVault(member);
    member.lock();

    const guest = new VaultStore();
    await guest.createGuest();
    await expect(
      guest.protection.enrollCandidate("recovery-key"),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("refuses to prefer a protector that opens nothing at the unlock screen", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    const pair = await generateAgeKeyPair();
    const pasted = await store.protection.enrollExternal({
      kind: "age-recipient",
      recipients: [pair.recipient],
    });
    await store.protection.commitEnrollment(pasted.operationId);
    // Published untested: it has never been opened with its identity.
    await expect(
      store.protection.setPreferred(pasted.record.protectorId),
    ).rejects.toMatchObject({ code: "unavailable" });
    await store.protection.testProtector(pasted.record.protectorId, {
      ageIdentity: pair.identity,
    });
    await store.protection.setPreferred(pasted.record.protectorId);
    expect(store.getSnapshot().header?.protection?.preferredProtectorId).toBe(
      pasted.record.protectorId,
    );
    // Removing the preferred row drops the preference with it.
    await store.protection.removeProtector(pasted.record.protectorId);
    expect(
      store.getSnapshot().header?.protection?.preferredProtectorId,
    ).toBeUndefined();
  });

  it("setPreferred / remove / rotate lifecycle mutations", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    await store.protection.ensureProtectionProjected();
    const passkeyId = store.protection
      .listProtectors()
      .find((r) => r.kind === "webauthn-prf")?.protectorId;
    if (!passkeyId) throw new Error("expected passkey protector");

    const recovery = await store.protection.enrollCandidate("recovery-key");
    await store.protection.commitEnrollment(recovery.operationId);
    const recoveryId = recovery.record.protectorId;

    // A verified recovery key opens the vault at the unlock screen (ADR 0152),
    // so it can be the preferred way in, and so can the passkey wrap.
    await store.protection.setPreferred(recoveryId);
    expect(store.getSnapshot().header?.protection?.preferredProtectorId).toBe(
      recoveryId,
    );
    await store.protection.setPreferred(passkeyId);
    expect(store.getSnapshot().header?.protection?.preferredProtectorId).toBe(
      passkeyId,
    );
    // Its wrap is removed under Unlock methods; removing the row here would
    // leave the wrap that still opens the vault.
    await expect(
      store.protection.removeProtector(passkeyId),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(
      store.protection
        .listProtectors()
        .some((r) => r.protectorId === passkeyId),
    ).toBe(true);

    await expect(
      store.protection.testProtector(passkeyId),
    ).rejects.toMatchObject({ code: "unavailable" });
    await store.protection.removeProtector(recoveryId);
    expect(
      store.protection
        .listProtectors()
        .some((r) => r.protectorId === recoveryId),
    ).toBe(false);

    await store.protection.rotateCompromisedRoot({ passkey: true });
    expect(store.getSnapshot().header?.protection?.rootEpoch).toBeGreaterThan(
      0,
    );
    store.lock();
    const again = new VaultStore();
    await again.unlockWithPasskey();
    expect(again.getSnapshot().status).toBe("unlocked");
  });

  it("refuses a root rotation under a password, and changes nothing", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    await store.protection.ensureProtectionProjected();
    const before = store.getSnapshot().header;

    await expect(
      store.protection.rotateCompromisedRoot({
        password: "another long passphrase entirely",
      }),
    ).rejects.toThrow(/passkey/);
    const after = store.getSnapshot().header;
    expect(after?.unlocks?.passkey).toEqual(before?.unlocks?.passkey);
    expect(after?.protection?.rootEpoch).toBe(before?.protection?.rootEpoch);
    store.lock();
    const again = new VaultStore();
    await again.unlockWithPasskey();
    expect(again.getSnapshot().status).toBe("unlocked");
  });

  it("refuses a root rotation under a password below the policy floor", async () => {
    const store = new VaultStore();
    await sealTestVault(store);
    await store.protection.ensureProtectionProjected();
    const before = store.getSnapshot().header;

    for (const weak of ["a", "short", "aaaaaaaaaaaa"]) {
      await expect(
        store.protection.rotateCompromisedRoot({ password: weak }),
      ).rejects.toThrow();
    }
    const after = store.getSnapshot().header;
    expect(after?.unlocks?.passkey).toEqual(before?.unlocks?.passkey);
    expect(after?.protection?.rootEpoch).toBe(before?.protection?.rootEpoch);
    store.lock();
    const again = new VaultStore();
    await again.unlockWithPasskey();
    expect(again.getSnapshot().status).toBe("unlocked");
  });
});
