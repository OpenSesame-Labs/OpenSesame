import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { FIXTURE_MANAGED_POLICY } from "@opensesame/app-core/lib/configuration/doubles/composition-fixture.js";
import {
  double,
  installDoublePorts,
  resetDouble,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
/** @vitest-environment jsdom */
import {
  connectRoadSeams,
  notifyConnectRoads,
  resetConnectRoadSeams,
} from "@opensesame/app-core/lib/connect-roads.js";
import { usesConnect } from "@opensesame/app-core/lib/vercel-connect.js";
import { hasConnectRoute } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import type { InstallationCapabilitySelection } from "@opensesame/capability-composition";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { activateForTest } from "../../modules/runtime-test-kit.js";
import * as localAi from "../../modules/support.local-ai/runtime.js";
import { FeatureConfigPanel } from "./FeatureConfigPanel.js";
import {
  PERSONAL_SELECTION,
  installPanelFixture,
  openConnectorPages,
  renderFeatureConfig,
  renderIntegrationsPanel,
  renderPanel,
  withReceipt,
} from "./settings-panels.test-support.js";

installDoublePorts();

installPanelFixture();

afterEach(() => {
  resetConnectRoadSeams();
  notifyConnectRoads();
});

/** Reset to a selection with a receipt that covers exactly its closure. */
function selecting(selectedOptional: string[], transport?: string) {
  const chosenAlternatives: InstallationCapabilitySelection["chosenAlternatives"] =
    transport === undefined ? {} : { transport };
  const selection = {
    ...PERSONAL_SELECTION,
    selectedOptional,
    chosenAlternatives,
  };
  const exposure: Record<string, string> = {};
  for (const id of double.preview(selection).approvedCapabilities)
    exposure[id] = `sha256:fixture-${id}`;
  resetDouble({
    selection,
    receipt: { ...withReceipt(), roots: selectedOptional, exposure },
  });
}

describe("what a switch cannot say is said beside it", () => {
  it("offers no Shared drops switch; sending one is always on", () => {
    selecting(["sharing.household"], "sharing.drops");
    renderPanel();
    expect(screen.queryByRole("switch", { name: "Shared drops" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Secret drops" })).toBeNull();
    expect(
      screen
        .getByRole("switch", { name: "Household sharing" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("lands a reset setup link on model choice when the feature is already on", async () => {
    // The small panel fixture omits the optional model from its catalog.
    const snapshot = {
      ...double.getSnapshot(),
      plan: planWith(["support.local-ai", "ai.password-reset"]),
    };
    Object.assign(capabilityPorts, {
      CAPABILITY_CATALOG,
      compositionStore: { ...double, getSnapshot: () => snapshot },
    });
    const revoke = await activateForTest(localAi, ["settings-panel"]);
    try {
      render(
        <MemoryRouter>
          <Link
            to="/settings/features/ai/support.local-ai?setup=password-reset"
            state={{ fromSetup: true }}
          >
            Choose a model
          </Link>
          <FeatureConfigPanel featureId="ai" capabilityId="support.local-ai" />
        </MemoryRouter>,
      );
      expect(
        screen
          .getByRole("switch", { name: "On-device model" })
          .getAttribute("aria-checked"),
      ).toBe("true");
      fireEvent.click(screen.getByText("Choose a model"));
      expect(
        screen.getByRole("heading", { name: "AI model for password changes" }),
      ).toBeTruthy();
      expect(document.activeElement).toBe(
        screen.getByLabelText("AI model for password changes"),
      );
      expect(screen.queryByLabelText("Voice model")).toBeNull();
      expect(
        screen
          .getByRole("link", { name: "Check password reset setup" })
          .getAttribute("href"),
      ).toBe("/settings/features/password-reset");
    } finally {
      revoke();
    }
  });

  it("draws AI's model picks on AI's feature page only while AI is on", async () => {
    // The fixture runs WebMCP tools, so AI is on — and the picker is the
    // on-device model's own panel, so it arrives with that capability.
    const revoke = await activateForTest(localAi, ["settings-panel"]);
    const on = renderFeatureConfig("ai", "support.local-ai");
    expect(on.container.querySelector("#model-provider")).not.toBeNull();
    expect(
      on.getByLabelText("Voice model").closest(".feature-config"),
    ).not.toBeNull();
    expect(
      on.getByLabelText("Inference model").closest(".feature-config"),
    ).not.toBeNull();
    cleanup();
    const list = renderPanel();
    expect(list.container.querySelector("#model-provider")).toBeNull();
    cleanup();
    const integrations = renderIntegrationsPanel();
    expect(integrations.queryByLabelText("Voice model")).toBeNull();
    expect(integrations.queryByLabelText("Inference model")).toBeNull();
    cleanup();
    // Disabling the capability disposes the settings contribution in the real runtime.
    revoke();
    selecting(["vault.passkey-records"]);
    const off = renderFeatureConfig("ai", "support.local-ai");
    expect(off.container.querySelector("#model-provider")).toBeNull();
    // Connectors stay configurable by reference once Connect's roads are installed.
    connectRoadSeams.usesConnect = usesConnect;
    connectRoadSeams.hasConnectRoute = hasConnectRoute;
    openConnectorPages();
    cleanup();
    const referenced = renderIntegrationsPanel();
    expect(
      referenced.getByRole("list", { name: "AI providers" }).textContent,
    ).toContain("Anthropic");
  });

  it("says when an operator withdrew an always-on capability", () => {
    resetDouble({
      policy: {
        ...FIXTURE_MANAGED_POLICY,
        capabilities: {
          ...FIXTURE_MANAGED_POLICY.capabilities,
          prohibited: [
            ...FIXTURE_MANAGED_POLICY.capabilities.prohibited,
            "settings.core",
          ],
        },
      },
      provenance: "same-origin-deployment",
    });
    renderPanel();
    expect(screen.getByTestId("capabilities-withdrawn").textContent).toContain(
      "withdrawn by operator: Settings",
    );
  });

  it("says nothing when nothing is withdrawn", () => {
    renderPanel();
    expect(screen.queryByTestId("capabilities-withdrawn")).toBeNull();
  });
});
