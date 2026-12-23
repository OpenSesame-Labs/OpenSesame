/**
 * Commit Minimal, Default or Full. Custom never comes through
 * here: it opens the tabbed ceremony, whose Apply is the only
 * other store commit.
 */

import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { holdDirtyEdit } from "@opensesame/app-core/lib/dirty-edit.js";
import { completeSetup, loadSetup } from "@opensesame/app-core/lib/setup.js";
import { offerRecoveryKey } from "@opensesame/app-core/lib/vault/pending-import.js";
import type { InstallationCapabilitySelection } from "@opensesame/capability-composition";
import { withUnlockCeremony } from "../../lib/unlock-ceremony-arm.js";
import {
  EMPTY_DRAFT,
  baseFromSnapshot,
  draftToSelection,
  fullDraft,
  minimalDraft,
} from "../capabilities/CapabilityDraft.js";
import { DEFAULT_EXTENSIONS } from "./default-extensions.js";

export type AppliedConfiguration = "minimal" | "default" | "full";

const SELECTED_DELIVERY: InstallationCapabilitySelection["delivery"] = {
  prefetch: "selected",
  offlineCache: "selected-only",
};

export async function applySetupConfiguration(
  id: AppliedConfiguration,
): Promise<"applied" | "refused"> {
  const snapshot = capabilityPorts.compositionStore.getSnapshot();
  const draft =
    id === "minimal"
      ? minimalDraft()
      : id === "full"
        ? fullDraft(capabilityPorts.CAPABILITY_CATALOG, snapshot.plan)
        : { ...EMPTY_DRAFT, roots: DEFAULT_EXTENSIONS };
  const base = draftToSelection(
    draft,
    baseFromSnapshot(snapshot, new Date().toISOString()),
  );
  // Only Minimal keeps the shell's own delivery: everything that
  // installs a capability prefetches and caches what it selected.
  const selection =
    id === "minimal" ? base : { ...base, delivery: SELECTED_DELIVERY };
  const receipt = capabilityPorts.buildConsentReceipt(
    capabilityPorts.previewPlan(selection),
    capabilityPorts.CAPABILITY_CATALOG,
    new Date().toISOString(),
  );
  const result = await capabilityPorts.compositionStore.commit(
    selection,
    receipt,
  );
  const outcome = capabilityPorts.viewOutcome(result, snapshot.durability);
  return outcome.status === "durable" || outcome.status === "session-only"
    ? "applied"
    : "refused";
}

export const makeVaultDependencies = {
  loadSetup,
  completeSetup,
  applyDefaults: () => applySetupConfiguration("default"),
  offerRecoveryKey,
};

/**
 * The recommended features are applied on the way, without asking: a person
 * who came for a vault cannot yet weigh them, and every one can be changed in
 * Settings. Somebody who opened the setup choices first keeps what they chose.
 * Never a gate: a vault with fewer features on is still the vault asked for.
 */
async function applyRecommendedSetup(): Promise<void> {
  if (makeVaultDependencies.loadSetup() !== null) return;
  try {
    if ((await makeVaultDependencies.applyDefaults()) !== "applied") return;
    await makeVaultDependencies.completeSetup({
      ways: [],
      service: false,
      skipped: [],
    });
  } catch {
    // The setup choices stay unanswered and Settings still has all of them.
  }
}

/**
 * Make this device's vault, whatever seals it (ADR 0231), then offer its
 * recovery key. A passkey prompt needs the press that asked for it, so with
 * `prompts` the features are applied beside it rather than before it. An app
 * update waits throughout: the offer takes the hold over from here.
 */
export async function makeVault(
  create: () => Promise<void>,
  prompts = false,
): Promise<void> {
  const release = holdDirtyEdit("making-vault");
  try {
    const setup = applyRecommendedSetup();
    if (!prompts) await setup;
    await withUnlockCeremony(create);
    await setup;
    makeVaultDependencies.offerRecoveryKey();
  } finally {
    release();
  }
}
