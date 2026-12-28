/** @vitest-environment jsdom */
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { mountContract as mount } from "./connector-mount.test-support.js";
import { plivoContracts as catalogContracts } from "./native-api-plivo.test-support.js";
import {
  type PrimaryContract,
  primaryKey,
  primaryOracle,
} from "./native-api-primary.test-support.js";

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
it("retains blank credentials only for the same saved account and rejects target/SQL overrides", async () => {
  const c = catalogContracts[0];
  const o = await oracle(c);
  const s = await saved(c);
  const row = readNativeConnector(s.view.connectionId);
  if (!row) throw new Error("Missing saved Plivo account");
  const renamed = await configureNativeApiConnector({
    providerId: "plivo",
    connectionId: row.connectionId,
    revision: row.revision,
    displayName: "Renamed",
    parameters: c.parameters,
    credentials: { api_key: "" },
  });
  expect(renamed.connectionId).toBe(row.connectionId);
  const count = o.requests.length;
  await expect(
    configureNativeApiConnector({
      providerId: "plivo",
      connectionId: renamed.connectionId,
      revision: renamed.revision,
      displayName: "Other",
      parameters: { auth_id: "SAOTHER" },
      credentials: { api_key: "" },
    }),
  ).rejects.toThrow(/credentials/);
  await expect(
    s.driver.invoke(row.connectionId, c.operation, { auth_id: "SAOTHER" }),
  ).rejects.toThrow(/overrides/);
  await expect(
    configureNativeApiConnector({
      providerId: "plivo",
      connectionId: row.connectionId,
      revision: row.revision,
      displayName: "Stale",
      parameters: c.parameters,
      credentials: { api_key: primaryKey },
    }),
  ).rejects.toThrow();
  expect(o.requests).toHaveLength(count);
  expect(await s.read()).toMatchObject({ label: c.resultLabel });
});
it("preserves subaccount Basic username and read path instead of substituting a main account", async () => {
  const c = {
    ...catalogContracts[0],
    parameters: { auth_id: "SAOWNED456" },
    authorization: `Basic ${btoa(`SAOWNED456:${primaryKey}`)}`,
    verifyPath: "/v1/Account/SAOWNED456/",
    verifyReply: { auth_id: "SAOWNED456" },
    readPath: "/v1/Account/SAOWNED456/Number/?limit=20&offset=0",
  };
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
    const c = catalogContracts[0];
    const o = await oracle(c);
    const s = await saved(c);
    o.reply({
      meta: {
        limit: 20,
        offset: 0,
        total_count: 1,
        next: null,
        previous: null,
      },
      objects: [
        {
          number: "18135401302",
          alias: kind === "credential" ? primaryKey : "x".repeat(270000),
        },
      ],
    });
    const page = mount(c, s.view.connectionId);
    await userEvent.click(
      await screen.findByRole("button", { name: c.action }),
    );
    await screen.findByRole("img", {
      name: /Provider did not return the expected response/,
    });
    expect(screen.queryByRole("region", { name: c.resultLabel })).toBeNull();
    expect(document.body.textContent).not.toContain(primaryKey);
    expect(JSON.stringify(page.onFlash.mock.calls)).not.toContain(primaryKey);
    expect(o.browser).not.toHaveBeenCalled();
  },
);
