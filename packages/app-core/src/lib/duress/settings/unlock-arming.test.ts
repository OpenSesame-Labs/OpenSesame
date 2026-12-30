import { createVault } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onCompleteUnlockCodeSubmission } from "../../../sections/settings/security/duress-unlock-bridge.js";
import { kvDelete, kvSet } from "../../kv.js";
import {
  installTestPasskeys,
  sealTestVault,
} from "../../vault/passkey.test-support.js";
import { passwordSeams } from "../../vault/password.js";
import { VaultStore } from "../../vault/store.js";
import { clearVault } from "../../vault/store-ops.fixture.js";
import {
  GUEST_TOMB,
  HEADER_PATH,
  INDEX_PATH,
  PERSONAL_TOMB,
  TOMBS_REGISTRY_KEY,
  registerTomb,
  tombFileKey,
  vfsFlush,
} from "../../vfs.js";
import { duressSessionFence } from "../session/fence.js";
import { codeOpensDuressTrigger } from "../store/duress-code-probe.js";
import {
  clearEnrollmentStateForUnlock,
  loadEnrollmentStateForUnlock,
} from "../store/unlock-enrollment.js";
import {
  armPersistedUnlockEnrollment,
  disarmPersistedUnlockEnrollment,
  sealUnlockTriggerFromCeremony,
} from "./unlock-arming.js";

const AMBIGUOUS = /^ambiguous_trigger/;
beforeEach(async () => {
  await vfsFlush();
  clearEnrollmentStateForUnlock();
  resetFence();
  clearVault();
  kvDelete(TOMBS_REGISTRY_KEY);
  kvDelete(tombFileKey(GUEST_TOMB, INDEX_PATH));
  kvDelete(tombFileKey(GUEST_TOMB, HEADER_PATH));
});

function ceremony(
  code: string,
  profileId: string,
  presentation: "decoy" | "restricted",
) {
  return {
    code,
    profileId,
    presentation,
    vaultRef: "vault-1",
    deviceBindingRef: "device-1",
    ownerConsent: true as const,
    capabilities: { durableLocalStorage: true, offlineReady: true },
  };
}
function resetFence(): void {
  const ids = [...duressSessionFence.readFence().activeIncidentIds];
  if (ids.length > 0) {
    duressSessionFence.resolve(ids, true);
  }
}

async function lockPersonalVaultWithPin() {
  const store = new VaultStore();
  await sealTestVault(store);
  await store.enrollPin("48291037");
  store.lock();
}

describe("production unlock arming path", () => {
  it("refuses a trigger equal to the vault's own PIN (ambiguous_trigger)", async () => {
    await lockPersonalVaultWithPin();
    const seal = (code: string) =>
      sealUnlockTriggerFromCeremony(ceremony(code, "p-pin", "decoy"));
    await expect(seal("48291037")).rejects.toThrow(AMBIGUOUS);
    const other = await seal("48291038");
    expect(other.triggers).toHaveLength(1);
  });

  it("refuses a trigger equal to a guest vault's PIN or any vault's password", async () => {
    const store = new VaultStore();
    await store.createGuest();
    installTestPasskeys();
    await store.enrollPasskey();
    await store.enrollPin("55443322");
    store.lock();
    const { header } = await createVault("86420135");
    kvSet(tombFileKey(PERSONAL_TOMB, HEADER_PATH), JSON.stringify(header));
    await registerTomb(PERSONAL_TOMB);
    for (const code of ["55443322", "86420135"]) {
      await expect(
        sealUnlockTriggerFromCeremony(ceremony(code, "p-other", "restricted")),
      ).rejects.toThrow(AMBIGUOUS);
    }
  });

  it("seal → arm → complete code activates duress and skips normal", async () => {
    // Check the restricted code against an existing ordinary PIN as well.
    await lockPersonalVaultWithPin();
    const sealed = await sealUnlockTriggerFromCeremony(
      ceremony("01234567", "p-alert", "restricted"),
    );
    expect(sealed.armed).toBe(false);
    expect(sealed.triggers).toHaveLength(1);

    const armed = await armPersistedUnlockEnrollment(sealed, {
      requireDurable: false,
    });
    expect(armed.ok).toBe(true);
    const loaded = loadEnrollmentStateForUnlock();
    expect(loaded?.armed).toBe(true);

    const miss = await onCompleteUnlockCodeSubmission("99999999", {
      requireDurable: false,
    });
    expect(miss.kind).toBe("normal");

    const hit = await onCompleteUnlockCodeSubmission("01234567", {
      requireDurable: false,
    });
    expect(hit.kind).toBe("duress");
    if (hit.kind === "duress") {
      expect(hit.match.profileId).toBe("p-alert");
    }
    expect(
      duressSessionFence.readFence().activeIncidentIds.length,
    ).toBeGreaterThan(0);

    await disarmPersistedUnlockEnrollment();
    expect(loadEnrollmentStateForUnlock()).toBeNull();
  });
});

