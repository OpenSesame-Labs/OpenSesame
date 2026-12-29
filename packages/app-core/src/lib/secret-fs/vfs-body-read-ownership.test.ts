import {
  createItem,
  emptyBody,
  mintVaultKey,
  sealJson,
  vaultSealBinding,
} from "@opensesame/vault-core";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { loadVaultBody } from "../vault/store-body.js";
import { deferred } from "../vault/store-unlock-races.fixture.js";
import {
  BODY_PATH,
  deleteFile,
  lockTomb,
  tombFileKey,
  unlockTomb,
  vfsSeams,
  writeFile,
  writeSealedFile,
} from "../vfs.js";
import { SecretFsUnavailable } from "./errors.js";
import type { SecretFiles } from "./files.js";
import { installFileBackedVfs } from "./install.js";
import { makeMemorySecretFiles } from "./memory.js";
import { createFileBackedVfs } from "./vfs-files.js";

const tomb = "body-read-owner";
const manifest = `${tomb}/vault.json`;
const mirror = (path: string = BODY_PATH) =>
  vfsSeams.readRaw(tombFileKey(tomb, path));

function barrier() {
  const entered = deferred();
  const release = deferred();
  onTestFinished(release.release);
  return {
    entered: entered.promise,
    resume: release.release,
    pause() {
      entered.release();
      return release.promise;
    },
  };
}

async function open(files: SecretFiles) {
  const restore = await installFileBackedVfs(files);
  onTestFinished(() => {
    lockTomb(tomb);
    restore();
  });
  const { vaultKey, rawVaultKey } = await mintVaultKey();
  rawVaultKey.fill(0);
  unlockTomb(tomb, vaultKey);
  return vaultKey;
}

async function seedBody(files: SecretFiles, rev = 0) {
  const key = await open(files);
  const body = { ...emptyBody(), rev, items: [createItem("note", "fixture")] };
  const seal = (value: typeof body) =>
    sealJson(key, value, vaultSealBinding(tomb, BODY_PATH));
  const blob = await seal(body);
  await writeSealedFile(tomb, BODY_PATH, blob);
  return {
    key,
    body,
    blob,
    seal,
    load: (check?: () => void) => loadVaultBody(tomb, key, null, check),
  };
}

function replaceOwner(key: CryptoKey) {
  lockTomb(tomb);
  unlockTomb(tomb, key);
}

it.each([
  ["does not publish a body assembled for a retired unlock", "replace"],
  ["honors cancellation before a vault owner is installed", "cancel"],
  [
    "rejects a pre-unlock read if an unlock starts and ends while it waits",
    "cycle",
  ],
  [
    "does not cancel a pre-unlock read when a different tomb changes",
    "unrelated",
  ],
] as const)("%s", async (_, change) => {
  const disk = makeMemorySecretFiles();
  const gate = barrier();
  let block = false;
  const { key, load } = await seedBody({
    ...disk,
    read(path) {
      if (!block || path !== manifest) return disk.read(path);
      return Effect.promise(gate.pause).pipe(
        Effect.flatMap(() => disk.read(path)),
      );
    },
  });
  if (change !== "replace") lockTomb(tomb);
  const before = mirror();
  let live = true;
  function check() {
    if (!live) throw new Error("Original unlock ended");
  }
  block = true;
  const reading = load(
    change === "cancel" || change === "replace" ? check : undefined,
  );
  await gate.entered;
  if (change === "replace") replaceOwner(key);
  else if (change === "cancel") live = false;
  else {
    const target = change === "cycle" ? tomb : "unrelated";
    unlockTomb(target, key);
    lockTomb(target);
  }
  block = false;
  gate.resume();
  if (change === "unrelated") {
    expect((await reading).items).toHaveLength(1);
    return;
  }
  await expect(reading).rejects.toBeInstanceOf(Error);
  expect(mirror()).toBe(before);
  if (change === "replace") expect((await load()).items).toHaveLength(1);
});

it("does not retain an old mirror when the physical body is gone", async () => {
  const disk = makeMemorySecretFiles();
  const { load } = await seedBody(disk);
  await Effect.runPromise(disk.remove(manifest));
  expect((await load()).items).toHaveLength(0);
  expect(mirror()).toBeNull();
});

it("uses the physical manifest rather than a newer cached projection", async () => {
  const disk = makeMemorySecretFiles();
  const { body, seal, load } = await seedBody(disk, 1);
  const earlier = disk.snapshot();
  await writeSealedFile(tomb, BODY_PATH, await seal({ ...body, rev: 2 }));
  for (const path of await Effect.runPromise(disk.list("")))
    await Effect.runPromise(disk.remove(path));
  for (const [path, bytes] of earlier)
    await Effect.runPromise(disk.write(path, bytes));
  expect((await load()).rev).toBe(1);
});

