import {
  type AccountItem,
  type Folder,
  createItem,
  manualPassword,
  methodsOfType,
  passwordMethod,
} from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import { defaultMergeOptions, planMerge } from "./merge.js";
import { mergeAccounts } from "./merge-accounts.js";
import { type DraftItem, draftAccount, draftCard, draftNote } from "./types.js";

function account(
  name: string,
  username = "",
  folder: string | null = null,
): DraftItem {
  const draft = draftAccount(name);
  draft.username = username;
  draft.password = "hunter2";
  draft.folder = folder;
  return draft;
}

function existingAccount(name: string, username: string): AccountItem {
  const item = createItem("account", name);
  item.username = username;
  return item;
}

describe("planMerge", () => {
  const planDrafts = (drafts: DraftItem[]) =>
    planMerge(drafts, [], [], defaultMergeOptions);

  it("gives every item and folder a fresh id", () => {
    const plan = planDrafts([account("GitHub", "ada", "Work")]);
    expect(plan.items).toHaveLength(1);
    expect(plan.newFolders).toHaveLength(1);
    expect(plan.items[0]?.id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(plan.items[0]?.folderId).toBe(plan.newFolders[0]?.id);
  });

  it("reuses a folder that already exists, matching case-insensitively", () => {
    const existing: Folder = {
      id: "f1",
      name: "Work",
      createdAt: "2024-01-01T00:00:00Z",
    };
    const plan = planMerge(
      [account("GitHub", "ada", "work")],
      [],
      [existing],
      defaultMergeOptions,
    );
    expect(plan.newFolders).toHaveLength(0);
    expect(plan.items[0]?.folderId).toBe("f1");
  });

  it("creates each source folder once across many items", () => {
    const drafts = [
      account("A", "a", "Work"),
      account("B", "b", "Work"),
      account("C", "c", "Home"),
    ];
    const plan = planDrafts(drafts);
    expect(plan.newFolders.map((f) => f.name).sort()).toEqual(["Home", "Work"]);
  });

  it("drops source folders when asked not to keep them", () => {
    const plan = planMerge([account("GitHub", "ada", "Work")], [], [], {
      ...defaultMergeOptions,
      keepFolders: false,
    });
    expect(plan.newFolders).toHaveLength(0);
    expect(plan.items[0]?.folderId).toBeNull();
  });

  it("funnels everything into one folder and records where each came from", () => {
    const plan = planMerge([account("GitHub", "ada", "Work")], [], [], {
      ...defaultMergeOptions,
      intoFolder: "From LastPass",
    });
    expect(plan.newFolders.map((f) => f.name)).toEqual(["From LastPass"]);
    expect(plan.items[0]?.fields).toContainEqual(
      expect.objectContaining({ name: "Imported from folder", value: "Work" }),
    );
  });

  for (const [title, username, skipDuplicates, items, duplicates] of [
    ["skips an item the vault already holds", "ada", true, 0, 1],
    [
      "treats a different username on the same site as a separate account",
      "bob",
      true,
      1,
      0,
    ],
    [
      "reports duplicates but still imports them when told to",
      "ada",
      false,
      1,
      1,
    ],
  ] as const) {
    it(title, () => {
      const plan = planMerge(
        [account("GitHub", username)],
        [existingAccount("GitHub", "ada")],
        [],
        skipDuplicates
          ? defaultMergeOptions
          : { ...defaultMergeOptions, skipDuplicates },
      );
      expect(plan.items).toHaveLength(items);
      expect(plan.duplicates).toHaveLength(duplicates);
    });
  }

  it("deduplicates within the file itself, not just against the vault", () => {
    const plan = planDrafts([
      account("GitHub", "ada"),
      account("GitHub", "ada"),
    ]);
    expect(plan.items).toHaveLength(1);
  });

  it("does not count a trashed item as a duplicate", () => {
    const trashed = existingAccount("GitHub", "ada");
    trashed.deletedAt = "2024-01-01T00:00:00Z";
    const plan = planMerge(
      [account("GitHub", "ada")],
      [trashed],
      [],
      defaultMergeOptions,
    );
    expect(plan.items).toHaveLength(1);
  });

  it("keeps source timestamps and falls back to now when there are none", () => {
    const draft = account("GitHub", "ada");
    draft.createdAt = "2020-03-04T05:06:07.000Z";
    const plan = planDrafts([draft, account("Other", "bob")]);
    expect(plan.items[0]?.createdAt).toBe("2020-03-04T05:06:07.000Z");
    expect(Date.parse(plan.items[1]?.createdAt ?? "")).toBeGreaterThan(0);
  });

  it("dates a password from the export rather than claiming it is brand new", () => {
    const draft = draftAccount("GitHub");
    draft.username = "ada";
    draft.passwordChangedAt = "2019-01-01T00:00:00.000Z";
    const plan = planDrafts([draft]);
    const landed = plan.items[0];
    if (landed?.kind !== "account") throw new Error("expected account");
    expect(passwordMethod(landed)?.changedAt).toBe("2019-01-01T00:00:00.000Z");
  });

  it("carries cards and notes across with their kind intact", () => {
    const card = draftCard("Visa");
    card.number = "4111111111111111";
    const note = draftNote("Door code");
    note.notes = "1234";
    const plan = planDrafts([card, note]);
    expect(plan.items.map((i) => i.kind)).toEqual(["card", "note"]);
  });

  it("names an item that arrived with no name", () => {
    const plan = planDrafts([account("")]);
    expect(plan.items[0]?.name).toBe("Untitled");
  });
});

describe("mergeAccounts", () => {
  function mail(methods: AccountItem["methods"]) {
    const item = existingAccount("Mail", "ada");
    item.methods = methods;
    return item;
  }
  const password = (id: string, secret: string) =>
    manualPassword(id, secret, "2024-01-01T00:00:00.000Z");
  const authenticator = (id: string, secret: string) => ({
    id,
    type: "authenticator" as const,
    secret,
  });

  it("adds the methods the existing account lacks", () => {
    const existing = mail([password("p1", "pw")]);
    const incoming = mail([
      password("q1", "pw"),
      authenticator("q2", "JBSWY3DPEHPK3PXP"),
      { id: "q3", type: "api-key", key: "key-1", header: "X-Api-Key" },
    ]);
    const merged = mergeAccounts(existing, incoming);
    expect(merged.account.methods.map((m) => m.type)).toEqual([
      "password",
      "authenticator",
      "api-key",
    ]);
    expect(merged.added.map((m) => m.id)).toEqual(["q2", "q3"]);
    expect(merged.duplicates.map((m) => m.id)).toEqual(["q1"]);
    expect(merged.conflicts).toEqual([]);
  });

  it("treats the same id or the same secret as a duplicate, not a copy", () => {
    const existing = mail([password("p1", "pw"), authenticator("a1", "SEED")]);
    const incoming = mail([
      password("p1", "changed elsewhere"),
      authenticator("other", "SEED"),
    ]);
    const merged = mergeAccounts(existing, incoming);
    expect(merged.added).toEqual([]);
    expect(merged.duplicates).toHaveLength(2);
    expect(merged.account.methods).toEqual(existing.methods);
  });

  it("keeps the existing password and reports a different one as a conflict", () => {
    const existing = mail([password("p1", "kept")]);
    const incoming = mail([password("q1", "other")]);
    const merged = mergeAccounts(existing, incoming);
    expect(methodsOfType(merged.account, "password")).toHaveLength(1);
    expect(methodsOfType(merged.account, "password")[0]?.secret).toBe("kept");
    expect(merged.conflicts.map((m) => m.id)).toEqual(["q1"]);
    expect(merged.added).toEqual([]);
  });

  it("takes a password when the existing account holds none", () => {
    const existing = mail([authenticator("a1", "SEED")]);
    const incoming = mail([password("q1", "pw")]);
    const merged = mergeAccounts(existing, incoming);
    expect(merged.added.map((m) => m.id)).toEqual(["q1"]);
  });

  it("adds a second authenticator with a different seed", () => {
    const existing = mail([authenticator("a1", "ONE")]);
    const incoming = mail([authenticator("a2", "TWO")]);
    const merged = mergeAccounts(existing, incoming);
    expect(methodsOfType(merged.account, "authenticator")).toHaveLength(2);
  });

  it("re-mints an id that collides with a different method", () => {
    const existing = mail([authenticator("same", "ONE")]);
    const incoming = mail([
      { id: "same", type: "api-key", key: "k", header: "" },
    ]);
    const merged = mergeAccounts(existing, incoming);
    const ids = merged.account.methods.map((m) => m.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toBe("same");
  });

  it("never reads a sealed password: a peppered one is compared by id only", () => {
    const peppered = {
      ...password("p1", ""),
      pepper: true,
    };
    const existing = mail([peppered]);
    const incoming = mail([password("q1", "")]);
    const merged = mergeAccounts(existing, incoming);
    expect(merged.conflicts.map((m) => m.id)).toEqual(["q1"]);
  });
});
