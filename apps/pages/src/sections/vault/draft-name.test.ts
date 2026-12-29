import { newItemDraft } from "@opensesame/app-core/lib/vault/new-draft.js";
import { newUri } from "@opensesame/vault-core";
import { expect, it } from "vitest";
import { descriptiveName } from "./draft-name.js";

it("uses the username alone or alongside the first usable hostname", () => {
  const draft = newItemDraft("account");
  if (draft.kind !== "account") throw new Error("Expected account");
  draft.username = "";
  expect(descriptiveName(draft)).toBe("");
  draft.username = "  team/ada  ";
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
