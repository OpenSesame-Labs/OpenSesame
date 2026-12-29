import { probeAiConnection } from "@opensesame/app-core/lib/ai-connections/inference.js";
import { commitAiConnection } from "@opensesame/app-core/lib/ai-connections/store.js";
import { connectionSeams } from "@opensesame/app-core/lib/connections.js";
/**
 * Moving from one connector page to another inside the one mounted section:
 * nothing provider A produced — a flash, a half-made connection, a typed
 * secret — may surface on provider B.
 */
/** @vitest-environment jsdom */
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import {
  embeddedCatalogSeams,
  getBundledProviders,
} from "@opensesame/app-core/lib/embedded-catalog.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { nativeProviderTransport } from "@opensesame/app-core/lib/native-connector-transport.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import { vercelCatalogSeams } from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { identityHookSeams } from "../bindings/identity.js";
import { useOnlineSeams } from "../lib/use-online.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { ConnectionsSection } from "./ConnectionsSection.js";
import { aiConnectionUiDependencies } from "./connections/ai/useAiConnection.js";
import {
  connectorIntegration,
  installConnectorIntegration,
  integrationProvider,
} from "./connections/connect/native-connector-integration.test-support.js";
import {
  CONNECTIONS_CATALOG as catalog,
  renderAt,
} from "./connections/section-fixtures.test-support.js";
import { declareConnectionsTutorial } from "./connections/tutorial.test-support.js";

const startGithubAppRegistration = vi.fn();
const xai = getBundledProviders().find((row) => row.id === "xai");
if (!xai) throw new Error("the bundled catalog has no xAI row");
const originalConnection = { ...connectionSeams };
const originalEmbedded = { ...embeddedCatalogSeams };
const originalVault = { ...vaultHooksSeams };
const originalOnline = { ...useOnlineSeams };
const originalIdentityHooks = { ...identityHookSeams };
const originalCatalog = vercelCatalogSeams.providers;

Object.assign(useOnlineSeams, { useOnline: () => true });
Object.assign(identityHookSeams, { useIdentitySession: () => null });
Object.assign(vaultHooksSeams, {
  useVault: () => ({ items: [], tomb: "guest", status: "unlocked" }),
});
function installCatalog(rows: typeof catalog) {
  Object.assign(embeddedCatalogSeams, {
    bundledProviders: rows,
    readEmbeddedProviders: async () => rows,
    writeEmbeddedProviders: vi.fn().mockResolvedValue(undefined),
  });
  vercelCatalogSeams.providers = () => rows;
}

afterAll(() => {
  Object.assign(vaultHooksSeams, originalVault);
  Object.assign(useOnlineSeams, originalOnline);
  Object.assign(identityHookSeams, originalIdentityHooks);
});

declareConnectionsTutorial();
installConnectorIntegration();

function GoTo({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      {`go to ${to}`}
    </button>
  );
}

/** One `ConnectionsSection` element for every provider, as the app mounts it. */
function renderWithNavigation(path: string, others: string[]) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {others.map((to) => (
        <GoTo key={to} to={to} />
      ))}
      <Routes>
        <Route path="/connections" element={<ConnectionsSection />} />
        <Route
          path="/connections/:providerId"
          element={<ConnectionsSection />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  clearNotices();
  Object.assign(connectionSeams, originalConnection);
  Object.assign(embeddedCatalogSeams, originalEmbedded);
  vercelCatalogSeams.providers = originalCatalog;
  window.history.replaceState({}, "", "/connections");
  vi.clearAllMocks();
});

function modelFixture(...providers: typeof catalog) {
  vi.spyOn(aiConnectionUiDependencies, "save").mockImplementation(
    async (draft) => {
      const native = nativeProviderTransport();
      const transport = {
        fetch: native.fetch,
        assertCurrent: native.assertCurrent,
        signal: new AbortController().signal,
      };
      await probeAiConnection(draft, transport, transport.assertCurrent);
      return commitAiConnection(
        draft,
        "fixture-vault",
        "",
        transport.assertCurrent,
      );
    },
  );
  installCatalog([...catalog, ...providers]);
  // Model saves must be visible through the device's own connection list.
  connectionSeams.listConnections = originalConnection.listConnections;
}

async function saveModel() {
  await userEvent.click(
    screen.getByRole("button", { name: "Save AI connection" }),
  );
  await waitFor(() => expect(readDeviceRows()).toHaveLength(1));
}

async function refuseGithub(...routes: string[]) {
  const fixture = connectorIntegration();
  fixture.replies.push({ status: 401, body: { message: "Bad credentials" } });
  renderWithNavigation("/connections/github", routes);
  await userEvent.click(
    await screen.findByRole("radio", { name: "Personal access token" }),
  );
  await userEvent.type(
    await screen.findByLabelText("GitHub personal access token"),
    "private-browser-token",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Verify and connect GitHub" }),
  );
  await screen.findAllByRole("img", {
    name: /Provider authorization was refused/,
  });
}

