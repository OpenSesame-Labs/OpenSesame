/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backupEgressGate } from "./backup-egress-gate.js";
import {
  clearLocalBackupTarget,
  readLocalBackupTarget,
  writeLocalBackupTarget,
} from "./backup-target-local.js";
import { vaultStore } from "./vault/store.js";
import {
  publishBackupSyncEvent,
  startVaultBackupObserver,
  stopVaultBackupObserver,
  subscribeBackupSyncEvents,
  vaultBackupObserverSeams,
} from "./vault-backup-observer.js";
import {
  drainBackupWebhooks,
  vaultBackupSyncSeams,
} from "./vault-backup-sync.js";

const target = () => readLocalBackupTarget("github");
const original = { ...vaultBackupSyncSeams };
beforeEach(() => {
  stopVaultBackupObserver();
  clearLocalBackupTarget();
  vi.useFakeTimers();
  vi.spyOn(backupEgressGate, "running").mockReturnValue(true);
  vi.spyOn(backupEgressGate, "network").mockReturnValue({
    externalServices: "allow",
    allowedServiceOrigins: [],
  });
  writeLocalBackupTarget({
    kind: "github_app",
    providerId: "github",
    connectionId: null,
    integrationId: "",
    installationId: "77",
    owner: "fixture",
    repo: "vault",
    branch: "main",
    enabled: true,
    status: "ok",
    lastCommitSha: "a".repeat(40),
    lastSyncedAt: "2026-10-23T12:00:00.000Z",
    lastError: null,
    config: null,
    pendingEvents: 3,
  });
});
afterEach(() => {
  stopVaultBackupObserver();
  clearLocalBackupTarget();
  Object.assign(vaultBackupSyncSeams, original);
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function observeDrain() {
  return vi.spyOn(vaultBackupSyncSeams, "drainWebhookPending");
}
it("observes initial and interval drain rejection without changing previous success or clearing pending work", async () => {
  const failure = new Error("No current App credential");
  const drain = observeDrain().mockRejectedValue(failure);
  const push = vi.spyOn(vaultBackupSyncSeams, "putContents");
  const previous = target();
  const stop = startVaultBackupObserver();
  await vi.advanceTimersByTimeAsync(0);
  expect(drain).toHaveBeenCalledTimes(1);
  expect(target()).toEqual(previous);
  await vi.advanceTimersByTimeAsync(30000);
  expect(drain).toHaveBeenCalledTimes(2);
  expect(push).not.toHaveBeenCalled();
  expect(target()).toEqual(previous);
  stop();
  await vi.advanceTimersByTimeAsync(30000);
  expect(drain).toHaveBeenCalledTimes(2);
});
it("leaves explicit manual drain failure rejectable", async () => {
  const failure = new Error("Provider rejected branch polling");
  observeDrain().mockRejectedValue(failure);
  const previous = target();
  await expect(drainBackupWebhooks()).rejects.toBe(failure);
  expect(target()).toEqual(previous);
});
it("continues the normal poll schedule after a refusal without inventing a write", async () => {
  const drain = observeDrain()
    .mockRejectedValueOnce(new Error("temporary refusal"))
    .mockResolvedValue(0);
  const push = vi.spyOn(vaultBackupSyncSeams, "putContents");
  const previous = target();
  startVaultBackupObserver();
  await vi.advanceTimersByTimeAsync(30000);
  expect(drain).toHaveBeenCalledTimes(2);
  expect(push).not.toHaveBeenCalled();
  expect(target()).toEqual(previous);
});

it("notifies manual listeners without duplicating the explicitly owned dispatch", async () => {
  // This event-port unit fixture carries no genuine-session or provider proof.
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
    ...vaultStore.getSnapshot(),
    tomb: "personal",
  });
  const put = vi.fn(async () => ({ commitSha: "b".repeat(40) }));
  Object.assign(vaultBackupSyncSeams, {
    putContents: put,
    sealedEnvelopeJson: () => "{}",
    resolveCredentials: () => ({
      appId: "unit-owner",
      pem: "unit-operation-port",
    }),
  });
  const listener = vi.fn();
  const unsubscribe = subscribeBackupSyncEvents(listener);
  try {
    const before = target();
    publishBackupSyncEvent("manual");
    await vi.advanceTimersByTimeAsync(0);
    expect(listener).toHaveBeenCalledExactlyOnceWith({ reason: "manual" });
    expect(put).not.toHaveBeenCalled();
    expect(target()).toEqual(before);
    await vaultBackupObserverSeams.runSync("manual");
    expect(put).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
  }
});
