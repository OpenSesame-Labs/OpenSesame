/** @vitest-environment jsdom */
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "@opensesame/app-core/lib/device-connector-records.js";
import {
  kvFlush,
  kvForgetAll,
  kvHydrate,
} from "@opensesame/app-core/lib/kv.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { mountContract as mount } from "./connector-mount.test-support.js";
import {
  type PrimaryContract,
  primaryKey,
  primaryOracle,
} from "./native-api-primary.test-support.js";

const catalogContracts: PrimaryContract[] = [
  {
    id: "netlify",
    name: "Netlify",
    origin: "https://api.netlify.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/api/v1/sites?per_page=20",
    readPath: "/api/v1/sites?page=1&per_page=20",
    verifyReply: [{ id: "site_owned", name: "Documentation" }],
    reply: [
      {
        id: "site_owned",
        name: "Documentation",
        password: "private-password",
        build_settings: { env: { SECRET: "private-env" } },
      },
    ],
    action: "List sites",
    operation: "provider.sites.read",
    resultLabel: "Showing 1 sites from first page",
  },
  {
    id: "render",
    name: "Render",
    origin: "https://api.render.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/v1/owners?limit=20",
    readPath: "/v1/owners?limit=20",
    verifyReply: [{ owner: { id: "tea_owned", name: "Team", type: "team" } }],
    reply: [
      {
        owner: {
          id: "tea_owned",
          name: "Team",
          type: "team",
          email: "private@example.test",
        },
        cursor: "private-cursor",
      },
    ],
    action: "List workspaces",
    operation: "provider.workspaces.read",
    resultLabel: "Showing 1 workspaces from first page",
  },
  {
    id: "newsapi",
    name: "NewsAPI",
    origin: "https://newsapi.org",
    headers: { "x-api-key": primaryKey },
    parameters: {},
    verifyPath: "/v2/top-headlines/sources",
    readPath: "/v2/top-headlines/sources",
    verifyReply: { status: "ok", sources: [] },
    reply: {
      status: "ok",
      sources: [
        {
          id: "owned-news",
          name: "Newsroom",
          description: "private-description",
          url: "https://discard.test",
        },
      ],
    },
    action: "List news sources",
    operation: "provider.sources.read",
    resultLabel: "Showing 1 of 1 returned news sources",
  },
  {
    id: "gitlab",
    name: "GitLab",
    origin: "https://gitlab.com",
    authorization: `Bearer ${primaryKey}`,
    parameters: {},
    verifyPath: "/api/v4/user",
    readPath: "/api/v4/projects?membership=true&simple=true&per_page=20&page=1",
    verifyReply: { id: 1, username: "Owned" },
    reply: [
      {
        id: 17,
        name: "Client",
        http_url_to_repo: "https://discard.test",
        ci_config_path: "private-ci",
      },
    ],
    action: "List membership projects",
    operation: "provider.projects.read",
    resultLabel: "Showing 1 membership projects from first page",
  },
];

