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
import { compositionStore as store } from "./store.js";

const PASSKEYS = "vault.passkey-records";
const DROPS = "sharing.drops";
const bothCapabilities = [PASSKEYS, DROPS];
const requiredCapabilities = ["settings.core", "vault.passwords"];

beforeEach(freshRealm);

async function commit(vaultId: string | null, selected = [PASSKEYS]) {
  await bootPersonalLocal(store, vaultId);
  const { draft, receipt } = draftFor(store, selected, "r1");
  expect((await store.commit(draft, receipt)).status).toBe("committed");
  expect(approved(store)).toEqual(expect.arrayContaining(selected));
  expect(store.getSnapshot().selection?.installationId).toBe(
    draft.installationId,
  );
  return draft.installationId;
}

function saveRecord(
  vaultId: string,
  installationId: string,
  overrides: Partial<VaultCapabilitySelection>,
) {
  const record: VaultCapabilitySelection = {
    schemaVersion: 1,
    kind: "VaultCapabilitySelection",
    instanceId: store.instanceId(),
    installationId,
    vaultId,
    revision: "lifted",
    disabled: [],
    ...overrides,
  };
  durable.set(vaultSelectionKey(vaultId), JSON.stringify(record));
}

async function withRecord(
  overrides: Partial<VaultCapabilitySelection>,
  selected = [PASSKEYS],
) {
  saveRecord("personal", await commit("personal", selected), overrides);
  // Leave and reopen the vault so the store reads the replacement record.
  store.onVaultChange(null);
  store.onVaultChange("personal");
}

describe("a vault record written for somewhere else", () => {
  it("a record naming another vault denies rather than lapsing (#470 S23)", async () => {
    await withRecord({ vaultId: "someone-elses" });
    expect(approved(store)).toEqual(requiredCapabilities);
    expect(
      store.getSnapshot().diagnostics.some((d) => d.includes("another vault")),
    ).toBe(true);
  });

  it("an emergency disable does not rewrite a foreign record into a narrower one", async () => {
    await withRecord({ vaultId: "someone-elses" });
    await store.emergencyDisable(PASSKEYS);
    expect(approved(store)).toEqual(requiredCapabilities);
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
    expect(approved(store)).toContain(PASSKEYS);
  });
});

describe("LIFE-03: a vault switch re-resolves against that vault's restriction", () => {
  it("each vault's own disables apply only while it is open (#470's allow-nothing vault)", async () => {
    saveRecord("work", await commit("personal"), {
      revision: "w1",
      disabled: [PASSKEYS],
    });
    const before = store.getSnapshot().generation;
    store.onVaultChange("work");
    expect(store.getSnapshot().generation).toBeGreaterThan(before);
    expect(approved(store)).not.toContain(PASSKEYS);
    store.onVaultChange("personal");
    expect(approved(store)).toContain(PASSKEYS);
  });
});

describe("emergency disable", () => {
  it("keeps a record written for another instance as it is", async () => {
    await withRecord({ instanceId: "some-other-instance" }, bothCapabilities);
    expect(approved(store)).not.toContain(DROPS);
    await store.emergencyDisable(PASSKEYS);
    expect(approved(store)).not.toContain(DROPS);
    expect(
      JSON.parse(durable.get(vaultSelectionKey("personal")) ?? "{}").instanceId,
    ).toBe("some-other-instance");
  });

  it("with no vault open, disables that one capability and nothing else", async () => {
    await commit(null, bothCapabilities);
    await store.emergencyDisable(PASSKEYS);
    expect(approved(store)).not.toContain(PASSKEYS);
    expect(approved(store)).toContain(DROPS);
  });
});

describe("cached-offline", () => {
  const lifecycle = (id: string) => store.getSnapshot().lifecycle[id];

  beforeEach(async () => {
    await commit(null);
  });

  it("an approved capability whose page modules are saved reads cached-offline, without a resolve", async () => {
    const before = store.getSnapshot();
    const lease = store.currentLease();
    expect(lifecycle(PASSKEYS)).toBe("approved-not-loaded");

    store.setOfflineSaved([`${PASSKEYS}/runtime`]);

    const after = store.getSnapshot();
    expect(lifecycle(PASSKEYS)).toBe("cached-offline");
    expect(after.generation).toBe(before.generation);
    expect(after.plan?.identity.planDigest).toBe(
      before.plan?.identity.planDigest,
    );
    expect(store.currentLease()).toBe(lease);
  });

  it("running here outranks saved; an unsaved or unapproved capability never claims it", async () => {
    store.setOfflineSaved([
      `${PASSKEYS}/runtime`,
      "identity.federation/runtime",
    ]);
    // Saved but never approved: its code on disk is not a claim about it.
    expect(lifecycle("identity.federation")).not.toBe("cached-offline");
    store.setActivity(PASSKEYS, "active");
    expect(lifecycle(PASSKEYS)).toBe("active");
    store.setActivity(PASSKEYS, null);
    store.setOfflineSaved([]);
    expect(lifecycle(PASSKEYS)).toBe("approved-not-loaded");
  });
});
