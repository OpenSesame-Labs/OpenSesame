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
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { connectorMount } from "./connector-mount.test-support.js";
import { inventories } from "./native-inventory.test-support.js";
import { stripeOracle } from "./native-stripe.test-support.js";

declareConnectionsTutorial();
const fixtures: Awaited<ReturnType<typeof stripeOracle>>[] = [];
afterEach(async () => {
  cleanup();
  for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
});

describe.each(inventories)("$providerId", (spec) => {
  const { providerId, path, credentials, scenarios, operation, action } = spec;
  const { api_key, admin_access_token } = credentials;
  const mount = connectorMount(providerId);
  const row = () =>
    readDeviceRows().find((entry) => entry.providerId === providerId);
  async function oracle(scenario = scenarios[0]) {
    const fixture = await stripeOracle(path, scenario.tls);
    fixtures.push(fixture);
    return fixture;
  }
  async function fill({ parameters, field } = scenarios[0]) {
    if (parameters.credential_variant)
      await userEvent.selectOptions(
        screen.getByLabelText("Credential type"),
        parameters.credential_variant,
      );
    if (parameters.program_host)
      await userEvent.type(
        screen.getByLabelText("Program API host (from dashboard)"),
        parameters.program_host,
      );
    await userEvent.type(screen.getByLabelText(field), api_key);
    if (admin_access_token) {
      const admin = screen.getByLabelText("Admin access token");
      expect(admin).toHaveProperty("type", "password");
      await userEvent.type(admin, admin_access_token);
    }
    await userEvent.click(
      screen.getByRole("button", { name: `Verify and connect ${spec.name}` }),
    );
  }

  it.each(scenarios)(
    "saves through the common $name form, cold-reloads sealed credentials and consumes safe TLS inventory",
    async (scenario) => {
      const o = await oracle(scenario);
      mount();
      if (scenario.parameters.credential_variant)
        expect(screen.getByLabelText("Credential type")).toHaveProperty(
          "value",
          "sandbox",
        );
      else expect(screen.queryByLabelText("Credential type")).toBeNull();
      expect(
        screen.queryByRole("img", { name: "Not available here" }),
      ).toBeNull();
      expect(screen.queryByText("Managed MCP")).toBeNull();
      await fill(scenario);
      await screen.findByRole("button", { name: action });
      if (admin_access_token)
        expect(screen.getByLabelText("Admin access token")).toHaveProperty(
          "value",
          "",
        );
      expect(screen.getByLabelText(scenario.field)).toHaveProperty("value", "");
      o.reply(scenario.privateReply);
      await userEvent.click(screen.getByRole("button", { name: action }));
      const region = await screen.findByRole("region", {
        name: scenario.region,
      });
      expect(
        within(region)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([scenario.label]);
      for (const secret of spec.secrets) {
        expect(region.textContent).not.toContain(secret);
        expect([...o.storage.files.values()].join()).not.toContain(secret);
        expect(JSON.stringify(readDeviceRows())).not.toContain(secret);
      }
      await kvFlush();
      kvForgetAll();
      await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
      const connection = row();
      if (!connection)
        throw new Error(`Missing sealed ${spec.name} connection`);
      const { connectionId } = connection;
      const parameters =
        readNativeConnector(connectionId)?.configuration.parameters;
      if (scenario.parameters.credential_variant)
        expect(parameters).toMatchObject(scenario.parameters);
      else expect(parameters).toEqual({});
      const driver = nativeConnectorDriver("api-key", providerId);
      await driver.verify(connectionId);
      expect(await driver.invoke(connectionId, operation, {})).toMatchObject({
        items: [{ id: spec.id }],
      });
      expect(
        o.requests.every(
          (request) =>
            request.authorized && request.emptyBody && request.path === path,
        ),
      ).toBe(true);
      expect(o.context.egressCalls).toEqual([]);
      expect(o.browser).not.toHaveBeenCalled();
    },
  );
});