it("does not treat an unreadable legacy body as absent", async () => {
  const disk = makeMemorySecretFiles();
  let unavailable = false;
  const { load } = await seedBody({
    ...disk,
    read(path) {
      return unavailable && path === `${tomb}/body.json`
        ? Effect.fail(new SecretFsUnavailable({ path, reason: "down" }))
        : disk.read(path);
    },
  });
  const before = mirror();
  unavailable = true;
  await expect(load()).rejects.toMatchObject({ _tag: "SecretFsUnavailable" });
  expect(mirror()).toBe(before);
});

const path = "config/owned";
const physical = `${tomb}/${path}.json`;
const text = new TextEncoder().encode("fixture");

function guardedDisk(matches: (file: string) => boolean) {
  const disk = makeMemorySecretFiles();
  const remove = disk.removeGuarded?.bind(disk);
  if (!remove) throw new Error("Missing guarded removal fixture");
  const gate = barrier();
  const files: SecretFiles = {
    ...disk,
    removeGuarded(file, check, options) {
      const commit = () => remove(file, check, options);
      return matches(file)
        ? Effect.promise(gate.pause).pipe(Effect.flatMap(commit))
        : commit();
    },
  };
  return { disk, files, gate };
}

it("does not let a queued delete adopt a new unlock using the same key", async () => {
  const disk = makeMemorySecretFiles();
  const key = await open(disk);
  await writeFile(tomb, path, text);
  const before = mirror(path);
  const gate = barrier();
  const seal = vfsSeams.seal;
  onTestFinished(() => {
    vfsSeams.seal = seal;
  });
  vfsSeams.seal = async (...args) => {
    const blob = await seal(...args);
    await gate.pause();
    return blob;
  };
  const writing = expect(
    writeFile(tomb, "config/blocker", text),
  ).rejects.toBeInstanceOf(Error);
  await gate.entered;
  const deleting = expect(deleteFile(tomb, path)).rejects.toBeInstanceOf(Error);
  replaceOwner(key);
  gate.resume();
  await Promise.all([writing, deleting]);
  expect(disk.snapshot().has(physical)).toBe(true);
  expect(mirror(path)).toBe(before);
  vfsSeams.seal = seal;
  await deleteFile(tomb, path);
  expect(disk.snapshot().has(physical)).toBe(false);
  expect(mirror(path)).toBeNull();
});

it("does not physically delete or publish a mirror after an owner is replaced", async () => {
  const { disk, files, gate } = guardedDisk((file) => file === physical);
  const key = await open(files);
  await writeFile(tomb, path, text);
  const before = mirror(path);
  const deleting = deleteFile(tomb, path);
  await gate.entered;
  replaceOwner(key);
  gate.resume();
  await expect(deleting).rejects.toBeInstanceOf(Error);
  expect(disk.snapshot().has(physical)).toBe(true);
  expect(mirror(path)).toBe(before);
});

it("refuses ordinary deletion when guarded removal is unavailable", async () => {
  const disk = makeMemorySecretFiles();
  const { removeGuarded: _missing, ...files } = disk;
  await open(files);
  await writeFile(tomb, path, text);
  expect(vfsSeams.deleteOwnedFile).toBeUndefined();
  await expect(deleteFile(tomb, path)).rejects.toThrow(
    /original-owner deletion/,
  );
  expect(disk.snapshot().has(physical)).toBe(true);
});

it("guards every physical file when deleting a projected body", async () => {
  const { disk, files, gate } = guardedDisk((file) =>
    file.includes("/secrets/"),
  );
  const { key, blob } = await seedBody(files);
  const deleting = deleteFile(tomb, BODY_PATH);
  await gate.entered;
  const paths = () => [...disk.snapshot().keys()].sort();
  const before = paths();
  expect(disk.snapshot().has(manifest)).toBe(false);
  replaceOwner(key);
  gate.resume();
  await expect(deleting).rejects.toBeInstanceOf(Error);
  expect(paths()).toEqual(before);
  expect(mirror()).toBe(JSON.stringify(blob));
});

it("keeps a competing writer's newer body and documents", async () => {
  const disk = makeMemorySecretFiles();
  const { key, body, seal } = await seedBody(disk, 1);
  const rival = createFileBackedVfs(disk);
  await rival.hydrate();
  await rival.seams.openBody(tomb, key);
  const newer = {
    ...body,
    rev: 2,
    items: [...body.items, createItem("note", "newer")],
  };
  await rival.seams.writeRaw(
    tombFileKey(tomb, BODY_PATH),
    JSON.stringify(await seal(newer)),
    key,
  );
  const before = disk.snapshot();
  await expect(deleteFile(tomb, BODY_PATH)).rejects.toMatchObject({
    _tag: "SecretFsConflict",
  });
  const after = disk.snapshot();
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  for (const [file, bytes] of before) expect(after.get(file)).toEqual(bytes);
});
