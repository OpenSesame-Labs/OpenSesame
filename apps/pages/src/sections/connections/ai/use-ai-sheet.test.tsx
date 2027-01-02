/** @vitest-environment jsdom */
import { aiConnectionDraft } from "@opensesame/app-core/lib/ai-connections/presets.js";
import * as aiRuntime from "@opensesame/app-core/lib/ai-connections/runtime.js";
import { commitAiConnection } from "@opensesame/app-core/lib/ai-connections/store.js";
import type { Connection } from "@opensesame/app-core/lib/connections.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectInTray } from "../../../components/tray.test-support.js";
import {
  connectorIntegration,
  installConnectorIntegration,
} from "../connect/native-connector-integration.test-support.js";
import { makeConnection } from "../section-fixtures.test-support.js";
import { AiInferenceWorkspace } from "./AiInferenceWorkspace.js";
import {
  type AiSheetInput,
  aiProviderSheetTarget,
} from "./ai-provider-sheet-target.js";
import { useAiSheet } from "./use-ai-sheet.js";

installConnectorIntegration();

beforeEach(() => {
  connectorIntegration();
});

const route = (id?: string) => (id ? `/connections/${id}` : "/connections");
const providers = getBundledProviders();
const live = makeConnection({ providerId: "xai", status: "active" });

type Props = {
  providerId: string | undefined;
  connections: readonly Connection[] | null;
};

function mount(initial: Props, onFlash = vi.fn()) {
  return renderHook(
    ({ providerId, connections }: Props) =>
      useAiSheet({
        providerId,
        connectionId: undefined,
        pathname: route(providerId),
        providers,
        connections,
        reload: async () => undefined,
        onFlash,
      }),
    {
      initialProps: initial,
      wrapper: ({ children }: { children: ReactNode }) => (
        <MemoryRouter>{children}</MemoryRouter>
      ),
    },
  );
}

it("opens for a provider with no connection once the list has loaded, and not before", () => {
  const view = mount({ providerId: "xai", connections: null });
  expect(view.result.current.target).toBeNull();
  view.rerender({ providerId: "xai", connections: [] });
  expect(view.result.current.target?.provider.id).toBe("xai");
});

it("is the connection's page when one exists", () => {
  const view = mount({ providerId: "xai", connections: [live] });
  expect(view.result.current.target).toBeNull();
});

function removeConnection() {
  const view = mount({ providerId: "xai", connections: [live] });
  view.rerender({ providerId: "xai", connections: [] });
  expect(view.result.current.target).toBeNull();
  return view;
}

it("stays on the page when its connection is removed, rather than offering to add it again", () => {
  const view = removeConnection();
  view.rerender({
    providerId: "xai",
    connections: [{ ...live, status: "revoked" }],
  });
  expect(view.result.current.target).toBeNull();
});

it("decides again on the next arrival, from the catalog or at another provider", () => {
  const view = removeConnection();
  view.rerender({ providerId: undefined, connections: [] });
  view.rerender({ providerId: "xai", connections: [] });
  expect(view.result.current.target?.provider.id).toBe("xai");
  view.rerender({ providerId: "openai", connections: [] });
  expect(view.result.current.target?.provider.id).toBe("openai");
});

const saved = {
  tone: "ok",
  text: "xAI access verified and saved on this device.",
} as const;

it("holds what connecting says until the list is showing, and raises it there once", () => {
  const onFlash = vi.fn();
  const view = mount({ providerId: "xai", connections: [] }, onFlash);
  act(() => view.result.current.connected(saved));
  // still on the provider's route: a flash raised now would be read back on
  // its scope, which the landing is about to leave
  expect(onFlash).not.toHaveBeenCalled();
  view.rerender({ providerId: undefined, connections: [] });
  expect(onFlash).toHaveBeenCalledTimes(1);
  expect(onFlash).toHaveBeenCalledWith({ ...saved, connected: true });
  view.rerender({ providerId: undefined, connections: [live] });
  expect(onFlash).toHaveBeenCalledTimes(1);
});

