import { overlapCast } from "@opensesame/os-domain";
import {unlockVaultWithPasswordForTests, createVaultWithPasswordForTests} from "./password-unlock.test-support.js";
import { allowPasswordSealForTests } from "./unlock-secret-guard.js";
import {
  PBKDF2_ITERATIONS,
  createItem,
  createVault,
  outsideAccounts,
  parseTotp,
  totpCode,
} from "@opensesame/vault-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isIsolatedGuestVaultId } from "../guest-vault-id.js";
import { kvDelete, kvGet, kvSeams, kvSet } from "../kv.js";
import {
  PERSONAL_PROJECT_ID,
  PROJECTS_KEY,
  createProject,
  rehydrateProjects,
  setActiveProject,
} from "../projects.js";
import {
  BODY_PATH,
  HEADER_PATH,
  INDEX_PATH,
  MIGRATION_MARKER_PATH,
  PERSONAL_TOMB,
  readSealedFile,
  tombFileKey,
  vfsFlush,
} from "../vfs.js";
import {
  ATTEMPTS_KEY,
  GUEST_TOMB,
  VaultCorruptError,
  VaultStore,
  WrongPasswordError,
  readTombHeader,
} from "./store.js";
import { enrollTotp } from "./store-totp.fixture.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });
const PASSWORD = "correct horse battery staple";

/** The personal tomb's vault files — where header/body live now (ADR 0063). */
const HEADER_KEY = tombFileKey(PERSONAL_TOMB, HEADER_PATH);
const BODY_KEY = tombFileKey(PERSONAL_TOMB, BODY_PATH);

/** Lets a test make the durable write fail the way a full disk would. */
const refuseWrites = vi.hoisted(() => ({ on: false }));

const originalKvSeams = { ...kvSeams };
Object.assign(kvSeams, {
  kvSetDurable: async (key: string, value: string) => {
    if (refuseWrites.on) throw new Error("storage refused the write");
    return originalKvSeams.kvSetDurable(key, value);
  },
});

/** Seed a real vault header, then hand back a store that reads it. */
async function storeWithVault(): Promise<VaultStore> {
  const { header } = await createVault(PASSWORD);
  kvSet(HEADER_KEY, JSON.stringify(header));
  return new VaultStore();
}

describe("VaultStore unlock lockout", () => {
  // The KV memory map is process-wide, so attempts must not leak between cases.
  beforeEach(() => {
    kvDelete(ATTEMPTS_KEY);
  });

  it("counts a wrong master password", async () => {
    const store = await storeWithVault();
    await expect(
      unlockVaultWithPasswordForTests(store, "not the password"),
    ).rejects.toBeInstanceOf(WrongPasswordError);
    expect(kvGet(ATTEMPTS_KEY)).toContain('"fails":1');
  });

  it("does not count a vault no password can open", async () => {
    const { header } = await createVault(PASSWORD);
    // An unsupported format fails for every password — a lockout here would punish a broken file.
    kvSet(HEADER_KEY, JSON.stringify({ ...header, v: 2 }));
    const store = new VaultStore();

    await expect(
      unlockVaultWithPasswordForTests(store, PASSWORD),
    ).rejects.toBeInstanceOf(VaultCorruptError);
    expect(kvGet(ATTEMPTS_KEY)).toBeNull();
  });

  // The wrap is made under these parameters, so altered ones cannot open it anyway.
  it("refuses a header whose derivation parameters were altered", async () => {
    const { header } = await createVault(PASSWORD);
    kvSet(
      HEADER_KEY,
      JSON.stringify({
        ...header,
        kdf: { ...header.kdf, iterations: Math.floor(PBKDF2_ITERATIONS / 600) },
      }),
    );
    const store = new VaultStore();

    await expect(
      unlockVaultWithPasswordForTests(store, PASSWORD),
    ).rejects.toBeInstanceOf(VaultCorruptError);
    expect(kvGet(ATTEMPTS_KEY)).toBeNull();
  });
});

