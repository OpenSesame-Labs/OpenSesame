import { overlapCast } from "@opensesame/os-domain";
import {
  mintVaultKey,
  openJson,
  sealJson,
  vaultSealBinding,
} from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureHost } from "../../host.js";
import { createTestHost } from "../../test-host.js";
import { webLocksDouble } from "../__tests__/web-locks-double.js";
import { makeOpfs } from "../duress/wipe/fake-opfs.test-support.js";
import { kvDelete, kvFileName, kvForgetAll, kvGet } from "../kv.js";
import {
  readVercelConnectAuth,
  writeVercelConnectAuth,
} from "../vercel-connect-session.js";
import {
  BODY_PATH,
  INDEX_PATH,
  PERSONAL_TOMB,
  SEAL_BOUND_MARKER_PATH,
  listDir,
  lockAllTombs,
  lockTomb,
  readFile,
  readPlaintextFile,
  tombFileKey,
  unlockTomb,
  vfsFlush,
  vfsSeams,
  writeFile,
  writePlaintextFile,
} from "../vfs.js";
import { rebindTombSeals, rekeyTomb } from "./seal-rebind.js";

describe("seal rebind keeps the sealed index across a reload", () => {
  let root: ReturnType<typeof makeOpfs>;
  beforeEach(() => {
    root = makeOpfs();
    configureHost(
      createTestHost({
        locks: webLocksDouble(),
        originFiles: async () => overlapCast(root),
      }),
    );
    kvForgetAll();
    lockAllTombs();
  });
  afterEach(async () => {
    await vfsFlush();
    lockAllTombs();
    kvForgetAll();
    vi.restoreAllMocks();
    configureHost(createTestHost());
  });

  it("loads a file written before the first unlock after sealing", async () => {
    const { vaultKey } = await mintVaultKey();
    unlockTomb(PERSONAL_TOMB, vaultKey);
    await writeFile(
      PERSONAL_TOMB,
      "config/kept",
      new TextEncoder().encode("x"),
    );
    kvForgetAll();
    await rebindTombSeals(PERSONAL_TOMB, vaultKey);
    expect(await listDir(PERSONAL_TOMB, "config")).toEqual(["config/kept"]);
  });

  it("loads indexed credentials on a cold open after binding is complete", async () => {
    const { vaultKey } = await mintVaultKey();
    unlockTomb(PERSONAL_TOMB, vaultKey);
    await writeVercelConnectAuth(PERSONAL_TOMB, { token: "prior-token" });
    await rebindTombSeals(PERSONAL_TOMB, vaultKey);
    kvForgetAll();
    await rebindTombSeals(PERSONAL_TOMB, vaultKey);
    expect(await readVercelConnectAuth(PERSONAL_TOMB)).toEqual({
      token: "prior-token",
    });
  });

  it("does not overwrite the index when its physical read fails", async () => {
    const { vaultKey } = await mintVaultKey();
    unlockTomb(PERSONAL_TOMB, vaultKey);
    await writeFile(
      PERSONAL_TOMB,
      "config/kept",
      new TextEncoder().encode("x"),
    );
    const index = kvFileName(tombFileKey(PERSONAL_TOMB, INDEX_PATH));
    const before = root.files.get(index);
    kvForgetAll();
    const get = root.getFileHandle.bind(root);
    let fail = true;
    vi.spyOn(root, "getFileHandle").mockImplementation(async (name, opts) => {
      if (name === index && fail) {
        fail = false;
        throw new Error("index unavailable");
      }
      return get(name, opts);
    });
    await expect(rebindTombSeals(PERSONAL_TOMB, vaultKey)).rejects.toThrow(
      "index unavailable",
    );
    expect(root.files.get(index)).toBe(before);
    await rebindTombSeals(PERSONAL_TOMB, vaultKey);
    expect(await listDir(PERSONAL_TOMB, "config")).toEqual(["config/kept"]);
  });

  it("keeps unrelated files available when one indexed config is corrupt", async () => {
    const { vaultKey } = await mintVaultKey();
    unlockTomb(PERSONAL_TOMB, vaultKey);
    await writeFile(
      PERSONAL_TOMB,
      "config/good",
      new TextEncoder().encode("kept"),
    );
    await writeFile(
      PERSONAL_TOMB,
      "config/bad",
      new TextEncoder().encode("broken"),
    );
    await rebindTombSeals(PERSONAL_TOMB, vaultKey);
    root.files.set(
      kvFileName(tombFileKey(PERSONAL_TOMB, "config/bad")),
      "corrupt",
    );
    kvForgetAll();
    await expect(rebindTombSeals(PERSONAL_TOMB, vaultKey)).resolves.toBe(false);
    expect(
      new TextDecoder().decode(await readFile(PERSONAL_TOMB, "config/good")),
    ).toBe("kept");
    await expect(readFile(PERSONAL_TOMB, "config/bad")).rejects.toThrow();
  });

  it("unlocks past a corrupt config on a tomb that is not yet bound", async () => {
    const { vaultKey } = await mintVaultKey();
    unlockTomb(PERSONAL_TOMB, vaultKey);
    await writeFile(
      PERSONAL_TOMB,
      "config/good",
      new TextEncoder().encode("kept"),
    );
    await writeFile(
      PERSONAL_TOMB,
      "config/bad",
      new TextEncoder().encode("broken"),
    );
    await vfsFlush();
    root.files.set(
      kvFileName(tombFileKey(PERSONAL_TOMB, "config/bad")),
      "corrupt",
    );
    kvForgetAll();
    await expect(rebindTombSeals(PERSONAL_TOMB, vaultKey)).resolves.toBe(false);
    expect(readPlaintextFile(PERSONAL_TOMB, SEAL_BOUND_MARKER_PATH)).toBeNull();
    expect(await listDir(PERSONAL_TOMB, "config")).toEqual([
      "config/bad",
      "config/good",
    ]);
    expect(
      new TextDecoder().decode(await readFile(PERSONAL_TOMB, "config/good")),
    ).toBe("kept");
  });

  it("stops a key rotation when a file on an unbound tomb cannot be loaded", async () => {
    const old = await mintVaultKey();
    const next = await mintVaultKey();
    unlockTomb(PERSONAL_TOMB, old.vaultKey);
    await writeFile(
      PERSONAL_TOMB,
      "config/good",
      new TextEncoder().encode("kept"),
    );
    await writeFile(
      PERSONAL_TOMB,
      "config/bad",
      new TextEncoder().encode("broken"),
    );
    await vfsFlush();
    const bad = kvFileName(tombFileKey(PERSONAL_TOMB, "config/bad"));
    const stranded = root.files.get(bad);
    root.files.set(bad, "unreadable for now");
    kvForgetAll();
    await expect(
      rekeyTomb(PERSONAL_TOMB, old.vaultKey, next.rawVaultKey),
    ).rejects.toThrow("not rotated");
    // The tomb still answers to the old key once the read recovers.
    if (stranded !== undefined) root.files.set(bad, stranded);
    kvForgetAll();
    lockAllTombs();
    unlockTomb(PERSONAL_TOMB, old.vaultKey);
    await expect(rebindTombSeals(PERSONAL_TOMB, old.vaultKey)).resolves.toBe(
      true,
    );
    expect(
      new TextDecoder().decode(await readFile(PERSONAL_TOMB, "config/bad")),
    ).toBe("broken");
  });
});

