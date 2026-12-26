/**
 * Tray notice history that survives reload (ADR 0163): status outcomes only,
 * sealed at rest, no bearer fields. Ceremony prompts with claim tokens stay
 * in memory for the tab.
 */

import {
  type BoundaryValue,
  type JsonObject,
  isJsonObject,
  readString,
} from "@opensesame/os-domain";
import { maybeLocalStore } from "../ports.js";
import { atRestKeyNow, atRestReady } from "./at-rest/key.js";
import type { Notice } from "./notices.js";
import {
  installNoticePersistence,
  restorePersistedTrayNotices,
} from "./notices.js";

const STORAGE_KEY = "opensesame.tray-history";
const MAX_HISTORY = 48;

export type PersistedTrayNotice = Pick<
  Notice,
  | "id"
  | "kind"
  | "tone"
  | "title"
  | "body"
  | "ceremony"
  | "ceremonyLabel"
  | "retryLabel"
  | "open"
  | "createdAt"
>;

function statusCore(
  value: JsonObject,
): Pick<
  PersistedTrayNotice,
  "id" | "kind" | "title" | "body" | "createdAt"
> | null {
  const id = readString(value.id);
  const title = readString(value.title);
  const body = readString(value.body);
  const createdAt = readString(value.createdAt);
  if (
    readString(value.kind) !== "status" ||
    !id ||
    !title ||
    !body ||
    !createdAt
  ) {
    return null;
  }
  return { id, kind: "status", title, body, createdAt };
}

function optionalOpen(value: BoundaryValue): Notice["open"] | undefined {
  if (!isJsonObject(value)) return undefined;
  const to = readString(value.to);
  const label = readString(value.label);
  if (!to || !label) return undefined;
  return { to, label };
}

function withOptionals(
  value: JsonObject,
  entry: PersistedTrayNotice,
): PersistedTrayNotice {
  const tone = readString(value.tone);
  if (tone === "info" || tone === "warn" || tone === "err") entry.tone = tone;
  const ceremony = readString(value.ceremony);
  if (ceremony === "identity" || ceremony === "keys") entry.ceremony = ceremony;
  const ceremonyLabel = readString(value.ceremonyLabel);
  if (ceremonyLabel) entry.ceremonyLabel = ceremonyLabel;
  const retryLabel = readString(value.retryLabel);
  if (retryLabel) entry.retryLabel = retryLabel;
  const open = optionalOpen(value.open);
  if (open) entry.open = open;
  return entry;
}

function parseEntry(value: BoundaryValue): PersistedTrayNotice | null {
  if (!isJsonObject(value)) return null;
  const core = statusCore(value);
  if (!core) return null;
  return withOptionals(value, core);
}

function persistable(notice: Notice): PersistedTrayNotice | null {
  if (notice.kind !== "status") return null;
  if (notice.claimToken || notice.userCode || notice.transient) return null;
  if (notice.id === "setup.minimal.confirm") return null;
  return {
    id: notice.id,
    kind: "status",
    tone: notice.tone,
    title: notice.title,
    body: notice.body,
    ceremony: notice.ceremony,
    ceremonyLabel: notice.ceremonyLabel,
    retryLabel: notice.retryLabel,
    open: notice.open,
    createdAt: notice.createdAt,
  };
}

function readRaw(): PersistedTrayNotice[] {
  const store = maybeLocalStore();
  if (!store) return [];
  const raw = store.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    // SAFETY: sealed tray history is JSON we wrote; each row is validated in parseEntry.
    const parsed = JSON.parse(raw) as BoundaryValue;
    if (!Array.isArray(parsed)) return [];
    const kept: PersistedTrayNotice[] = [];
    for (const entry of parsed) {
      const row = parseEntry(entry);
      if (row) kept.push(row);
    }
    return kept;
  } catch {
    return [];
  }
}

function writeRaw(items: PersistedTrayNotice[]): void {
  const store = maybeLocalStore();
  if (!store) return;
  if (items.length === 0) {
    store.removeItem(STORAGE_KEY);
    return;
  }
  store.setItem(STORAGE_KEY, JSON.stringify(items.slice(-MAX_HISTORY)));
}

function mergePersisted(items: PersistedTrayNotice[]): Notice[] {
  return items.map((entry) => ({
    ...entry,
    kind: "status",
    tone: entry.tone ?? "err",
  }));
}

/** What a row says, the same however it was built or read back. */
function contentOf(row: PersistedTrayNotice): string {
  return JSON.stringify([
    row.tone ?? "err",
    row.title,
    row.body,
    row.ceremony || null,
    row.ceremonyLabel || null,
    row.retryLabel || null,
    row.open?.to || null,
    row.open?.label || null,
    row.createdAt,
  ]);
}

/**
 * Each row this tab last knew to be stored, and what it said. Tabs share one
 * history and each holds its own tray, so a tab saves only what changed in it:
 * a row another tab raised or reworded is kept as stored, a row another tab
 * dismissed is not put back, and an id this tab uses again for a new outcome
 * is saved whatever became of the old one.
 */
let known = new Map<string, string>();

function save(live: readonly Notice[]): void {
  const mine = live
    .map((notice) => persistable(notice))
    .filter((notice): notice is PersistedTrayNotice => notice !== null);
  const changed = mine.filter((row) => known.get(row.id) !== contentOf(row));
  const changedIds = new Set(changed.map(({ id }) => id));
  const mineIds = new Set(mine.map(({ id }) => id));
  const kept = readRaw().filter(
    (row) =>
      !changedIds.has(row.id) &&
      (mineIds.has(row.id) || known.get(row.id) !== contentOf(row)),
  );
  const next = [...kept, ...changed];
  next.sort(
    (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
  );
  known = new Map(mine.map((row) => [row.id, contentOf(row)]));
  writeRaw(next);
}

export function installTrayNoticePersistence(): void {
  known = new Map();
  let waiting: readonly Notice[] | null = null;
  installNoticePersistence((live) => {
    if (atRestKeyNow()) {
      save(live);
      return;
    }
    // What is stored cannot be read before the key is, and what cannot be
    // read must not be written over: the newest tray waits for the key.
    const scheduled = waiting !== null;
    waiting = live;
    if (scheduled) return;
    void atRestReady().then(() => {
      const latest = waiting;
      waiting = null;
      if (latest) save(latest);
    });
  });
}

export async function restoreTrayNoticeHistory(): Promise<void> {
  await atRestReady();
  const persisted = readRaw();
  if (persisted.length === 0) return;
  for (const row of persisted) known.set(row.id, contentOf(row));
  restorePersistedTrayNotices(mergePersisted(persisted));
}
