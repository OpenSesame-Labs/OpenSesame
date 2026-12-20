import type {
  LocalIdentity,
  LocalIdentityKind,
} from "@opensesame/app-core/lib/local-directory.js";
import {
  IDENTITY_LABELS,
  IDENTITY_VIEWS,
} from "@opensesame/app-core/lib/section-view-names.js";
import {
  type PageTreeLeaf,
  type PageTreeSource,
  pageTabTree,
} from "../../lib/page-to-tree.js";
import type { DeviceWorkspaceExtras } from "./device-workspace-rows.js";
import { deviceWorkspaceRows } from "./device-workspace-rows.js";
import type { HostedIdentityRows } from "./hosted-identity-rail.js";
export type IdentityRailSnapshot = {
  hosted?: HostedIdentityRows;
  directory?: readonly LocalIdentity[];
  providers?: readonly { id: string; label: string }[];
  devices?: readonly { id: string; name: string }[];
  /** Matches `DevicesWorkspace` tailnet and directory approval rows (B7-6). */
  deviceWorkspaceExtras?: DeviceWorkspaceExtras;
};

const VIEW_KIND = {
  people: "person",
  agents: "agent",
  "service-accounts": "application",
  organization: "organization",
} as const satisfies Partial<
  Record<(typeof IDENTITY_VIEWS)[number], LocalIdentityKind>
>;

function leaf(view: string, id: string, label: string): PageTreeLeaf {
  return {
    id,
    label,
    href: `/identity?view=${view}#${encodeURIComponent(id)}`,
  };
}

function itemsFor(
  view: (typeof IDENTITY_VIEWS)[number],
  snapshot: IdentityRailSnapshot,
): PageTreeLeaf[] {
  if (snapshot.hosted && view !== "devices" && view !== "providers")
    return (snapshot.hosted[view] ?? []).map((record) =>
      leaf(view, record.id, record.label),
    );
  const directory = snapshot.directory ?? [];
  if (view === "providers") {
    return (snapshot.providers ?? []).map((record) =>
      leaf(view, record.id, record.label),
    );
  }
  if (view === "devices") {
    const extras = snapshot.deviceWorkspaceExtras ?? {
      tailnet: false,
      approval: false,
    };
    return deviceWorkspaceRows(snapshot.devices ?? [], extras).map((row) => ({
      id: row.id,
      label: row.label,
      href: row.href,
    }));
  }
  // SAFETY: test/fixture or boundary-checked value matches keyof typeof VIEW_KIND].
  const kind = VIEW_KIND[view as keyof typeof VIEW_KIND];
  if (!kind) return [];
  return directory
    .filter((entry) => entry.kind === kind)
    .map((entry) => leaf(view, entry.id, entry.name));
}

/** What each Identity tab is, for `K` and `Explain` on its row (ADR 0229). */
export const IDENTITY_EXPLAIN = {
  people: "People known to this device. A person can be given a grant.",
  agents: "Agents known to this device. An agent can be given a grant.",
  providers:
    "Identity providers this device can sign in with. Register one before using it to sign in.",
  devices: "Devices known to this identity.",
  "service-accounts":
    "Applications registered to request sign-in. Each request still requires approval.",
  organization:
    "An organization groups people and agents. Its roles control who can manage it; they do not grant access to applications or connectors.",
} satisfies Record<(typeof IDENTITY_VIEWS)[number], string>;

/** Identity page: each tab is a subtree of the records that tab shows. */
export function identityPageSources(
  snapshot: IdentityRailSnapshot = {},
  views: readonly (typeof IDENTITY_VIEWS)[number][] = IDENTITY_VIEWS,
): PageTreeSource[] {
  return views.map((id) => ({
    id,
    label: IDENTITY_LABELS[id],
    explain: IDENTITY_EXPLAIN[id],
    guide: `identity.${id}`,
    href: `/identity?view=${id}`,
    items: itemsFor(id, snapshot),
  }));
}

export function identityPageTree(
  snapshot: IdentityRailSnapshot = {},
  views: readonly (typeof IDENTITY_VIEWS)[number][] = IDENTITY_VIEWS,
) {
  return pageTabTree(identityPageSources(snapshot, views));
}
