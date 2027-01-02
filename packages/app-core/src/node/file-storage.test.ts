import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { configureHost, host } from "../host.js";
import * as hidden from "../lib/show-hidden.js";
import { createMemoryStorage } from "../memory-storage.js";
import { createTestHost } from "../test-host.js";
import { createFileStorage } from "./file-storage.js";
import { createNodeHost } from "./host.js";

function storagePath(folder = "") {
  const dir = fs.mkdtempDisposableSync(
    join(tmpdir(), "app-core-file-storage-"),
  );
  onTestFinished(() => dir.remove());
  return join(dir.path, folder, "local-storage.json");
}

describe("createMemoryStorage", () => {
  it("behaves like Web Storage", () => {
    const store = createMemoryStorage([["seed", "1"]]);
    expect(store.getItem("seed")).toBe("1");
    store.setItem("a", "x");
    expect(store.length).toBe(2);
    expect(store.key(1)).toBe("a");
    expect(store.key(2)).toBeNull();
    store.removeItem("seed");
    expect(store.getItem("seed")).toBeNull();
    expect(store.length).toBe(1);
  });

  it("keeps separate stores apart", () => {
    const one = createMemoryStorage();
    const two = createMemoryStorage();
    one.setItem("k", "v");
    expect(two.getItem("k")).toBeNull();
  });
});

it("is off until a person asks, then remembers and tells listeners", () => {
  const previous = host();
  onTestFinished(() => configureHost(previous));
  for (const local of [
    createMemoryStorage(),
    createFileStorage(storagePath()),
  ]) {
    configureHost(createTestHost({ storage: { local } }));
    expect(hidden.loadShowHidden()).toBe(false);
    const heard = vi.fn();
    const stop = hidden.subscribeShowHidden(heard);
    try {
      hidden.saveShowHidden(true);
      expect(hidden.loadShowHidden()).toBe(true);
      expect(hidden.showHiddenSnapshot()).toBe(true);
      expect(heard).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      hidden.saveShowHidden(false);
    }
    expect(heard).toHaveBeenCalledTimes(1);
    expect(hidden.showHiddenSnapshot()).toBe(false);
  }
});

describe("createFileStorage", () => {
  it("persists across instances", () => {
    const path = storagePath("nested");
    const first = createFileStorage(path);
    first.setItem("opensesame.a", "1");
    first.setItem("opensesame.b", "2");
    first.removeItem("opensesame.a");
    const second = createFileStorage(path);
    expect(second.getItem("opensesame.a")).toBeNull();
    expect(second.getItem("opensesame.b")).toBe("2");
    expect(second.length).toBe(1);
  });

  it.skipIf(process.platform === "win32")(
    "writes owner-only files in an owner-only directory",
    () => {
      const path = storagePath("state");
      createFileStorage(path).setItem("k", "v");
      expect(fs.statSync(path).mode & 0o777).toBe(0o600);
      expect(fs.statSync(dirname(path)).mode & 0o777).toBe(0o700);
    },
  );

  it("leaves no temporary file behind", () => {
    const path = storagePath();
    createFileStorage(path).setItem("k", "v");
    expect(JSON.parse(fs.readFileSync(path, "utf8"))).toEqual({ k: "v" });
    expect(() => fs.statSync(`${path}.${process.pid}.tmp`)).toThrow();
  });

  it("ignores non-string entries a hand-edited file may hold", () => {
    const path = storagePath();
    fs.writeFileSync(path, JSON.stringify({ ok: "1", bad: 2 }));
    const store = createFileStorage(path);
    expect(store.getItem("ok")).toBe("1");
    expect(store.getItem("bad")).toBeNull();
  });
});

describe("createNodeHost", () => {
  it("stores under the state directory and has no page", () => {
    const path = storagePath();
    const host = createNodeHost({ stateDir: dirname(path) });
    host.storage?.local?.setItem("k", "v");
    expect(fs.readFileSync(path, "utf8")).toContain('"k":"v"');
    expect(host.page).toBeUndefined();
    expect(host.worker).toBeUndefined();
    expect(host.environment?.online).toBe(true);
  });
});
