import { describe, expect, it } from "vitest";
import { createItem, newUri } from "./model.js";
import { itemPath, tombPath } from "./paths.js";

describe("vault tree paths", () => {
  it("maps root and folder items into the tomb path space", () => {
    const root = createItem("account");
    root.name = "Mail";
    const nested = createItem("secret");
    nested.name = "Deploy token";
    nested.folderId = "work";
    const folders = [{ id: "work", name: "Work", createdAt: "2026-08-29" }];

    expect(itemPath(root, folders)).toBe("Mail");
    expect(itemPath(nested, folders)).toBe("Work/Deploy token");
    expect(tombPath("personal", itemPath(nested, folders))).toBe(
      "personal:/Work/Deploy token",
    );
  });

  it("keeps item slashes inside one visible tree segment", () => {
    const item = createItem("note");
    item.name = "prod/us-east";
    expect(itemPath(item, [])).toBe("prod／us-east");
  });

  it("keeps a derived host/user label in one segment, unique per account", () => {
    const first = createItem("account", "Account aaaaaaaa");
    const second = createItem("account", "Account bbbbbbbb");
    if (first.kind !== "account" || second.kind !== "account") {
      throw new Error("fixture");
    }
    first.id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    second.id = "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee";
    first.username = "niri";
    second.username = "niri";
    first.uris = [newUri("https://example.com")];
    second.uris = [newUri("https://example.com")];
    const firstPath = itemPath(first, []);
    const secondPath = itemPath(second, []);
    expect(firstPath).toBe("example.com／niri aaaaaaaa");
    expect(secondPath).toBe("example.com／niri bbbbbbbb");
    expect(firstPath.includes("/")).toBe(false);
    expect(secondPath.includes("/")).toBe(false);
    expect(firstPath).not.toBe(secondPath);
  });

  it("keeps the same path suffix after the derived label is sealed", () => {
    const account = createItem("account", "Account aaaaaaaa");
    if (account.kind !== "account") throw new Error("fixture");
    account.id = "cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee";
    account.username = "niri";
    account.uris = [newUri("https://example.com")];
    expect(itemPath(account, [])).toBe("example.com／niri cccccccc");
    account.name = "example.com/niri";
    expect(itemPath(account, [])).toBe("example.com／niri cccccccc");
  });

  it("uniquifies two accounts that already store the same host/user name", () => {
    const first = createItem("account", "example.com/niri");
    const second = createItem("account", "example.com/niri");
    if (first.kind !== "account" || second.kind !== "account") {
      throw new Error("fixture");
    }
    first.id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    second.id = "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee";
    first.username = "niri";
    second.username = "niri";
    first.uris = [newUri("https://example.com")];
    second.uris = [newUri("https://example.com")];
    expect(itemPath(first, [])).toBe("example.com／niri aaaaaaaa");
    expect(itemPath(second, [])).toBe("example.com／niri bbbbbbbb");
    expect(itemPath(first, [])).not.toBe(itemPath(second, []));
  });
});
