import { describe, expect, it } from "vitest";
import { openTravelBundle } from "./bundle-format.js";
import { completeDeparture, packDeparture } from "./depart.js";
import { completeReturn, openReturn } from "./return.js";
import { parseReturnCode } from "./return-code.js";
import { vaultNamespace } from "./storage.js";
import {
  ACK,
  PRJ_TRIP,
  PRJ_WORK,
  depart,
  packedDevice,
  putVault,
  tombFile,
  vault,
} from "./travel.test-support.js";

async function returnTrip(
  origin: ReturnType<typeof packedDevice>,
  pkg: Awaited<ReturnType<typeof pack>>,
) {
  const opened = await openReturn(origin.deps, {
    bundleJson: pkg.bundleJson,
    returnCode: pkg.returnCode,
  });
  if (!opened.ok) throw new Error(opened.code);
  await completeReturn(origin.deps, opened.opened);
}

/**
 * A vault that travels takes its device identity key with it (ADR 0143, ADR
 * 0160 §5). Travel moves every file of a tomb by its storage name, not by a
 * list of modules, so `config/device-identity-key` goes and comes back byte for
 * byte: sealed under the vault key, bound to the tomb, the same principal.
 */

const KEY_FILE = "config/device-identity-key";
const SEALED_KEY = '{"ivB64":"key-iv","ctB64":"key-ciphertext"}';

describe("travel and the device identity key", () => {
  it("packs the key file with the vault, takes it off the device and puts it back unchanged", async () => {
    const origin = packedDevice();
    const file = tombFile(PRJ_WORK, KEY_FILE);
    origin.files.set(file, SEALED_KEY);

    const { pkg } = await depart(origin, [PRJ_TRIP]);
    // Gone from the device with the rest of the vault it belongs to.
    expect(origin.files.has(file)).toBe(false);

    const bundle = await openTravelBundle(
      pkg.bundleJson,
      await parseReturnCode(pkg.returnCode),
      vaultNamespace([PRJ_TRIP, "personal", PRJ_WORK]),
    );
    const work = bundle.vaults.find((vault) => vault.id === PRJ_WORK);
    expect(work?.files.find((entry) => entry.file === file)?.text).toBe(
      SEALED_KEY,
    );

    await returnTrip(origin, pkg);
    expect(origin.files.get(file)).toBe(SEALED_KEY);
  });
});

async function pack(origin: ReturnType<typeof packedDevice>) {
  const packed = await packDeparture(origin.deps, { safe: [PRJ_TRIP] });
  if (!packed.ok) throw new Error(packed.code);
  return packed.pkg;
}

describe("departure, checked again at removal", () => {
  it("will not remove a vault that became the open vault after packing", async () => {
    const origin = packedDevice();
    const pkg = await pack(origin);
    // The person switched to Work while the packed view was on screen.
    origin.vaults = origin.vaults.map((entry) =>
      entry.id === PRJ_WORK
        ? { ...entry, state: "open" }
        : entry.id === PRJ_TRIP
          ? { ...entry, state: "locked" }
          : entry,
    );
    const files = origin.files.size;
    expect(await completeDeparture(origin.deps, pkg, ACK)).toEqual({
      ok: false,
      code: "open_vault_departs",
    });
    expect(origin.files.size).toBe(files);
    expect(origin.tombs.has(PRJ_WORK)).toBe(true);
  });

  it("will not leave a vault sealed after packing behind unannounced", async () => {
    const origin = packedDevice();
    const pkg = await pack(origin);
    putVault(origin, "prj_new");
    origin.vaults = [...origin.vaults, vault("prj_new")];
    expect(await completeDeparture(origin.deps, pkg, ACK)).toEqual({
      ok: false,
      code: "changed_since_packed",
    });
    expect(origin.tombs.has(PRJ_WORK)).toBe(true);
  });
});

describe("a removal cut short", () => {
  it("reports what stayed, then finishes with the same package", async () => {
    const origin = packedDevice();
    const pkg = await pack(origin);
    const stuck = tombFile(PRJ_WORK, "body");
    origin.stuck.add(stuck);

    const first = await completeDeparture(origin.deps, pkg, ACK);
    if (!first.ok) throw new Error(first.code);
    expect(first.receipt.completion).toBe("incomplete");
    expect(first.receipt.leftovers).toEqual([stuck]);
    // Every other file went, the header first among them.
    expect(origin.files.has(tombFile(PRJ_WORK, "header"))).toBe(false);
    expect(origin.files.has(tombFile("personal", "body"))).toBe(false);
    // Only the vault with nothing left has left the registry and the list.
    expect(origin.tombs.has("personal")).toBe(false);
    expect(origin.tombs.has(PRJ_WORK)).toBe(true);
    expect(origin.vaults.some((entry) => entry.id === PRJ_WORK)).toBe(true);

    origin.stuck.clear();
    const second = await completeDeparture(origin.deps, pkg, ACK);
    if (!second.ok) throw new Error(second.code);
    expect(second.receipt).toMatchObject({
      completion: "applied_local",
      leftovers: [],
      removedFiles: 1,
    });
    expect(origin.files.has(stuck)).toBe(false);
    expect(origin.tombs.has(PRJ_WORK)).toBe(false);
  });

  it("finishes a removal cut short at the header", async () => {
    const origin = packedDevice();
    const pkg = await pack(origin);
    const header = tombFile(PRJ_WORK, "header");
    origin.stuck.add(header);
    const first = await completeDeparture(origin.deps, pkg, ACK);
    if (!first.ok) throw new Error(first.code);
    expect(first.receipt.leftovers).toEqual([header]);

    origin.stuck.clear();
    const second = await completeDeparture(origin.deps, pkg, ACK);
    if (!second.ok) throw new Error(second.code);
    expect(second.receipt.completion).toBe("applied_local");
    expect(origin.files.has(header)).toBe(false);
  });

  it("will not finish over a leftover that changed since packing", async () => {
    const origin = packedDevice();
    const pkg = await pack(origin);
    const stuck = tombFile(PRJ_WORK, "body");
    origin.stuck.add(stuck);
    await completeDeparture(origin.deps, pkg, ACK);
    origin.stuck.clear();
    origin.files.set(stuck, '{"ivB64":"x","ctB64":"x"}');
    expect(await completeDeparture(origin.deps, pkg, ACK)).toEqual({
      ok: false,
      code: "changed_since_packed",
    });
    expect(origin.files.has(stuck)).toBe(true);
  });
});

describe("return", () => {
  it("hands each vault's carried name back to the list", async () => {
    const origin = packedDevice();
    const { pkg } = await depart(origin, [PRJ_TRIP]);
    await returnTrip(origin, pkg);
    expect(origin.welcomedNames.get(PRJ_WORK)).toBe("Work");
    expect(origin.welcomedNames.get("personal")).toBeNull();
  });
});
