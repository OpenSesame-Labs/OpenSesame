/** Only the kind of task reaches the suggestion policy. Never the fields,
 * clipboard, command text, provider names or even an item identifier. */

import { listLocalBackupTargets } from "@opensesame/app-core/lib/backup-target-local.js";
import {
  featureOf,
  shown,
} from "@opensesame/app-core/lib/capabilities/features.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { settingsPath } from "@opensesame/app-core/lib/crumbs.js";
import { loadHistorySelections } from "@opensesame/app-core/lib/history-backups.js";
import type { PasswordResetReadinessSnapshot } from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import type { EffectivePlan } from "@opensesame/capability-composition";
import { featureConfigPath } from "../sections/settings/feature-config-path.js";

export type SetupLink = { label: string; to: string };

/** Set by the build (`capability-compose-plugin.mjs`). Without optional
 * features every suggestion below is null; naming it lets the build drop them.
 * Read in place: a constant imported from another chunk is not folded. */
const coreOnly = import.meta.env.OPENSESAME_OPTIONAL_FEATURES === false;

const FEATURES = {
  assist: [
    "support.local-ai",
    "Use on-device AI to understand commands in your own words",
  ],
  autofill: [
    "vault.browser-autofill",
    "Set up the browser extension to fill passwords without copying",
  ],
  checks: [
    "vault.security-checks",
    "Check whether your passwords have appeared in a breach",
  ],
  live: [
    "sharing.live",
    "Share items in a live session while this tab is open",
  ],
  contacts: [
    "sharing.trusted-contacts",
    "Require trusted contacts to approve vault unlocks on this device",
  ],
  alerts: [
    "notifications.local",
    "Get notified on this device when a request needs your approval",
  ],
  wallet: ["wallet.spending", "Set spending limits for payments in Wallet"],
  connections: [
    "connectors.external",
    "Turn on Connections to set up services here",
  ],
  reset: [
    "ai.password-reset",
    "Check setup for changing passwords with a remote browser",
  ],
} as const;

export type SetupTopic = keyof typeof FEATURES | "backup" | "types";

/** A switch can add a whole dependency chain. Do not point to one that
 * will fail review, or offer to undo a deliberate disable in this vault. */
function available(plan: EffectivePlan, id: string): boolean {
  const state = plan.capabilities[id];
  if (
    !state ||
    state.restartRequired ||
    state.reasons.includes("RELOAD_REQUIRED")
  )
    return false;
  if (state.approved) return true;
  if (
    !state.distributed ||
    !state.permitted ||
    !state.runtimeSupported ||
    state.selected ||
    state.required ||
    state.reasons.some((reason) => reason !== "NOT_SELECTED")
  )
    return false;
  const entry = capabilityPorts.CAPABILITY_CATALOG.capabilities.find(
    (candidate) => candidate.id === id,
  );
  return (
    entry?.dependencies.every((dependency) => available(plan, dependency)) ===
    true
  );
}

export function featureSetup(
  plan: EffectivePlan,
  topic: keyof typeof FEATURES,
): SetupLink | null {
  if (coreOnly) return null;
  const [id, label] = FEATURES[topic];
  if (
    !plan.policyValid ||
    plan.conflicts.length > 0 ||
    ((topic === "reset" || topic === "checks") &&
      plan.network.externalServices !== "allow") ||
    plan.capabilities[id]?.approved ||
    !available(plan, id)
  )
    return null;
  const feature = featureOf(id);
  if (!feature || !shown(feature, plan).capabilities.includes(id)) return null;
  return {
    label,
    to: featureConfigPath(
      feature.id,
      feature.capabilities.length > 1 ? id : undefined,
    ),
  };
}

export type ProviderSetup = "backups" | "password-reset";

/** A circle draws its members from People on this device. */
export function canSetUpDirectory(plan: EffectivePlan) {
  if (coreOnly) return false;
  const id = "enterprise.directory-provisioning";
  const feature = featureOf(id);
  return (
    plan.policyValid &&
    !plan.conflicts.length &&
    feature &&
    !plan.capabilities[id]?.approved &&
    available(plan, id) &&
    shown(feature, plan).capabilities.includes(id)
  );
}

