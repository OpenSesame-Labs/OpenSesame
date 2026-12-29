import { applyConnectCallbackBase } from "@opensesame/app-core/lib/connect-callback.js";
import {
  connectRoadSeams,
  notifyConnectRoads,
  resetConnectRoadSeams,
} from "@opensesame/app-core/lib/connect-roads.js";
import type { Provider } from "@opensesame/app-core/lib/connections.js";
import {
  ConnectionsError,
  connectionSeams,
} from "@opensesame/app-core/lib/connections.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import { identitySeams } from "@opensesame/app-core/lib/identity.js";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  setVercelConnectAuth,
  usesConnect,
} from "@opensesame/app-core/lib/vercel-connect.js";
import {
  hasConnectRoute,
  vercelConnectCatalog,
} from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { localStore } from "@opensesame/app-core/ports.js";
import { memoryStorage } from "@opensesame/app-core/test-host.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
/** @vitest-environment jsdom */
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectForm } from "./ConnectForm.js";
import { makeConnection } from "./section-fixtures.test-support.js";

const originalSeams = { ...connectionSeams };
const originalIdentity = { ...identitySeams };

/** A Host is named and this browser holds a live grant to it: it opens nothing. */
function nameAHostWithALiveGrant() {
  identitySeams.hostBase = () => "https://host.test";
  identitySeams.hostLocalSessionEligible = () => true;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
});

afterEach(() => {
  cleanup();
  setVercelConnectAuth(null);
  applyConnectCallbackBase("");
  Object.assign(connectionSeams, originalSeams);
  clearNotices();
  Object.assign(identitySeams, originalIdentity);
  resetConnectRoadSeams();
  notifyConnectRoads();
  vi.unstubAllGlobals();
});

function drawBundled(id: string) {
  const provider = getBundledProviders().find((row) => row.id === id);
  if (!provider) throw new Error(`${id} is not bundled`);
  return draw(provider);
}

function draw(provider: Provider) {
  const callbacks = { onFlash: vi.fn(), onConnected: vi.fn() };
  render(<ConnectForm provider={provider} online {...callbacks} />);
  return callbacks;
}

function slackProvider(): Provider {
  const found = vercelConnectCatalog().find((row) => row.id === "slack");
  if (!found) throw new Error("slack missing from the Vercel catalog");
  return found;
}

function githubProvider(): Provider {
  return {
    id: "github",
    displayName: "GitHub",
    category: "backup_recovery",
    docsUrl: "https://docs.github.com/apps",
    authKind: "oauth2_authorization_code",
    supportsRefresh: false,
    configured: false,
    autoConfigurable: false,
    missingConfig: [],
    callbackUrl: null,
    scopes: [],
    egress: {
      scheme: "https",
      authorities: ["api.github.com"],
      pathPrefixes: [],
    },
    operations: ["contents.write"],
  };
}

it("authorizes a Connect-managed provider through the relay", () => {
  applyConnectCallbackBase("http://127.0.0.1:8789");
  connectRoadSeams.usesConnect = usesConnect;
  connectRoadSeams.hasConnectRoute = hasConnectRoute;
  notifyConnectRoads();
  render(
    <ConnectForm
      provider={slackProvider()}
      online
      onFlash={vi.fn()}
      onConnected={vi.fn()}
    />,
  );
  const authorize = screen.getByRole("button", {
    name: "Authorize with Slack",
  });
  expect(authorize instanceof HTMLButtonElement && !authorize.disabled).toBe(
    true,
  );
});

it("offers GitHub App registration and nothing a Host would take", async () => {
  connectionSeams.listIntegrations = vi.fn(async () => []);
  draw(githubProvider());
  expect(
    await screen.findByRole("button", {
      name: "Create GitHub App",
    }),
  ).toBeTruthy();
  // Each of these saved through a Host, which Pages does not speak to: a key
  // that could only fail is not drawn.
  expect(
    screen.queryByLabelText(/Or connect with a personal access token/i),
  ).toBeNull();
  expect(screen.queryByText(/Or use an existing OAuth app/i)).toBeNull();
  expect(
    screen.queryByRole("button", { name: /Authorize with GitHub/i }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: /Save OAuth client/i }),
  ).toBeNull();
});

it("offers the same with a Host named and granted: it opens no road", async () => {
  nameAHostWithALiveGrant();
  connectionSeams.listIntegrations = vi.fn(async () => []);
  draw(githubProvider());
  expect(
    await screen.findByRole("button", {
      name: "Create GitHub App",
    }),
  ).toBeTruthy();
  expect(
    screen.queryByLabelText(/Or connect with a personal access token/i),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: /Authorize with GitHub/i }),
  ).toBeNull();
  expect(screen.queryByLabelText(/Client ID/i)).toBeNull();
});

