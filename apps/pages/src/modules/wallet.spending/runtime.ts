/**
 * `wallet.spending` — budgets, payment methods and spending passes
 * (ADR 0123): the Wallet section with its category rows, the wallet routes,
 * the `g w` jump, and the wallet WebMCP tools (the core filters them by
 * `approvedOperations` before registration).
 *
 * `/wallet/activity` is not registered here: `activity.log` owns that
 * legacy alias and redirects it to `/activity`. When Activity is not
 * approved the path falls through to `/wallet/:category?`, whose unknown
 * category reads as budgets — the redirect to `/wallet` the brief asks for,
 * with no knowledge of another capability's approval needed.
 *
 * Egress: none. The ledger, assignments and passes are browser-local
 * (localStorage scoped by tomb); the agent broker settles in memory.
 * Top-level side effects removed: `lib/spending-ledger.ts`,
 * `lib/spending-leases.ts` and `lib/wallet-assignments.ts` each subscribed
 * to tomb changes at import; each is now a `watch…Scope()` the runtime
 * calls here and unsubscribes on dispose. Every one of those caches is
 * keyed by tomb as well, so a switch nobody observed still misses.
 */

import type { CapabilityRuntime } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import type { Provider } from "@opensesame/app-core/lib/connections.js";
import {
  type FeatureOperation,
  runListedFeature,
} from "@opensesame/app-core/lib/feature-connector-operation.js";
import type { FeatureRequest } from "@opensesame/app-core/lib/feature-request.js";
import {
  performSavedConnector,
  registerCategorySend,
} from "@opensesame/app-core/lib/feature-request-send.js";

import { watchSpendingLeaseScope } from "@opensesame/app-core/lib/spending-leases.js";
import { watchSpendingLedgerScope } from "@opensesame/app-core/lib/spending-ledger.js";
import { watchWalletAssignmentScope } from "@opensesame/app-core/lib/wallet-assignments.js";
import { NAV_WALLET_GOALS } from "@opensesame/app-core/tutorial/registry/section-nav-goals.js";
import {
  WALLET_ROUTES,
  WALLET_TARGETS,
} from "@opensesame/app-core/tutorial/registry/wallet-catalog.js";
import { WALLET_TOOLS } from "@opensesame/app-core/webmcp/wallet-tools.js";
import { applySavedConnectors } from "../../lib/apply-saved-connectors.js";
import { WalletSection } from "../../sections/WalletSection.js";
import { createActivation } from "../activation.js";
import { tagWebMcpTool } from "../ports-b.js";
import { registerTutorial } from "../tutorial-contributions.js";
import { WalletTree } from "./WalletTree.js";

export const CAPABILITY = "wallet.spending";

/** Wallet connectors saved on this device. Payment credentials are never stored. */
export function savedWalletOperation(
  provider: Provider | string,
): FeatureOperation {
  return runListedFeature(provider);
}

export function applySavedWalletConnectors(): FeatureOperation[] {
  return applySavedConnectors(["wallet"], savedWalletOperation);
}

/** Send wallet connectors saved on this device. Payment credentials are refused. */
export function startWalletConnectors(): FeatureRequest[] {
  return applySavedWalletConnectors().map((operation) =>
    walletOperation(operation.providerId),
  );
}

export function walletOperation(providerId: string): FeatureRequest {
  return performSavedConnector(providerId);
}

/** Send wallet connectors saved on this device when a payment runs. */
export function runSavedWalletConnectors(): FeatureRequest[] {
  return startWalletConnectors();
}

export const TUTORIAL = {
  targets: WALLET_TARGETS,
  goals: NAV_WALLET_GOALS,
  routes: WALLET_ROUTES,
} as const;

export const capabilityRuntime: CapabilityRuntime = {
  capability: CAPABILITY,
  async activate(ctx) {
    const activation = createActivation(ctx, CAPABILITY);
    if (activation.disposed()) return activation.handle();
    activation.onDispose(
      registerCategorySend("wallet", runSavedWalletConnectors),
    );

    // The wallet's three tomb-scoped caches follow the active tomb only
    // while this capability is active; dispose unsubscribes all three.
    activation.onDispose(watchSpendingLedgerScope());
    activation.onDispose(watchSpendingLeaseScope());
    activation.onDispose(watchWalletAssignmentScope());

    activation.register("section", {
      id: "wallet",
      to: "/wallet",
      label: "Wallet",
      segment: "wallet",
      jump: "w",
      icon: "card",
      order: 50,
      explain:
        "Budgets, payment methods and spending passes that an agent may spend against with your approval.",
      Tree: WalletTree,
    });
    activation.register("route", {
      id: "wallet",
      path: "/wallet/:category?",
      element: WalletSection,
      framed: true,
      order: 50,
    });
    activation.register("command-path", { path: "/wallet", label: "Wallet" });
    activation.register("keymap-jump", { key: "w", path: "/wallet" });
    registerTutorial(activation, TUTORIAL);
    for (const tool of WALLET_TOOLS) {
      activation.register("webmcp-tool", tagWebMcpTool(tool));
    }

    return activation.handle();
  },
};
