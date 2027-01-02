import {
  DEVICE_IDENTITY_KEY_PATH,
  createItem,
  deviceKeyField,
} from "@opensesame/vault-core";
import { expect, it, vi } from "vitest";
import { genuineRecord } from "../__tests__/device-identity-records.js";
import {
  commitDeadmanSwitch,
  disarmDeadmanSwitch,
  prepareDeadmanSwitch,
} from "../deadman/arm.js";
import * as deadmanCrypto from "../deadman/crypto.js";
import {
  deadmanSeams,
  readDeadmanState,
  recordDeadmanAuthentication,
} from "../deadman/state.js";
import * as deviceIdentity from "../device-identity-key.js";
import * as trust from "../device-identity-trust.js";
import { tombFileKey, vfsSeams } from "../vfs.js";
import { sealTestVault } from "./passkey.test-support.js";
import { bodyPortOf } from "./store-device-key.js";
import { newStore } from "./store-ops.fixture.js";
import {
  deferred,
  installUnlockRacesFixture,
  pendingTotp,
} from "./store-unlock-races.fixture.js";

installUnlockRacesFixture();

function checkpoint() {
  const started = deferred();
  const gate = deferred();
  function pause() {
    started.release();
    return gate.promise;
  }
  async function during<T, R>(pending: PromiseLike<T>, change: () => R) {
    await started.promise;
    try {
      return await change();
    } finally {
      gate.release();
      await pending;
    }
  }
  return { pause, during };
}

async function armedStore() {
  const store = newStore();
  await sealTestVault(store);
  let now = 1_790_000_000_000;
  vi.spyOn(deadmanSeams, "now").mockImplementation(() => now);
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () => new Response(null, { status: 200 }),
  );
  vi.stubGlobal("fetch", fetch);
  const item = createItem("note", "Synthetic deadman instruction");
  const arm = async () => {
    const plan = await prepareDeadmanSwitch({
      tomb: "personal",
      items: [item],
      itemIds: [item.id],
      timeoutDays: 30,
      relayUrl: "https://relay.example.test/deadman",
      webhookUrl: "https://agent.example.test/deadman",
    });
    await commitDeadmanSwitch(plan);
    return plan.id;
  };
  await arm();
  function holdSignature(ordinal = 1) {
    const { pause, during } = checkpoint();
    const sign = deadmanCrypto.signText;
    let calls = 0;
    vi.spyOn(deadmanCrypto, "signText").mockImplementation(async (...args) => {
      const signature = await sign(...args);
      if (++calls === ordinal) await pause();
      return signature;
    });
    now = 1_790_000_001_000;
    return during;
  }
  function advance() {
    now = 1_790_000_002_000;
  }
  return { store, arm, fetch, holdSignature, advance };
}

const state = () => readDeadmanState("personal");
it("an older completed unlock cannot overwrite the newer authenticated deadman time", async () => {
  const { store, holdSignature, advance } = await armedStore();
  store.lock();
  const during = holdSignature();
  const current = await during(store.unlockWithPasskey(), async () => {
    store.lock();
    advance();
    await store.unlockWithPasskey();
    const snapshot = state();
    expect(snapshot?.lastAuthenticatedAt).toBe(1_790_000_002_000);
    return snapshot;
  });
  expect(store.isUnlocked()).toBe(true);
  expect(state()).toEqual(current);
});

it("a same-session disarm and replacement win over an older pending authentication signature", async () => {
  const { arm, holdSignature, advance } = await armedStore();
  const during = holdSignature();
  const old = recordDeadmanAuthentication("personal");
  const { id, replacement } = await during(old, async () => {
    await disarmDeadmanSwitch("personal");
    advance();
    const id = await arm();
    return { id, replacement: state() };
  });
  expect(state()?.id).toBe(id);
  expect(state()).toEqual(replacement);
});

it("disarming while a heartbeat is being signed prevents the stale relay send", async () => {
  const { fetch, holdSignature } = await armedStore();
  const during = holdSignature(2);
  const old = recordDeadmanAuthentication("personal");
  await during(old, () => disarmDeadmanSwitch("personal"));
  expect(state()).toBeNull();
  const sent = fetch.mock.calls.map(
    (call) => JSON.parse(String(call[1]?.body)).type,
  );
  expect(sent).not.toContain("opensesame.deadman.heartbeat");
});

const refused = <T>(pending: Promise<T>) =>
  expect(pending).rejects.toThrow(/no longer pending/);
const stored = () => deviceIdentity.readStoredDeviceIdentityKey("personal");

async function carriedStore() {
  const store = newStore();
  await sealTestVault(store);
  const carried = await genuineRecord(Date.now() - 2_000);
  await bodyPortOf(store).mutate((body) => {
    body.deviceIdentityKey = deviceKeyField(carried);
  });
  return store;
}

it("a retired device-key reconciliation cannot copy its private key into a newer guest", async () => {
  const { store, code } = await pendingTotp();
  await store.confirmTotp(await code());
  const record = await genuineRecord(Date.now() - 1_000);
  await deviceIdentity.writeStoredDeviceIdentityKey("personal", record);
  store.lock();
  await store.unlockWithPasskey();
  const { pause, during } = checkpoint();
  const read = deviceIdentity.readStoredDeviceIdentityKey;
  vi.spyOn(
    deviceIdentity,
    "readStoredDeviceIdentityKey",
  ).mockImplementationOnce(async (...args) => {
    const held = await read(...args);
    await pause();
    return held;
  });
  const pending = refused(store.confirmTotp(await code()));
  await during(pending, async () => {
    store.lock();
    store.prepareGuestUnlock();
    await store.createGuest();
  });
  expect(store.isUnlocked()).toBe(true);
  expect(store.activeTomb()).not.toBe("personal");
  expect(bodyPortOf(store).body().deviceIdentityKey).toBeUndefined();
});

it("a retired validated identity cannot be installed into a destroyed and recreated tomb", async () => {
  const store = await carriedStore();
  expect(await stored()).toBeNull();
  store.lock();
  const { pause, during } = checkpoint();
  const vet = trust.vetCarriedKey;
  let first = true;
  vi.spyOn(trust, "vetCarriedKey").mockImplementation(async (...args) => {
    const result = await vet(...args);
    if (first && result.kind === "trusted") {
      first = false;
      await pause();
    }
    return result;
  });
  await during(refused(store.unlockWithPasskey()), async () => {
    await store.destroy();
    await sealTestVault(store);
  });
  expect(store.isUnlocked()).toBe(true);
  expect(await stored()).toBeNull();
});

it("cancellation reaches the identity-file commit after its seal and queue admission", async () => {
  const store = await carriedStore();
  store.lock();
  const { pause, during } = checkpoint();
  const write = vfsSeams.writeRawGuarded;
  if (!write) throw new Error("Missing guarded storage fixture");
  const path = tombFileKey("personal", DEVICE_IDENTITY_KEY_PATH);
  vi.spyOn(vfsSeams, "writeRawGuarded").mockImplementation(async (...args) => {
    if (args[0] === path) await pause();
    return write(...args);
  });
  await during(refused(store.unlockWithPasskey()), () => store.lock());
  expect(vfsSeams.readRaw(path)).toBeNull();
  expect(store.isUnlocked()).toBe(false);
});
