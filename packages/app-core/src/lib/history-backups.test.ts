/** @vitest-environment jsdom */
import { overlapCast } from "@opensesame/os-domain";
import {
  IDBFactory as MemoryIDBFactory,
  IDBObjectStore as MemoryIDBObjectStore,
} from "fake-indexeddb";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { deferred } from "./__tests__/deferred.js";
import { fakeIndexedDb, rawRows } from "./at-rest/fake-idb.test-support.js";
import { atRestReady, forgetAtRestKeyForTest } from "./at-rest/key.js";
import {
  putHistoryAccount,
  resetHistoryBackupMemory,
} from "./history-backup-idb.js";
import {
  ACCOUNTS,
  DB_VERSION,
  ENTRIES,
  bindLegacyHistoryStore,
  idbReq,
  legacyHistoryStore,
  resetLegacyHistorySweep,
} from "./history-backup-legacy.js";
import {
  HISTORY_BACKUP_GROUPS,
  isHistorySelected,
  loadHistorySelections,
  toggleHistoryProvider,
} from "./history-backups.js";
import { loadSettings, saveSettings } from "./settings.js";
import {
  haltStorageWrites,
  resumeStorageWritesForTest,
} from "./storage-halt.js";
import { HISTORY_BACKUP_DATABASE } from "./storage-ownership.js";

beforeEach(resetHistoryBackupMemory);

describe("history backups", () => {
  beforeEach(() => {
    const current = loadSettings();
    saveSettings({
      ...current,
      capabilityConnectors: {
        ...current.capabilityConnectors,
        history: { providerId: "github" },
      },
    });
  });

  it("offers git remotes only", () => {
    expect(HISTORY_BACKUP_GROUPS.map((group) => group.id)).toEqual(["git"]);
    expect(HISTORY_BACKUP_GROUPS[0]?.providerIds).toEqual([
      "github",
      "password-store",
      "gitlab",
      "bitbucket",
      "codeberg",
      "origin",
      "git",
    ]);
  });

  it("refuses a provider that is not a git remote", async () => {
    await expect(toggleHistoryProvider("supabase")).rejects.toThrow(
      /unknown history provider/,
    );
  });

  it("multi-selects git remotes", async () => {
    await toggleHistoryProvider("password-store");
    await toggleHistoryProvider("gitlab");
    const ids = loadHistorySelections().map((row) => row.providerId);
    expect(ids).toEqual(["github", "password-store", "gitlab"]);
  });

  it("lets the last history remote turn off", async () => {
    expect(isHistorySelected("github")).toBe(true);
    await toggleHistoryProvider("github");
    expect(loadHistorySelections()).toEqual([]);
    expect(isHistorySelected("github")).toBe(false);
  });
});

type PutRequest = {
  onsuccess?: () => void;
  onerror?: () => void;
  error: Error;
};

describe("history backup IndexedDB failures", () => {
  it("propagates a failed IndexedDB write instead of falling back to memory", async () => {
    // The maintained fixture dispatches real transaction-complete tasks for
    // the preceding migration reads; only this explicit write is made to fail.
    const originalPut = MemoryIDBObjectStore.prototype.put;
    const quota = vi
      .spyOn(MemoryIDBObjectStore.prototype, "put")
      .mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof originalPut>
      ) {
        if (
          this.transaction.db.name !== HISTORY_BACKUP_DATABASE ||
          this.name !== ACCOUNTS
        )
          return originalPut.apply(this, args);
        const put: PutRequest = { error: new Error("quota exceeded") };
        queueMicrotask(() => put.onerror?.());
        return overlapCast<PutRequest, IDBRequest<IDBValidKey>>(put);
      });
    configureHost(createTestHost({ indexedDB: new MemoryIDBFactory() }));
    try {
      await expect(
        putHistoryAccount({
          id: "acct_1",
          providerId: "postgres",
          anonToken: "token",
          claimState: "provisional",
          createdAt: new Date().toISOString(),
        }),
      ).rejects.toThrow("quota exceeded");
    } finally {
      quota.mockRestore();
      configureHost(createTestHost());
    }
  });
});