describe("VaultStore rollback detection", () => {
  beforeEach(async () => {
    await vfsFlush();
    kvDelete(ATTEMPTS_KEY);
    kvDelete(HEADER_KEY);
    kvDelete(BODY_KEY);
    kvDelete(tombFileKey(PERSONAL_TOMB, MIGRATION_MARKER_PATH));
    kvDelete(tombFileKey(PERSONAL_TOMB, INDEX_PATH));
  });

  // A restored backup puts back a body the vault has moved past; opening it silently would return stale items.
  it("refuses a body older than the last write recorded here", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "First"));
    const snapshot = kvGet(BODY_KEY);

    await store.saveItem(createItem("account", "Second"));
    store.lock();

    // Put the older file back, exactly as a restore would.
    kvSet(BODY_KEY, overlapCast(snapshot));
    const reopened = new VaultStore();
    await expect(
      unlockVaultWithPasswordForTests(reopened, PASSWORD),
    ).rejects.toThrow(/older/u);
  }, 15_000);

  // A write that fails must not count. If it did, the body would sit one behind
  // the header and the vault would refuse to open next time.
  it("survives a failed write without looking rolled back", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "Kept"));

    refuseWrites.on = true;
    await expect(store.saveItem(createItem("account", "Lost"))).rejects.toThrow(
      /storage refused/u,
    );
    refuseWrites.on = false;

    // The mutation that failed is gone from memory, and what remains still opens.
    await store.saveItem(createItem("account", "After"));
    store.lock();
    const reopened = new VaultStore();
    await unlockVaultWithPasswordForTests(reopened, PASSWORD);
    expect(
      outsideAccounts(reopened.getSnapshot().items).map((item) => item.name),
    ).toEqual(["Kept", "After"]);
  });

  it("opens the body it last wrote", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "Kept"));
    store.lock();

    const reopened = new VaultStore();
    await unlockVaultWithPasswordForTests(reopened, PASSWORD);
    expect(
      outsideAccounts(reopened.getSnapshot().items).map((item) => item.name),
    ).toEqual(["Kept"]);
  });
});

