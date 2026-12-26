import * as generators from "@opensesame/app-core/lib/vault/generators/index.js";
import * as newDraft from "@opensesame/app-core/lib/vault/new-draft.js";
import { createItem } from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitRetirementDisposition,
  rememberRetiredPasswords,
  retiredPasswordsFor,
  seedDraft,
} from "./seed-draft.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("seedDraft", () => {
  it("mints an account password once for a clean draft", () => {
    const mint = vi.spyOn(generators, "newSecretFor");
    const seeded = seedDraft(
      "new",
      undefined,
      "account",
      new URLSearchParams("name=Bank"),
    );
    expect(seeded.error).toBeNull();
    expect(mint).toHaveBeenCalledTimes(1);
    expect(seeded.item?.kind).toBe("account");
    if (seeded.item?.kind !== "account") return;
    const password = seeded.item.methods.find(
      (method) => method.type === "password",
    );
    expect(
      password?.type === "password" && password.secret.length,
    ).toBeGreaterThan(0);
  });

  it("reports a refused link without calling mint twice", () => {
    const mint = vi.spyOn(generators, "newSecretFor");
    const seeded = seedDraft(
      "new",
      undefined,
      "account",
      new URLSearchParams("password=hunter2"),
    );
    expect(seeded.error).toMatch(/Link values were refused/);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(seeded.error).not.toMatch(/Could not prepare a password/);
    expect(seeded.item?.kind).toBe("account");
  });

  it("still returns a draft when seeding throws for another reason", () => {
    vi.spyOn(newDraft, "prefillNewDraft").mockImplementation(() => {
      throw new Error("vault unavailable");
    });
    const seeded = seedDraft(
      "new",
      undefined,
      "account",
      new URLSearchParams("name=Bank"),
    );
    expect(seeded.item?.kind).toBe("account");
    expect(seeded.item && "name" in seeded.item ? seeded.item.name : "").toBe(
      "",
    );
    expect(seeded.error).toBe("vault unavailable");
  });

  it("keeps a stored retirement when a later seed omits the list", () => {
    const item = createItem("account", "Site");
    const map = new Map();
    const listed = {
      item,
      error: null,
      retiredPasswords: [{ methodId: "extra", password: "old" }],
    };
    rememberRetiredPasswords(map, listed);
    rememberRetiredPasswords(map, { item, error: null });
    expect(retiredPasswordsFor(map, item.id)).toEqual([
      { methodId: "extra", password: "old" },
    ]);
    rememberRetiredPasswords(map, { item, error: null, retiredPasswords: [] });
    expect(retiredPasswordsFor(map, item.id)).toEqual([]);
  });

  it("clears a retirement after history, and drops it while locked", () => {
    expect(commitRetirementDisposition(true, "unlocked")).toBe("clear");
    expect(commitRetirementDisposition(true, "locked")).toBe("clear");
    expect(commitRetirementDisposition(false, "locked")).toBe("clear");
    expect(commitRetirementDisposition(false, "empty")).toBe("clear");
    expect(commitRetirementDisposition(false, "unlocked")).toBe("keep");
  });

  it("falls back to a creatable kind when the requested kind cannot be built", () => {
    const seeded = seedDraft(
      "new",
      undefined,
      "not-a-real-kind",
      new URLSearchParams(),
    );
    expect(seeded.item).not.toBeNull();
    expect(seeded.error).toMatch(/Unknown vault item type/);
  });
});
