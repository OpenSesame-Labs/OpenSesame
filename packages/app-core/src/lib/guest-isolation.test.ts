/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { unlockedSnapshot } from "./__tests__/identity-session-support.js";
import {
  ensureGithubAccessGrant,
  loadGithubInstallationSnapshot,
} from "./github-installation-access.js";
import {
  assertNotGuestSession,
  isGuestSession,
  memberSurfaceBlockedReason,
} from "./guest-isolation.js";
import { vaultStore } from "./vault/store.js";
import { GUEST_TOMB } from "./vfs.js";

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue(
    unlockedSnapshot({ tomb: GUEST_TOMB, guest: true, durable: false }),
  );
});

it("treats an ephemeral guest session as blocked from member surfaces", () => {
  expect(isGuestSession()).toBe(true);
  expect(memberSurfaceBlockedReason()).toMatch(/separate vault/i);
  expect(() => assertNotGuestSession("touch member grants")).toThrow(
    /Guests cannot/,
  );
});

it("does not load Host installs or mint grants for a guest session", async () => {
  const snapshot = await loadGithubInstallationSnapshot(GUEST_TOMB, null);
  expect(snapshot).toEqual({
    integrations: [],
    installations: [],
    shares: [],
    ownerId: null,
    auditEvents: [],
    auditReadable: true,
  });
  await expect(ensureGithubAccessGrant(GUEST_TOMB, null)).rejects.toThrow(
    /Guests cannot/,
  );
});
