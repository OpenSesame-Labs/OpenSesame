/** Exercise unlock and owner recovery with sealed vaults on inspectable OPFS.
 * Only the recovery flow clears its live incident via the owner's settings. */
import {
  WrongPasswordError,
  createItem,
  createVault,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNLOCK_PIN_MISS } from "../../../screens/unlock/unlock-duress-refuse.js";
import { unlockWithPinAfterDuressGate } from "../../../screens/unlock/unlock-pin-duress.js";
import { onCompleteUnlockCodeSubmission } from "../../../sections/settings/security/duress-unlock-bridge.js";
import {
  kvFileName,
  kvFlush,
  kvForgetAll,
  kvHydrate,
  kvSetDurable,
} from "../../kv.js";
import {
  offlineBackupFile,
  sealedVaultText,
} from "../../vault/offline-backup-file.js";
import { backupKey, sealTestVault } from "../../vault/passkey.test-support.js";
import { vaultStore } from "../../vault/store.js";
import { listDeviceVaults } from "../../vaults.js";
import {
  GUEST_TOMB,
  HEADER_PATH,
  registerTomb,
  tombFileKey,
} from "../../vfs.js";
import { loadIncidentIntent } from "../incident/intent-journal.js";
import { rejectionOf } from "../rejection.test-support.js";
import { duressSessionFence } from "../session/fence.js";
import {
  clearDuressIncidents,
  duressStatus,
  enableDuressCode,
  removeDuressCode,
} from "../settings/device-duress.js";
import { DURESS_BOOT_KEYS } from "../store/boot-keys.js";
import { clearEnrollmentStateForUnlock } from "../store/unlock-enrollment.js";
import {
  type FakeOpfs,
  installOpfs,
  makeOpfs,
} from "./fake-opfs.test-support.js";
import { wipeGuard } from "./guard.js";
import { allowRealWipe } from "./test-guard.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const OLD_PIN = "48291037";
const NEW_PIN = "90210384";
const WIPE_CODE = "739104628";
const NEXT_CODE = "135792468";

let opfs: FakeOpfs;

function resetFence(): void {
  const ids = [...duressSessionFence.readFence().activeIncidentIds];
  if (ids.length > 0) duressSessionFence.resolve(ids, true);
}

const vaultFileNames = () =>
  [...opfs.files.keys()].filter((name) => name.includes("tomb_personal_"));

const fenced = () => duressSessionFence.readFence().activeIncidentIds.length;

beforeEach(async () => {
  opfs = makeOpfs();
  installOpfs(opfs);
  kvForgetAll();
  clearEnrollmentStateForUnlock();
  resetFence();
  await kvHydrate([]);
  vaultStore.rehydrate();
});
afterEach(async () => {
  vaultStore.lock();
  resetFence();
  clearEnrollmentStateForUnlock();
  await kvFlush();
  vi.unstubAllGlobals();
});

async function seal(pin = OLD_PIN) {
  await sealTestVault(vaultStore);
  await vaultStore.enrollPin(pin);
}

async function arm(mode: "wipe" | "refuse") {
  const extras = mode === "wipe" ? { confirm: "WIPE" } : undefined;
  const input = { code: WIPE_CODE, mode, extras, vaultRef: "personal" };
  expect(await enableDuressCode(input)).toEqual({ ok: true });
}

const replaceCode = () =>
  enableDuressCode({ code: NEXT_CODE, mode: "refuse", vaultRef: "personal" });

async function refusal(pin = WIPE_CODE) {
  const attempt = unlockWithPinAfterDuressGate(vaultStore, pin);
  const error = await rejectionOf(attempt);
  expect(error).toBeInstanceOf(WrongPasswordError);
  return error.message;
}

