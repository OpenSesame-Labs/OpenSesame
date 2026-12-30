import {
  type VaultItem,
  createItem,
  passwordMethod,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { typePassword } from "../account.test-support.js";
import {
  ACTIVITY_LOG_PATH,
  activitySeams,
  flushActivityLog,
  listActivityEvents,
  recordActivityEvent,
} from "../activity-log.js";
import { kvDelete } from "../kv.js";
import {
  BODY_PATH,
  GUEST_TOMB,
  HEADER_PATH,
  INDEX_PATH,
  PERSONAL_TOMB,
  tombFileKey,
  vfsFlush,
} from "../vfs.js";
import { writeSavedItems } from "./item-writes.js";
import { sealTestVault } from "./passkey.test-support.js";
import { vaultStore } from "./store.js";

const CANARY = "canary-secret-value-9f3a";
const CANARY_NEXT = "canary-secret-value-rotated";

function openTomb(): string {
  const tomb = vaultStore.getSnapshot().tomb;
  if (!tomb) throw new Error("expected an open vault");
  return tomb;
}

beforeEach(async () => {
  vaultStore.lock();
  await vfsFlush();
  for (const tomb of [PERSONAL_TOMB, GUEST_TOMB]) {
    kvDelete(tombFileKey(tomb, HEADER_PATH));
    kvDelete(tombFileKey(tomb, BODY_PATH));
    kvDelete(tombFileKey(tomb, INDEX_PATH));
    kvDelete(tombFileKey(tomb, ACTIVITY_LOG_PATH));
  }
  vaultStore.loadActiveProjectScope();
});

afterEach(() => {
  vaultStore.lock();
});

async function savedEvents(tomb: string) {
  await flushActivityLog();
  return listActivityEvents(tomb);
}

describe("item activity", () => {
  it("logs a generated secret and a later update, without the value", async () => {
    await sealTestVault(vaultStore);
    const tomb = openTomb();
    const secret = createItem("secret", "Deploy key");
    secret.value = CANARY;

    await vaultStore.saveItem(secret);
    const initial = await savedEvents(tomb);
    const types = initial.map((event) => event.type);
    expect(types).toContain("vault.secret.created");
    expect(types).toContain("vault.body.persisted");
    const created = initial.filter(
      (event) => event.type === "vault.secret.created",
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      category: "vault",
      summary: "A new secret was generated: Deploy key",
      outcome: "succeeded",
      targetType: "secret",
      targetId: secret.id,
      metadata: { kind: "secret", action: "created" },
    });
    expect(JSON.stringify(initial)).not.toContain(CANARY);

    secret.value = CANARY_NEXT;
    await vaultStore.saveItem(secret);
    const next = await savedEvents(tomb);
    const updates = next.filter(
      (event) => event.type === "vault.secret.updated",
    );
    expect(updates).toHaveLength(1);
    expect(next).toContainEqual(created[0]);
    expect(updates[0]).toMatchObject({
      summary: "A secret was updated: Deploy key",
      targetType: "secret",
      targetId: secret.id,
      metadata: { kind: "secret", action: "updated" },
    });
    const wire = JSON.stringify(next);
    expect(wire).not.toContain(CANARY);
    expect(wire).not.toContain(CANARY_NEXT);
  });

  it("keeps two updates of the same secret", async () => {
    await sealTestVault(vaultStore);
    const tomb = openTomb();
    const secret = createItem("secret", "Deploy key");
    secret.value = CANARY;
    await vaultStore.saveItem(secret);
    secret.value = `${CANARY}-2`;
    await vaultStore.saveItem(secret);
    secret.value = `${CANARY}-3`;
    await vaultStore.saveItem(secret);
    const events = await savedEvents(tomb);
    const updates = events.filter(
      (event) => event.type === "vault.secret.updated",
    );
    expect(updates).toHaveLength(2);
    expect(updates.map((event) => event.targetId)).toEqual([
      secret.id,
      secret.id,
    ]);
    expect(JSON.stringify(events)).not.toContain(CANARY);
  });

  it("names a created and updated account", async () => {
    await sealTestVault(vaultStore);
    const tomb = openTomb();
    const account = createItem("account", "Work");
    const method = passwordMethod(account);
    if (!method) throw new Error("expected a password method");
    typePassword(method, "login-canary-password");
    await vaultStore.saveItem(account);
    typePassword(method, "login-canary-password-2");
    await vaultStore.saveItem(account);
    const events = await savedEvents(tomb);
    const types = events.map((event) => event.type);
    expect(types).toContain("vault.account.created");
    expect(types).toContain("vault.account.updated");
    expect(
      events.filter((event) => event.targetId === account.id),
    ).toHaveLength(2);
    const summaries = events.map((event) => event.summary);
    expect(summaries).toContain("A new account was created: Work");
    expect(summaries).toContain("An account was updated: Work");
    const wire = JSON.stringify(events);
    expect(wire).not.toContain("login-canary-password");
  });

  it("logs a guest secret in the guest tomb", async () => {
    await vaultStore.createGuest();
    const guestTomb = vaultStore.activeTomb();
    const secret = createItem("secret", "Guest token");
    secret.value = CANARY;
    await vaultStore.saveItem(secret);
    const events = await savedEvents(guestTomb);
    expect(events.map((event) => event.summary)).toContain(
      "A new secret was generated: Guest token",
    );
    expect(
      events.find((event) => event.type === "vault.secret.created")?.targetId,
    ).toBe(secret.id);
    expect(JSON.stringify(events)).not.toContain(CANARY);
    const personal = await listActivityEvents(PERSONAL_TOMB).catch(() => []);
    expect(JSON.stringify(personal)).not.toContain("Guest token");
  });

  it("records nothing when the seal fails", async () => {
    await sealTestVault(vaultStore);
    const tomb = openTomb();
    const secret = createItem("secret", "Deploy key");
    secret.value = CANARY;
    const prior: readonly VaultItem[] = [];
    const host = {
      tomb,
      items: prior,
      mutate: async () => {
        throw new Error("seal failed");
      },
    };
    await expect(writeSavedItems(host, [secret])).rejects.toThrow(
      /seal failed/u,
    );
    const events = await savedEvents(tomb);
    const types = events.map((event) => event.type);
    expect(types).not.toContain("vault.secret.created");
    expect(JSON.stringify(events)).not.toContain(CANARY);
  });
});

/**
 * A guest's actions are logged in the guest's own tomb, never in the sealed
 * vault beside it (PRODUCT.md: guests are first-class; AGENTS.md: the guest
 * tomb is isolated).
 */

describe("activity for a guest", () => {
  it("is recorded in the guest tomb while the guest vault is open", async () => {
    await vaultStore.createGuest();
    // Each guest runs in its own isolated tomb.
    const tomb = vaultStore.activeTomb();
    expect(tomb).toMatch(/^guest_[0-9a-f-]{36}$/u);
    expect(activitySeams.activeTomb()).toBe(tomb);

    await recordActivityEvent(tomb, {
      category: "settings",
      type: "settings.updated",
      summary: "Settings updated",
    });
    const events = await listActivityEvents(tomb);
    expect(events.map((event) => event.type)).toContain("settings.updated");
  });

  it("goes nowhere once the vault is locked", async () => {
    await vaultStore.createGuest();
    vaultStore.lock();
    expect(activitySeams.activeTomb()).toBeNull();
  });
});