async function goTo(id: string, title: string) {
  await userEvent.click(
    screen.getByRole("button", { name: `go to /connections/${id}` }),
  );
  await screen.findByRole("heading", { name: title });
}

describe("moving between connector pages", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/connections");
    installCatalog(catalog);
    Object.assign(connectionSeams, {
      listConnections: vi.fn().mockResolvedValue([]),
      listIntegrations: vi.fn().mockResolvedValue([]),
      startGithubAppRegistration,
      createConnection: vi.fn(),
      setConnectionConfiguration: vi.fn(),
    });
  });
  it("does not carry provider A's error, or its bell notice, onto provider B", async () => {
    await refuseGithub("/connections/better-auth");
    await waitFor(() =>
      expect(listNotices()).toMatchObject([{ id: "connector:github" }]),
    );

    await goTo("better-auth", "Better Auth");
    expect(
      screen.queryByRole("img", { name: /Provider authorization was refused/ }),
    ).toBeNull();
    expect(listNotices()).toEqual([]);
    expect(startGithubAppRegistration).not.toHaveBeenCalled();
  });

  it("does not bring A's error back when A is opened again", async () => {
    await refuseGithub("/connections/better-auth", "/connections/github");
    await goTo("better-auth", "Better Auth");
    await goTo("github", "GitHub");
    expect(
      screen.queryByRole("img", { name: /Provider authorization was refused/ }),
    ).toBeNull();
    expect(
      screen.getByLabelText("GitHub personal access token"),
    ).toHaveProperty("value", "");
    expect(listNotices()).toEqual([]);
  });

  it("starts a supported provider's form empty after another provider verification failed", async () => {
    const fixture = connectorIntegration();
    modelFixture(integrationProvider("notion"), integrationProvider("openai"));
    fixture.replies.push({ body: { error: "invalid_key" }, status: 401 });
    renderWithNavigation("/connections/notion", ["/connections/openai"]);
    await screen.findByRole("heading", { name: "Notion" });
    await userEvent.click(screen.getByRole("radio", { name: "API Key" }));
    await userEvent.type(
      screen.getByLabelText("Notion API key"),
      "private-notion-key",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Verify and connect Notion" }),
    );
    await waitFor(() => expect(fixture.requests).toHaveLength(1));
    await waitFor(() =>
      expect(listNotices()).toMatchObject([
        { id: "connector:notion", tone: "err" },
      ]),
    );
    expect(readDeviceRows()).toEqual([]);
    await userEvent.click(
      screen.getByRole("button", { name: "go to /connections/openai" }),
    );
    // A model provider's first connection is the Add sheet, not a page (ADR 0192).
    await screen.findByRole("dialog", { name: "Connect a model provider" });
    expect(screen.getByLabelText("API key")).toHaveProperty("value", "");
    expect(screen.getByLabelText("Model ID")).toHaveProperty("value", "");
    await userEvent.type(screen.getByLabelText("Model ID"), "fixture-model");
    expect(listNotices()).toEqual([]);
    fixture.replies.push({
      body: { choices: [{ message: { content: "OK" } }] },
    });
    await userEvent.type(
      screen.getByLabelText("API key"),
      "private-openai-key",
    );
    await saveModel();
    const row = readDeviceRows()[0];
    if (!row) throw new Error("Expected OpenAI saved connection");
    expect(row.providerId).toBe("openai");
    expect(fixture.requests[1]?.url).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
    expect(readNativeConnector(row.connectionId)?.status).toBe("connected");
    expect(fixture.requests[1]?.headers.get("Authorization")).toBe(
      "Bearer private-openai-key",
    );
    expect(JSON.stringify(readDeviceRows())).not.toContain(
      "private-notion-key",
    );
  });
});

const SAVED = "AI connection verified and saved in this vault.";

describe("saving a model provider from its Add sheet", () => {
  it("confirms on the Connections list the save lands on", async () => {
    Object.assign(connectionSeams, { listIntegrations: async () => [] });
    const fixture = connectorIntegration();
    modelFixture(xai);
    fixture.replies.push({
      body: { choices: [{ message: { content: "OK" } }] },
    });
    renderAt("/connections/xai");
    await screen.findByRole("dialog", { name: "Connect a model provider" });
    await userEvent.type(screen.getByLabelText("Model ID"), "fixture-model");
    await userEvent.type(
      screen.getByLabelText(/API key/i, { selector: 'input[type="password"]' }),
      "xai-private-key-0123456789",
    );
    await saveModel();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Connect a model provider" }),
      ).toBeNull(),
    );
    await screen.findByRole("heading", { name: "Connections" });
    expect(await screen.findByRole("img", { name: SAVED })).toBeTruthy();
    expect(fixture.requests[0]?.url).toBe(
      "https://api.x.ai/v1/chat/completions",
    );
    expect(fixture.requests[0]?.headers.get("Authorization")).toBe(
      "Bearer xai-private-key-0123456789",
    );
    expect(JSON.stringify(readDeviceRows())).not.toContain(
      "xai-private-key-0123456789",
    );
    // a success is a quiet mark on the page, never a failure in the tray
    expect(listNotices()).toEqual([]);
  });
});
