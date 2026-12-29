/** @vitest-environment jsdom */
import { readDeviceRows } from "@opensesame/app-core/lib/device-connector-records.js";
import { deviceConnection } from "@opensesame/app-core/lib/device-connectors.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeApiTarget } from "@opensesame/app-core/lib/native-api-target.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { connectorMount } from "./connector-mount.test-support.js";
import { NativeConnectorPanels } from "./NativeConnectorPanels.js";
import { integrationProvider } from "./native-connector-integration.test-support.js";
import {
  keySecret,
  malformedBalances,
  malformedPayments,
  paymentPath,
  razorpayDraft,
  razorpayOracle,
  stripeBalance,
  stripeDraft,
  stripeKey,
  stripeOracle,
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

for (const draft of [stripeDraft, razorpayDraft])
  describe(draft.providerId, () => {
    const { providerId, credentials } = draft;
    const razor = providerId === "razorpay";
    if (razor) declareConnectionsTutorial();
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
      razor
        ? "never marks malformed HTTP200 payment inventory verified %#"
        : "does not call malformed HTTP200 balance verified %#",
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
      razor
        ? "rejects a wrong %s at the independent native HTTPS Basic oracle"
        : "refuses a wrong entered key at the independent HTTP authorization oracle",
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
          message:
            "Provider authorization was refused; verify or replace the saved credential",
        });
        expect(o.requests).toEqual([
          {
            authorized: false,
            emptyBody: true,
            path: razor ? paymentPath : "/v1/balance",
          },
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
      razor
        ? "withdraws retained proof after real authorization loss without browser fallback"
        : "invalidates saved proof after actual authorization loss without leaking the rejected credential",
      async () => {
        const { id, read } = await saved();
        o.reply(
          {
            error: razor ? { description: keySecret } : { message: stripeKey },
          },
          401,
        );
        await expect(read()).rejects.toMatchObject({ code: "authorization" });
        expect(readNativeConnector(id)?.status).toBe("reauthorize");
        expect(JSON.stringify(readDeviceRows())).not.toContain(
          razor ? keySecret : stripeKey,
        );
        nativeOnly();
      },
    );
    it.each(razor ? ["lease", "node", "vault", "caller"] : ["lease", "node"])(
      razor
        ? "drains the actual held TLS body on %s withdrawal"
        : "physically drains a pending original TLS body after %s withdrawal, with no browser fallback",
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
      razor
        ? "unmounting the actual Settings common action cancels its original TLS stream without a stale result"
        : "unmounting the actual shared action cancels its original TLS read and suppresses stale results",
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
      razor
        ? "accepts an empty bounded first page without claiming a total or exposing additional operations"
        : "does not allow payment writes, arbitrary targets, connected accounts or unclassified fields",
      async () => {
        if (razor) o.reply({ entity: "collection", count: 0, items: [] });
        const { driver, id, read } = await saved();
        if (razor)
          expect(await read()).toEqual({
            label: "Showing 0 payments from first page; amounts in minor units",
            items: [],
          });
        const count = o.requests.length;
        const forbidden = razor
          ? [
              "provider.payment.capture",
              "provider.refunds.create",
              "provider.issuing-cards.read",
            ]
          : [
              "provider.charge.create",
              "provider.payout.create",
              "provider.balance.write",
            ];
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
        o.reply({
          object: "balance",
          livemode: true,
          available: [],
          pending: [],
        });
        expect(await s.read()).toEqual({
          label: "Stripe balance (live); amounts in minor units",
          items: [],
        });
        o.reply({
          ...stripeBalance,
          pending: [{ amount: "100", currency: "usd" }],
        });
        await expect(s.read()).rejects.toMatchObject({ code: "response" });
      });
  });
