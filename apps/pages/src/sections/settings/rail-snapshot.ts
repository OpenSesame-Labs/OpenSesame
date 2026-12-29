import {
  FEATURES,
  isSwitchable,
} from "@opensesame/app-core/lib/capabilities/features.js";
import { INTEGRATIONS } from "@opensesame/app-core/lib/capabilities/integrations.js";
import { useMemo } from "react";
import { useComposition } from "../../bindings/capabilities.js";
import { useContributions } from "../../bindings/contributions.js";
import { featureEnv } from "../../host/capability-artifacts.js";
import { useIdentityConfigured } from "../../lib/use-configured.js";
import { useVault } from "../../lib/vault/hooks.js";
import { useGuestRowShown } from "./CapabilitySwitch.js";
import { useInstallPanelShown } from "./InstallPanel.js";
import type { SettingsRailSnapshot } from "./page-tree.js";
import { useAccountFactorsOffered } from "./security/account-offered.js";
import { useDeadmanPanelShown } from "./security/DeadmanPanel.js";
import { useDuressPanelShown } from "./security/DuressPanel.js";
import { useIntegrationsDrawn } from "./use-integrations-drawn.js";
import { useDeviceOperator } from "./useDeviceOperator.js";

/**
 * Which of Settings' conditional panels draw right now, read by the same
 * rules the page draws them by. The rail and the phone's page index both
 * start here, so neither lists a panel the page does not show.
 */
export function useSettingsPanels(): SettingsRailSnapshot {
  const install = useInstallPanelShown();
  const guests = useGuestRowShown();
  const instancePolicy = useDeviceOperator();
  const account = useAccountFactorsOffered();
  const recovery = Boolean(useVault().header?.unlocks?.recovery);
  const duress = useDuressPanelShown();
  const deadman = useDeadmanPanelShown();
  const panels = useContributions("settings-panel");
  const { plan } = useComposition();
  const identityApi = useIdentityConfigured();
  const env = featureEnv(identityApi);
  const emptyFeatures = FEATURES.filter(
    (feature) => !isSwitchable(feature, plan, env),
  ).map((feature) => feature.id);
  const drawnIntegrations = useIntegrationsDrawn();
  const emptyIntegrations = INTEGRATIONS.filter(
    (integration) =>
      !drawnIntegrations.some((drawn) => drawn.integration === integration),
  ).map((integration) => integration.id);
  const contributed = useMemo(
    () =>
      panels.map(({ id, label, category, order }) => ({
        id,
        label,
        category,
        order,
      })),
    [panels],
  );
  return {
    install,
    guests,
    instancePolicy,
    account,
    recovery,
    contributed,
    duress,
    deadman,
    emptyFeatures,
    emptyIntegrations,
  };
}
