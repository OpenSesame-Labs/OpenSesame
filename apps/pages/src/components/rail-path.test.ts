/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { nextSectionOpen, rowSelected } from "./PageTreeBranch.js";
import { selectedRailPath } from "./rail-path.js";
import { railMoveNavigates as navigates } from "./useRailKeyboard.js";

const catalog = "/connections#catalog";
const github = `${catalog}-github`;
const encryption = `${catalog}-encryption`;

describe("shared rail branch helpers", () => {
  it("seeds open only by flipping the current section", () => {
    expect(nextSectionOpen(true, true)).toBe(false);
    expect(nextSectionOpen(true, false)).toBe(true);
    expect(nextSectionOpen(false, false)).toBe(true);
    expect(nextSectionOpen(false, true)).toBe(true);
  });

  it("selects a row by href or preview path", () => {
    const href = "/vault?f=login";
    const connector = { href: "/connections/github", selectTo: github };
    expect(rowSelected(href, { href })).toBe(true);
    expect(rowSelected(github, connector)).toBe(true);
    expect(rowSelected("/vault", { href: "/settings" })).toBe(false);
  });
});

describe("the rail path for password health", () => {
  const vault = (path: string, filter = "all") =>
    selectedRailPath(path, "", null, filter, null, "general");

  it("stands on the health page while that report is open", () => {
    expect(vault("/vault/health")).toBe("/vault/health");
    expect(vault("/vault/health/", "favorites")).toBe("/vault/health");
  });

  it("keeps a vault filter on its own row", () => {
    expect(vault("/vault")).toBe("/vault");
    expect(vault("/vault", "favorites")).toBe("/vault?f=favorites");
  });
});

it("keeps canonical share URLs and legacy access routes on the actual rail entry", () => {
  const record = (path: string, hash: string, view: string | null = null) =>
    selectedRailPath(path, hash, view, "all", null, "general");
  expect(record("/access", "#identity-shares/share-1", "grants")).toBe(
    "/access?view=grants#share-share-1",
  );
  expect(record("/access/sessions", "#local-sessions/session-1")).toBe(
    "/access?view=sessions#local-sessions",
  );
  expect(record("/wallet/budgets", "#budget-1")).toBe(
    "/wallet/budgets#budget-1",
  );
});

function row(level: number, expanded?: boolean) {
  const node = document.createElement("a");
  node.setAttribute("aria-level", String(level));
  if (expanded !== undefined)
    node.setAttribute("aria-expanded", String(expanded));
  return node;
}

describe("railMoveNavigates", () => {
  function preview(section: string, phone?: boolean) {
    const root = `/${section}`;
    const sessions = `${root}?view=sessions`;
    return navigates(row(2, false), row(1), sessions, root, phone);
  }

  it("does not index the catalog while a group is collapsed", () => {
    expect(navigates(row(3, false), row(3), encryption, catalog)).toBe(false);
  });

  it.each(["access", "identity"])(
    "keeps a collapsed %s view in the phone tree until expansion",
    (section) => expect(preview(section, true)).toBe(false),
  );

  it.each(["access", "identity", "vault"])(
    "preserves ordinary %s query previews outside a phone record tree",
    (section) => expect(preview(section)).toBe(true),
  );

  it("previews an expanded view", () => {
    const sessions = "/access?view=sessions";
    const grants = "/access?view=grants";
    expect(navigates(row(2, true), row(2), sessions, grants)).toBe(true);
  });

  it("previews a leaf once its group is expanded", () => {
    expect(navigates(row(4), row(3, true), github, encryption)).toBe(true);
  });

  it("still opens a collapsed section that is a different page", () => {
    const dest = row(1, false);
    expect(navigates(dest, row(2), "/connections", "/vault?f=trash")).toBe(
      true,
    );
  });
});
