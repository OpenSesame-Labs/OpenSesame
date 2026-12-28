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
  it.each([401, 403])(
    "shows an accurate HTTP%s refusal without saving or reflecting keys",
    async (status) => {
      const o = await oracle();
      o.reply({ error: api_key }, status);
      const page = mount();
      await fill();
      await screen.findByRole("img", {
        name:
          status === 401
            ? /Provider authorization was refused/
            : /Provider permissions do not allow/,
      });
      expect(row()).toBeUndefined();
      expect(page.onFlash).toHaveBeenCalledExactlyOnceWith({
        tone: "err",
        text:
          status === 401
            ? "Provider authorization was refused; verify or replace the saved credential"
            : "Provider permissions do not allow this operation",
      });
      expect(document.body.textContent).not.toContain(api_key);
      expect(JSON.stringify(page.onFlash.mock.calls)).not.toContain(api_key);
      expect(o.browser).not.toHaveBeenCalled();
    },
  );
  const draft = ({ parameters } = scenarios[0]) => ({
    providerId,
    displayName: spec.displayName,
    parameters,
    credentials,
  });
  async function saved() {
    const view = await configureNativeApiConnector(draft());
    const driver = nativeConnectorDriver("api-key", providerId);
    return {
      view,
      driver,
      read: (signal?: AbortSignal) =>
        driver.invoke(view.connectionId, operation, {}, signal),
    };
  }
  it.each(Object.keys(credentials))(
    "rejects a wrong %s at the independently verified TLS oracle",
    async (field) => {
      const o = await oracle();
      await expect(
        configureNativeApiConnector({
          ...draft(),
          credentials: {
            ...credentials,
            [field]: admin_access_token
              ? "wrong-owned-credential"
              : "wrong-owned-key",
          },
        }),
      ).rejects.toMatchObject({ code: "authorization" });
      expect(o.requests).toEqual([
        { authorized: false, emptyBody: true, path },
      ]);
      expect(row()).toBeUndefined();
    },
  );
  it.each(spec.malformed)(
    "refuses malformed HTTP200 inventory %# before saving verification proof",
    async (reply) => {
      const o = await oracle();
      o.reply(reply);
      await expect(configureNativeApiConnector(draft())).rejects.toMatchObject({
        code: "response",
      });
      expect(row()).toBeUndefined();
    },
  );
  if (scenarios[0].parameters.credential_variant)
    it("refuses changing the selected environment outside the captured native authority", async () => {
      const o = await oracle();
      await expect(
        configureNativeApiConnector(draft(scenarios[1])),
      ).rejects.toThrow();
      expect(o.requests).toEqual([]);
      expect(o.browser).not.toHaveBeenCalled();
    });
  it("refuses arbitrary inputs and writes without following links or changing authority", async () => {
    const o = await oracle();
    if (spec.forbiddenParameters) {
      for (const [field, value] of Object.entries(spec.forbiddenParameters))
        await expect(
          configureNativeApiConnector({
            ...draft(),
            parameters: { [field]: value },
          }),
        ).rejects.toThrow();
      expect(o.requests).toEqual([]);
    }
    if (spec.pages.length) o.reply(spec.pages[0].reply);
    const s = await saved();
    for (const [index, { reply, ...expected }] of spec.pages.entries()) {
      if (index) o.reply(reply);
      expect(await s.read()).toEqual(expected);
    }
    const count = o.requests.length;
    for (const forbidden of spec.forbidden)
      await expect(
        s.driver.invoke(s.view.connectionId, forbidden, {}),
      ).rejects.toThrow();
    for (const [field, value] of Object.entries(spec.inputs))
      await expect(
        s.driver.invoke(s.view.connectionId, operation, { [field]: value }),
      ).rejects.toThrow();
    expect(o.requests).toHaveLength(count);
    expect(o.browser).not.toHaveBeenCalled();
  });
  it("withdraws retained proof after real authorization loss without browser fallback", async () => {
    const o = await oracle();
    const s = await saved();
    o.reply({ error: api_key }, 401);
    await expect(s.read()).rejects.toMatchObject({ code: "authorization" });
    expect(readNativeConnector(s.view.connectionId)?.status).toBe(
      "reauthorize",
    );
    expect(o.browser).not.toHaveBeenCalled();
  });
  it.each(["lease", "node", "vault", "caller"])(
    "physically closes the held TLS body on %s withdrawal",
    async (kind) => {
      const o = await oracle();
      const s = await saved();
      const caller = new AbortController();
      const hold = o.hold();
      const rejected = expect(s.read(caller.signal)).rejects.toThrow();
      await hold.arrived;
      if (kind === "lease") o.context.abort();
      if (kind === "node") o.lifetime.abort();
      if (kind === "vault") vaultStore.lock({ recordLastVault: false });
      if (kind === "caller") caller.abort();
      await rejected;
      await hold.closed;
      if (kind !== "caller") {
        const count = o.requests.length;
        await expect(s.read()).rejects.toThrow();
        expect(o.requests).toHaveLength(count);
      }
      expect(o.context.egressCalls).toEqual([]);
      expect(o.browser).not.toHaveBeenCalled();
    },
  );
  it("unmount closes the actual common Settings action stream without a stale result", async () => {
    const o = await oracle();
    const s = await saved();
    const page = mount(s.view.connectionId);
    const hold = o.hold();
    await userEvent.click(await screen.findByRole("button", { name: action }));
    await hold.arrived;
    page.unmount();
    await hold.closed;
    expect(page.onFlash).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("region", { name: spec.regionPattern }),
    ).toBeNull();
    expect(o.browser).not.toHaveBeenCalled();
  });
});
