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
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { connectorMount } from "./connector-mount.test-support.js";
import { stripeKey, stripeOracle } from "./native-stripe.test-support.js";

declareConnectionsTutorial();
const issuing = {
  providerId: "stripe-issuing",
  product: "Issuing",
  label: "Stripe Issuing",
  noun: "Issuing cards",
  permission: /Issuing Cards Read permission/,
  region: /Issuing cards/,
  displayName: "Read-only Issuing inventory",
  operation: "provider.issuing-cards.read",
  url: "/v1/issuing/cards",
  paths: ["/v1/issuing/cards?limit=20"],
  card: {
    object: "issuing.card",
    id: "ic_first",
    status: "active",
    type: "virtual",
    currency: "usd",
  },
  summary: "ic_first — active (virtual)",
};
const vault = {
  providerId: "stripe-vault",
  product: "Stripe Vault",
  label: "Stripe Vault",
  noun: "cards",
  permission: /Read on PaymentMethods/,
  region: /^Showing \d+ cards/,
  displayName: "Read-only cards",
  operation: "provider.cards.read",
  url: "/v1/payment_methods",
  paths: [
    "/v1/payment_methods?type=card&limit=1",
    "/v1/payment_methods?type=card&limit=20",
  ],
  card: {
    object: "payment_method",
    id: "pm_first",
    type: "card",
    livemode: false,
    card: { brand: "visa" },
  },
  summary: "pm_first — visa, not saved (sandbox)",
};

