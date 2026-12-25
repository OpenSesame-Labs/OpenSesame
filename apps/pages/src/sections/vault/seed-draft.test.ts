import * as generators from "@opensesame/app-core/lib/vault/generators/index.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedDraft } from "./seed-draft.js";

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
    expect(seeded.item?.kind).toBe("account");
  });

  it("reports a mint failure instead of a link refusal, and does not mint again", () => {
    const mint = vi.spyOn(generators, "newSecretFor").mockImplementation(() => {
      throw new Error("root unavailable");
    });
    const seeded = seedDraft(
      "new",
      undefined,
      "account",
      new URLSearchParams("name=Bank"),
    );
    expect(seeded.error).toBe("Could not prepare a password for this item.");
    expect(seeded.error).not.toMatch(/Link values were refused/);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(seeded.item?.name).toBe("Bank");

    mint.mockClear();
    const refused = seedDraft(
      "new",
      undefined,
      "account",
      new URLSearchParams("password=hunter2"),
    );
    expect(refused.error).toBe("Could not prepare a password for this item.");
    expect(mint).toHaveBeenCalledTimes(1);
  });
});
