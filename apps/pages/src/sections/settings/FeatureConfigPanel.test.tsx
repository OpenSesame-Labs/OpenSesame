/** @vitest-environment jsdom */
import type { ContributionEntry } from "@opensesame/app-core/lib/capabilities/runtime-contract.js";
import { installDoublePorts } from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import { registerContributionForTest } from "@opensesame/app-core/lib/contributions.js";
import { loadModelProvider } from "@opensesame/app-core/lib/model-provider.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter } from "react-router";
import { describe, expect, it, onTestFinished } from "vitest";
import { createTestContext } from "../../modules/test-context.js";
import { FeatureConfigPanel } from "./FeatureConfigPanel.js";
import { sectionCategory } from "./FeatureSections.js";
import {
  installPanelFixture,
  openConnectorPages,
  renderFeatureConfig,
  renderIntegrationsPanel,
  renderPanel,
} from "./settings-panels.test-support.js";

installDoublePorts();
installPanelFixture();

function contribute(panel: ContributionEntry<"settings-panel">) {
  onTestFinished(registerContributionForTest("settings-panel", panel));
}

function contributeRelay() {
  contribute({
    id: "org-vault-directory",
    label: "Organization vaults",
    category: sectionCategory("feature-sharing"),
    Panel: () => <div>Relay directory settings</div>,
    order: 40,
  });
}

describe("a feature's own page", () => {
  it("carries the reason for setup to the switch without turning it on", () => {
    render(
      <MemoryRouter>
        <Link
          to="/settings/features/connections?setup=backups"
          state={{ fromSetup: true }}
        >
          Set up backups
        </Link>
        <FeatureConfigPanel featureId="connections" capabilityId={undefined} />
      </MemoryRouter>,
    );
    const control = screen.getByRole("switch", { name: "Connections" });
    expect(document.activeElement).not.toBe(control);
    fireEvent.click(screen.getByText("Set up backups"));
    expect(
      screen.getByRole("heading", {
        name: "Connections for encrypted backups",
      }),
    ).toBeTruthy();
    expect(document.activeElement).toBe(control);
    expect(control.getAttribute("aria-checked")).toBe("false");
  });

  it("keeps the relay panel off the list and opens it for Vault relay", () => {
    contributeRelay();

    renderPanel();
    expect(screen.queryByText("Relay directory settings")).toBeNull();
    const relay = screen.getByRole("link", { name: "sharing.relay" });
    expect(relay.getAttribute("href")).toBe(
      "/settings/features/sharing/sharing.relay",
    );
    cleanup();

    renderFeatureConfig("sharing", "sharing.relay");
    expect(screen.getByText("Relay directory settings")).toBeTruthy();
  });

  it("opens Networking with its tailnet sync panel", () => {
    contribute({
      id: "tailnet-sync",
      label: "Tailnet sync",
      category: sectionCategory("feature-networking"),
      Panel: () => <div>Tailnet sync settings</div>,
      order: 10,
    });
    renderFeatureConfig("networking", "networking.tailnet");
    expect(screen.getByText("Tailnet sync settings")).toBeTruthy();
  });

  it("refuses a no-surface capability from a direct URL", () => {
    renderFeatureConfig("telemetry", "telemetry.external");
    expect(screen.getByText("Feature not found")).toBeTruthy();
  });

  it("opens Trusted contacts with its directory panel", () => {
    contribute({
      id: "trusted-contacts",
      label: "Trusted contacts",
      category: "security",
      Panel: () => <div>Trusted contacts directory</div>,
      order: 330,
    });
    renderFeatureConfig("sharing", "sharing.trusted-contacts");
    expect(screen.getByText("Trusted contacts directory")).toBeTruthy();
  });

  it("does not give another sharing row the relay's panel", () => {
    contributeRelay();
    renderFeatureConfig("sharing", "sharing.live");
    expect(screen.queryByText("Relay directory settings")).toBeNull();
  });
});

describe("the runtime-installed plugins' sections (ADR 0150 §7)", () => {
  it("draws each plugin as its own section under its own subheader", () => {
    const { container } = renderPanel();
    for (const [id, title] of [
      ["feature-surrogates", "Surrogate credentials"],
      ["feature-autofill", "Browser autofill"],
    ]) {
      const head = container.querySelector(`#${id} .capsection__title`);
      expect(head?.textContent, id).toBe(title);
    }
  });

  it("keeps a capability's panel off Features and draws it on its feature page", () => {
    const id = "plugin-surrogate-proxy";
    contribute({
      id,
      label: id,
      category: sectionCategory("feature-surrogates"),
      Panel: () => <div data-testid={id}>{id}</div>,
      order: 10,
    });
    renderPanel();
    expect(screen.queryByTestId(id)).toBeNull();
    cleanup();

    renderFeatureConfig("surrogates", "agents.surrogate-credentials");
    const tile = screen.getByTestId(id);
    expect(tile.closest(".feature-config")).not.toBeNull();
  });
});

async function installModelPanel() {
  const { capabilityRuntime } = await import(
    "../../modules/support.local-ai/runtime.js"
  );
  const context = createTestContext();
  const handle = await capabilityRuntime.activate(context.ctx);
  // Vitest unwinds panel contributions before disposing their runtime.
  onTestFinished(() => handle.dispose());
  for (const panel of context.entries("settings-panel")) contribute(panel);
}

function expectNoModelChoices() {
  expect(screen.queryByLabelText("Voice model")).toBeNull();
  expect(screen.queryByLabelText("Inference model")).toBeNull();
}

it("composes voice and inference choices into Features AI and saves a model choice there", async () => {
  await installModelPanel();
  const { container } = renderFeatureConfig("ai", "support.local-ai");
  const inference = await screen.findByLabelText("Inference model");
  expect(inference.closest(".feature-config")).not.toBeNull();
  expect(
    screen.getByLabelText("Voice model").closest(".feature-config"),
  ).not.toBeNull();
  expect(
    container.querySelectorAll(
      '[data-guide-targets~="settings.model-provider"]',
    ),
  ).toHaveLength(1);
  await userEvent.selectOptions(inference, "ollama/llama3.2");
  await waitFor(() => {
    expect(screen.getByRole("img", { name: "Saved." })).toBeTruthy();
    expect(loadModelProvider().inference).toMatchObject({
      provider: "ollama",
      model: "llama3.2",
      kind: "local",
    });
  });
  cleanup();
  openConnectorPages();
  renderIntegrationsPanel();
  expectNoModelChoices();
  expect(
    screen.getAllByRole("list", { name: "AI providers" }).length,
  ).toBeGreaterThan(0);
});

it("does not mount model configuration before the AI capability contributes it", () => {
  renderPanel();
  expectNoModelChoices();
  cleanup();
  renderFeatureConfig("ai", "support.local-ai");
  expectNoModelChoices();
});
