/** @vitest-environment node */

import { afterEach, describe, expect, it } from "vitest";
import { memoryOpfs } from "./memory-opfs-init.mjs";

function setNavigator(nav) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    writable: true,
    value: nav,
  });
}

function resetOpfs() {
  if (globalThis.__opfsFallbackWatch) {
    clearInterval(globalThis.__opfsFallbackWatch);
  }
  delete globalThis.__opfsFallbackWatch;
  delete globalThis.__opfsFallbackInstalled;
  delete globalThis.__opfsMode;
  delete globalThis.__opfsNativeError;
  delete globalThis.navigator;
}

afterEach(resetOpfs);

function storageOnPrototype() {
  let current = null;
  const proto = {};
  Object.defineProperty(proto, "storage", {
    configurable: true,
    enumerable: true,
    get() {
      return current;
    },
  });
  const nav = Object.create(proto);
  setNavigator(nav);
  return {
    nav,
    expose(storage) {
      current = storage;
    },
    manager(directory) {
      const managerProto = {};
      const manager = Object.create(managerProto);
      managerProto.getDirectory =
        directory ??
        (() =>
          Promise.reject(new DOMException("UnknownError", "UnknownError")));
      return manager;
    },
  };
}

describe("memoryOpfs", () => {
  it("patches StorageManager when navigator.storage is already there", () => {
    const managerProto = {};
    const manager = Object.create(managerProto);
    managerProto.getDirectory = () =>
      Promise.reject(new DOMException("UnknownError", "UnknownError"));
    const proto = { storage: manager };
    const nav = Object.create(proto);
    setNavigator(nav);
    memoryOpfs();
    expect(globalThis.__opfsFallbackInstalled).toBe(true);
    expect(nav.storage).toBe(manager);
    expect(managerProto.getDirectory.name).toBe("getDirectory");
    expect(manager.getDirectory).toBe(managerProto.getDirectory);
  });

  it("installs a memory shim when storage is missing and adopts it later", () => {
    const late = storageOnPrototype();
    memoryOpfs();
    expect(globalThis.__opfsFallbackInstalled).toBe(true);
    expect(typeof late.nav.storage.getDirectory).toBe("function");
    const manager = late.manager();
    const native = manager.getDirectory;
    late.expose(manager);
    expect(late.nav.storage).toBe(manager);
    expect(globalThis.__opfsFallbackInstalled).toBe(true);
    expect(manager.getDirectory).not.toBe(native);
    expect(manager.getDirectory.name).toBe("getDirectory");
  });
});