const sealPaths = [BODY_PATH, INDEX_PATH, SEAL_BOUND_MARKER_PATH];

describe("seal rebind", () => {
  const tomb = PERSONAL_TOMB;
  const bodyKey = tombFileKey(tomb, BODY_PATH);
  beforeEach(async () => {
    await vfsFlush();
    lockAllTombs();
    for (const path of sealPaths) {
      kvDelete(tombFileKey(tomb, path));
    }
  });

  it("rewrites unbound seals and then requires the path binding", async () => {
    const { vaultKey } = await mintVaultKey();
    unlockTomb(tomb, vaultKey);
    const body = { v: 1, items: [], folders: [], rev: 1 };
    const unbound = await sealJson(vaultKey, body);
    await vfsSeams.writeRaw(bodyKey, JSON.stringify(unbound));
    await rebindTombSeals(tomb, vaultKey);
    expect(readPlaintextFile(tomb, SEAL_BOUND_MARKER_PATH)).toBe("1");
    const raw = kvGet(bodyKey);
    if (!raw) throw new Error("missing body");
    const blob = JSON.parse(raw);
    const binding = vaultSealBinding(tomb, BODY_PATH);
    await expect(openJson(vaultKey, unbound, binding)).rejects.toThrow(
      /authentication tag/,
    );
    await expect(openJson(vaultKey, blob, binding)).resolves.toEqual(body);
  });
});

