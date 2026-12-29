import { featureOf } from "@opensesame/app-core/lib/capabilities/features.js";
/** @vitest-environment jsdom */
import {
  double,
  installDoublePorts,
  resetDouble,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import type { InstallationCapabilitySelection } from "@opensesame/capability-composition";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  setTimelineSharing,
  sharingTimelines,
} from "../../host/capability-artifacts.js";
import {
  PERSONAL_SELECTION,
  installPanelFixture,
  renderFeatureConfig,
  renderPanel,
  withReceipt,
} from "./settings-panels.test-support.js";

installDoublePorts();
installPanelFixture();

const usageTitle = featureOf("telemetry.external")?.title;
if (!usageTitle) throw new Error("Missing usage report label");

afterEach(cleanup);
afterEach(() => {
  setTimelineSharing(false);
  vi.unstubAllEnvs();
});

function selecting(selectedOptional: string[]) {
  const selection: InstallationCapabilitySelection = {
    ...PERSONAL_SELECTION,
    selectedOptional,
    chosenAlternatives: {},
  };
  const exposure: Record<string, string> = {};
  for (const id of double.preview(selection).approvedCapabilities)
    exposure[id] = `sha256:fixture-${id}`;
  resetDouble({
    selection,
    receipt: { ...withReceipt(), roots: selectedOptional, exposure },
  });
}

describe("a switch that could not take is not drawn (ADR 0158)", () => {
  it("says Connections is needed while Git remote backup runs on it, instead of offering a switch that cannot take", () => {
    selecting(["backup.git-remote"]);
    renderPanel();
    expect(screen.queryByRole("switch", { name: "Connections" })).toBeNull();
    expect(
      screen.getByRole("img", { name: "needed by Git remote backup" }),
    ).toBeTruthy();
  });

  it("keeps the switch of a capability with no surface while a persisted selection runs it, so it can always be turned off", () => {
    selecting(["telemetry.external"]);
    renderPanel();
    const telemetry = screen.getByRole("switch", {
      name: usageTitle,
    });
    expect(telemetry.getAttribute("aria-checked")).toBe("true");
    expect(document.getElementById("feature-telemetry")).not.toBeNull();
  });

  it("requires fresh consent on the direct telemetry capability page", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    selecting(["telemetry.external"]);
    renderFeatureConfig("telemetry", "telemetry.external");
    const toggle = screen.getByRole("switch", { name: usageTitle });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(sharingTimelines()).toBe(true));
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(sharingTimelines()).toBe(false));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("draws no switch for it once nothing selects it", () => {
    selecting(["agents.webmcp"]);
    renderPanel();
    expect(
      screen.queryByRole("switch", {
        name: usageTitle,
      }),
    ).toBeNull();
    expect(document.getElementById("feature-telemetry")).toBeNull();
  });

  it("offers Connections' switch again once nothing runs on it", () => {
    selecting(["connectors.external"]);
    renderPanel();
    expect(screen.getByRole("switch", { name: "Connections" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: /^needed by/ })).toBeNull();
  });
});

it("offers the telemetry switch again after opt-out with a configured relay", () => {
  vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
  selecting([]);
  renderPanel();
  const toggle = screen.getByRole("switch", {
    name: usageTitle,
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  const notice = document.getElementById("feature-telemetry")?.textContent;
  expect(notice).toContain("https://relay.example");
  expect(notice).toContain("IP address");
  expect(notice).toContain("what you type stay private");
});