/** A provider cannot be configured through a switch-only tile. Keep the
 * intended destination when Connections has to be turned on first. */
export function providerSetup(
  plan: EffectivePlan,
  group: ProviderSetup,
  routed: boolean,
): SetupLink | null {
  if (
    coreOnly ||
    !plan.policyValid ||
    plan.conflicts.length ||
    plan.network.externalServices !== "allow"
  )
    return null;
  if (group === "backups" && !plan.capabilities["backup.git-remote"]?.approved)
    return null;
  const label =
    group === "backups"
      ? "Keep an encrypted backup with a service you choose"
      : "Connect a remote browser for password resets";
  if (routed && plan.capabilities["connectors.external"]?.approved) {
    return { label, to: settingsPath("integrations", `#integration-${group}`) };
  }
  const connections = featureSetup(plan, "connections");
  if (!connections) return null;
  return {
    label:
      group === "backups"
        ? "Turn on Connections to back up your encrypted vault"
        : "Turn on Connections to set up a remote browser for password resets",
    to: `${connections.to}?setup=${group}`,
  };
}

/** A default provider without a destination is not a backup. A paused
 * destination is a choice, not an invitation to ask again. No sync here. */
export function hasBackup() {
  return (
    listLocalBackupTargets().length > 0 ||
    loadHistorySelections().some((row) =>
      Boolean(row.remote?.trim() || row.connectionId?.trim()),
    )
  );
}

export type SetupContext = {
  canPair: boolean;
  hasLocalAI: boolean;
  backupConfigured: boolean;
  connectorsOpen: boolean;
};

export function setupLink(
  topic: SetupTopic,
  plan: EffectivePlan,
  context: SetupContext,
): SetupLink | null {
  if (!plan.policyValid || plan.conflicts.length) return null;
  if (topic === "types") {
    return {
      label: "Find and install more item types",
      to: settingsPath("item-types"),
    };
  }
  if (coreOnly) return null;
  switch (topic) {
    case "backup":
      if (context.backupConfigured) return null;
      return providerSetup(plan, "backups", context.connectorsOpen);
    case "autofill":
      if (!context.canPair) return null;
      break;
    case "assist":
      if (!context.hasLocalAI) return null;
      break;
    case "connections":
      if (context.connectorsOpen) return null;
      break;
  }
  return featureSetup(plan, topic);
}

type Missing = Extract<PasswordResetReadinessSnapshot, { ok: false }>["reason"];

export const RESET_APPROVAL_NEEDED =
  "This browser doesn’t have permission to start automatic password changes. Change your password on the website, then update it in the vault.";

function modelSetup(plan: EffectivePlan) {
  const enabled = plan.capabilities["support.local-ai"]?.approved;
  const to = enabled
    ? featureConfigPath("ai", "support.local-ai")
    : featureSetup(plan, "assist")?.to;
  // Tray actions carry only a URL. Both entry points need the same
  // reset-specific model picker and route back to the setup check.
  return to
    ? {
        to: `${to}?setup=password-reset`,
        label: enabled
          ? "Choose an AI model for password changes"
          : "Turn on the on-device model for password changes",
        body: enabled
          ? "Choose an AI model to guide the remote browser through the password change."
          : "Turn on the on-device model to guide the remote browser through the password change.",
      }
    : null;
}

export function resetSetup(
  plan: EffectivePlan,
  reason: Missing,
  routed: boolean,
) {
  if (
    coreOnly ||
    !plan.policyValid ||
    plan.conflicts.length ||
    plan.network.externalServices !== "allow"
  )
    return null;
  if (reason === "approval") return null;
  if (reason === "feature-off") {
    const setup = featureSetup(plan, "reset");
    return (
      setup && {
        ...setup,
        body: "Turn on Password reset to let an agent help change your password in a remote browser.",
      }
    );
  }
  if (reason === "runtime") {
    const setup = providerSetup(plan, "password-reset", routed);
    return (
      setup && {
        ...setup,
        body: `${setup.label}. The agent uses this browser to visit the website.`,
      }
    );
  }
  return modelSetup(plan);
}
