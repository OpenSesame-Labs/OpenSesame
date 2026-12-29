/**
 * Settings › Integrations — what this installation connects to.
 *
 * One list of sections (`IntegrationSections`), each a feature's third-party
 * services: an identity provider, a key service, a forge to back up to, a
 * password manager, a secret store, a payment provider, an agent harness, a
 * tailnet. A connector is configured by reference on its own page, so nothing
 * here is switched, reviewed or waits on a feature being on (ADR 0189). The
 * switches are Settings › Features.
 */

import { IntegrationPanel } from "@opensesame/integration-ui";
import { SetupTip } from "../../components/SetupTip.js";
import { useSetupLanding } from "./FeatureSetup.js";
import { IntegrationSections } from "./IntegrationSections.js";
import "./capabilities.css";

export function IntegrationsPanel() {
  const panel = useSetupLanding();
  return (
    <IntegrationPanel panelRef={panel}>
      <SetupTip topic="connections" />
      <IntegrationSections />
    </IntegrationPanel>
  );
}
