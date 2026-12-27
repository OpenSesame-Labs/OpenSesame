import { describe, expect, it, vi } from "vitest";
import { federationSeams } from "../federation.js";
import { identitySeams } from "../identity.js";
import { signOut } from "../session-exit.js";
import { trustedUnlockSeams } from "../trusted-unlock.js";
import { readFile } from "../vfs.js";
import { vaultStore } from "./store.js";
import { PASSWORD } from "./store-ops.fixture.js";
import {
  MARKER,
  MARKER_PATH,
  deferred,
  installUnlockRacesFixture,
  pendingTotp,
  trustedContacts,
} from "./store-unlock-races.fixture.js";

installUnlockRacesFixture();

async function expectOrdinaryFilesLocked() {
  await expect(readFile("personal", MARKER_PATH)).rejects.toMatchObject({
    code: "locked",
  });
}

it("genuine contact proofs and counter writes work while ordinary files stay locked until quorum", async () => {
  const { store, code } = await pendingTotp();
  const people = await trustedContacts(store, code, 2);
  const [first, second] = people;
  if (!first || !second) throw new Error("Missing trusted fixture contacts");
  expect(store.isUnlocked()).toBe(false);
  await expectOrdinaryFilesLocked();
  await store.confirmTrustedContact(first);
  expect(store.isUnlocked()).toBe(false);
  await expectOrdinaryFilesLocked();
  await store.confirmTrustedContact(first);
  expect(store.isUnlocked()).toBe(false);
  await expectOrdinaryFilesLocked();
  await store.confirmTrustedContact(second);
  expect(store.isUnlocked()).toBe(true);
  expect(
    new TextDecoder().decode(await readFile("personal", MARKER_PATH)),
  ).toBe(MARKER);
});

it("cancel revokes an in-flight real contact proof before it can publish custody", async () => {
  const { store, code } = await pendingTotp();
  const [person] = await trustedContacts(store, code, 1);
  if (!person) throw new Error("Missing trusted fixture contact");
  const started = deferred();
  const gate = deferred();
  const authenticate = trustedUnlockSeams.authenticate;
  vi.spyOn(trustedUnlockSeams, "authenticate").mockImplementationOnce(
    async (...args) => {
      await authenticate(...args);
      started.release();
      await gate.promise;
    },
  );
  const refused = expect(store.confirmTrustedContact(person)).rejects.toThrow(
    /no longer pending/,
  );
  await started.promise;
  try {
    store.cancelTrustedUnlock();
    expect(store.isUnlocked()).toBe(false);
    await expectOrdinaryFilesLocked();
    gate.release();
    await refused;
    expect(store.isUnlocked()).toBe(false);
    await expectOrdinaryFilesLocked();
  } finally {
    gate.release();
    await refused;
  }
});

describe("signing out while trusted contacts are being asked", () => {
  /** The device's own vault, past its second step and waiting for a contact. */
  async function waitingVault() {
    const fixture = await pendingTotp();
    const [contact] = await trustedContacts(fixture.store, fixture.code, 1);
    if (!contact) throw new Error("the fixture made no contact");
    fixture.store.lock();
    vaultStore.lock();
    vaultStore.rehydrate();
    await vaultStore.unlock(PASSWORD);
    await vaultStore.confirmTotp(await fixture.code());
    vi.spyOn(identitySeams, "endSession").mockImplementation(() => {});
    vi.spyOn(federationSeams, "clearSession").mockImplementation(() => {});
    expect(vaultStore.getSnapshot().trustedUnlock?.name).toBe("Family");
    return contact;
  }

  it("opens on the approval when nobody signed out", async () => {
    const contact = await waitingVault();
    await vaultStore.confirmTrustedContact(contact);
    expect(vaultStore.isUnlocked()).toBe(true);
  });

  it("refuses an approval that arrives after sign-out", async () => {
    const contact = await waitingVault();
    signOut();
    expect(vaultStore.getSnapshot().trustedUnlock).toBeNull();
    await expect(vaultStore.confirmTrustedContact(contact)).rejects.toThrow(
      "No trusted-contact approval is waiting",
    );
    expect(vaultStore.isUnlocked()).toBe(false);
  });

  it("refuses an approval already on its way at sign-out", async () => {
    const contact = await waitingVault();
    const started = deferred();
    const gate = deferred();
    const authenticate = trustedUnlockSeams.authenticate;
    vi.spyOn(trustedUnlockSeams, "authenticate").mockImplementation(
      async (...args) => {
        await authenticate(...args);
        started.release();
        await gate.promise;
      },
    );
    const approval = expect(
      vaultStore.confirmTrustedContact(contact),
    ).rejects.toThrow();
    await started.promise;
    signOut();
    gate.release();
    await approval;
    expect(vaultStore.isUnlocked()).toBe(false);
  });
});