describe.each([issuing, vault])("$providerId", (provider) => {
  const {
    providerId,
    product,
    label,
    noun,
    displayName,
    operation,
    card,
    url,
    paths,
  } = provider;
  const isVault = provider === vault;
  const draft = {
    providerId,
    displayName,
    parameters: {},
    credentials: { api_key: stripeKey },
  };
  const cards = { object: "list", url, has_more: false, data: [card] };
  const action = { name: `List ${noun}` };
  const fixtures: Awaited<ReturnType<typeof stripeOracle>>[] = [];
  afterEach(async () => {
    cleanup();
    for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
  });
  async function oracle() {
    const o = await stripeOracle(paths);
    fixtures.push(o);
    o.reply(cards);
    return o;
  }
  const mount = connectorMount(providerId);
  async function saved() {
    const view = await configureNativeApiConnector(draft);
    const driver = nativeConnectorDriver("api-key", providerId);
    return {
      view,
      driver,
      read: () => driver.invoke(view.connectionId, operation, {}),
    };
  }

  it(`configures the common ${product} form, seals/reloads its key and reads only bounded card summaries over TLS`, async () => {
    const o = await oracle();
    mount();
    expect(screen.getAllByRole("heading", { name: "2 Connect" })).toHaveLength(
      1,
    );
    expect(
      screen.queryByRole("img", { name: "Not available here" }),
    ).toBeNull();
    expect(screen.queryByText(/unavailable under the product/)).toBeNull();
    expect(screen.queryByText("Managed MCP")).toBeNull();
    expect(screen.getByText(provider.permission)).toBeTruthy();
    const keyLabel = `${label} API key`;
    await userEvent.type(screen.getByLabelText(keyLabel), stripeKey);
    await userEvent.click(
      screen.getByRole("button", { name: `Verify and connect ${label}` }),
    );
    const list = await screen.findByRole("button", action);
    expect(screen.getByLabelText(keyLabel)).toHaveProperty("value", "");
    const holder = { email: "private-holder@example.test" };
    const metadata = { private: "private-metadata-sentinel" };
    const sensitive = isVault
      ? {
          ...vault.card,
          card: {
            brand: "visa",
            last4: "private-last4-sentinel",
            fingerprint: "private-fingerprint-sentinel",
          },
          billing_details: holder,
          metadata,
        }
      : {
          ...issuing.card,
          number: "private-pan-sentinel",
          cvc: "private-cvc-sentinel",
          cardholder: holder,
          metadata,
        };
    o.reply({ ...cards, has_more: true, data: [sensitive] });
    await userEvent.click(list);
    const region = await screen.findByRole("region", {
      name: `Showing 1 ${noun} from first page; more available`,
    });
    expect(
      within(region)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([provider.summary]);
    for (const secret of [
      stripeKey,
      holder.email,
      metadata.private,
      "private-pan-sentinel",
      "private-cvc-sentinel",
      "private-last4-sentinel",
      "private-fingerprint-sentinel",
    ])
      expect(region.textContent).not.toContain(secret);
    expect([...o.storage.files.values()].join()).not.toContain(stripeKey);
    expect(JSON.stringify(readDeviceRows())).not.toContain(stripeKey);
    await kvFlush();
    kvForgetAll();
    await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
    const row = readDeviceRows().find(
      (entry) => entry.providerId === providerId,
    );
    if (!row) throw new Error(`Missing sealed ${product} connection`);
    const driver = nativeConnectorDriver("api-key", providerId);
    await driver.verify(row.connectionId);
    expect(await driver.invoke(row.connectionId, operation, {})).toMatchObject({
      items: [{ id: card.id }],
    });
    expect(
      o.requests.every(
        (request) =>
          request.authorized &&
          request.emptyBody &&
          paths.includes(request.path),
      ),
    ).toBe(true);
    expect(o.context.egressCalls).toEqual([]);
    expect(o.browser).not.toHaveBeenCalled();
  });
  it.each([401, 403])(
    "rejects actual HTTP%s without storing key or reflected provider error",
    async (status) => {
      const o = await oracle();
      o.reply({ error: { message: stripeKey } }, status);
      await expect(configureNativeApiConnector(draft)).rejects.toMatchObject({
        code: status === 401 ? "authorization" : "permission",
      });
      expect(
        readDeviceRows().some((row) => row.providerId === providerId),
      ).toBe(false);
      expect([...o.storage.files.values()].join()).not.toContain(stripeKey);
    },
  );
  it("refuses a wrong key at the independent native HTTPS header oracle", async () => {
    const o = await oracle();
    await expect(
      configureNativeApiConnector({
        ...draft,
        credentials: { api_key: "incorrect-owned-key" },
      }),
    ).rejects.toMatchObject({ code: "authorization" });
    expect(o.requests).toEqual([
      { authorized: false, emptyBody: true, path: paths[0] },
    ]);
    expect(readDeviceRows().some((row) => row.providerId === providerId)).toBe(
      false,
    );
  });
  it.each([
    { ...cards, object: "account" },
    { ...cards, url: "https://other.test/next" },
    { ...cards, has_more: "false" },
    { ...cards, data: null },
    { ...cards, data: [{ ...card, object: "cardholder" }] },
    { ...cards, data: [{ ...card, id: "" }] },
    { ...cards, data: [{ ...card, id: stripeKey }] },

    ...(isVault
      ? [{ livemode: "false" }, { card: { brand: "visa\n" } }, { type: "link" }]
      : [{ status: "" }, { type: "virtual\n" }, { currency: "USD" }]
    ).map((change) => ({ ...cards, data: [{ ...card, ...change }] })),
    { ...cards, data: [card, card] },
    {
      ...cards,
      data: Array.from({ length: 21 }, (_, i) => ({
        ...card,
        id: `${isVault ? "pm" : "ic"}_card${i}`,
      })),
    },
    { ...cards, error: { message: stripeKey } },
  ])(
    `never calls malformed HTTP200 ${product} inventory verified %#`,
    async (invalid) => {
      const o = await oracle();
      o.reply(invalid);
      await expect(configureNativeApiConnector(draft)).rejects.toMatchObject({
        code: "response",
        message: "Provider did not return the expected response",
      });
      expect(
        readDeviceRows().some((row) => row.providerId === providerId),
      ).toBe(false);
    },
  );

  const extra = isVault ? "brand" : "status/type";
  it(`accepts an empty real first page and additive ${extra} codes without authorizing spending`, async () => {
    const o = await oracle();
    o.reply({ ...cards, data: [] });
    const s = await saved();
    expect(await s.read()).toEqual({ label: `Showing 0 ${noun}`, items: [] });
    const changed = isVault
      ? { ...vault.card, livemode: true, card: { brand: "new_brand" } }
      : { ...issuing.card, status: "awaiting_review", type: "new_card_type" };
    o.reply({ ...cards, data: [changed] });
    const label = isVault
      ? "pm_first — new_brand, not saved (live)"
      : "ic_first — awaiting_review (new_card_type)";
    expect(await s.read()).toEqual({
      label: `Showing 1 ${noun}`,
      items: [{ id: card.id, label }],
    });
  });
  it("rejects a retained resource field reflecting the sealed credential before any result can render", async () => {
    const o = await oracle();
    const s = await saved();
    o.reply({
      ...cards,
      data: [
        isVault
          ? { ...vault.card, card: { brand: stripeKey } }
          : { ...issuing.card, status: stripeKey },
      ],
    });
    await expect(s.read()).rejects.toThrow();
    expect(o.browser).not.toHaveBeenCalled();
  });
  it("rejects arbitrary fields, card creation/retrieval and cross-provider balance operations before network", async () => {
    const o = await oracle();
    const s = await saved();
    const count = o.requests.length;
    for (const operation of [
      isVault ? "provider.cards.create" : "provider.issuing-cards.create",
      isVault ? "provider.card.read" : "provider.issuing-card.read",
      "provider.balance.read",
    ])
      await expect(
        s.driver.invoke(s.view.connectionId, operation, {}),
      ).rejects.toThrow();
    for (const [field, value] of Object.entries({
      url: "https://other.test",
      expand: "number",
      stripe_account: "acct_other",
      ...(isVault ? { customer: "cus_other" } : { card_id: "ic_other" }),
    }))
      await expect(
        s.driver.invoke(s.view.connectionId, operation, {
          [field]: value,
        }),
      ).rejects.toThrow();
    expect(o.requests).toHaveLength(count);
    expect(o.context.egressCalls).toEqual([]);
    expect(o.browser).not.toHaveBeenCalled();
  });
});
