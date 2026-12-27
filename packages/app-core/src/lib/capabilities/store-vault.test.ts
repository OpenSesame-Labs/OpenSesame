/** @vitest-environment jsdom */
import type { VaultCapabilitySelection } from "@opensesame/capability-composition";
import { beforeEach, describe, expect, it } from "vitest";
import {
  approved,
  bootPersonalLocal,
  draftFor,
  durable,
  freshRealm,
} from "./__tests__/harness.js";
import { vaultSelectionKey } from "./keys.js";
import { compositionStore } from "./store.js";

/**
 * The store's vault scope, carried forward from #470's chain cases: a vault
 * record that names another vault denies instead of lapsing, another
 * installation's record is set aside, an emergency disable never widens a
 * foreign record, and a vault switch re-resolves against that vault's own
 * restriction (LIFE-03).
 */

const PASSKEYS = "vault.passkey-records";

beforeEach(freshRealm);

describe("a vault record written for somewhere else", () => {
  async function withRecord(overrides: Partial<VaultCapabilitySelection>) {
    await bootPersonalLocal(compositionStore, "personal");
    const { draft, receipt } = draftFor(compositionStore, [PASSKEYS], "r1");
    await compositionStore.commit(draft, receipt);
    expect(approved(compositionStore)).toContain(PASSKEYS);
    durable.set(
      vaultSelectionKey("personal"),
      JSON.stringify({
        schemaVersion: 1,
        kind: "VaultCapabilitySelection",
        instanceId: compositionStore.instanceId(),
        installationId: draft.installationId,
        vaultId: "personal",
        revision: "lifted",
        disabled: [],
        ...overrides,
      }),
    );
    // Leave the vault and come back, so the store re-reads its record.
    compositionStore.onVaultChange(null);
    compositionStore.onVaultChange("personal");
  }

  it("a record naming another vault denies rather than lapsing (#470 S23)", async () => {
    await withRecord({ vaultId: "someone-elses" });
    expect(approved(compositionStore)).toEqual([
      "settings.core",
      "vault.passwords",
    ]);
    expect(
      compositionStore
        .getSnapshot()
        .diagnostics.some((d) => d.includes("another vault")),
    ).toBe(true);
  });

  it("an emergency disable does not rewrite a foreign record into a narrower one", async () => {
    await withRecord({ vaultId: "someone-elses" });
    await compositionStore.emergencyDisable(PASSKEYS);
    expect(approved(compositionStore)).toEqual([
      "settings.core",
      "vault.passwords",
    ]);
    expect(
      JSON.parse(durable.get(vaultSelectionKey("personal")) ?? "{}").vaultId,
    ).toBe("someone-elses");
  });

  it("a record another installation wrote is still set aside", async () => {
    // Vault files travel between devices; one device's disables are its own.
    await withRecord({
      installationId: "another-device",
      disabled: [PASSKEYS],
    });
    expect(approved(compositionStore)).toContain(PASSKEYS);
  });
});

describe("LIFE-03: a vault switch re-resolves against that vault's restriction", () => {
  it("each vault's own disables apply only while it is open (#470's allow-nothing vault)", async () => {
    await bootPersonalLocal(compositionStore, "personal");
    const { draft, receipt } = draftFor(compositionStore, [PASSKEYS], "r1");
    await compositionStore.commit(draft, receipt);
    durable.set(
      vaultSelectionKey("work"),
      JSON.stringify({
        schemaVersion: 1,
        kind: "VaultCapabilitySelection",
        instanceId: compositionStore.instanceId(),
        installationId: draft.installationId,
        vaultId: "work",
        revision: "w1",
        disabled: [PASSKEYS],
      }),
    );
    const before = compositionStore.getSnapshot().generation;
    compositionStore.onVaultChange("work");
    expect(compositionStore.getSnapshot().generation).toBeGreaterThan(before);
    expect(approved(compositionStore)).not.toContain(PASSKEYS);
    compositionStore.onVaultChange("personal");
    expect(approved(compositionStore)).toContain(PASSKEYS);
  });
});

