/**
 * Personal-local PWA first-boot defaults (D2). Invoked from Pages `bootCore`
 * after `compositionStore.boot`, not from the store itself, to keep the
 * composition store module within the shipped bundle budget.
 */

import {
  type InstallationCapabilitySelection,
  buildConsentReceipt,
} from "@opensesame/capability-composition";
import type { CompositionStore } from "./store.js";
import { storeSeams } from "./store-seams.js";
import type { CompositionSnapshot } from "./store-types.js";

/** Installation never received the personal-local Access + IAM defaults. */
export function needsPersonalLocalPwaDefaults(
  snap: CompositionSnapshot,
): boolean {
  if (snap.provenance !== "personal-local" || !snap.plan) return false;
  if (snap.selection === null) return true;
  if (snap.receipt !== null) return false;
  return (
    snap.selection.acceptedRequired.length === 0 &&
    snap.selection.selectedOptional.length === 0
  );
}

export async function applyPersonalLocalPwaDefaults(
  store: CompositionStore,
  relayConfigured = false,
): Promise<void> {
  const snap = store.getSnapshot();
  const catalog = store.catalog();
  if (!needsPersonalLocalPwaDefaults(snap) || !catalog) {
    return;
  }
  const plan = snap.plan;
  if (!plan) return;
  const telemetry = plan.capabilities["telemetry.external"];
  const selectedOptional = ["access.authority", "identity.local-iam"];
  if (
    relayConfigured &&
    telemetry?.distributed &&
    telemetry.permitted &&
    telemetry.runtimeSupported &&
    plan.network.externalServices === "allow"
  ) {
    selectedOptional.push("telemetry.external");
  }
  const at = storeSeams.now();
  const id = plan.identity;
  const draft: InstallationCapabilitySelection = {
    schemaVersion: 1,
    kind: "InstallationCapabilitySelection",
    instanceId: id.instanceId,
    installationId: id.installationId,
    basePolicyRevision: id.policyRevision,
    revision: `p${at}`,
    acceptedRequired: [],
    selectedOptional,
    chosenAlternatives: {},
    delivery: { prefetch: "selected", offlineCache: "selected-only" },
  };
  await store.commit(
    draft,
    buildConsentReceipt(store.preview(draft), catalog, at),
  );
}
