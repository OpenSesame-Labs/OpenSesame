import {
  FEATURES,
  isSwitchable,
} from "@opensesame/app-core/lib/capabilities/features.js";
import { INTEGRATIONS } from "@opensesame/app-core/lib/capabilities/integrations.js";
import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { connectorTile } from "@opensesame/app-core/lib/connect-roads.js";
import { isRemoteIdentityConfigured } from "@opensesame/app-core/lib/identity.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { LibraryOptions } from "@opensesame/app-core/tutorial/registry/areas.js";
import {
  provideGuideDeviceForm,
  provideGuideInstallOffer,
  provideGuideSupportModelPicks,
  registerGuidePredicates,
} from "@opensesame/app-core/tutorial/registry/predicates.js";
import { readGuidePredicate } from "@opensesame/app-core/tutorial/registry/state.js";
import { featureEnv } from "../host/telemetry-relay.js";
import {
  integrationCandidates,
  integrationDraws,
} from "../sections/settings/provider-tile-items.js";
import { isTouchPointer } from "./gestures.js";
import { installState } from "./install.js";
import { installPanelDraws } from "./install-panel.js";
import { finePointerNow, narrowNow } from "./use-narrow.js";

/** Same offer gate as the Ask and Tutorials tabs, without React hooks. */
export function buildTutorialGateOptions(
  identityApi = isRemoteIdentityConfigured(),
): LibraryOptions {
  const plan = compositionStore.getSnapshot().plan;
  const { status, guest, tomb } = vaultStore.getSnapshot();
  const sealedVault = status === "unlocked" && !guest && Boolean(tomb);
  const tileRoad = (provider: { id: string }) =>
    connectorTile(provider, sealedVault);
  registerGuidePredicates();
  provideGuideInstallOffer(() => installPanelDraws(installState()));
  provideGuideDeviceForm(() => ({
    narrow: narrowNow(),
    keys: finePointerNow(),
    touch: isTouchPointer(),
  }));
  provideGuideSupportModelPicks(
    () => plan?.capabilities["support.local-ai"]?.approved === true,
  );
  const env = featureEnv(identityApi);
  const drawn = new Set(
    FEATURES.filter((feature) => isSwitchable(feature, plan, env)).map(
      (feature) => `feature.${feature.id}`,
    ),
  );
  // Contribution changes refresh the tray throughout unlock. Most refreshes
  // have no integration walkthrough to check. Share one provider grouping
  // across the questions actually asked of this gate, never across gates.
  let candidates: ReturnType<typeof integrationCandidates> | undefined;
  const visibility = new Map<string, boolean>();
  return {
    sectionDrawn(id) {
      if (!id.startsWith("integration.")) return drawn.has(id);
      if (id === "integration.ai") return true;
      const known = visibility.get(id);
      if (known !== undefined) return known;
      const integration = INTEGRATIONS.find(
        (row) => `integration.${row.id}` === id,
      );
      if (!integration) return false;
      candidates ??= integrationCandidates();
      const visible = integrationDraws(integration, tileRoad, candidates);
      visibility.set(id, visible);
      return visible;
    },
    holds: readGuidePredicate,
    installed: (id: string) => plan?.capabilities[id]?.approved === true,
  };
}

import {
  installTutorialQueueLibraryOptions,
  refreshQueuedTutorialTrayNotices,
  rehydrateTutorialQueueNotices,
} from "@opensesame/app-core/lib/tutorial-queue-present.js";

export function publishTutorials(restored: boolean): void {
  installTutorialQueueLibraryOptions(buildTutorialGateOptions());
  if (restored) rehydrateTutorialQueueNotices();
  else refreshQueuedTutorialTrayNotices();
}
export { subscribeConnectRoads } from "@opensesame/app-core/lib/connect-roads.js";
