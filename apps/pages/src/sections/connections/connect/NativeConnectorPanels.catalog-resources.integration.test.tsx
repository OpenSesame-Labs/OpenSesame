/** @vitest-environment jsdom */

import { setTimeout as delay } from "node:timers/promises";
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
import { tailscaleBrowserNode } from "@opensesame/app-core/lib/tailscale/browser-node-port.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { isJsonObject } from "@opensesame/os-domain";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { mountContract as mount } from "./connector-mount.test-support.js";
import { ciCloudContracts } from "./native-api-ci-cloud.test-support.js";
import { dataWorkspaceContracts } from "./native-api-data-workspace.test-support.js";
import {
  catalogResources,
  expectSummary,
  fill,
  messagingInventories,
  remountedResources,
  serviceInventories,
} from "./native-api-inventory-cases.test-support.js";
import {
  invalidNumbers,
  plivoContracts,
  plivoSubaccount,
} from "./native-api-plivo.test-support.js";
import {
  type PrimaryContract,
  primaryContracts,
  primaryKey,
  primaryOracle,
  savedResource as saved,
} from "./native-api-primary.test-support.js";

const inventories = [...messagingInventories, ...serviceInventories];
const catalogContracts = catalogResources.concat(
  remountedResources,
  inventories,
  plivoContracts,
  primaryContracts,
  ciCloudContracts,
  dataWorkspaceContracts,
);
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
async function closedWithin(closed: Promise<void>) {
  const state = await Promise.race([
    closed.then(() => "closed"),
    delay(2000, "timeout", { ref: false }),
  ]);
  expect(state).toBe("closed");
}
it.each(catalogContracts)(
  "$id reaches real common configuration, native TLS resource action and sealed cold reload",
  async (contract) => {
    const o = await oracle(contract);
    const page = mount(contract);
    expect(screen.getAllByRole("heading", { name: "2 Connect" })).toHaveLength(
      1,
    );
    const action = await fill(contract);
    expect(
      screen.queryByRole("button", { name: /^Check .* access$/ }),
    ).toBeNull();
    expect(screen.getByLabelText(/API key$/)).toHaveProperty("value", "");
    await userEvent.click(action);
    await waitFor(() => expect(action).toHaveProperty("disabled", false));
    expect(
      page.onFlash.mock.calls.filter(([flash]) => flash.tone === "err"),
    ).toEqual([]);
    expect(o.requests).toHaveLength(2);
    const region = await screen.findByRole("region", {
      name: contract.resultLabel,
    });
    expectSummary(region, contract);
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
    if (
      remountedResources.includes(contract) ||
      plivoContracts.includes(contract)
    ) {
      cleanup();
      mount(contract, row.connectionId);
      expect(screen.getByLabelText(/API key$/)).toHaveProperty("value", "");
      await userEvent.click(
        await screen.findByRole("button", { name: contract.action }),
      );
      await screen.findByRole("region", { name: contract.resultLabel });
    } else {
      expect(
        await driver.invoke(row.connectionId, contract.operation, {}),
      ).toMatchObject({ label: contract.resultLabel });
    }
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
async function expectInvalidResult(
  contract: PrimaryContract,
  connectionId: string,
) {
  const page = mount(contract, connectionId);
  await userEvent.click(
    await screen.findByRole("button", { name: contract.action }),
  );
  await screen.findByRole("img", {
    name: /Provider did not return the expected response/,
  });
  expect(
    screen.queryByRole("region", { name: contract.resultLabel }),
  ).toBeNull();
  expect(readNativeConnector(connectionId)?.status).toBe("connected");
  expect(document.body.textContent).not.toContain(primaryKey);
  expect(JSON.stringify(page.onFlash.mock.calls)).not.toContain(primaryKey);
}
it.each([
  ...catalogContracts.map((contract) => ({ contract, kind: "malformed" })),
  ...messagingInventories.map((contract) => ({
    contract,
    kind: "failed-envelope",
  })),
])(
  "$contract.id rejects $kind HTTP200 resource data without claiming read success",
  async ({ contract, kind }) => {
    const o = await oracle(contract);
    const s = await saved(contract);
    if (kind === "malformed") o.reply({ malformed: true });
    else {
      if (!isJsonObject(contract.reply))
        throw new Error("Expected collection object");
      o.reply({ ...contract.reply, error: { message: primaryKey } });
    }
    await expectInvalidResult(contract, s.view.connectionId);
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
    const path =
      contract.id === "telegram" ? "/botwrong-key/getMe" : contract.verifyPath;
    expect(o.requests).toEqual([{ authorized: false, path, emptyBody: true }]);
    expect(readDeviceRows().some((row) => row.providerId === contract.id)).toBe(
      false,
    );
  },
);
async function expectStillOpen(
  contract: PrimaryContract,
  closed: Promise<void>,
) {
  if (!plivoContracts.includes(contract)) return;
  const state = await Promise.race([
    closed.then(() => "closed"),
    delay(250, "open"),
  ]);
  expect(state).toBe("open");
}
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
    await Promise.race([
      held.arrived,
      pending.then(() => {
        throw new Error("Read completed before held TLS response");
      }),
    ]);
    const rejected = expect(pending).rejects.toThrow();
    await expectStillOpen(contract, held.closed);
    if (kind === "lease") o.context.abort();
    if (kind === "node") o.lifetime.abort();
    if (kind === "vault") vaultStore.lock({ recordLastVault: false });
    if (kind === "caller") caller.abort();
    await rejected;
    await closedWithin(held.closed);
    if (kind === "caller") {
      o.reply(contract.reply);
      expect(o.lifetime.signal.aborted).toBe(false);
      expect(await s.read()).toMatchObject({ label: contract.resultLabel });
    }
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
    await expectStillOpen(contract, held.closed);
    page.unmount();
    expect(page.onChanged).not.toHaveBeenCalled();
    await closedWithin(held.closed);
    expect(page.onFlash).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("region", { name: contract.resultLabel }),
    ).toBeNull();
    expect(o.browser).not.toHaveBeenCalled();
  },
);

