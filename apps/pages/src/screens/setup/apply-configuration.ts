/**
 * Commit Minimal, Default or Full. Custom never comes through
 * here: it opens the tabbed ceremony, whose Apply is the only
 * other store commit.
 */

import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { completeSetup, loadSetup } from "@opensesame/app-core/lib/setup.js";
import {
  beginMakingVault,
  offerRecoveryKey,
} from "@opensesame/app-core/lib/vault/pending-import.js";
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
  if (!turnsOnUsualFeatures()) return;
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

/** How long a new vault waits for its features before it is made without them. */
export const FEATURES_WAIT_MS = 8000;

/**
 * Turning the features on fetches files and queues behind other tabs. On a
 * stalled connection that can take for ever, and a person would be left on
 * "Creating your vault…" with no vault: past the wait it finishes behind them.
 */
async function applyRecommendedSetupInTime(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, FEATURES_WAIT_MS);
  });
  await Promise.race([applyRecommendedSetup(), late]);
  clearTimeout(timer);
}

/** What a form says when another tab made this device's vault first. */
export const VAULT_ELSEWHERE =
  "You already made a vault on this device, perhaps in another tab. Open that one instead.";

export class VaultElsewhereError extends Error {
  constructor() {
    super(VAULT_ELSEWHERE);
    this.name = "VaultElsewhereError";
  }
}

const inOtherTab = <Thrown>(caught: Thrown) =>
  caught instanceof Error &&
  /already exists in this scope/.test(caught.message);

/** The recommended features will be turned on as the vault is made. */
export const turnsOnUsualFeatures = () =>
  makeVaultDependencies.loadSetup() === null;

/**
 * Make this device's vault, whatever seals it (ADR 0231), then offer its
 * recovery key. A passkey prompt needs the press that asked for it, and may be
 * refused, so with `prompts` the features wait until there is a vault. An app
 * update waits throughout: the offer takes the hold over from here.
 */
export async function makeVault(
  create: () => Promise<void>,
  prompts = false,
): Promise<void> {
  const done = beginMakingVault();
  try {
    if (!prompts) await applyRecommendedSetupInTime();
    await withUnlockCeremony(create);
    if (prompts) await applyRecommendedSetupInTime();
    makeVaultDependencies.offerRecoveryKey();
  } catch (caught) {
    throw inOtherTab(caught) ? new VaultElsewhereError() : caught;
  } finally {
    done();
  }
}
