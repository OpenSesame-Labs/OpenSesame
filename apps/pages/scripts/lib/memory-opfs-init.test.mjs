import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memoryOpfs } from "./memory-opfs-init.mjs";

const nativeGate = {
  fail: true,
  calls: 0,
  root: { kind: "native-root" },
};

function StorageManager() {}
StorageManager.prototype.getDirectory = async function getDirectory() {
  nativeGate.calls += 1;
  if (nativeGate.fail) throw new DOMException("no opfs", "UnknownError");
  return nativeGate.root;
};

const previousNavigator = globalThis.navigator;

beforeAll(() => {
  delete globalThis.__opfsFallbackInstalled;
  const navigator = { storage: new StorageManager() };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    writable: true,
    value: navigator,
  });
  memoryOpfs();
});

afterAll(() => {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    writable: true,
    value: previousNavigator,
  });
  delete globalThis.__opfsFallbackInstalled;
});

async function textOf(handle) {
  return (await handle.getFile()).text();
}

describe("memory OPFS writable", () => {
  it("keeps the tail when a plain write starts at cursor 0 with keepExistingData", async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("keep-plain", { create: true });
    const created = await handle.createWritable();
    await created.write("HELLO WORLD");
    await created.close();
    const kept = await handle.createWritable({ keepExistingData: true });
    await kept.write("HI");
    await kept.close();
    expect(await textOf(handle)).toBe("HILLO WORLD");
  });

  it("keeps the tail when an unpositioned write command starts at cursor 0", async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("keep-command", { create: true });
    const created = await handle.createWritable();
    await created.write("HELLO WORLD");
    await created.close();
    const kept = await handle.createWritable({ keepExistingData: true });
    await kept.write({ type: "write", data: "HI" });
    await kept.close();
    expect(await textOf(handle)).toBe("HILLO WORLD");
  });

  it("seeks and truncates as methods without dropping the unwritten tail", async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("seek-method", { create: true });
    const created = await handle.createWritable();
    await created.write("AAAAAAAA");
    await created.seek(2);
    await created.write("BB");
    await created.truncate(6);
    await created.close();
    expect(await textOf(handle)).toBe("AABBAA");
  });

  it("applies seek and truncate write commands before the next chunk", async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("seek-command", { create: true });
    const created = await handle.createWritable();
    await created.write("HELLO WORLD");
    await created.close();
    const kept = await handle.createWritable({ keepExistingData: true });
    await kept.write({ type: "truncate", size: 5 });
    await kept.write({ type: "seek", position: 0 });
    await kept.write({ type: "write", data: "Y" });
    await kept.close();
    expect(await textOf(handle)).toBe("YELLO");
  });

  it("replaces an empty temp file so a shorter rewrite does not keep the old tail", async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("replace", { create: true });
    const created = await handle.createWritable();
    await created.write("HELLO WORLD");
    await created.close();
    const replaced = await handle.createWritable();
    await replaced.write("ZZ");
    await replaced.close();
    expect(await textOf(handle)).toBe("ZZ");
  });

  it("marks a removed subtree gone so stale handles cannot recreate files", async () => {
    const root = await navigator.storage.getDirectory();
    const sub = await root.getDirectoryHandle("removed", { create: true });
    const file = await sub.getFileHandle("stay-gone", { create: true });
    const created = await file.createWritable();
    await created.write("data");
    await created.close();
    await root.removeEntry("removed", { recursive: true });
    await expect(sub.getFileHandle("new", { create: true })).rejects.toThrow(
      /gone/,
    );
  });

  it("appends each chunk instead of keeping only the last one", async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("chunks", { create: true });
    const created = await handle.createWritable();
    await created.write("AB");
    await created.write("CD");
    await created.close();
    expect(await textOf(handle)).toBe("ABCD");
  });

  it("stays on the memory root after fallback and rememberFile when native would succeed", async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle("latched", { create: true });
    const created = await handle.createWritable();
    await created.write("kept");
    await created.close();
    const callsAfterLatch = nativeGate.calls;
    nativeGate.fail = false;
    nativeGate.root = { kind: "other-native-root" };
    const again = await navigator.storage.getDirectory();
    expect(again).toBe(root);
    expect(again).not.toBe(nativeGate.root);
    expect(nativeGate.calls).toBe(callsAfterLatch);
    expect(globalThis.__opfsMode).toBe("memory");
    const reread = await again.getFileHandle("latched");
    expect(await textOf(reread)).toBe("kept");
  });
});