it.each(inventories)(
  "$id captures the original route before its first await and pre-aborted callers capture nothing",
  async (contract) => {
    const o = await oracle(contract);
    const s = await saved(contract);
    const node = tailscaleBrowserNode();
    if (!node?.captureNativeHTTP)
      throw new Error("Missing original native port");
    const capture = vi.spyOn(node, "captureNativeHTTP");
    await expect(s.read(AbortSignal.abort())).rejects.toThrow();
    expect(capture).not.toHaveBeenCalled();
    const caller = new AbortController();
    const pending = s.read(caller.signal);
    const refused = expect(pending).rejects.toThrow();
    expect(capture).toHaveBeenCalledOnce();
    caller.abort();
    await refused;
    expect(capture).toHaveBeenCalledOnce();
    expect(o.requests).toHaveLength(1);
    expect(o.browser).not.toHaveBeenCalled();
  },
);

it("retains blank credentials only for the same saved account and rejects target/SQL overrides", async () => {
  const c = plivoContracts[0];
  const o = await oracle(c);
  const s = await saved(c);
  const row = readNativeConnector(s.view.connectionId);
  if (!row) throw new Error("Missing saved Plivo account");
  const draft = {
    providerId: c.id,
    connectionId: row.connectionId,
    revision: row.revision,
    parameters: c.parameters,
    credentials: { api_key: "" },
  };
  const renamed = await configureNativeApiConnector({
    ...draft,
    displayName: "Renamed",
  });
  expect(renamed.connectionId).toBe(row.connectionId);
  const count = o.requests.length;
  await expect(
    configureNativeApiConnector({
      ...draft,
      revision: renamed.revision,
      displayName: "Other",
      parameters: { auth_id: "SAOTHER" },
    }),
  ).rejects.toThrow(/credentials/);
  await expect(
    s.driver.invoke(row.connectionId, c.operation, { auth_id: "SAOTHER" }),
  ).rejects.toThrow(/overrides/);
  await expect(
    configureNativeApiConnector({
      ...draft,
      displayName: "Stale",
      credentials: { api_key: primaryKey },
    }),
  ).rejects.toThrow();
  expect(o.requests).toHaveLength(count);
  expect(await s.read()).toMatchObject({ label: c.resultLabel });
});
it("preserves subaccount Basic username and read path instead of substituting a main account", async () => {
  const c = plivoSubaccount;
  const o = await oracle(c);
  const s = await saved(c);
  expect(await s.read()).toMatchObject({ label: c.resultLabel });
  expect(
    o.requests.every((request) => request.authorized && request.emptyBody),
  ).toBe(true);
  expect(o.requests.map((request) => request.path)).toEqual([
    c.verifyPath,
    c.readPath,
  ]);
  expect(o.browser).not.toHaveBeenCalled();
});

it.each(["credential", "response-limit"])(
  "rejects real TLS %s data without rendering a success",
  async (kind) => {
    const c = plivoContracts[0];
    const o = await oracle(c);
    const s = await saved(c);
    o.reply(
      invalidNumbers(kind === "credential" ? primaryKey : "x".repeat(270000)),
    );
    await expectInvalidResult(c, s.view.connectionId);
    expect(o.browser).not.toHaveBeenCalled();
  },
);
