import { createHash, randomUUID } from "node:crypto";
import { link, open, readFile, rename, stat, unlink } from "node:fs/promises";

/** An unreadable lease this old was cut short by a crash, not still being written. */
const TORN_LEASE_MS = 60_000;
const OWNER = /^([1-9]\d*)(?: (\S+) [a-f0-9-]{36})?$/;

type Owner = Readonly<{ pid: number; born: string | undefined }>;

/**
 * Create `filename` with its whole contents or not at all. Returns false when
 * it already exists; no reader can ever see it empty or half written.
 */
export async function createWhole(
  filename: string,
  contents: string | Uint8Array,
): Promise<boolean> {
  const draft = await writeDraft(filename, contents);
  try {
    await link(draft, filename);
    return true;
  } catch (error) {
    if (error instanceof Error && hasCode(error, "EEXIST")) return false;
    throw error;
  } finally {
    await unlink(draft).catch(() => {});
  }
}

/**
 * Take the lease at `filename`, replacing one whose owner has exited.
 *
 * Replacing is itself done under a lease named after the exact dead lease, so
 * of several contenders that saw the same dead owner only one can replace it,
 * and none can remove the live lease that a faster contender just took.
 */
export async function acquireLease(filename: string): Promise<void> {
  for (;;) {
    if (await createWhole(filename, await leaseContents())) return;
    const found = await readLease(filename);
    if (found === undefined) continue;
    if (!(await isAbandoned(filename, found)))
      throw new Error("Another journal writer holds the run lease");
    if (await replaceAbandoned(filename, found)) return;
  }
}

export async function releaseLease(filename: string): Promise<void> {
  await unlink(filename).catch(() => {});
}

async function replaceAbandoned(
  filename: string,
  abandoned: string,
): Promise<boolean> {
  const tag = createHash("sha256").update(abandoned).digest("hex").slice(0, 16);
  const takeover = `${filename}.${tag}`;
  await acquireLease(takeover);
  try {
    if ((await readLease(filename)) !== abandoned) return false;
    await rename(await writeDraft(filename, await leaseContents()), filename);
    return true;
  } finally {
    await releaseLease(takeover);
  }
}

async function isAbandoned(filename: string, text: string): Promise<boolean> {
  const owner = parseOwner(text);
  if (owner === undefined) return isTorn(filename, text);
  if (!isRunning(owner.pid)) return true;
  // The number may have been reused since: compare when the process started.
  const born = await processBirth(owner.pid);
  return owner.born !== undefined && born !== undefined && owner.born !== born;
}

async function isTorn(filename: string, text: string): Promise<boolean> {
  if (text !== "") throw new Error("Journal writer lease is invalid");
  try {
    return Date.now() - (await stat(filename)).mtimeMs > TORN_LEASE_MS;
  } catch (error) {
    if (error instanceof Error && hasCode(error, "ENOENT")) return false;
    throw error;
  }
}

function parseOwner(text: string): Owner | undefined {
  const match = OWNER.exec(text);
  if (match === null) return undefined;
  const born = match[2] === "-" ? undefined : match[2];
  return { pid: Number(match[1]), born };
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists and belongs to someone else.
    return !(error instanceof Error && hasCode(error, "ESRCH"));
  }
}

/** Boot and start time of a process where the kernel publishes them (Linux). */
async function processBirth(pid: number): Promise<string | undefined> {
  try {
    const [boot, status] = await Promise.all([
      readFile("/proc/sys/kernel/random/boot_id", "utf8"),
      readFile(`/proc/${pid}/stat`, "utf8"),
    ]);
    // Fields after the parenthesised command name; start time is field 22.
    const started = status.slice(status.lastIndexOf(")") + 2).split(" ")[19];
    return started === undefined ? undefined : `${boot.trim()}/${started}`;
  } catch {
    return undefined;
  }
}

async function leaseContents(): Promise<string> {
  const born = (await processBirth(process.pid)) ?? "-";
  return `${process.pid} ${born} ${randomUUID()}`;
}

async function readLease(filename: string): Promise<string | undefined> {
  try {
    return await readFile(filename, "utf8");
  } catch (error) {
    if (error instanceof Error && hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
}

async function writeDraft(
  filename: string,
  contents: string | Uint8Array,
): Promise<string> {
  const draft = `${filename}.${randomUUID()}.tmp`;
  const file = await open(draft, "wx", 0o600);
  try {
    await file.writeFile(contents);
    await file.sync();
  } finally {
    await file.close();
  }
  return draft;
}

export function hasCode(error: Error, code: string): boolean {
  return "code" in error && error.code === code;
}