/** Digits only and inside the PIN length window, as a duress code must be. */
const DURESS = "739104628351";

async function armDuress(code: string): Promise<void> {
  const sealed = await sealUnlockTriggerFromCeremony({
    ...ceremony(code, "p-decoy", "decoy"),
    opensOrdinaryUnlock: async () => false,
  });
  const armed = await armPersistedUnlockEnrollment(sealed, {
    requireDurable: false,
  });
  expect(armed.ok).toBe(true);
}

describe("an ordinary unlock secret may not equal an armed duress code", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("probes without a persisted enrollment as no collision", async () => {
    expect(await codeOpensDuressTrigger(DURESS)).toBe(false);
  });

  it("refuses a first-run PIN equal to the duress code", async () => {
    await armDuress(DURESS);
    const store = new VaultStore();
    await expect(store.createWithPin(DURESS)).rejects.toThrow(/passkey/);
    expect(store.getSnapshot().status).toBe("empty");
    await sealTestVault(store);
    await store.enrollPin("48291037");
    expect(store.getSnapshot().status).toBe("unlocked");
    await store.destroy();
  });

  it("refuses enrolling a PIN equal to the duress code, guest included", async () => {
    await armDuress(DURESS);
    const store = new VaultStore();
    await store.createGuest();
    await expect(store.enrollPin(DURESS)).rejects.toThrow(/passkey/);
    installTestPasskeys();
    await store.enrollPasskey();
    await expect(store.enrollPin(DURESS)).rejects.toThrow(AMBIGUOUS);
    await store.enrollPin("55443322");
    store.lock();
    await expect(store.unlockWithPin(DURESS)).rejects.toThrow();
  });

  // Today's strength floor already rejects an all-digit password this short,
  // so the estimator is stood in for: the duress check must hold on its own
  // if that floor ever moves.
  it("refuses a master password equal to the duress code on every path", async () => {
    vi.spyOn(passwordSeams, "estimateStrength").mockReturnValue({
      bits: 70,
      score: 3,
      label: "Strong",
    });
    await armDuress(DURESS);
    const store = new VaultStore();
    await expect(store.create(DURESS)).rejects.toThrow(/passkey/);
    await sealTestVault(store);
    await expect(store.enrollPassword(DURESS)).rejects.toThrow(/passkey/);
    await expect(
      store.changeMasterPassword("p".repeat(40), DURESS),
    ).rejects.toThrow(/passkey/);
    await store.protection.ensureProtectionProjected();
    const epoch = store.getSnapshot().header?.protection?.rootEpoch;
    await expect(
      store.protection.rotateCompromisedRoot({ password: DURESS }),
    ).rejects.toThrow(/passkey/);
    expect(store.getSnapshot().header?.protection?.rootEpoch).toBe(epoch);
    await store.destroy();
  });
});