describe("rekeying a tomb for a vault-key rotation", () => {
  const tomb = "rekeytest";
  const A = "settings/a";
  const B = "settings/b";

  const stored = (path: string) => kvGet(tombFileKey(tomb, path));
  const snapshot = () => ({
    a: stored(A),
    b: stored(B),
    index: stored(INDEX_PATH),
  });
  const write = (path: string, ...bytes: number[]) =>
    writeFile(tomb, path, new Uint8Array(bytes));

  const expectFile = (path: string, ...bytes: number[]) =>
    expect(readFile(tomb, path)).resolves.toEqual(new Uint8Array(bytes));

  async function rotation(binding: "pending" | "complete" = "complete") {
    // A first unlock creates an index. Exercise that migration only when requested.
    if (binding === "complete")
      await writePlaintextFile(tomb, SEAL_BOUND_MARKER_PATH, "1");
    const { vaultKey: old } = await mintVaultKey();
    const { rawVaultKey: next } = await mintVaultKey();
    unlockTomb(tomb, old);
    return { old, rotate: () => rekeyTomb(tomb, old, next) };
  }

  beforeEach(async () => {
    await vfsFlush();
    lockTomb(tomb);
    for (const path of [A, B, ...sealPaths]) {
      await vfsSeams.deleteRaw(tombFileKey(tomb, path));
    }
  });

  it("re-seals every file and the index, then answers to the new key alone", async () => {
    const { old, rotate } = await rotation("pending");
    await write(A, 1, 2, 3);
    await write(B, 4, 5, 6);
    const before = snapshot();

    const key = await rotate();

    expect(stored(A)).not.toBe(before.a);
    expect(stored(B)).not.toBe(before.b);
    expect(stored(INDEX_PATH)).not.toBe(before.index);
    // The tomb now answers to the new key: reads and listings open.
    await expectFile(A, 1, 2, 3);
    await expectFile(B, 4, 5, 6);
    // And a key that only knew the old seals opens nothing.
    lockTomb(tomb);
    unlockTomb(tomb, old);
    await expect(readFile(tomb, A)).rejects.toThrow();
    unlockTomb(tomb, key);
    await expectFile(A, 1, 2, 3);
  });

  it("leaves the body to the store and touches no file that is not indexed", async () => {
    const { rotate } = await rotation();
    await write(A, 9);
    await vfsSeams.writeRaw(
      tombFileKey(tomb, BODY_PATH),
      JSON.stringify({ ivB64: "aXY=", ctB64: "Ym9keQ==" }),
    );
    const body = stored(BODY_PATH);
    await rotate();
    expect(stored(BODY_PATH)).toBe(body);
  });

  it("changes nothing when one file cannot be read, and keeps the old key", async () => {
    const { rotate } = await rotation();
    await write(A, 1);
    await write(B, 2);
    // B is still a sealed blob in shape, but not one the old key can open.
    await vfsSeams.writeRaw(
      tombFileKey(tomb, B),
      JSON.stringify({ ivB64: "aXZpdml2aXZpdml2", ctB64: "bm90LXRoZS1rZXk=" }),
    );
    const before = snapshot();

    await expect(rotate()).rejects.toThrow();

    expect(snapshot()).toEqual(before);
    // The session still answers to the key it had.
    await expectFile(A, 1);
  });

  it("has nothing to re-seal in a tomb with no index, and still takes the new key", async () => {
    const { rotate } = await rotation();
    const key = await rotate();
    expect(stored(INDEX_PATH)).toBeNull();
    await write(A, 7);
    await expectFile(A, 7);
    lockTomb(tomb);
    unlockTomb(tomb, key);
    await expectFile(A, 7);
  });
});
