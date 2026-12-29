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
  lockTomb,
  tombFileKey,
  unlockTomb,
  vfsSeams,
  writeSealedFile,
} from "../vfs.js";
import { SecretFsUnavailable } from "./errors.js";
import type { SecretFiles } from "./files.js";
import { installFileBackedVfs } from "./install.js";
import { makeMemorySecretFiles } from "./memory.js";

const tomb = "body-read-owner";
const manifest = `${tomb}/vault.json`;
const mirror = (path = BODY_PATH) => vfsSeams.readRaw(tombFileKey(tomb, path));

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
