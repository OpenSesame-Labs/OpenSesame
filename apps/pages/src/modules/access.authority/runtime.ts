/**
 * `access.authority` — the Access section (the local PAM plane): grants,
 * requests, sessions, connectors, resources and policies, its rail subtree,
 * the `g a` jump, the `/agents` and `/sites` aliases that redirect here, and
 * the authored walkthroughs that point at its tabs.
 *
 * Egress this module wraps (existing transport, listed for the catalog):
 *  - Host API `/api/v1/tasks*`, `/api/v1/delegations*`, `/api/v1/relay*`,
 *    receipts and browser pairing via `hostFetch` — user-initiated on tab
 *    open, only when a Host is configured (`useHostConfigured`).
 *  - Identity API resources and session receipts via `identityFetch` — same
 *    condition on the Identity API.
 *  - Access › Connectors reads the Nango-compatible directory's two listing
 *    routes (`lib/connector-directory.ts`) — user-initiated Sync; that code
 *    is `connectors.external`'s, so the tab should follow that capability's
 *    approval (reported to wave A; not gated here).
 *  Everything under Grants / Requests / Policies is sealed local records:
 *  no network at all.
 *
 * Side effects: none at import; on unlock it writes any receipt still waiting. The section, the tree and every panel are
 * React components that read on mount.
 */

import type {
  CapabilityRuntime,
  TreeProps,
} from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { flushReceipts } from "@opensesame/app-core/lib/device-receipts.js";
import {
  ACCESS_LABELS,
  ACCESS_VIEWS,
} from "@opensesame/app-core/lib/section-view-names.js";
import {
  ACCESS_ROUTES,
  ACCESS_TARGETS,
} from "@opensesame/app-core/tutorial/registry/access-catalog.js";
import { ACCESS_GOALS } from "@opensesame/app-core/tutorial/registry/access-goals.js";
import { AUTHORITY_GOALS } from "@opensesame/app-core/tutorial/registry/authority-help.js";
import { IDENTITY_GOALS } from "@opensesame/app-core/tutorial/registry/identity-goals.js";
import { NAV_ACCESS_GOALS } from "@opensesame/app-core/tutorial/registry/section-nav-goals.js";
import { Suspense, createElement } from "react";
import { lazy } from "../../lib/stale-asset.js";
import { createActivation } from "../activation.js";
import { registerTutorial } from "../tutorial-contributions.js";
import { pickById } from "../tutorial-pick-b.js";
import { AccessRedirect } from "./AccessRedirect.js";

const LazyAccessSection = lazy(() =>
  import("../../sections/AccessSection.js").then((module) => ({
    default: module.AccessSection,
  })),
);

function AccessSection() {
  return createElement(
    Suspense,
    { fallback: createElement("div", { "aria-busy": true, role: "status" }) },
    createElement(LazyAccessSection),
  );
}

const LazyAccessRailTree = lazy(() =>
  import("./AccessRailTree.js").then((module) => ({
    default: module.AccessRailTree,
  })),
);

function AccessRailTree(props: TreeProps) {
  return createElement(
    Suspense,
    { fallback: null },
    createElement(LazyAccessRailTree, props),
  );
}

export const CAPABILITY = "access.authority";

/**
 * Authored beside the registry: the Access partition whole, the Host
 * authority walkthroughs, plus the identity-partition entries whose
 * operations the catalog lists under this capability (the local request,
 * policy and access walkthroughs all navigate to `/access`; the claim
 * ceremony on the Identity page exercises `delegations.claim`).
 */
export const TUTORIAL = {
  targets: [...ACCESS_TARGETS],
  goals: [
    ...ACCESS_GOALS,
    ...AUTHORITY_GOALS,
    ...NAV_ACCESS_GOALS,
    ...pickById(IDENTITY_GOALS, [
      "identity.local.requests.manage",
      "identity.local.policy.manage",
      "identity.local.access.manage",
      "authority.portal.templates.manage",
      "authority.portal.templates.read",
    ]),
  ],
  routes: ACCESS_ROUTES,
} as const;

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    const activation = createActivation(ctx, CAPABILITY);
    if (activation.disposed()) return activation.handle();

    activation.register("section", {
      id: "access",
      to: "/access",
      label: "Access",
      segment: "access",
      jump: "a",
      icon: "authority",
      order: 30,
      explain:
        "Where you decide what an agent or an application may do for you: grants, requests and active sessions.",
      Tree: AccessRailTree,
    });
    activation.register("route", {
      id: "access",
      path: "/access/:tab?/:rest?",
      element: AccessSection,
      framed: true,
      order: 30,
    });
    activation.register("route", {
      id: "agents-alias",
      path: "/agents",
      element: AccessRedirect,
      framed: false,
      order: 31,
    });
    activation.register("route", {
      id: "sites-alias",
      path: "/sites",
      element: AccessRedirect,
      framed: false,
      order: 32,
    });
    activation.register("command-path", { path: "/access", label: "Access" });
    // The section's six tabs are destinations too — the command bar and the
    // browser tool read the same `command-path` set, and a tab is reachable
    // exactly while the capability that draws it is in the plan. Every
    // Access tab is this one's: the panels behind them are its own.
    for (const view of ACCESS_VIEWS) {
      activation.register("command-path", {
        path: `/access?view=${view}`,
        label: `Access · ${ACCESS_LABELS[view]}`,
      });
    }
    activation.register("keymap-jump", { key: "a", path: "/access" });
    // A receipt decided but not yet written — the trail was busy, or the tab
    // closed first — is written when the vault is next opened (ADR 0162).
    activation.register("unlock-effect", {
      id: "receipts-flush",
      run: ({ tomb }) => flushReceipts(tomb).then(() => undefined),
    });
    registerTutorial(activation, TUTORIAL);

    return activation.handle();
  },
};
