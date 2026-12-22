/** @vitest-environment jsdom */
import { aiConnectionDraft } from "@opensesame/app-core/lib/ai-connections/presets.js";
import { commitAiConnection } from "@opensesame/app-core/lib/ai-connections/store.js";
import type { Connection } from "@opensesame/app-core/lib/connections.js";
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { deviceConnectorView } from "@opensesame/app-core/lib/device-connector-view.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { aiConnectionUiDependencies } from "./ai/useAiConnection.js";
import {
  connectorIntegration,
  installConnectorIntegration,
} from "./connect/native-connector-integration.test-support.js";
import { ConnectorSettingsPage } from "./SettingsPage.js";
import { SettingsPageConnectPanels } from "./SettingsPageConnectPanels.js";
import { declareConnectionsTutorial } from "./tutorial.test-support.js";

installConnectorIntegration();
declareConnectionsTutorial();
afterEach(cleanup);

it.each([true, false])(
  "offers only the common BYO AI form when generic configuration permission is %s",
  (canConfigure) => {
    const provider = getBundledProviders().find((row) => row.id === "byo-ai");
    if (!provider) throw new Error("Missing BYO AI provider");
    const { container } = render(
      <MemoryRouter initialEntries={["/settings/connections/byo-ai"]}>
        <ConnectorSettingsPage
          provider={provider}
          providerId={provider.id}
          connection={null}
          connections={[]}
          loading={false}
          online
          canConfigure={canConfigure}
          configureHint="Generic configuration is unavailable"
          flash={null}
          rememberOffer={null}
          onFlash={vi.fn()}
          onRememberOffer={vi.fn()}
          onChanged={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("form")).toHaveLength(1);
    expect(
      screen.getByRole("form", { name: "AI connection configuration" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("API family")).toBeTruthy();
    expect(screen.getByLabelText("API base URL")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Save AI connection" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Save configuration" }),
    ).toBeNull();
    expect(screen.queryByRole("heading", { name: "Connect" })).toBeNull();
    expect(screen.queryByText("Not configured.")).toBeNull();
    expect(container.querySelector("#authorization")).toBeNull();
  },
);

function aiPage() {
  connectorIntegration();
  const provider = getBundledProviders().find((row) => row.id === "byo-ai");
  if (!provider) throw new Error("Missing BYO AI provider");
  return (connection: Connection | null) => (
    <MemoryRouter>
      <SettingsPageConnectPanels
        provider={provider}
        connection={connection}
        online
        onFlash={vi.fn()}
        onChanged={vi.fn()}
        identityExperience={false}
        nativeExperience={false}
        onConnect={null}
        deviceSeal={false}
      />
    </MemoryRouter>
  );
}
async function fillConnection() {
  const user = userEvent.setup();
  await user.type(
    screen.getByLabelText("API base URL"),
    "https://custom.example/v1",
  );
  await user.type(screen.getByLabelText("Model ID"), "custom-model");
  await user.type(screen.getByLabelText("API key"), "private-ui-key");
  return user;
}

it("keeps the panel until its save ends, though the saved row arrives first", async () => {
  const page = aiPage();
  const view = render(page(null));
  let finish = () => {};
  let signal: AbortSignal | undefined;
  vi.spyOn(aiConnectionUiDependencies, "save").mockImplementation(
    async (draft, _id, _input, options) => {
      signal = options?.signal;
      const saved = await commitAiConnection(
        draft,
        "fixture-vault",
        "",
        vi.fn(),
      );
      const row = readDeviceRows().find(
        (each) => each.connectionId === saved.connectionId,
      );
      if (!row) throw new Error("The saved connection has no row");
      act(() => view.rerender(page(deviceConnectorView(row))));
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      signal?.throwIfAborted();
      return saved;
    },
  );
  const user = await fillConnection();
  const form = screen.getByRole("form", {
    name: "AI connection configuration",
  });
  await user.click(screen.getByRole("button", { name: "Save AI connection" }));
  await waitFor(() => expect(signal).toBeDefined());
  await act(async () => {});
  expect(form.isConnected).toBe(true);
  expect(signal?.aborted).toBe(false);
  await act(async () => finish());
  expect(
    await screen.findByRole("img", {
      name: "AI connection verified and saved in this vault",
    }),
  ).toBeTruthy();
  expect(form.isConnected).toBe(true);
  expect(
    screen.getByRole("button", { name: "Forget AI connection" }),
  ).toBeTruthy();
  // Another connection of the same provider is another panel.
  view.rerender(page(null));
  expect(form.isConnected).toBe(false);
  expect(
    screen.queryByRole("button", { name: "Forget AI connection" }),
  ).toBeNull();
});

it.each(["an earlier connection", "a new form"])(
  "ends the save when %s is opened during it",
  async (target) => {
    const page = aiPage();
    const commit = (name: string) =>
      commitAiConnection(
        {
          ...aiConnectionDraft("byo-ai"),
          name,
          baseUrl: "https://custom.example/v1",
          model: "custom-model",
          apiKey: "private-ui-key",
        },
        "fixture-vault",
        "",
        vi.fn(),
      );
    const listed = (id: string) => {
      const row = readDeviceRows().find((each) => each.connectionId === id);
      if (!row) throw new Error("The connection has no row");
      return deviceConnectorView(row);
    };
    const earlier = listed((await commit("Earlier")).connectionId);
    const shown = target === "a new form" ? earlier : null;
    const view = render(page(shown));
    let signal: AbortSignal | undefined;
    vi.spyOn(aiConnectionUiDependencies, "save").mockImplementation(
      (_draft, _id, _input, options) => {
        signal = options?.signal;
        return new Promise(() => {});
      },
    );
    const user = await fillConnection();
    const form = screen.getByRole("form", {
      name: "AI connection configuration",
    });
    await user.click(
      screen.getByRole("button", { name: "Save AI connection" }),
    );
    await waitFor(() => expect(signal).toBeDefined());
    view.rerender(page(shown ? null : earlier));
    expect(form.isConnected).toBe(false);
    expect(signal?.aborted).toBe(true);
  },
);
