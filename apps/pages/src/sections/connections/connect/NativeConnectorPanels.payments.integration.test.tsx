/** @vitest-environment jsdom */
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { deviceConnection } from "@opensesame/app-core/lib/device-connectors.js";
import {
  type NativeApiConfigureInput,
  configureNativeApiConnector,
} from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeApiTarget } from "@opensesame/app-core/lib/native-api-target.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { connectorMount } from "./connector-mount.test-support.js";
import { NativeConnectorPanels } from "./NativeConnectorPanels.js";
import { integrationProvider } from "./native-connector-integration.test-support.js";
import {
  forbiddenOperations,
  keyID,
  keySecret,
  malformedBalances,
  malformedPayments,
  paymentPath,
  privateFields,
  privatePayments,
  razorpayDraft,
  razorpayOracle,
  reloadPayment,
  stripeBalance,
  stripeDraft,
  stripeKey,
  stripeOracle,
  wireCredential,
} from "./native-stripe.test-support.js";

function stripeMount(connectionId?: string) {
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

for (const providerId of ["stripe", "razorpay"] as const)
  describe(providerId, () => {
    const draft = { stripe: stripeDraft, razorpay: razorpayDraft }[providerId];
    const { credentials } = draft;
    const razor = providerId === "razorpay";
    if (razor) declareConnectionsTutorial();
    const refused =
      "Provider authorization was refused; verify or replace the saved credential";
    const path = razor ? paymentPath : "/v1/balance";
    const stored = () =>
      readDeviceRows().find((row) => row.providerId === providerId);
    let o: Awaited<ReturnType<typeof stripeOracle>>;
    beforeEach(async () => {
      o = await (razor ? razorpayOracle() : stripeOracle());
      return async () => {
        cleanup();
        await o.close();
      };
    });
    it.each(razor ? malformedPayments : malformedBalances)(
      {
        stripe: "does not call malformed HTTP200 balance verified %#",
        razorpay: "never marks malformed HTTP200 payment inventory verified %#",
      }[providerId],
      async (invalid) => {
        o.reply(invalid);
        await expect(configureNativeApiConnector(draft)).rejects.toMatchObject({
          code: "response",
          message: "Provider did not return the expected response",
        });
        expect(stored()).toBeUndefined();
      },
    );
    it.each(Object.keys(credentials))(
      {
        stripe:
          "refuses a wrong entered key at the independent HTTP authorization oracle",
        razorpay:
          "rejects a wrong %s at the independent native HTTPS Basic oracle",
      }[providerId],
      async (field) => {
        const wrong = razor
          ? "incorrect-owned-credential"
          : "incorrect-owned-fixture-key";
        await expect(
          configureNativeApiConnector({
            ...draft,
            credentials: { ...credentials, [field]: wrong },
          }),
        ).rejects.toMatchObject({
          code: "authorization",
          message: refused,
        });
        expect(o.requests).toEqual([
          { authorized: false, emptyBody: true, path },
        ]);
        expect(stored()).toBeUndefined();
      },
    );

    const action = { name: razor ? "List payments" : "Read account balance" };
    const mount = razor ? connectorMount(providerId) : stripeMount;
    const operation = razor
      ? "provider.payments.read"
      : "provider.balance.read";
    function nativeOnly() {
      expect(o.context.egressCalls).toEqual([]);
      expect(o.browser).not.toHaveBeenCalled();
    }
    async function saved() {
      const driver = nativeConnectorDriver("api-key", providerId);
      const view = razor
        ? await configureNativeApiConnector(draft)
        : await driver.configure({
            ...draft,
            method: "api-key",
            requestedScopes: {},
            targetIds: {},
          });
      const id = view.connectionId;
      const read = (signal?: AbortSignal) =>
        driver.invoke(id, operation, {}, signal);
      return { id, read, driver };
    }
    it(
      {
        stripe:
          "invalidates saved proof after actual authorization loss without leaking the rejected credential",
        razorpay:
          "withdraws retained proof after real authorization loss without browser fallback",
      }[providerId],
      async () => {
        const { id, read } = await saved();
        const error = razor
          ? { description: keySecret }
          : { message: stripeKey };
        o.reply({ error }, 401);
        await expect(read()).rejects.toMatchObject({ code: "authorization" });
        expect(readNativeConnector(id)?.status).toBe("reauthorize");
        expectRedacted(JSON.stringify(readDeviceRows()));
        nativeOnly();
      },
    );
    it.each(razor ? ["lease", "node", "vault", "caller"] : ["lease", "node"])(
      {
        stripe:
          "physically drains a pending original TLS body after %s withdrawal, with no browser fallback",
        razorpay: "drains the actual held TLS body on %s withdrawal",
      }[providerId],
      async (kind) => {
        const { read } = await saved();
        const caller = new AbortController();
        const hold = o.hold();
        const rejected = expect(
          read(razor ? caller.signal : undefined),
        ).rejects.toThrow();
        await hold.arrived;
        if (kind === "lease") o.context.abort();
        if (kind === "node") o.lifetime.abort();
        if (kind === "vault") vaultStore.lock({ recordLastVault: false });
        if (kind === "caller") caller.abort();
        await rejected;
        await hold.closed;
        if (kind !== "caller") {
          const count = o.requests.length;
          await expect(read()).rejects.toThrow();
          expect(o.requests).toHaveLength(count);
        }
        nativeOnly();
      },
    );
    it(
      {
        stripe:
          "unmounting the actual shared action cancels its original TLS read and suppresses stale results",
        razorpay:
          "unmounting the actual Settings common action cancels its original TLS stream without a stale result",
      }[providerId],
      async () => {
        const { id } = await saved();
        const page = mount(id);
        const hold = o.hold();
        await userEvent.click(await screen.findByRole("button", action));
        await hold.arrived;
        page.unmount();
        await hold.closed;
        expect(page.onFlash).not.toHaveBeenCalled();
        const name = razor ? /payments from first page/ : /Stripe balance/;
        expect(screen.queryByRole("region", { name })).toBeNull();
        nativeOnly();
      },
    );

    it(
      {
        stripe:
          "does not allow payment writes, arbitrary targets, connected accounts or unclassified fields",
        razorpay:
          "accepts an empty bounded first page without claiming a total or exposing additional operations",
      }[providerId],
      async () => {
        if (razor) o.reply({ entity: "collection", count: 0, items: [] });
        const { driver, id, read } = await saved();
        if (razor)
          expect(await read()).toEqual({
            label: "Showing 0 payments from first page; amounts in minor units",
            items: [],
          });
        const count = o.requests.length;
        const forbidden = forbiddenOperations[providerId];
        for (const name of forbidden)
          await expect(driver.invoke(id, name, {})).rejects.toThrow();
        const url = "https://other.test";
        const fields: Record<string, string> = razor
          ? { url, count: "100", expand: "card", payment_id: "pay_other" }
          : { url, account: "acct_other", amount: "100" };
        for (const [field, value] of Object.entries(fields))
          await expect(
            driver.invoke(id, operation, { [field]: value }),
          ).rejects.toThrow();
        if (!razor)
          expect(() => nativeApiTarget("stripe", { endpoint: url })).toThrow(
            "public",
          );
        expect(o.requests).toHaveLength(count);
        nativeOnly();
      },
    );
    if (!razor)
      it("reads actual zero balances and rejects malformed read results after valid authentication", async () => {
        const s = await saved();
        const empty = {
          object: "balance",
          livemode: true,
          available: [],
          pending: [],
        };
        o.reply(empty);
        expect(await s.read()).toEqual({
          label: "Stripe balance (live); amounts in minor units",
          items: [],
        });
        const pending = [{ amount: "100", currency: "usd" }];
        o.reply({ ...stripeBalance, pending });
        await expect(s.read()).rejects.toMatchObject({ code: "response" });
      });

    const name = razor ? "Razorpay" : "Stripe";
    const apiLabel = `${name} API key`;
    const secrets = razor ? [keyID, keySecret, wireCredential] : [stripeKey];
    const input = (label: string) => screen.getByLabelText(label);
    function expectRedacted(text: string | null, values = secrets) {
      for (const value of values) expect(text).not.toContain(value);
    }
    async function fill() {
      await userEvent.type(input(apiLabel), credentials.api_key);
      if (razor) await userEvent.type(input("Key Secret"), keySecret);
      await userEvent.click(
        screen.getByRole("button", { name: `Verify and connect ${name}` }),
      );
    }
    it.each([401, 403])(
      {
        stripe:
          "refuses actual HTTP%s without retaining credentials or raw provider errors",
        razorpay:
          "renders an accurate HTTP%s failure on the real Settings form without saving credentials or reflected errors",
      }[providerId],
      async (status) => {
        if (razor) {
          o.reply({ error: { description: secrets.join(" ") } }, status);
          const page = mount();
          await fill();
          await screen.findByRole("img", {
            name:
              status === 401
                ? /Provider authorization was refused/
                : /Provider permissions do not allow/,
          });
          expect(page.onFlash).toHaveBeenCalledExactlyOnceWith({
            tone: "err",
            text:
              status === 401
                ? refused
                : "Provider permissions do not allow this operation",
          });
          expectRedacted(document.body.textContent);
          expectRedacted(JSON.stringify(page.onFlash.mock.calls));
        } else {
          o.reply({ error: { message: stripeKey } }, status);
          await expect(
            configureNativeApiConnector(draft),
          ).rejects.toMatchObject({
            code: status === 401 ? "authorization" : "permission",
          });
          expectRedacted([...o.storage.files.values()].join());
        }
        expect(stored()).toBeUndefined();
        nativeOnly();
      },
    );
    if (razor)
      it("requires both credentials and never accepts secret material as public configuration", async () => {
        const missingCredentials: NativeApiConfigureInput["credentials"][] = [
          { api_key: keyID },
          { key_secret: keySecret },
        ];
        for (const credentials of missingCredentials)
          await expect(
            configureNativeApiConnector({ ...draft, credentials }),
          ).rejects.toThrow("required provider credentials");
        await expect(
          configureNativeApiConnector({
            ...draft,
            parameters: { key_secret: keySecret },
          }),
        ).rejects.toThrow("public configuration");
        expect(o.requests).toEqual([]);
      });

    it(
      razor
        ? "reaches the common real Settings form, seals/reloads both Basic credentials and reads safe payment summaries over TLS"
        : "uses the common key form, real TLS balance read, sealed reload and exact native carrier",
      async () => {
        mount();
        const { getAllByRole, queryByRole } = screen;
        expect(screen.queryByText(/unavailable under the product/)).toBeNull();
        expect(screen.queryByText("Managed MCP")).toBeNull();
        const labels = razor ? [apiLabel, "Key Secret"] : [apiLabel];
        if (razor) {
          const headings = getAllByRole("heading", { name: "2 Connect" });
          expect(headings).toHaveLength(1);
          expect(queryByRole("img", { name: "Not available here" })).toBeNull();

          for (const label of labels)
            expect(input(label)).toHaveProperty("type", "password");
        }
        const hint = razor
          ? /Enter your Key ID/
          : /restricted API key with Balance Read/;
        expect(screen.getByText(hint)).toBeTruthy();
        await fill();
        await screen.findByRole("button", action);
        for (const label of labels)
          expect(input(label)).toHaveProperty("value", "");
        if (razor) o.reply(privatePayments);
        else
          expect(
            queryByRole("button", { name: "Check Stripe access" }),
          ).toBeNull();
        await userEvent.click(screen.getByRole("button", action));
        const region = await screen.findByRole("region", {
          name: razor
            ? "Showing 1 payments from first page; amounts in minor units"
            : "Stripe balance (sandbox); amounts in minor units",
        });
        const items = within(region)
          .getAllByRole("listitem")
          .map((item) => item.textContent);
        expect(items).toEqual(
          razor
            ? ["pay_first — captured (INR 1500 minor units)"]
            : [
                "Available USD: 1500 minor units",
                "Pending JPY: -7 minor units",
              ],
        );
        expectRedacted(region.textContent);
        if (razor)
          expectRedacted(region.textContent, Object.values(privateFields));
        expectRedacted([...o.storage.files.values()].join());
        expectRedacted(JSON.stringify(readDeviceRows()));
        const ids = razor ? ["pay_first"] : ["available:usd", "pending:jpy"];
        expect(await reloadPayment(providerId, operation)).toMatchObject({
          items: ids.map((id) => ({ id })),
        });
        expect(o.requests.length).toBeGreaterThanOrEqual(4);
        const expected = { authorized: true, emptyBody: true, path };
        for (const request of o.requests) expect(request).toEqual(expected);
        nativeOnly();
      },
    );
  });