describe("VaultStore multi-method unlock", () => {
  beforeEach(async () => {
    await vfsFlush();
    kvDelete(ATTEMPTS_KEY);
    kvDelete(HEADER_KEY);
    kvDelete(BODY_KEY);
    kvDelete(tombFileKey(PERSONAL_TOMB, MIGRATION_MARKER_PATH));
    kvDelete(tombFileKey(PERSONAL_TOMB, INDEX_PATH));
  });

  it("seals a new vault with a PIN and no master password", async () => {
    // PIN creation is harness-only since the passkey-only change; the wrap
    // mechanics underneath `enrollPin` are what this exercises.
    allowPasswordSealForTests();
    const store = new VaultStore();
    await store.createWithPin("48291037");
    const header = store.getSnapshot().header;
    expect(header?.unlocks?.pin).toBeDefined();
    expect(header?.wrap).toBeUndefined();
    expect(header?.kdf).toBeUndefined();
    store.lock();

    const reopened = new VaultStore();
    await reopened.unlockWithPin("48291037");
    expect(reopened.getSnapshot().status).toBe("unlocked");
  });

  it("carries an unlocked vault into a new project without asking for a password", async () => {
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "Personal only"));
    const project = await createProject("Work");
    await setActiveProject(project.id);
    await store.forkUnlockedIntoActiveScope();
    expect(store.getSnapshot().status).toBe("unlocked");
    expect(store.getSnapshot().items).toEqual([]);
    expect(store.getSnapshot().header?.wrap).toBeDefined();
    store.lock();

    const reopened = new VaultStore();
    await unlockVaultWithPasswordForTests(reopened, PASSWORD);
    expect(reopened.getSnapshot().status).toBe("unlocked");
    expect(reopened.getSnapshot().items).toEqual([]);

    await setActiveProject(PERSONAL_PROJECT_ID);
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
  });

  it("refuses to fork a locked vault into a new project", async () => {
    const store = new VaultStore();
    await expect(store.forkUnlockedIntoActiveScope()).rejects.toThrow(
      /Unlock the vault/,
    );
  });

  it("loads the active project scope and drops the previous vault key", async () => {
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    const project = await createProject("Work");
    await setActiveProject(project.id);
    store.loadActiveProjectScope();
    expect(store.isUnlocked()).toBe(false);
    expect(store.getSnapshot().status).toBe("empty");
    await setActiveProject(PERSONAL_PROJECT_ID);
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
  });

  it("lets a guest in without wrapping a password or passkey", async () => {
    kvDelete(HEADER_KEY);
    const store = new VaultStore();
    await store.createGuest();
    expect(store.getSnapshot().status).toBe("unlocked");
    expect(store.getSnapshot().header?.wrap).toBeUndefined();
    expect(kvGet(HEADER_KEY)).toBeNull();
    store.lock();
    expect(store.getSnapshot().status).toBe("empty");
  });

  it("runs a guest beside a sealed vault in its own tomb and keeps guest unlock on lock", async () => {
    const store = await storeWithVault();
    const sealedHeader = kvGet(HEADER_KEY);
    expect(store.getSnapshot().status).toBe("locked");

    await store.createGuest();
    expect(store.getSnapshot().status).toBe("unlocked");
    expect(store.getSnapshot().header?.wrap).toBeUndefined();
    const guestTomb = store.activeTomb();
    expect(isIsolatedGuestVaultId(guestTomb)).toBe(true);
    // An unprotected guest remains in memory, never on the sealed vault.
    await store.saveItem(createItem("note", "guest note"));
    expect(kvGet(HEADER_KEY)).toBe(sealedHeader);
    expect(kvGet(BODY_KEY)).toBeNull();
    expect(kvGet(tombFileKey(guestTomb, BODY_PATH))).toBeNull();
    expect(readSealedFile(guestTomb, BODY_PATH)).not.toBeNull();

    store.lock();
    expect(store.getSnapshot().tomb).toBe(GUEST_TOMB);
    expect(store.getSnapshot().status).toBe("empty");
    expect(kvGet(HEADER_KEY)).toBe(sealedHeader);
    store.rehydrate();
    expect(store.getSnapshot().tomb).toBe(GUEST_TOMB);
    expect(store.getSnapshot().status).toBe("empty");
  });
  it("lets a guest beside a sealed vault delete only the guest tomb", async () => {
    const store = await storeWithVault();
    await store.createGuest();
    const guestTomb = store.activeTomb();
    await store.saveItem(createItem("note", "guest note"));
    await store.destroy();
    expect(kvGet(HEADER_KEY)).not.toBeNull();
    expect(kvGet(tombFileKey(guestTomb, BODY_PATH))).toBeNull();
    expect(store.getSnapshot().status).toBe("locked");
  });

  it("knows which headers share its key, and only while open", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    const own = store.getSnapshot().header;
    expect(store.sharesKeyWith(own)).toBe(true);
    const { header: other } = await createVault("a wholly different secret");
    expect(store.sharesKeyWith(other)).toBe(false);
    expect(store.sharesKeyWith(null)).toBe(false);
    // A wrap-less header opens with nothing, so it shares nothing.
    expect(store.sharesKeyWith({ v: 1, createdAt: "2026-01-01" })).toBe(false);
    store.lock();
    expect(store.sharesKeyWith(own)).toBe(false);
  });

  it("opens a shared-key project with the key in hand, and refuses any other", async () => {
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.saveItem(createItem("account", "Personal only"));

    // Sealed with this vault's key (the Manage panel's "share" road).
    const shared = await createProject("Shared");
    await setActiveProject(shared.id);
    await store.forkUnlockedIntoActiveScope();
    await store.saveItem(createItem("account", "Work only"));

    // Back to personal the plain way: lock, unlock.
    await setActiveProject(PERSONAL_PROJECT_ID);
    store.loadActiveProjectScope();
    expect(store.getSnapshot().status).toBe("locked");
    await unlockVaultWithPasswordForTests(store, PASSWORD);
    expect(store.getSnapshot().tomb).toBe(PERSONAL_PROJECT_ID);

    // Now the switcher's road: no prompt, the same key.
    await setActiveProject(shared.id);
    await store.openActiveScopeWithCurrentKey();
    expect(store.getSnapshot().status).toBe("unlocked");
    expect(store.getSnapshot().tomb).toBe(shared.id);
    expect(
      outsideAccounts(store.getSnapshot().items).map((item) => item.name),
    ).toEqual(["Work only"]);

    // A tomb sealed with a different key is refused, and the session comes
    // back exactly where it was: same tomb, same key, same items.
    const foreign = await createProject("Foreign");
    const { header } = await createVault("a wholly different secret");
    kvSet(tombFileKey(foreign.id, HEADER_PATH), JSON.stringify(header));
    await setActiveProject(foreign.id);
    await expect(store.openActiveScopeWithCurrentKey()).rejects.toThrow(
      /different key/,
    );
    expect(store.getSnapshot().status).toBe("unlocked");
    expect(store.getSnapshot().tomb).toBe(shared.id);
    expect(
      outsideAccounts(store.getSnapshot().items).map((item) => item.name),
    ).toEqual(["Work only"]);
    await store.saveItem(createItem("account", "Still writable"));

    // Enrolling another method on one side does not break the prediction:
    // the shared records are still identical.
    await store.enrollPin("48291037");
    expect(store.sharesKeyWith(readTombHeader(PERSONAL_PROJECT_ID))).toBe(true);

    store.lock();
    await setActiveProject(PERSONAL_PROJECT_ID);
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
  });

  it("never forks a guest's key into a new tomb", async () => {
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
    const store = new VaultStore();
    await store.createGuest();
    const project = await createProject("Trap");
    await setActiveProject(project.id);
    await expect(store.forkUnlockedIntoActiveScope()).rejects.toThrow(
      /guest vault cannot share its key/,
    );
    expect(kvGet(tombFileKey(project.id, HEADER_PATH))).toBeNull();
    store.lock();
    await setActiveProject(PERSONAL_PROJECT_ID);
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
  });

  it("isolates a guest whenever any vault on the device is sealed", async () => {
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
    // Personal is sealed; the boot pointer sits on a project that never got
    // its own key. A guest must not land in that project's tomb.
    const sealed = new VaultStore();
    await createVaultWithPasswordForTests(sealed, PASSWORD);
    sealed.lock();
    const project = await createProject("Unsealed");
    await setActiveProject(project.id);
    const store = new VaultStore();
    store.loadActiveProjectScope();
    expect(store.getSnapshot().status).toBe("empty");
    await store.createGuest();
    expect(isIsolatedGuestVaultId(store.getSnapshot().tomb)).toBe(true);
    expect(store.getSnapshot().guest).toBe(true);
    store.lock();
    await setActiveProject(PERSONAL_PROJECT_ID);
    kvDelete(PROJECTS_KEY);
    rehydrateProjects();
  });

  it("rejects a weak PIN without creating a vault", async () => {
    allowPasswordSealForTests();
    const store = new VaultStore();
    await expect(store.createWithPin("11111111")).rejects.toThrow(/repeated/);
    expect(store.getSnapshot().status).toBe("empty");
  });

  it("unlocks with an enrolled PIN after locking", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPin("48291037");
    store.lock();

    const reopened = new VaultStore();
    await reopened.unlockWithPin("48291037");
    expect(reopened.getSnapshot().status).toBe("unlocked");
  });

  it("requires TOTP after primary unlock when MFA is enrolled", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    const uri = await enrollTotp(store);
    const secret = new URL(uri).searchParams.get("secret");
    expect(secret).toBeTruthy();
    if (!secret) throw new Error("expected totp secret in otpauth URI");
    // Withdraw the vault's own authenticator (ADR 0113) so the code is asked.
    const selfId = store.getSnapshot().header?.unlocks?.totp?.selfItemId ?? "";
    await store.trashItem(selfId);
    store.lock();

    const reopened = new VaultStore();
    await unlockVaultWithPasswordForTests(reopened, PASSWORD);
    expect(reopened.getSnapshot().awaitingSecondStep).toBe(true);
    expect(reopened.getSnapshot().status).toBe("locked");

    const code = await totpCode(parseTotp(secret));
    await reopened.confirmTotp(code);
    expect(reopened.getSnapshot().status).toBe("unlocked");
    expect(reopened.getSnapshot().awaitingSecondStep).toBe(false);
  });

  it("keeps at least one primary unlock method", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await expect(store.removePassword()).rejects.toThrow(
      /at least one primary/,
    );
  });

  it("can drop the password after a PIN is enrolled", async () => {
    const store = new VaultStore();
    await createVaultWithPasswordForTests(store, PASSWORD);
    await store.enrollPin("48291037");
    await store.removePassword();
    expect(store.getSnapshot().header?.wrap).toBeUndefined();
    store.lock();

    const reopened = new VaultStore();
    // A challenge the vault no longer enrolls fails like a wrong secret —
    // same generic error, same lockout count.
    await expect(
      unlockVaultWithPasswordForTests(reopened, PASSWORD),
    ).rejects.toThrow(/did not unlock/);
    await reopened.unlockWithPin("48291037");
    expect(reopened.getSnapshot().status).toBe("unlocked");
  });
});
