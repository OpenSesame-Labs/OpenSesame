/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unlockedSnapshot } from "./__tests__/identity-session-support.js";
import {
  ensureGithubAccessGrant,
  loadGithubInstallationSnapshot,
} from "./github-installation-access.js";
import {
  claimGuestConnection,
  clearGuestConnections,
  guestClaimedConnections,
  visibleToGuest,
} from "./guest-connections.js";
import {
  assertNotGuestSession,
  isGuestSession,
  memberSurfaceBlockedReason,
} from "./guest-isolation.js";
import {
  clearGuestSessionPerson,
  mintGuestSessionPerson,
} from "./local-guest.js";
import { vaultStore } from "./vault/store.js";
import { GUEST_TOMB } from "./vfs.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function mockGuestVault() {
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue(
    unlockedSnapshot({ tomb: GUEST_TOMB, guest: true, durable: false }),
  );
}

it("treats an ephemeral guest session as blocked from member surfaces", () => {
  mockGuestVault();
  expect(isGuestSession()).toBe(true);
  expect(memberSurfaceBlockedReason()).toMatch(/separate vault/i);
  expect(() => assertNotGuestSession("touch member grants")).toThrow(
    /Guests cannot/,
  );
});

it("does not load Host installs or mint grants for a guest session", async () => {
  mockGuestVault();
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
describe("guest-connections isolation", () => {
  beforeEach(() => {
    clearGuestSessionPerson();
    clearGuestConnections();
    try {
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
  });

  it("keeps connector claims on the Guest N who claimed them", () => {
    const connections = [
      { connectionId: "conn-a" },
      { connectionId: "conn-b" },
    ];
    function claim(connectionId: string) {
      claimGuestConnection(connectionId);
      expect([...guestClaimedConnections()]).toEqual([connectionId]);
      expect(visibleToGuest(connections, true)).toEqual([{ connectionId }]);
    }
    const first = mintGuestSessionPerson();
    claim("conn-a");
    const second = mintGuestSessionPerson();
    expect(second.id).not.toBe(first.id);
    clearGuestConnections();
    expect([...guestClaimedConnections()]).toEqual([]);
    claim("conn-b");
  });
});
