import { describe, expect, it } from "vitest";
import {
  listContext,
  vaultListPath,
  withoutListContext,
} from "./vault-list-path.js";

describe("list context", () => {
  it("keeps only the keys that name a list", () => {
    expect(listContext("?f=note&name=Wifi&folder=work&q=door")).toBe(
      "?f=note&folder=work&q=door",
    );
    expect(listContext("?name=Wifi")).toBe("");
    expect(listContext("")).toBe("");
  });

  it("leaves a creation link's prefill and folder, without the list keys", () => {
    const rest = withoutListContext(
      new URLSearchParams("f=note&q=door&folder=work&name=Wifi"),
    );
    expect(rest.toString()).toBe("folder=work&name=Wifi");
  });

  it("goes back to the chosen list on a phone and a desktop", () => {
    expect(vaultListPath("?f=note", true)).toBe("/vault?f=note");
    expect(vaultListPath("", true)).toBe("/vault?f=all");
    expect(vaultListPath("?f=note", false)).toBe("/vault?f=note");
  });
});