it("drops it when the person goes to another provider instead of the list", () => {
  const onFlash = vi.fn();
  const view = mount({ providerId: "xai", connections: [] }, onFlash);
  act(() => view.result.current.connected(saved));
  view.rerender({ providerId: "openai", connections: [] });
  view.rerender({ providerId: undefined, connections: [] });
  expect(onFlash).not.toHaveBeenCalled();
});

function targetFor(id: string, options: Partial<AiSheetInput> = {}) {
  const provider = getBundledProviders().find((item) => item.id === id);
  if (!provider) throw new Error(`no bundled row ${id}`);
  return aiProviderSheetTarget({
    provider,
    connections: [],
    connectionId: undefined,
    pathname: route(id),
    ...options,
  });
}

describe("when a model provider opens the Add sheet", () => {
  it("opens for a first connection the browser can make", () => {
    const target = targetFor("xai");
    expect(target?.provider.id).toBe("xai");
    expect(target?.method.id).toBe("api-key");
    expect(target?.method.fields.some((field) => field.secret)).toBe(true);
  });

  it("stays a page for a connection that exists, and for a revoked one it opens", () => {
    expect(
      targetFor("xai", { connections: [{ status: "active" }] }),
    ).toBeNull();
    expect(
      targetFor("xai", { connections: [{ status: "revoked" }] })?.provider.id,
    ).toBe("xai");
  });

  it("never opens for a connection the route names, or from Settings", () => {
    expect(targetFor("xai", { connectionId: "conn_1" })).toBeNull();
    expect(
      targetFor("xai", { pathname: "/settings/connections/xai" }),
    ).toBeNull();
  });

  it("is only for model providers", () => {
    expect(targetFor("github")).toBeNull();
    expect(targetFor("xai", { provider: null })).toBeNull();
  });

  it("opens the configured NVIDIA API route without verifying or sending a key", () => {
    const runtime = connectorIntegration();
    const target = targetFor("nvidia");
    expect(target?.provider.id).toBe("nvidia");
    expect(target?.method.id).toBe("api-key");
    expect(target?.method.available).toBe(true);
    expect(target?.method.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "api_key",
          secret: true,
          required: true,
        }),
      ]),
    );
    expect(runtime.requests).toEqual([]);
  });

  it("keeps providers without a configured API-key contract on their page", () => {
    for (const id of ["litellm", "google-vertex"]) {
      expect(targetFor(id), id).toBeNull();
    }
  });
});

it("reports a model request failure in the tray and keeps the prompt available for retry", async () => {
  const connection = await commitAiConnection(
    {
      ...aiConnectionDraft("byo-ai"),
      model: "selected-model",
      baseUrl: "https://models.example/v1",
      authentication: "none",
    },
    "fixture-vault",
    "",
    vi.fn(),
  );
  const failure = "The model service is temporarily unavailable.";
  const send = () =>
    userEvent.click(screen.getByRole("button", { name: "Send prompt" }));
  const invoke = vi
    .spyOn(aiRuntime, "performSavedAiInference")
    .mockRejectedValueOnce(new Error(failure))
    .mockResolvedValueOnce({
      providerId: "byo-ai",
      model: "selected-model",
      answer: "Try again succeeded.",
    });
  render(<AiInferenceWorkspace connectionId={connection.connectionId} />);
  await userEvent.type(screen.getByLabelText("Prompt"), "Hello model");
  await send();
  await expectInTray(failure);
  expect(screen.getByRole("img", { name: failure })).toBeTruthy();
  expect(screen.getByLabelText("Prompt")).toHaveProperty(
    "value",
    "Hello model",
  );
  await send();
  await waitFor(() => {
    expect(screen.getByLabelText("Model answer").textContent).toBe(
      "Try again succeeded.",
    );
    expect(screen.queryByRole("img", { name: failure })).toBeNull();
  });
  expect(invoke).toHaveBeenLastCalledWith(
    connection.connectionId,
    expect.objectContaining({
      model: "selected-model",
      messages: [{ role: "user", content: "Hello model" }],
    }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
    expect.any(Function),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
});
