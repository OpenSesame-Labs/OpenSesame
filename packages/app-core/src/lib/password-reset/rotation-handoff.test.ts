import { createItem } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../__tests__/deferred.js";
import type { RotationEvent } from "../vault/rotation-queue.js";
import {
  dispatchPasswordResetRotation,
  passwordResetHandOffSeams,
} from "./rotation-handoff.js";
import {
  clearVaultResetRunsForTest,
  setVaultResetRunPhase,
  vaultResetRunFor,
} from "./vault-run-tracker.js";

const event: RotationEvent = {
  id: "e1",
  scope: "personal",
  itemId: "item-1",
  typeId: "account",
  reason: "manual",
  queuedAt: "2026-10-27T00:00:00.000Z",
  dueAt: "2026-10-27T00:00:00.000Z",
  state: "queued",
  detail: null,
};

beforeEach(() => clearVaultResetRunsForTest());
afterEach(() => {
  passwordResetHandOffSeams.handOff = null;
});
function mailItem() {
  const item = createItem("account", "Mail");
  item.id = "item-1";
  item.uris = [{ id: "u1", uri: "https://mail.example.test", match: "domain" }];
  return item;
}
describe("dispatchPasswordResetRotation", () => {
  it("marks needs-you when the hand-off is refused", async () => {
    passwordResetHandOffSeams.handOff = vi.fn(async () => false);
    const result = await dispatchPasswordResetRotation(event, mailItem());
    expect(result.ok).toBe(false);
    expect(vaultResetRunFor("personal", "item-1")?.phase).toBe("needs-you");
  });

  it("refuses a second dispatch while in progress", async () => {
    const accepted = deferred<boolean>();
    passwordResetHandOffSeams.handOff = vi.fn(() => accepted.promise);
    const item = mailItem();
    const first = dispatchPasswordResetRotation(event, item);
    const second = await dispatchPasswordResetRotation(event, item);
    accepted.resolve(true);
    expect(second.ok).toBe(false);
    await first;
  });

  it("refuses another dispatch while an accepted run needs takeover", async () => {
    setVaultResetRunPhase(
      "personal",
      "item-1",
      "needs-you",
      "captcha",
      new Date(),
      "job-7",
    );
    const handOff = vi.fn(async () => true);
    passwordResetHandOffSeams.handOff = handOff;
    expect((await dispatchPasswordResetRotation(event, mailItem())).ok).toBe(
      false,
    );
    expect(handOff).not.toHaveBeenCalled();
    expect(vaultResetRunFor("personal", "item-1")?.runId).toBe("job-7");
  });

  it("clears the failed job ID while a retry is pending", async () => {
    setVaultResetRunPhase(
      "personal",
      "item-1",
      "failed",
      "failed",
      new Date(),
      "job-old",
    );
    const accepted = deferred<{ accepted: boolean; jobId: string }>();
    passwordResetHandOffSeams.handOff = vi.fn(() => accepted.promise);
    const retry = dispatchPasswordResetRotation(event, mailItem());
    expect(vaultResetRunFor("personal", "item-1")).toMatchObject({
      phase: "in-progress",
      runId: null,
    });
    accepted.resolve({ accepted: true, jobId: "job-new" });
    expect((await retry).ok).toBe(true);
    expect(vaultResetRunFor("personal", "item-1")?.runId).toBe("job-new");
  });

  it("stays in-progress with the job id when the hand-off accepts", async () => {
    passwordResetHandOffSeams.handOff = vi.fn(async () => ({
      accepted: true,
      jobId: "job-7",
    }));
    const result = await dispatchPasswordResetRotation(event, mailItem());
    expect(result).toEqual({ ok: true });
    const run = vaultResetRunFor("personal", "item-1");
    expect(run?.phase).toBe("in-progress");
    expect(run?.runId).toBe("job-7");
  });
});

describe("vault reset run tracker", () => {
  it("clears done runs and keeps active phases", () => {
    setVaultResetRunPhase("personal", "a", "in-progress", null);
    expect(vaultResetRunFor("personal", "a")?.phase).toBe("in-progress");
    setVaultResetRunPhase("personal", "a", "done", null);
    expect(vaultResetRunFor("personal", "a")).toBeNull();
  });
});