describe("a wiped device recovers", () => {
  beforeEach(async () => {
    allowRealWipe();
    await seal();
  });

  async function trigger(mode: "wipe" | "refuse") {
    await arm(mode);
    vaultStore.lock();
    await kvFlush();
    await refusal();
  }

  it("seals a new vault, restores the backup, sees the code used, clears it, and arms a new one", async () => {
    await vaultStore.saveItem(createItem("note", "Passport number"));
    await vaultStore.flushPendingWrites();
    const snapshot = vaultStore.getSnapshot();
    const backup = offlineBackupFile(snapshot).text;
    await trigger("wipe");
    expect(vaultFileNames()).toEqual([]);
    expect(fenced()).toBeGreaterThan(0);
    expect(loadIncidentIntent()).not.toBeNull();
    expect(duressStatus()).toEqual({ armed: true, incidents: fenced() });
    await seal(NEW_PIN);
    const fresh = vaultStore.getSnapshot();
    expect(fresh.status).toBe("unlocked");
    expect(fresh.guest).toBe(false);
    expect(fenced()).toBeGreaterThan(0);

    // Restore the original backup into the newly sealed vault.
    const added = await vaultStore.importSealed(
      sealedVaultText(backup),
      await backupKey(backup),
    );
    expect(added).toBe(1);
    expect(vaultStore.getSnapshot().items.map((item) => item.name)).toEqual([
      "Passport number",
    ]);

    // The Duress row can now clear the incident.
    expect(duressStatus().incidents).toBeGreaterThan(0);
    const cleared = await clearDuressIncidents();
    expect(cleared).toEqual({
      ok: true,
      status: { armed: true, incidents: 0 },
    });
    expect(fenced()).toBe(0);
    expect(loadIncidentIntent()).toBeNull();

    expect(await replaceCode()).toEqual({ ok: true });
    expect(await removeDuressCode()).toEqual({ ok: true });
    expect(duressStatus()).toEqual({ armed: false, incidents: 0 });
  });

  it("holds the fence while a real vault exists: nothing but the owner's own clear lifts it", async () => {
    await trigger("refuse");
    expect(vaultFileNames().length).toBeGreaterThan(0);
    expect(fenced()).toBeGreaterThan(0);

    // The attacker's way out is not a new code, nor a removed one.
    const blocked = { ok: false, code: "incident_active" };
    expect(await replaceCode()).toEqual(blocked);
    expect(await removeDuressCode()).toEqual(blocked);
    expect(fenced()).toBeGreaterThan(0);

    // And a vault that opens by its real PIN is still the fenced owner's: the
    // Duress row, the only road to clear, is drawn to it and no one else.
    await vaultStore.unlockWithPin(OLD_PIN);
    expect(vaultStore.getSnapshot().guest).toBe(false);
    expect(fenced()).toBeGreaterThan(0);
  });
});

describe("wipe through the real unlock path", () => {
  beforeEach(async () => {
    await seal();
    await vaultStore.addFolder("Trips");
    await vaultStore.flushPendingWrites();
    vaultStore.lock();
    const { header } = await createVault("correct horse battery staple");
    await registerTomb(GUEST_TOMB);
    await kvSetDurable(
      tombFileKey(GUEST_TOMB, HEADER_PATH),
      JSON.stringify(header),
    );
    await kvFlush();
  });

  async function armWipe() {
    await arm("wipe");
    await kvFlush();
  }

  it("refuses like a wrong password, and the vault is gone", async () => {
    allowRealWipe();
    expect(vaultFileNames().length).toBeGreaterThan(0);
    await armWipe();
    // Arming only proves the slot opens: every vault file is still there.
    expect(vaultFileNames().length).toBeGreaterThan(0);
    const ordinary = await refusal("13572468");
    const guestBefore = new Map(
      [...opfs.files].filter(([name]) => name.includes("tomb_guest_")),
    );
    expect(guestBefore.size).toBeGreaterThan(0);

    const typed = await refusal();
    expect(typed).toBe(ordinary);
    expect(typed).toBe(UNLOCK_PIN_MISS);
    expect(wipeGuard.takeReached()).toEqual([]);

    // The vault is gone from storage and from the app's view of it.
    expect(vaultFileNames()).toEqual([]);
    await expect(vaultStore.unlockWithPin(OLD_PIN)).rejects.toThrow();
    expect(vaultStore.getSnapshot().status).not.toBe("unlocked");
    expect(
      listDeviceVaults().filter(
        (vault) => vault.kind !== "guest" && vault.state !== "empty",
      ),
    ).toEqual([]);

    // The guest tomb is byte for byte what it was, and the code is still armed.
    for (const [name, text] of guestBefore)
      expect(opfs.files.get(name)).toBe(text);
    expect(duressStatus().armed).toBe(true);
    expect(opfs.files.has(kvFileName("duress.enrollment-state.v1"))).toBe(true);

    // A new page: the boot hydrate reads the code back, and it still matches.
    kvForgetAll();
    await kvHydrate([...DURESS_BOOT_KEYS]);
    expect(duressStatus().armed).toBe(true);
    resetFence();
    const again = await onCompleteUnlockCodeSubmission(WIPE_CODE, {
      requireDurable: false,
    });
    expect(again.kind).toBe("duress");
    if (again.kind === "duress") again.match.plaintext.compartmentKey.fill(0);
  });

  it("with the runner refused, the same code leaves the vault where it was", async () => {
    // Negative control with the real runner forbidden.
    wipeGuard.forbid();
    await armWipe();
    await refusal();
    expect(wipeGuard.takeReached()).toEqual(["runWipeEffect"]);
    expect(vaultFileNames().length).toBeGreaterThan(0);
    resetFence();
    await vaultStore.unlockWithPin(OLD_PIN);
    expect(vaultStore.getSnapshot().status).toBe("unlocked");
  });
});
