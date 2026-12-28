/** @vitest-environment jsdom */

import { mintVaultKey } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../test-host.js";
import { ensureDefaultAccess } from "./local-access-bootstrap.js";
import { changeLocalDirectory } from "./local-directory-admin.js";
import { ensureOwnerPerson } from "./local-directory-bootstrap.js";
import { mintGuestSessionPerson } from "./local-guest.js";
import { listLocalShares } from "./local-share-grants.js";
import {
  createVaultSession,
  listVaultSessions,
  redeemVaultSessionCode,
  restartVaultSession,
  startVaultSession,
  stopVaultSession,
} from "./local-vault-sessions.js";
import { vaultStore } from "./vault/store.js";
import { lockAllTombs, unlockTomb } from "./vfs.js";

let tomb: string;

beforeEach(async () => {
  tomb = `vault-session-${crypto.randomUUID()}`;
  unlockTomb(tomb, (await mintVaultKey()).vaultKey);
  const queues = new Map<string, Promise<void>>();
  vi.stubGlobal("navigator", {
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0",
    locks: {
      // Per-name queues, as Web Locks holds distinct names concurrently.
      request: <T>(name: string, run: () => Promise<T>) => {
        const result = (queues.get(name) ?? Promise.resolve()).then(run);
        queues.set(
          name,
          result.then(
            () => undefined,
            () => undefined,
          ),
        );
        return result;
      },
    },
  });
  vi.stubGlobal("location", {
    origin: "http://localhost:5180",
    href: "http://localhost:5180/",
  });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
    status: "unlocked",
    guest: false,
    header: null,
    items: [],
    folders: [],
    prefs: {
      autoLockMinutes: 0,
      lockOnHide: false,
      signOutOnLock: false,
      clipboardClearSeconds: 30,
      theme: "system",
    },
    lockedOutUntil: null,
    failedAttempts: 0,
    awaitingSecondStep: false,
    durable: true,
    tomb,
  });
  await ensureDefaultAccess(tomb);
});

afterEach(() => {
  lockAllTombs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("local vault sessions", () => {
  it("starts with a join code, issues grants, stop revokes, restart reissues", async () => {
    const guest = mintGuestSessionPerson();
    const directory = await ensureOwnerPerson(tomb, "Ada");
    await changeLocalDirectory(tomb, directory.revision, {
      action: "create",
      kind: "person",
      name: guest.name,
      id: guest.id,
    });
    const session = await createVaultSession(tomb, {
      label: "Pairing",
      durationSeconds: 3600,
      start: true,
      grants: [
        {
          subject: { kind: "accessRole", role: "guest" },
          resourceKind: "vault",
          resourceId: tomb,
          resourceLabel: "this vault",
          policy: "open",
        },
        {
          subject: { kind: "principal", principalId: guest.id },
          resourceKind: "item",
          resourceId: "row-1",
          resourceLabel: "Row one",
          policy: "read",
        },
      ],
    });
    expect(session.status).toBe("running");
    expect(session.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    expect(session.boundTomb).toBe(tomb);

    const runningShares = await listLocalShares(tomb);
    expect(
      runningShares.filter((share) => share.sessionId === session.id).length,
    ).toBeGreaterThan(0);

    await stopVaultSession(tomb, session.id);
    expect(
      (await listLocalShares(tomb)).filter(
        (share) => share.sessionId === session.id,
      ),
    ).toHaveLength(0);

    const restarted = await restartVaultSession(tomb, session.id);
    expect(restarted.status).toBe("running");
    expect(restarted.code).toBe(session.code);
    expect(
      (await listLocalShares(tomb)).some(
        (share) => share.sessionId === session.id,
      ),
    ).toBe(true);
  });

  it("serializes two concurrent session creates", async () => {
    const input = (label: string) => ({
      label,
      durationSeconds: 3600,
      grants: [
        {
          subject: { kind: "accessRole" as const, role: "guest" as const },
          resourceKind: "vault" as const,
          resourceId: tomb,
          resourceLabel: "this vault",
          policy: "open",
        },
      ],
    });
    await Promise.all([
      createVaultSession(tomb, input("First")),
      createVaultSession(tomb, input("Second")),
    ]);
    expect((await listVaultSessions(tomb)).map((row) => row.label)).toEqual([
      "First",
      "Second",
    ]);
  });

  it("rejects an over-long grant before it can corrupt the ledger", async () => {
    await expect(
      createVaultSession(tomb, {
        label: "Too long",
        durationSeconds: 3600,
        grants: [
          {
            subject: { kind: "accessRole", role: "guest" },
            resourceKind: "vault",
            resourceId: tomb,
            resourceLabel: "x".repeat(129),
            policy: "open",
          },
        ],
      }),
    ).rejects.toThrow(/valid grant/u);
    expect(await listVaultSessions(tomb)).toEqual([]);
  });

  it("rejects sessions bound to another tomb or reusing an id or code", async () => {
    const guest = mintGuestSessionPerson();
    const directory = await ensureOwnerPerson(tomb, "Ada");
    await changeLocalDirectory(tomb, directory.revision, {
      action: "create",
      kind: "person",
      name: guest.name,
      id: guest.id,
    });
    const session = await createVaultSession(tomb, {
      label: "Pairing",
      durationSeconds: 3600,
      grants: [
        {
          subject: { kind: "accessRole", role: "guest" },
          resourceKind: "vault",
          resourceId: tomb,
          resourceLabel: "this vault",
          policy: "open",
        },
      ],
    });
    const { writeFile } = await import("./vfs.js");
    const write = <Row>(rows: readonly Row[]) =>
      writeFile(
        tomb,
        "config/vault-sessions",
        new TextEncoder().encode(
          JSON.stringify({ version: 1, sessions: rows }),
        ),
      );
    await write([{ ...session, boundTomb: "another-vault" }]);
    await expect(listVaultSessions(tomb)).rejects.toThrow(/invalid/i);
    await write([session, { ...session }]);
    await expect(listVaultSessions(tomb)).rejects.toThrow(/invalid/i);
  });

  it("redeems a running session code for a principal mid-run", async () => {
    const guest = mintGuestSessionPerson();
    const directory = await ensureOwnerPerson(tomb, "Ada");
    await changeLocalDirectory(tomb, directory.revision, {
      action: "create",
      kind: "person",
      name: guest.name,
      id: guest.id,
    });
    const session = await createVaultSession(tomb, {
      label: "Join me",
      durationSeconds: 3600,
      start: true,
      grants: [
        {
          subject: { kind: "accessRole", role: "guest" },
          resourceKind: "vault",
          resourceId: tomb,
          resourceLabel: "this vault",
          policy: "open",
        },
      ],
    });
    await stopVaultSession(tomb, session.id);
    await startVaultSession(tomb, session.id);
    const joined = await redeemVaultSessionCode(
      tomb,
      session.code.toLowerCase(),
      guest.id,
    );
    expect(joined.status).toBe("running");
    expect(
      (await listLocalShares(tomb)).some(
        (share) =>
          share.sessionId === session.id &&
          share.principalId === guest.id &&
          share.resourceKind === "vault",
      ),
    ).toBe(true);
  });
});
