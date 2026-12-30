import {
  ACCESS_LABELS,
  ACCESS_VIEWS,
} from "@opensesame/app-core/lib/section-view-names.js";
import { describe, expect, it } from "vitest";
import { pageTreeItemCount, pageTreeLeaves } from "../../lib/page-to-tree.js";
import { accessPanel } from "../AccessSection.js";
import { accessPageTree } from "./page-tree.js";
import { shareLeafLabels } from "./share-leaves.js";

function fullTree() {
  return accessPageTree({
    identity: true,
    book: true,
    receipts: true,
    shares: [{ id: "s1", label: "vault: Budget" }],
  });
}

describe("access page tree", () => {
  it("turns each Access tab into a subtree of that tab's page panels", () => {
    const tree = accessPageTree();
    const panels = tree.flatMap((tab) => tab.children);
    const views = new Set<string>(ACCESS_VIEWS);
    expect(tree.map((tab) => tab.id)).toEqual(ACCESS_VIEWS);
    expect(tree).toMatchObject(
      ACCESS_VIEWS.map((id) => ({ label: ACCESS_LABELS[id] })),
    );
    expect(panels.some((panel) => views.has(panel.id))).toBe(false);
    expect(
      panels.filter((panel) => panel.collection).map((panel) => panel.id),
    ).toEqual(["identity-shares"]);
    const headings = tree.map((tab) => [
      tab.id,
      tab.children.map((panel) => panel.label),
    ]);
    expect(Object.fromEntries(headings)).toEqual({
      grants: ["Local application grants", "Identity shares"],
      requests: ["Local requests"],
      sessions: [
        "Sent",
        "Local sessions",
        "Audience templates",
        "Vault share sessions",
      ],
      resources: ["Local resources"],
      connectors: ["Connectors"],
      policies: ["Local application policies"],
    });
    expect(pageTreeLeaves(tree)).toEqual([]);
    expect(tree.every((tab) => pageTreeItemCount(tab) === 0)).toBe(true);
  });

  it("names only panels the page draws: each conditional one when it draws, never a Host panel", () => {
    const tree = fullTree();
    const ids = tree.map((tab) => tab.children.map((panel) => panel.id));
    expect(ids).toEqual([
      ["access-book", "local-grants", "identity-shares"],
      ["hosted-requests", "local-requests"],
      [
        "sent-drops",
        "local-sessions",
        "local-authority-templates",
        "vault-share-sessions",
        "access-receipts",
      ],
      ["local-connectors"],
      ["local-resources"],
      ["local-policies"],
    ]);
    expect(ids.flat().some((id) => id.startsWith("host-"))).toBe(false);
    const tab = (id: string) => tree.find((node) => node.id === id);
    expect(tab("requests")?.children[0]?.label).toBe("Requests for you");
    expect(pageTreeLeaves(tree).map((node) => node.label)).toEqual([
      "vault: Budget",
    ]);
    const grants = tab("grants");
    expect(grants && pageTreeItemCount(grants)).toBe(1);
  });
});

it("names a share as its card does, and adds the policy only to tell two apart", () => {
  const names = new Map([
    ["p_guest", "guest-1"],
    ["p_op", "open-sesame"],
  ]);
  const vault = {
    resourceKind: "vault" as const,
    resourceId: "guest-1",
    resourceLabel: "guest-1",
    issuedAt: 0,
    expiresAt: 3_600_000,
  };
  const shares = [
    { ...vault, id: "a", principalId: "p_guest", policy: "open" },
    { ...vault, id: "b", principalId: "p_guest", policy: "items" },
    { ...vault, id: "c", principalId: "p_op", policy: "open" },
  ];
  expect(shareLeafLabels(shares, names).map((leaf) => leaf.label)).toEqual([
    "guest-1 → guest-1 · Open",
    "guest-1 → guest-1 · Use items",
    "open-sesame → guest-1",
  ]);
});

describe("Access record routes", () => {
  it("opens Identity shares from its canonical path without a legacy fragment", () => {
    expect(accessPanel("grants", "", "/access/shares")).toBe("identity-shares");
    expect(accessPanel("grants", "", "/access/shares-extra")).toBe(
      "local-grants",
    );
  });
  it.each([
    ["grants", "#local-grants/grant-reference", "local-grants"],
    ["grants", "#share-existing-reference", "identity-shares"],
    ["grants", "#pending-existing-reference", "identity-shares"],
    ["grants", "#access-book/imported-reference", "access-book"],
    ["requests", "#hosted-requests/request-reference", "hosted-requests"],
    ["requests", "#local-requests/request-reference", "local-requests"],
    ["sessions", "#sent-drops", "sent-drops"],
    ["sessions", "#vault-session-existing-reference", "vault-share-sessions"],
    [
      "sessions",
      "#local-authority-templates/raid",
      "local-authority-templates",
    ],
    ["sessions", "#access-receipts/receipt-reference", "access-receipts"],
  ])("%s %s opens the one record collection", (view, hash, panel) => {
    expect(accessPanel(view, hash)).toBe(panel);
    const tab = fullTree().find((node) => node.id === view);
    expect(tab?.children.map((child) => child.id)).toContain(panel);
  });
  it("an unrelated hash cannot switch to a collection from another view", () => {
    expect(accessPanel("requests", "#identity-shares")).toBe("local-requests");
  });
});
