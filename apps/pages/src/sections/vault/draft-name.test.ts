import { newItemDraft } from "@opensesame/app-core/lib/vault/new-draft.js";
import { newUri } from "@opensesame/vault-core";
import { expect, it } from "vitest";
import {
  defaultItemName,
  descriptiveName,
  displayItemName,
  displayRows,
} from "./item-name.js";

it("uses the username alone or alongside the first usable hostname", () => {
  const draft = newItemDraft("account");
  if (draft.kind !== "account") throw new Error("Expected account");
  draft.username = "";
  expect(descriptiveName(draft)).toBe("");
  draft.username = "  team/ada  ";
  expect(descriptiveName(draft)).toBe("team／ada");
  draft.uris = [newUri("*", "wildcard")];
  expect(descriptiveName(draft)).toBe("team／ada");
  draft.uris = [
    newUri("*", "wildcard"),
    newUri("www.example.org/sign-in?next=private#section"),
    newUri("other.org"),
  ];
  expect(descriptiveName(draft)).toBe("example.org · team／ada");
  draft.username = "bob";
  expect(descriptiveName(draft)).toBe("example.org · bob");
  draft.uris = [newUri(`${"subdomain.".repeat(12)}example.org`)];
  expect(descriptiveName(draft)).toMatch(/^….*example\.org · bob$/);
  expect(descriptiveName(draft).length).toBeLessThanOrEqual(120);
});

it("uses only the manifest's public subtitle fields", () => {
  const draft = newItemDraft("wifi");
  if (draft.kind !== "typed") throw new Error("Expected Wi-Fi");
  draft.values = {
    ssid: "Office",
    security: "wpa3",
    passphrase: "private",
    adminUrl: "router.test",
  };
  expect(descriptiveName(draft)).toBe("Office · wpa3");
});

it("keeps secret values, note bodies and card numbers out of names", () => {
  expect(descriptiveName(newItemDraft("secret"))).toBe("");
  expect(descriptiveName({ ...newItemDraft("note"), notes: "private" })).toBe(
    "",
  );
  const card = newItemDraft("card");
  if (card.kind !== "card") throw new Error("Expected card");
  expect(
    descriptiveName({
      ...card,
      brand: "Visa",
      cardholder: "Ada",
      number: "1234",
    }),
  ).toBe("Visa · Ada");
});

it("searches by the rendered title and keeps metadata and row actions field-free", () => {
  const account = newItemDraft("account");
  if (account.kind !== "account") throw new Error("Expected account");
  account.name = defaultItemName(account);
  account.username = "alice";
  account.uris = [newUri("www.example.com")];
  const [row] = displayRows([account], [], new Set(), "alice");
  if (row?.type !== "item") throw new Error("Missing account");
  expect(row.name).toBe("example.com · alice");
  expect(row.item).toBe(account);
  expect(row.item.name).toMatch(/^Account [0-9a-f]{8}$/);
  expect(displayItemName({ ...account, username: "bob" })).toBe(
    "example.com · bob",
  );
  expect(displayItemName({ ...account, name: "Work" })).toBe("Work");
});

it("groups accounts by visible hostname and username, keeping favorites first", () => {
  const account = newItemDraft("account");
  if (account.kind !== "account") throw new Error("Expected account");
  account.name = defaultItemName(account);
  account.uris = [newUri("example.com")];
  const rows = displayRows(
    ["bob", "alice", "zoe"].map((username) => ({
      ...account,
      username,
      favorite: username === "zoe",
    })),
    [],
    new Set(),
    "",
  );
  expect(rows.map((row) => row.name)).toEqual([
    "example.com · zoe",
    "example.com · alice",
    "example.com · bob",
  ]);
});
