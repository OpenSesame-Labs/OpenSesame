import {
  mintVaultKey,
  openJson,
  sealJson,
  vaultSealBinding,
} from "@opensesame/vault-core";
import { beforeEach, describe, expect, it } from "vitest";
import { kvDelete, kvGet } from "../kv.js";
import * as vfs from "../vfs.js";
import { rebindTombSeals, rekeyTomb } from "./seal-rebind.js";

const { BODY_PATH, INDEX_PATH, SEAL_BOUND_MARKER_PATH } = vfs;
const sealPaths = [BODY_PATH, INDEX_PATH, SEAL_BOUND_MARKER_PATH];

describe("seal rebind", () => {
  const tomb = vfs.PERSONAL_TOMB;
  const bodyKey = vfs.tombFileKey(tomb, BODY_PATH);
  beforeEach(async () => {
    await vfs.vfsFlush();
    vfs.lockAllTombs();
    for (const path of sealPaths) {
      kvDelete(vfs.tombFileKey(tomb, path));
    }
  });

  it("rewrites unbound seals and then requires the path binding", async () => {
    const { vaultKey } = await mintVaultKey();
    vfs.unlockTomb(tomb, vaultKey);
    const body = { v: 1, items: [], folders: [], rev: 1 };
    const unbound = await sealJson(vaultKey, body);
    await vfs.vfsSeams.writeRaw(bodyKey, JSON.stringify(unbound));
    await rebindTombSeals(tomb, vaultKey);
    expect(vfs.readPlaintextFile(tomb, SEAL_BOUND_MARKER_PATH)).toBe("1");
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

  const stored = (path: string) => kvGet(vfs.tombFileKey(tomb, path));
  const snapshot = () => ({
    a: stored(A),
    b: stored(B),
    index: stored(INDEX_PATH),
  });
  const write = (path: string, ...bytes: number[]) =>
    vfs.writeFile(tomb, path, new Uint8Array(bytes));

  const expectFile = (path: string, ...bytes: number[]) =>
    expect(vfs.readFile(tomb, path)).resolves.toEqual(new Uint8Array(bytes));

  async function rotation(binding: "pending" | "complete" = "complete") {
    // A first unlock creates an index. Exercise that migration only when requested.
    if (binding === "complete")
      await vfs.writePlaintextFile(tomb, SEAL_BOUND_MARKER_PATH, "1");
    const { vaultKey: old } = await mintVaultKey();
    const { rawVaultKey: next } = await mintVaultKey();
    vfs.unlockTomb(tomb, old);
    return { old, rotate: () => rekeyTomb(tomb, old, next) };
  }

  beforeEach(async () => {
    await vfs.vfsFlush();
    vfs.lockTomb(tomb);
    for (const path of [A, B, ...sealPaths]) {
      await vfs.vfsSeams.deleteRaw(vfs.tombFileKey(tomb, path));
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
    vfs.lockTomb(tomb);
    vfs.unlockTomb(tomb, old);
    await expect(vfs.readFile(tomb, A)).rejects.toThrow();
    vfs.unlockTomb(tomb, key);
    await expectFile(A, 1, 2, 3);
  });

  it("leaves the body to the store and touches no file that is not indexed", async () => {
    const { rotate } = await rotation();
    await write(A, 9);
    await vfs.vfsSeams.writeRaw(
      vfs.tombFileKey(tomb, BODY_PATH),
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
    await vfs.vfsSeams.writeRaw(
      vfs.tombFileKey(tomb, B),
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
    vfs.lockTomb(tomb);
    vfs.unlockTomb(tomb, key);
    await expectFile(A, 7);
  });
});
