/**
 * What the encrypted-database suites share: a host over a fresh fake
 * IndexedDB, and a reader that sees exactly what reached the disk.
 */
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { configureHost } from "../../host.js";
import { createTestHost } from "../../test-host.js";
import { forgetAtRestKeyForTest } from "../at-rest/key.js";
import type { EncryptedDb } from "./db.js";
import { defineSchema } from "./schema.js";

export function freshIndexedDb(): IDBFactory {
  forgetAtRestKeyForTest();
  const factory = new IDBFactory();
  configureHost(createTestHost({ indexedDB: factory, keyRange: IDBKeyRange }));
  return factory;
}

export const receiptSchema = defineSchema({
  receipts: {
    key: "id",
    columns: {
      userId: { eq: { group: "principal" } },
      action: { eq: true },
      at: { order: { type: "time" } },
      amount: { order: { type: "int", min: 0, max: 1_000_000 } },
      note: { keyword: { prefix: 3 } },
      tags: { eq: true },
    },
  },
  sessions: {
    key: "id",
    columns: { userId: { eq: { group: "principal" } } },
  },
});

export type RawRecord = { database: string; key: IDBValidKey; value: string };

export type StoreLayout = { stores: string[]; indexes: string[] };

export type RawDisk = {
  names: string[];
  layouts: StoreLayout[];
  records: RawRecord[];
};

/** Every record of every encrypted database, as the browser holds it. */
export async function rawDisk(factory: IDBFactory): Promise<RawDisk> {
  const listed = await factory.databases();
  const names = listed.map((entry) => entry.name ?? "");
  const layouts: StoreLayout[] = [];
  const records: RawRecord[] = [];
  for (const name of names) {
    if (!name.startsWith("opensesame-edb-")) continue;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(name);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const stores = [...db.objectStoreNames];
    const tx = db.transaction(stores, "readonly");
    layouts.push({
      stores,
      indexes: stores.flatMap((store) => [...tx.objectStore(store).indexNames]),
    });
    for (const store of stores) {
      await new Promise<void>((resolve, reject) => {
        const cursorReq = tx.objectStore(store).openCursor();
        cursorReq.onerror = () => reject(cursorReq.error);
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return resolve();
          records.push({
            database: name,
            key: cursor.primaryKey,
            value: JSON.stringify(cursor.value),
          });
          cursor.continue();
        };
      });
    }
    db.close();
  }
  return { names, layouts, records };
}

type ReceiptExtras = Partial<{
  action: string;
  note: string;
  amount: number;
  tags: string[];
}>;

export const receipt = (
  id: string,
  userId: string,
  at: string,
  extra: ReceiptExtras = {},
) => ({
  id,
  userId,
  action: "approve",
  at,
  amount: 10,
  note: "",
  tags: [],
  ...extra,
});

/** Keep the seeded rows and plaintext checks in sync. */
function seedRows() {
  return {
    receipts: [
      receipt("r1", "user-alice", "2026-01-01T00:00:00Z", {
        note: "Quarterly vault review for Alice",
        tags: ["vault", "review"],
        amount: 100,
      }),
      receipt("r2", "user-bob", "2026-02-01T00:00:00Z", {
        action: "deny",
        note: "Denied: unknown device",
        amount: 5,
      }),
      receipt("r3", "user-alice", "2026-03-01T00:00:00Z", {
        note: "Vault key rotation",
        tags: ["vault"],
        amount: 50,
      }),
    ],
    sessions: [
      { id: "s1", userId: "user-alice" },
      { id: "s2", userId: "user-carol" },
    ],
  };
}

export async function seed(db: EncryptedDb): Promise<void> {
  const { receipts, sessions } = seedRows();
  for (const row of receipts) await db.put("receipts", row);
  for (const row of sessions) await db.put("sessions", row);
}

/** Match long canaries directly, short fields only as complete JSON strings. */
export function leakedSeedPlaintext(raw: string): string[] {
  const { receipts, sessions } = seedRows();
  const values = new Set([
    ...sessions.map((row) => row.userId),
    ...receipts.flatMap((row) => [row.userId, row.at, row.note]),
  ]);
  const fields = new Set([
    "receipts",
    "sessions",
    "history",
    ...sessions.map((row) => row.id),
    ...receipts.flatMap((row) => [
      ...Object.keys(row),
      row.id,
      row.action,
      ...row.tags,
    ]),
  ]);
  const text = raw.toLowerCase();
  return [
    ...values,
    ...Array.from(fields, (field) => JSON.stringify(field)),
  ].filter((value) => text.includes(value.toLowerCase()));
}

export const ids = (rows: readonly { id?: unknown }[]) =>
  rows.map((row) => row.id).sort();