declareConnectionsTutorial();
const fixtures: Awaited<ReturnType<typeof primaryOracle>>[] = [];
afterEach(async () => {
  cleanup();
  for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
});
async function oracle(contract: PrimaryContract) {
  const result = await primaryOracle(contract);
  fixtures.push(result);
  return result;
}
async function fill(contract: PrimaryContract) {
  const method = screen.queryByRole("radio", { name: "API Key" });
  if (method) await userEvent.click(method);
  await userEvent.type(screen.getByLabelText(/API key$/), primaryKey);
  await userEvent.click(
    screen.getByRole("button", { name: /^Verify and connect / }),
  );
  return screen.findByRole("button", { name: contract.action });
}
async function saved(contract: PrimaryContract) {
  const view = await configureNativeApiConnector({
    providerId: contract.id,
    displayName: "Owned product resources",
    parameters: contract.parameters,
    credentials: { api_key: primaryKey },
  });
  const driver = nativeConnectorDriver("api-key", contract.id);
  return {
    view,
    driver,
    read: (signal?: AbortSignal) =>
      driver.invoke(view.connectionId, contract.operation, {}, signal),
  };
}
it.each(catalogContracts)(
  "$id reaches real common configuration, native TLS resource action and sealed cold reload",
  async (contract) => {
    const o = await oracle(contract);
    mount(contract);
    expect(screen.getAllByRole("heading", { name: "2 Connect" })).toHaveLength(
      1,
    );
    const action = await fill(contract);
    expect(
      screen.queryByRole("button", { name: /^Check .* access$/ }),
    ).toBeNull();
    expect(screen.getByLabelText(/API key$/)).toHaveProperty("value", "");
    await userEvent.click(action);
    const region = await screen.findByRole("region", {
      name: contract.resultLabel,
    });
    expect(within(region).getAllByRole("listitem")).toHaveLength(1);
    expect(region.querySelector("img, a")).toBeNull();
    for (const hidden of [
      primaryKey,
      "private-password",
      "private-env",
      "private@example.test",
      "private-cursor",
      "private-description",
      "private-ci",
    ])
      expect(region.textContent).not.toContain(hidden);
    expect([...o.storage.files.values()].join()).not.toContain(primaryKey);
    expect(JSON.stringify(readDeviceRows())).not.toContain(primaryKey);
    await kvFlush();
    kvForgetAll();
    await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
    const row = readDeviceRows().find(
      (entry) => entry.providerId === contract.id,
    );
    if (!row) throw new Error("Missing sealed provider connection");
    const driver = nativeConnectorDriver("api-key", contract.id);
    await driver.verify(row.connectionId);
    expect(
      await driver.invoke(row.connectionId, contract.operation, {}),
    ).toMatchObject({ label: contract.resultLabel });
    expect(o.requests.map((request) => request.path)).toEqual([
      contract.verifyPath,
      contract.readPath,
      contract.verifyPath,
      contract.readPath,
    ]);
    expect(
      o.requests.every((request) => request.authorized && request.emptyBody),
    ).toBe(true);
    expect(o.context.egressCalls).toEqual([]);
    expect(o.browser).not.toHaveBeenCalled();
  },
);
it.each(catalogContracts)(
  "$id displays real HTTP failures safely and invalidates only lost authorization",
  async (contract) => {
    const o = await oracle(contract);
    const s = await saved(contract);
    const page = mount(contract, s.view.connectionId);
    for (const status of [403, 401]) {
      o.reply({ error: primaryKey }, status);
      await userEvent.click(
        await screen.findByRole("button", { name: contract.action }),
      );
      if (status === 403)
        await screen.findByRole("img", {
          name: /Provider permissions do not allow/,
        });
      else {
        // Lost authorization remounts the action; its old error notice must not survive.
        await waitFor(() =>
          expect(readNativeConnector(s.view.connectionId)?.status).toBe(
            "reauthorize",
          ),
        );
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: contract.action }),
          ).toHaveProperty("disabled", true),
        );
      }
      expect(readNativeConnector(s.view.connectionId)?.status).toBe(
        status === 401 ? "reauthorize" : "connected",
      );
      expect(document.body.textContent).not.toContain(primaryKey);
      expect(JSON.stringify(page.onFlash.mock.calls)).not.toContain(primaryKey);
      expect(
        screen.queryByRole("region", { name: contract.resultLabel }),
      ).toBeNull();
    }
    expect(o.browser).not.toHaveBeenCalled();
  },
);
it.each(catalogContracts)(
  "$id rejects malformed HTTP200 resource data without claiming read success",
  async (contract) => {
    const o = await oracle(contract);
    const s = await saved(contract);
    o.reply({ malformed: true });
    mount(contract, s.view.connectionId);
    await userEvent.click(
      await screen.findByRole("button", { name: contract.action }),
    );
    await screen.findByRole("img", {
      name: /Provider did not return the expected response/,
    });
    expect(
      screen.queryByRole("region", { name: contract.resultLabel }),
    ).toBeNull();
    expect(readNativeConnector(s.view.connectionId)?.status).toBe("connected");
    expect(o.browser).not.toHaveBeenCalled();
  },
);
it.each(catalogContracts)(
  "$id rejects wrong credentials at the independent TLS authentication oracle",
  async (contract) => {
    const o = await oracle(contract);
    await expect(
      configureNativeApiConnector({
        providerId: contract.id,
        displayName: "Wrong key",
        parameters: contract.parameters,
        credentials: { api_key: "wrong-key" },
      }),
    ).rejects.toMatchObject({ code: "authorization" });
    expect(o.requests).toEqual([
      { authorized: false, path: contract.verifyPath, emptyBody: true },
    ]);
    expect(readDeviceRows().some((row) => row.providerId === contract.id)).toBe(
      false,
    );
  },
);
const withdrawals = catalogContracts.flatMap((contract) =>
  ["lease", "node", "vault", "caller"].map((kind) => ({ contract, kind })),
);
it.each(withdrawals)(
  "$contract.id physically closes the held TLS response on $kind withdrawal",
  async ({ contract, kind }) => {
    const o = await oracle(contract);
    const s = await saved(contract);
    const caller = new AbortController();
    const held = o.hold();
    const pending = s.read(caller.signal);
    const rejected = expect(pending).rejects.toThrow();
    await held.arrived;
    if (kind === "lease") o.context.abort();
    if (kind === "node") o.lifetime.abort();
    if (kind === "vault") vaultStore.lock({ recordLastVault: false });
    if (kind === "caller") caller.abort();
    await rejected;
    await held.closed;
    if (kind !== "caller") {
      const count = o.requests.length;
      await expect(s.read()).rejects.toThrow();
      expect(o.requests).toHaveLength(count);
    }
    expect(o.context.egressCalls).toEqual([]);
    expect(o.browser).not.toHaveBeenCalled();
  },
);
it.each(catalogContracts)(
  "$id common Settings action unmount cancels its original TLS stream",
  async (contract) => {
    const o = await oracle(contract);
    const s = await saved(contract);
    const page = mount(contract, s.view.connectionId);
    const held = o.hold();
    await userEvent.click(
      await screen.findByRole("button", { name: contract.action }),
    );
    await held.arrived;
    page.unmount();
    await held.closed;
    expect(page.onFlash).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("region", { name: contract.resultLabel }),
    ).toBeNull();
    expect(o.browser).not.toHaveBeenCalled();
  },
);
