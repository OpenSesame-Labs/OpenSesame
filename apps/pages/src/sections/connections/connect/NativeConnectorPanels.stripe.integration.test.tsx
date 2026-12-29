/** @vitest-environment jsdom */
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "@opensesame/app-core/lib/device-connector-records.js";
import { deviceConnection } from "@opensesame/app-core/lib/device-connectors.js";
import {
  kvFlush,
  kvForgetAll,
  kvHydrate,
} from "@opensesame/app-core/lib/kv.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { NativeConnectorPanels } from "./NativeConnectorPanels.js";
import { integrationProvider } from "./native-connector-integration.test-support.js";
import {
  stripeDraft,
  stripeKey,
  stripeOracle,
} from "./native-stripe.test-support.js";

const fixtures: Awaited<ReturnType<typeof stripeOracle>>[] = [];
afterEach(async () => {
  cleanup();
  for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
});
async function oracle() {
  const value = await stripeOracle();
  fixtures.push(value);
  return value;
}
function mount(connectionId?: string) {
  const onFlash = vi.fn();
  return {
    ...render(
      <MemoryRouter>
        <NativeConnectorPanels
          provider={integrationProvider("stripe")}
          connection={connectionId ? deviceConnection(connectionId) : null}
          onFlash={onFlash}
          onChanged={() => {}}
        />
      </MemoryRouter>,
    ),
    onFlash,
  };
}
it("uses the common key form, real TLS balance read, sealed reload and exact native carrier", async () => {
  const o = await oracle();
  mount();
  expect(screen.queryByText(/unavailable under the product/)).toBeNull();
  expect(screen.queryByText("Managed MCP")).toBeNull();
  expect(screen.getByText(/restricted API key with Balance Read/)).toBeTruthy();
  await userEvent.type(screen.getByLabelText("Stripe API key"), stripeKey);
  await userEvent.click(
    screen.getByRole("button", { name: "Verify and connect Stripe" }),
  );
  await screen.findByRole("button", { name: "Read account balance" });
  expect(screen.getByLabelText("Stripe API key")).toHaveProperty("value", "");
  expect(
    screen.queryByRole("button", { name: "Check Stripe access" }),
  ).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "Read account balance" }),
  );
  const region = await screen.findByRole("region", {
    name: "Stripe balance (sandbox); amounts in minor units",
  });
  expect(
    within(region)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Available USD: 1500 minor units", "Pending JPY: -7 minor units"]);
  expect(region.textContent).not.toContain(stripeKey);
  expect([...o.storage.files.values()].join()).not.toContain(stripeKey);
  expect(JSON.stringify(readDeviceRows())).not.toContain(stripeKey);
  await kvFlush();
  kvForgetAll();
  await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
  const row = readDeviceRows().find((entry) => entry.providerId === "stripe");
  if (!row) throw new Error("Stripe connection missing after sealed reload");
  const driver = nativeConnectorDriver("api-key", "stripe");
  await driver.verify(row.connectionId);
  expect(
    await driver.invoke(row.connectionId, "provider.balance.read", {}),
  ).toMatchObject({ items: [{ id: "available:usd" }, { id: "pending:jpy" }] });
  expect(o.requests.length).toBeGreaterThanOrEqual(4);
  expect(
    o.requests.every(
      (request) =>
        request.authorized &&
        request.emptyBody &&
        request.path === "/v1/balance",
    ),
  ).toBe(true);
  expect(o.context.egressCalls).toEqual([]);
  expect(o.browser).not.toHaveBeenCalled();
});
it.each([401, 403])(
  "refuses actual HTTP%s without retaining credentials or raw provider errors",
  async (status) => {
    const o = await oracle();
    o.reply({ error: { message: stripeKey } }, status);
    await expect(
      configureNativeApiConnector(stripeDraft),
    ).rejects.toMatchObject({
      code: status === 401 ? "authorization" : "permission",
    });
    expect(readDeviceRows().some((row) => row.providerId === "stripe")).toBe(
      false,
    );
    expect([...o.storage.files.values()].join()).not.toContain(stripeKey);
    expect(o.context.egressCalls).toEqual([]);
    expect(o.browser).not.toHaveBeenCalled();
  },
);