it("draws nothing to authorize once a local GitHub App is registered", async () => {
  nameAHostWithALiveGrant();
  localStore().setItem(
    "opensesame.github-app.public",
    JSON.stringify({
      id: "123",
      key: "github-oauth",
      displayName: "OpenSesame",
      htmlUrl: "https://github.com/apps/opensesame",
      ownerLogin: "acme",
      ownerType: "User",
      installedByLogin: null,
      installations: [],
    }),
  );
  draw(githubProvider());
  // The App's own presence panel owns what follows; this form has no key left.
  expect(
    screen.queryByRole("button", {
      name: /Create GitHub App for this organization/i,
    }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: /Authorize with GitHub/i }),
  ).toBeNull();
  expect(
    screen.queryByLabelText(/Or connect with a personal access token/i),
  ).toBeNull();
  expect(screen.queryByLabelText(/Client ID/i)).toBeNull();
  expect(screen.queryByText(/Optional settings/i)).toBeNull();
  expect(
    screen.queryByRole("link", { name: /Install GitHub App on an account/i }),
  ).toBeNull();
});

it("hides Create App and PAT when the provider is already configured", () => {
  connectionSeams.listIntegrations = vi.fn(async () => []);
  draw({ ...githubProvider(), configured: true });
  expect(
    screen.queryByRole("button", {
      name: /Create GitHub App for this organization/i,
    }),
  ).toBeNull();
  expect(
    screen.queryByLabelText(/Or connect with a personal access token/i),
  ).toBeNull();
  expect(screen.queryByText(/Optional settings/i)).toBeNull();
  expect(
    screen.queryByRole("link", { name: /Install GitHub App on an account/i }),
  ).toBeNull();
});

const message = { name: "Nothing could be sealed." };
const refusal = new ConnectionsError(0, "unavailable", message.name);
const saveKey = () =>
  screen.getByRole("button", { name: /Save configuration/ });
const serviceId = () => screen.getByLabelText(/^Service ID/);
const apiKey = () => screen.getByLabelText(/^API key \(required\)/);

async function saveWallet() {
  const callbacks = drawBundled("samsung-wallet");
  await userEvent.type(serviceId(), "service-example");
  await userEvent.type(apiKey(), "wallet-api-key");
  const save = saveKey();
  await userEvent.click(save);
  return { ...callbacks, save };
}

async function refusedWallet() {
  connectionSeams.createConnection = vi.fn().mockRejectedValue(refusal);
  const { onConnected } = await saveWallet();
  const mark = await screen.findByRole("img", message);
  return { onConnected, mark };
}

describe("a configuration form", () => {
  it("is drawn on this device", () => {
    const { onFlash } = drawBundled("samsung-wallet");
    expect(saveKey()).toBeTruthy();
    expect(serviceId()).toBeTruthy();
    expect(onFlash).not.toHaveBeenCalled();
  });
  it("is drawn the same with a Host named: it still saves on this device", () => {
    nameAHostWithALiveGrant();
    drawBundled("samsung-wallet");
    expect(saveKey()).toBeTruthy();
  });
});

describe("a configuration save that fails", () => {
  it("keeps everything the person typed", async () => {
    const { onConnected } = await refusedWallet();
    expect(connectionSeams.createConnection).toHaveBeenCalled();
    expect(serviceId()).toHaveProperty("value", "service-example");
    expect(apiKey()).toHaveProperty("value", "wallet-api-key");
    expect(onConnected).not.toHaveBeenCalled();
  });
  it("says why beside the key that was pressed", async () => {
    expect((await refusedWallet()).mark.closest(".go-row")).not.toBeNull();
  });
  it("also puts the sentence in the bell, where it can be read", async () => {
    await refusedWallet();
    const notice = {
      id: "connector:samsung-wallet",
      tone: "err",
      title: "Samsung Wallet",
      body: message.name,
    };
    await waitFor(() => expect(listNotices()).toMatchObject([notice]));
  });

  it("retries into the connection the failed try made, then clears the sentence", async () => {
    const created = makeConnection({ providerId: "samsung-wallet" });
    connectionSeams.createConnection = vi.fn().mockResolvedValue(created);
    connectionSeams.setConnectionConfiguration = vi
      .fn()
      .mockRejectedValueOnce(refusal)
      .mockResolvedValue(created);
    const { onConnected, onFlash, save } = await saveWallet();
    await screen.findByRole("img", message);
    expect(onConnected).not.toHaveBeenCalled();
    await userEvent.click(save);
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(connectionSeams.createConnection).toHaveBeenCalledTimes(1);
    expect(connectionSeams.setConnectionConfiguration).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("img", message)).toBeNull();
    expect(listNotices()).toEqual([]);
    expect(onFlash).toHaveBeenCalledWith({
      tone: "ok",
      text: "Samsung Wallet configuration saved.",
    });
    expect(apiKey()).toHaveProperty("value", "");
  });
});

describe("an API key save that fails", () => {
  const key = () => screen.getByLabelText("API key");
  const connect = () => screen.getByRole("button", { name: /Connect Lithic/ });
  it("keeps the key the person pasted and says why beside the key", async () => {
    const created = makeConnection({ providerId: "lithic" });
    connectionSeams.createConnection = vi.fn().mockResolvedValue(created);
    connectionSeams.setConnectionCredential = vi
      .fn()
      .mockRejectedValue(refusal);
    const { onConnected } = drawBundled("lithic");
    await userEvent.type(key(), "lk_secret");
    await userEvent.click(connect());
    await screen.findByRole("img", message);
    expect(key()).toHaveProperty("value", "lk_secret");
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("is drawn on this device with no road open", () => {
    Object.assign(identitySeams, originalIdentity);
    drawBundled("lithic");
    expect(key()).toBeTruthy();
    expect(connect()).toBeTruthy();
  });
});
