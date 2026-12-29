import {
  type VaultBody,
  createItem,
  emptyBody,
  mintVaultKey,
} from "@opensesame/vault-core";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { SecretFsUnavailable } from "./errors.js";
import { failureOf } from "./files.conformance.js";
import type { SecretFiles } from "./files.js";
import { makeMemorySecretFiles } from "./memory.js";
import { readProjection } from "./projection-read.js";
import { writeProjection } from "./projection-write.js";
import { EMPTY_PROJECTION } from "./secret-docs.js";

const run = Effect.runPromise;
const note = (id = "a", name = "x") => ({ ...createItem("note", name), id });
const edit = (notes: string, id = "a") => ({ ...note(id), notes });
const bodyOf = (
  rev: number,
  ...items: ReturnType<typeof note>[]
): VaultBody => ({ ...emptyBody(), rev, items });
const manifest = (path: string) => path.endsWith("/vault.json");

async function fixture() {
  const files = makeMemorySecretFiles();
  const { vaultKey } = await mintVaultKey();
  const interrupted: SecretFiles = {
    ...files,
    write: (path, data, options) =>
      manifest(path)
        ? Effect.fail(new SecretFsUnavailable({ path, reason: "down" }))
        : files.write(path, data, options),
  };
  const write = (
    body: VaultBody,
    previous = EMPTY_PROJECTION,
    store: SecretFiles = files,
  ) => writeProjection(store, "t", vaultKey, body, previous);
  const read = (store: SecretFiles = files) =>
    run(readProjection(store, "t", vaultKey));
  const list = () => run(files.list("t/secrets"));
  async function interrupt(body: VaultBody, previous = EMPTY_PROJECTION) {
    const error = await failureOf(write(body, previous, interrupted));
    expect(error._tag).toBe("SecretFsUnavailable");
  }
  return { files, write, read, list, interrupt };
}

function signal() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, promise };
}

describe("writing a vault as documents", () => {
  it("retries the first save after an interrupted manifest without colliding with orphan documents", async () => {
    const { write, interrupt, read } = await fixture();
    await interrupt(bodyOf(1, note()));
    const settled = await run(write(bodyOf(1, note())));
    expect(settled.items.get("a")?.file).toMatch(
      /~v[0-9a-f]{32}\.note\.json$/u,
    );
    expect((await read())?.body.items[0]?.name).toBe("x");
  });

  it("retries across consecutive commits instead of reporting false corruption", async () => {
    const { files, write, read } = await fixture();
    let standing = await run(write(bodyOf(1, note())));
    let edits = 0;
    const racing: SecretFiles = {
      ...files,
      read: (path) =>
        path.includes("/secrets/") && edits < 2
          ? Effect.gen(function* () {
              edits += 1;
              standing = yield* write(
                bodyOf(edits + 1, edit(`edit-${edits}`)),
                standing,
              );
              return yield* files.read(path);
            })
          : files.read(path),
    };
    const opened = await read(racing);
    expect(edits).toBe(2);
    expect(opened?.body.items[0]?.notes).toBe("edit-2");
  });

  it("never puts a new secret's document over a file the committed manifest lists for another", async () => {
    const { write, read, interrupt } = await fixture();
    const first = await run(write(bodyOf(1, note(), note("b", "y"))));
    await interrupt(
      bodyOf(2, note("a", "z"), note("b", "y"), note("c", "x")),
      first,
    );
    const items = (await read())?.body.items;
    expect(items?.map((item) => item.name).sort()).toEqual(["x", "y"]);
    expect(items?.find((item) => item.id === "a")?.name).toBe("x");
  });

  it("removes an uncommitted staged document when its item is purged", async () => {
    const { write, read, list, interrupt } = await fixture();
    const first = await run(write(bodyOf(1, note())));
    await interrupt(bodyOf(2, edit("never committed")), first);
    expect(await list()).toHaveLength(2);
    const purged = await run(write(bodyOf(2), first));
    expect(purged.items.size).toBe(0);
    expect(await list()).toEqual([]);
    expect((await read())?.body.items).toEqual([]);
  });

  it("never collects a restored item from a writer that starts after a purge commits", async () => {
    const { write, read, files, interrupt } = await fixture();
    const first = await run(write(bodyOf(1, note("id-a"))));
    await interrupt(bodyOf(2, edit("abandoned", "id-a")), first);
    const gate = signal();
    const paused = signal();
    onTestFinished(gate.release);
    let held = false;
    const purging: SecretFiles = {
      ...files,
      read: (path) =>
        path.startsWith("t/staging/") && !held
          ? Effect.gen(function* () {
              held = true;
              paused.release();
              yield* Effect.promise(() => gate.promise);
              return yield* files.read(path);
            })
          : files.read(path),
    };
    const purge = run(write(bodyOf(2), first, purging));
    await paused.promise;
    const empty = await read();
    if (!empty) throw new Error("Missing purge manifest");
    await run(write(bodyOf(3, edit("restored", "id-a")), empty.state));
    gate.release();
    await purge;
    expect((await read())?.body.items[0]?.notes).toBe("restored");
  });
});

async function committed() {
  const { files, write, read, list, interrupt } = await fixture();
  const first = await run(write(bodyOf(1, note())));
  const item = first.items.get("a");
  if (!item) throw new Error("Missing prior document");
  const prior = `t/${item.file}`;
  const update = (notes: string, store: SecretFiles = files) =>
    write(bodyOf(2, edit(notes)), first, store);

  async function refused(store: SecretFiles = files) {
    const error = await failureOf(update("ours", store));
    expect(error._tag).toBe("SecretFsConflict");
  }

  // Interleave one rival write at the selected boundary, then resume the guarded write.
  async function race(
    matches: (path: string) => boolean,
    target: (path: string) => string,
    bytes: Uint8Array,
  ) {
    let crossed = false;
    await refused({
      ...files,
      write: (path, data, options) => {
        if (crossed || !matches(path)) return files.write(path, data, options);
        crossed = true;
        return files
          .write(target(path), bytes)
          .pipe(Effect.andThen(files.write(path, data, options)));
      },
    });
    expect(crossed).toBe(true);
  }

  async function staged() {
    await interrupt(bodyOf(2, edit("direct")), first);
    const orphan = (await list()).find((path) => path !== prior);
    if (!orphan) throw new Error("Missing staged direct edit");
    return (await run(files.read(orphan))).bytes;
  }
  return { files, read, update, prior, refused, race, staged };
}

describe("rejecting concurrent projection edits", () => {
  it("will not replace a secret's document another writer has changed since it was read", async () => {
    const { update, refused, read } = await committed();
    await run(update("rival"));
    await refused();
    expect((await read())?.body.items[0]?.notes).toBe("rival");
  });

  it("refuses a document written over in the instant after the manifest check", async () => {
    const { race } = await committed();
    await race(
      (path) => /\/x~v[0-9a-f]{32}\.note\.json$/u.test(path),
      (path) => path,
      new Uint8Array([1, 2, 3]),
    );
  });

  it("detects and preserves a direct edit made while a replacement is staged", async () => {
    const { files, race, prior } = await committed();
    const changed = new Uint8Array([7, 8, 9]);
    await race(
      (path) => path.includes("/secrets/") && path !== prior,
      () => prior,
      changed,
    );
    expect((await run(files.read(prior))).bytes).toEqual(changed);
  });

  it("rolls the manifest back when a valid direct edit lands at commit", async () => {
    const { race, prior, staged, read } = await committed();
    await race(manifest, () => prior, await staged());
    expect((await read())?.body.items[0]?.notes).toBe("direct");
  });
});