/**
 * Emergency disable against a vault record the resolver reads as foreign,
 * and with no vault open. The store and the resolver share one foreign test
 * (vault, installation or instance), so an emergency disable never rewrites a
 * foreign record into a narrower one — and with no vault open it disables
 * exactly the one capability, not everything.
 */

const DROPS = "sharing.drops";

async function commitBoth(vaultId: string | null): Promise<void> {
  await bootPersonalLocal(compositionStore, vaultId);
  const { draft, receipt } = draftFor(
    compositionStore,
    [PASSKEYS, DROPS],
    "r1",
  );
  const outcome = await compositionStore.commit(draft, receipt);
  if (outcome.status !== "committed") throw new Error(outcome.status);
  expect(approved(compositionStore)).toEqual(
    expect.arrayContaining([PASSKEYS, DROPS]),
  );
}

describe("emergency disable", () => {
  it("keeps a record written for another instance as it is", async () => {
    await commitBoth("personal");
    durable.set(
      vaultSelectionKey("personal"),
      JSON.stringify({
        schemaVersion: 1,
        kind: "VaultCapabilitySelection",
        instanceId: "some-other-instance",
        installationId:
          compositionStore.getSnapshot().selection?.installationId,
        vaultId: "personal",
        revision: "lifted",
        disabled: [],
      }),
    );
    compositionStore.onVaultChange(null);
    compositionStore.onVaultChange("personal");
    expect(approved(compositionStore)).not.toContain(DROPS);
    await compositionStore.emergencyDisable(PASSKEYS);
    expect(approved(compositionStore)).not.toContain(DROPS);
    expect(
      JSON.parse(durable.get(vaultSelectionKey("personal")) ?? "{}").instanceId,
    ).toBe("some-other-instance");
  });

  it("with no vault open, disables that one capability and nothing else", async () => {
    await commitBoth(null);
    await compositionStore.emergencyDisable(PASSKEYS);
    expect(approved(compositionStore)).not.toContain(PASSKEYS);
    expect(approved(compositionStore)).toContain(DROPS);
  });
});

/**
 * `cached-offline`: a lifecycle the store projects from what the worker
 * reports saved, never a resolve — the plan, its digest and the lease stay
 * exactly as they were (carried from #470's cached status).
 */

async function withPasskeys(): Promise<void> {
  await bootPersonalLocal(compositionStore);
  const { draft, receipt } = draftFor(compositionStore, [PASSKEYS], "r1");
  const outcome = await compositionStore.commit(draft, receipt);
  if (outcome.status !== "committed") throw new Error(outcome.status);
}

function lifecycle(id: string) {
  return compositionStore.getSnapshot().lifecycle[id];
}

describe("cached-offline", () => {
  it("an approved capability whose page modules are saved reads cached-offline, without a resolve", async () => {
    await withPasskeys();
    const before = compositionStore.getSnapshot();
    const lease = compositionStore.currentLease();
    expect(lifecycle(PASSKEYS)).toBe("approved-not-loaded");

    compositionStore.setOfflineSaved([`${PASSKEYS}/runtime`]);

    const after = compositionStore.getSnapshot();
    expect(lifecycle(PASSKEYS)).toBe("cached-offline");
    expect(after.generation).toBe(before.generation);
    expect(after.plan?.identity.planDigest).toBe(
      before.plan?.identity.planDigest,
    );
    expect(compositionStore.currentLease()).toBe(lease);
  });

  it("running here outranks saved; an unsaved or unapproved capability never claims it", async () => {
    await withPasskeys();
    compositionStore.setOfflineSaved([
      `${PASSKEYS}/runtime`,
      "identity.federation/runtime",
    ]);
    // Saved but never approved: its code on disk is not a claim about it.
    expect(lifecycle("identity.federation")).not.toBe("cached-offline");
    compositionStore.setActivity(PASSKEYS, "active");
    expect(lifecycle(PASSKEYS)).toBe("active");
    compositionStore.setActivity(PASSKEYS, null);
    compositionStore.setOfflineSaved([]);
    expect(lifecycle(PASSKEYS)).toBe("approved-not-loaded");
  });
});
