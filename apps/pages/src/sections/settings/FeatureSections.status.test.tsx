/** @vitest-environment jsdom */

import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { featureOf } from "@opensesame/app-core/lib/capabilities/features.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import { FIXTURE_MANAGED_POLICY } from "@opensesame/app-core/lib/configuration/doubles/composition-fixture.js";
import {
  double,
  installDoublePorts,
  resetDouble,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import {
  connectRoadSeams,
  notifyConnectRoads,
  resetConnectRoadSeams,
} from "@opensesame/app-core/lib/connect-roads.js";
import { usesConnect } from "@opensesame/app-core/lib/vercel-connect.js";
import { hasConnectRoute } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import type { InstallationCapabilitySelection } from "@opensesame/capability-composition";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Link, MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  setTimelineSharing,
  sharingTimelines,
} from "../../host/telemetry-relay.js";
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

import { selectionFor } from "./useCapabilityChange.js";

installDoublePorts();
installPanelFixture();

const usageTitle = featureOf("telemetry.external")?.title;
if (!usageTitle) throw new Error("Missing usage report label");

afterEach(() => {
  cleanup();
  setTimelineSharing(false);
  vi.unstubAllEnvs();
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

function renderSelection(...roots: string[]) {
  selecting(roots);
  renderPanel();
}

function switchNamed(name: string) {
  return screen.getByRole("switch", { name });
}

describe("what a switch cannot say is said beside it", () => {
  it("offers no Shared drops switch; sending one is always on", () => {
    selecting(["sharing.household"], "sharing.drops");
    renderPanel();
    expect(screen.queryByRole("switch", { name: "Shared drops" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Secret drops" })).toBeNull();
    expect(switchNamed("Household sharing").getAttribute("aria-checked")).toBe(
      "true",
    );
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
      expect(switchNamed("On-device model").getAttribute("aria-checked")).toBe(
        "true",
      );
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

describe("a switch that could not take is not drawn (ADR 0158)", () => {
  it("says Connections is needed while Git remote backup runs on it, instead of offering a switch that cannot take", () => {
    renderSelection("backup.git-remote");
    expect(screen.queryByRole("switch", { name: "Connections" })).toBeNull();
    expect(
      screen.getByRole("img", { name: "needed by Git remote backup" }),
    ).toBeTruthy();
  });

  it("keeps the switch of a capability with no surface while a persisted selection runs it, so it can always be turned off", () => {
    renderSelection("telemetry.external");
    const telemetry = switchNamed(usageTitle);
    expect(telemetry.getAttribute("aria-checked")).toBe("true");
    expect(document.getElementById("feature-telemetry")).not.toBeNull();
  });

  it("requires fresh consent on the direct telemetry capability page", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    selecting(["telemetry.external"]);
    renderFeatureConfig("telemetry", "telemetry.external");
    const toggle = switchNamed(usageTitle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    for (const enabled of [true, false]) {
      fireEvent.click(toggle);
      await waitFor(() => expect(sharingTimelines()).toBe(enabled));
      expect(toggle.getAttribute("aria-checked")).toBe(String(enabled));
    }
  });

  it("draws no switch for it once nothing selects it", () => {
    renderSelection("agents.webmcp");
    expect(
      screen.queryByRole("switch", {
        name: usageTitle,
      }),
    ).toBeNull();
    expect(document.getElementById("feature-telemetry")).toBeNull();
  });

  it("offers Connections' switch again once nothing runs on it", () => {
    renderSelection("connectors.external");
    expect(switchNamed("Connections")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /^needed by/ })).toBeNull();
  });
});

it("offers the telemetry switch again after opt-out with a configured relay", () => {
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
  renderSelection();
  const toggle = switchNamed(usageTitle);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  const notice = document.getElementById("feature-telemetry")?.textContent;
  expect(notice).toContain("https://relay.example");
  expect(notice).toContain("IP address");
  expect(notice).toContain("what you type stay private");
});

it.each<InstallationCapabilitySelection["delivery"]>([
  { prefetch: "selected", offlineCache: "selected-only" },
  { prefetch: "none", offlineCache: "selected-only" },
  { prefetch: "selected", offlineCache: "shell-only" },
])("preserves delivery %j when Connections is enabled", async (delivery) => {
  resetDouble({
    selection: { ...PERSONAL_SELECTION, delivery },
    receipt: withReceipt(),
  });
  renderPanel();
  const connections = switchNamed("Connections");
  fireEvent.click(connections);
  await waitFor(() => {
    expect(connections.getAttribute("aria-checked")).toBe("true");
    expect(double.commits[0]?.draft.selectedOptional).toContain(
      "connectors.external",
    );
    expect(double.commits[0]?.draft.delivery).toEqual(delivery);
    expect(double.getSnapshot().selection?.delivery).toEqual(delivery);
  });
});

it("keeps the first-setup delivery defaults when there is no existing selection", () => {
  resetDouble({ selection: null, receipt: null });
  const selection = selectionFor(double.getSnapshot(), {
    roots: ["connectors.external"],
    alternatives: {},
  });
  expect(selection.selectedOptional).toContain("connectors.external");
  expect(selection.delivery).toEqual({
    prefetch: "none",
    offlineCache: "shell-only",
  });
  expect(double.commits).toEqual([]);
});
