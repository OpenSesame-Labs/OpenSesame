import type { VaultItem } from "@opensesame/vault-core";
import { describe, expect, it } from "vitest";
import {
  liveHostStartDisabledReason,
  liveJoinAskDisabledReason,
} from "./form-disabled-reason.js";
import { liveItemPickLabels } from "./item-pick-label.js";
import type { LiveLink } from "./link.js";

describe("liveJoinAskDisabledReason", () => {
  it("names the first missing field", () => {
    const empty = {
      link: null,
      pasted: "",
      needsCode: false,
      code: "",
      name: "",
      busy: false,
    };
    expect(liveJoinAskDisabledReason(empty)).toBe("Paste a live-session link");
    expect(liveJoinAskDisabledReason({ ...empty, pasted: "not-a-link" })).toBe(
      "Paste a live-session link that parses",
    );
    const link: LiveLink = {
      admission: "invite",
      owner: "owner",
      secret: "secret",
      routes: null,
    };
    const join = { ...empty, link, needsCode: true, code: "abcd", name: "Ada" };
    expect(liveJoinAskDisabledReason(join)).toBe(
      "Enter the invite code, eight letters",
    );
  });
});

describe("liveHostStartDisabledReason", () => {
  const host = { loaded: true, starting: false, chosenCount: 0 };
  it("prefers transport refusal over empty title", () => {
    const refused = "Routes file is invalid";
    expect(
      liveHostStartDisabledReason({
        ...host,
        refused,
        title: "",
        scope: "vault",
      }),
    ).toBe(refused);
  });

  it("asks for items when scope is items", () => {
    expect(
      liveHostStartDisabledReason({
        ...host,
        refused: null,
        title: "Team",
        scope: "items",
      }),
    ).toBe("Choose at least one item");
  });
});

const T0 = "2026-01-01T00:00:00.000Z";

function item(id: string, name: string, typeId: string): VaultItem {
  return {
    id,
    name,
    kind: "typed",
    typeId,
    values: {},
    folderId: null,
    favorite: false,
    notes: "",
    fields: [],
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
  };
}

describe("liveItemPickLabels", () => {
  it("adds the type when names collide", () => {
    const labels = liveItemPickLabels([
      item("a", "GitHub", "account"),
      item("b", "GitHub", "secret"),
    ]);
    expect(labels.get("a")).toMatch(/^GitHub · /);
    expect(labels.get("b")).toMatch(/^GitHub · /);
    expect(labels.get("a")).not.toBe(labels.get("b"));
  });

  for (const [title, options, expected] of [
    ["keeps a single name alone", undefined, "Solo"],
    [
      "names the vault on every row when asked",
      { vaultLabel: "personal" },
      "Solo · personal",
    ],
  ] as const) {
    it(title, () => {
      const labels = liveItemPickLabels([item("a", "Solo", "note")], options);
      expect(labels.get("a")).toBe(expected);
    });
  }
});