describe("legacy history plaintext sweep", () => {
  beforeEach(resetLegacyHistorySweep);
  afterEach(() => {
    resetLegacyHistorySweep();
    configureHost(createTestHost());
  });

  it("retries after a failed seal and latches only once the swap succeeded", async ({
    onTestFinished,
  }) => {
    const indexedDB = new MemoryIDBFactory();
    configureHost(createTestHost({ indexedDB }));
    const open = indexedDB.open(HISTORY_BACKUP_DATABASE, DB_VERSION);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(ACCOUNTS, { keyPath: "id" });
      open.result.createObjectStore(ENTRIES, { keyPath: "id" });
    };
    const db = await idbReq(open);
    onTestFinished(() => db.close());
    const account = {
      id: "acct_1",
      providerId: "github",
      anonToken: "token",
      claimState: "provisional",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    await idbReq(
      db.transaction(ACCOUNTS, "readwrite").objectStore(ACCOUNTS).add(account),
    );
    const stored = () =>
      idbReq(db.transaction(ACCOUNTS).objectStore(ACCOUNTS).get(account.id));

    // A duplicate insert makes IndexedDB reject the first replacement and abort its transaction.
    const put = vi
      .spyOn(MemoryIDBObjectStore.prototype, "put")
      .mockImplementationOnce(MemoryIDBObjectStore.prototype.add);
    onTestFinished(() => {
      put.mockRestore();
    });
    await expect(legacyHistoryStore.listAccounts()).resolves.toBeUndefined();
    expect(await stored()).toStrictEqual(account);

    const accounts = await legacyHistoryStore.listAccounts();
    expect(accounts?.map((row) => row.id)).toEqual(["acct_1"]);
    expect(await stored()).toMatchObject({ sealed: expect.any(String) });
  });
});

/** Real legacy encryption over the existing IDB fixture; only actual open completion is held. */

const releases: (() => void)[] = [];
const tasks: Promise<unknown>[] = [];
const account = {
  id: "owned-legacy-account",
  providerId: "neon",
  anonToken: "never-retarget-this-credential",
  claimState: "provisional" as const,
  createdAt: "2026-10-24T00:00:00Z",
};
async function originalStore(held = false) {
  onTestFinished(async () => {
    for (const release of releases.splice(0)) release();
    await Promise.allSettled(tasks.splice(0));
    resumeStorageWritesForTest();
    resetLegacyHistorySweep();
    forgetAtRestKeyForTest();
    configureHost(createTestHost());
    vi.restoreAllMocks();
  });

  resetLegacyHistorySweep();
  forgetAtRestKeyForTest();
  const db = fakeIndexedDb();
  const gate = deferred();
  const seen = deferred();
  const open = db.factory.open.bind(db.factory);
  if (held)
    vi.spyOn(db.factory, "open").mockImplementation((...args) => {
      const request = open(...args);
      let callback: IDBOpenDBRequest["onsuccess"] = null;
      Object.defineProperty(request, "onsuccess", {
        get: () => () => {
          seen.resolve();
          void gate.promise.then(() =>
            callback?.call(request, new Event("success")),
          );
        },
        set: (next: IDBOpenDBRequest["onsuccess"]) => {
          callback = next;
        },
      });
      return request;
    });
  releases.push(gate.resolve);
  configureHost(createTestHost({ indexedDB: db.factory }));
  await atRestReady();
  let current = true;
  const store = bindLegacyHistoryStore(() => {
    if (!current) throw new Error("Original history owner ended");
  });
  return {
    ...db,
    store,
    gate,
    seen,
    end: () => {
      current = false;
    },
  };
}
function put(store: Awaited<ReturnType<typeof originalStore>>["store"]) {
  const task = store.putAccount({ ...account });
  tasks.push(task.catch(() => undefined));
  return task;
}
async function heldWrite() {
  const original = await originalStore(true);
  const task = put(original.store);
  await original.seen.promise;
  return {
    original,
    async expectRefusal(message = "history storage operation ended") {
      const refused = expect(task).rejects.toThrow(message);
      original.gate.resolve();
      await refused;
      expect(
        rawRows(original.databases, HISTORY_BACKUP_DATABASE, "accounts"),
      ).toEqual([]);
    },
  };
}
it("writes the actual seal through its bound store and cold-reads it through the original public API", async () => {
  const original = await originalStore();
  await expect(put(original.store)).resolves.toBe(true);
  const sealed = rawRows(
    original.databases,
    HISTORY_BACKUP_DATABASE,
    "accounts",
  );
  expect(sealed).toHaveLength(1);
  expect(sealed[0]?.sealed).toEqual(expect.any(String));
  expect(JSON.stringify(sealed)).not.toContain(account.anonToken);
  resetLegacyHistorySweep();
  expect(await legacyHistoryStore.getAccount(account.id)).toEqual(account);
});
it("cannot read a newly configured database after the original real IDB open is held", async () => {
  const { expectRefusal } = await heldWrite();
  const replacement = fakeIndexedDb();
  configureHost(createTestHost({ indexedDB: replacement.factory }));
  await expectRefusal();
  expect(replacement.databases.size).toBe(0);
});
it("cannot adopt a replacement device key across the held original open", async () => {
  const { expectRefusal } = await heldWrite();
  forgetAtRestKeyForTest();
  await atRestReady();
  await expectRefusal();
});
it("honors the original operation cancellation after its real database answered", async () => {
  const { original, expectRefusal } = await heldWrite();
  original.end();
  await expectRefusal("Original history owner ended");
});
it("cannot recreate rows after writes halt while open completion is held", async () => {
  const { expectRefusal } = await heldWrite();
  haltStorageWrites();
  await expectRefusal();
});
