import { emitVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type AccountItem,
  createItem,
  methodsOfType,
} from "@opensesame/vault-core";
import { describe, expect, it, vi } from "vitest";
import { commitSavedAccount } from "./commit-saved-account.js";

describe("commitSavedAccount", () => {
  it("strips removed passwords only after history accepts them", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    const order: string[] = [];
    const saved: AccountItem[] = [];
    await commitSavedAccount(
      async (item) => {
        order.push("save");
        saved.push(item);
      },
      async () => {
        order.push("retire");
      },
      account,
      [{ methodId: "old", password: "secret" }],
    );
    expect(order).toEqual(["save", "retire", "save"]);
    const holding = saved[0];
    const stripped = saved[1];
    if (holding?.kind !== "account" || stripped?.kind !== "account") {
      throw new Error("fixture");
    }
    expect(
      methodsOfType(holding, "password").map((method) => method.secret),
    ).toEqual(["secret"]);
    expect(methodsOfType(stripped, "password")).toEqual([]);

    let retired = false;
    await commitSavedAccount(
      async () => {},
      async () => {
        retired = true;
      },
      account,
      [],
    );
    expect(retired).toBe(false);
  });

  it("does not record history when the holding save throws", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    let retired = false;
    await expect(
      commitSavedAccount(
        async () => {
          throw new Error("disk full");
        },
        async () => {
          retired = true;
        },
        account,
        [{ methodId: "old", password: "secret" }],
      ),
    ).rejects.toThrow("disk full");
    expect(retired).toBe(false);
  });

  it("leaves removed passwords on the saved item when history fails", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    const saved: AccountItem[] = [];
    await expect(
      commitSavedAccount(
        async (item) => {
          saved.push(item);
        },
        async () => {
          throw new Error("history down");
        },
        account,
        [
          { methodId: "old", password: "secret" },
          { methodId: "blank", password: "" },
        ],
      ),
    ).rejects.toThrow("history down");
    expect(saved).toHaveLength(1);
    const restored = saved[0];
    expect(restored?.kind).toBe("account");
    if (restored?.kind !== "account") return;
    expect(
      methodsOfType(restored, "password").map((method) => [
        method.id,
        method.secret,
      ]),
    ).toEqual([["old", "secret"]]);
  });

  it("keeps the holding save when stripping the item fails", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    const saved: AccountItem[] = [];
    let calls = 0;
    await expect(
      commitSavedAccount(
        async (item) => {
          calls += 1;
          saved.push(item);
          if (calls > 1) throw new Error("disk full");
        },
        async () => {},
        account,
        [{ methodId: "old", password: "secret" }],
      ),
    ).rejects.toThrow(/still on the saved item[\s\S]*disk full/);
    const holding = saved[0];
    if (holding?.kind !== "account") throw new Error("fixture");
    expect(
      methodsOfType(holding, "password").map((method) => method.secret),
    ).toEqual(["secret"]);
  });

  it("does not retire again when a failed strip is retried", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    let retires = 0;
    let saves = 0;
    const retired = [{ methodId: "old", password: "secret" }];
    await expect(
      commitSavedAccount(
        async () => {
          saves += 1;
          if (saves > 1) throw new Error("disk full");
        },
        async () => {
          retires += 1;
        },
        account,
        retired,
      ),
    ).rejects.toThrow(/still on the saved item/);
    expect(retires).toBe(1);
    await commitSavedAccount(
      async () => {},
      async () => {
        retires += 1;
      },
      account,
      retired,
    );
    expect(retires).toBe(1);
    expect(saves).toBe(2);
  });

  it("retires a different secret when a failed strip is retried", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    let retires = 0;
    let saves = 0;
    const first = [{ methodId: "old", password: "secret" }];
    await expect(
      commitSavedAccount(
        async () => {
          saves += 1;
          if (saves > 1) throw new Error("disk full");
        },
        async () => {
          retires += 1;
        },
        account,
        first,
      ),
    ).rejects.toThrow(/still on the saved item/);
    expect(retires).toBe(1);
    await commitSavedAccount(
      async () => {},
      async () => {
        retires += 1;
      },
      account,
      [{ methodId: "old", password: "other-secret" }],
    );
    expect(retires).toBe(2);
    emitVaultLock();
  });

  it("archives again when a failed strip is retried after lock", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    let retires = 0;
    let saves = 0;
    const retired = [{ methodId: "old", password: "secret" }];
    await expect(
      commitSavedAccount(
        async () => {
          saves += 1;
          if (saves > 1) throw new Error("disk full");
        },
        async () => {
          retires += 1;
        },
        account,
        retired,
      ),
    ).rejects.toThrow(/still on the saved item/);
    emitVaultLock();
    await commitSavedAccount(
      async () => {
        saves += 1;
      },
      async () => {
        retires += 1;
      },
      account,
      retired,
    );
    // Lock drops the marker. The retry must archive again, not skip it.
    expect(retires).toBe(2);
    expect(saves).toBe(4);
  });

  it("does not skip retire for a secret the partial save has not archived", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    let call = 0;
    await expect(
      commitSavedAccount(
        async () => {
          call += 1;
          if (call === 2) throw new Error("disk full");
        },
        async () => {},
        account,
        [{ methodId: "a", password: "one" }],
      ),
    ).rejects.toThrow(/disk full/);

    const retired: string[] = [];
    const saved: AccountItem[] = [];
    await commitSavedAccount(
      async (item) => {
        saved.push(item);
      },
      async (entries) => {
        retired.push(...entries.map((entry) => entry.methodId));
      },
      account,
      [
        { methodId: "a", password: "one" },
        { methodId: "b", password: "two" },
      ],
    );
    expect(retired).toEqual(["b"]);
    const holding = saved[0];
    if (holding?.kind !== "account") throw new Error("fixture");
    expect(
      methodsOfType(holding, "password").map((method) => method.secret),
    ).toEqual(["one", "two"]);
  });

  it("does not strip when the vault changes after history", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    account.methods = [];
    const current = vaultStore.getSnapshot();
    const snapshot = vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...current,
      status: "unlocked",
      tomb: "tomb-a",
    });
    try {
      let saves = 0;
      await expect(
        commitSavedAccount(
          async () => {
            saves += 1;
          },
          async () => {
            snapshot.mockReturnValue({
              ...current,
              status: "unlocked",
              tomb: "tomb-b",
            });
          },
          account,
          [{ methodId: "old", password: "secret" }],
        ),
      ).rejects.toThrow("The vault changed before this item could be saved.");
      expect(saves).toBe(1);
    } finally {
      snapshot.mockRestore();
      emitVaultLock();
    }
  });

  it("saves once and does not retire when every removed secret is blank", async () => {
    const account = createItem("account", "Site");
    if (account.kind !== "account") throw new Error("fixture");
    let retires = 0;
    let saves = 0;
    await commitSavedAccount(
      async () => {
        saves += 1;
      },
      async () => {
        retires += 1;
      },
      account,
      [{ methodId: "old", password: "" }],
    );
    expect(saves).toBe(1);
    expect(retires).toBe(0);
  });
});
