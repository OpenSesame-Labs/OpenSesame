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
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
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
  const { providerId, product, noun, operation, card, paths } = provider;
  const isVault = provider === vault;
  const draft = {
    providerId,
    displayName: provider.displayName,
    parameters: {},
    credentials: { api_key: stripeKey },
  };
  const cards = {
    object: "list",
    url: provider.url,
    has_more: false,
    data: [card],
  };
  const action = { name: `List ${noun}` };
  const stored = () =>
    readDeviceRows().find((row) => row.providerId === providerId);
  let o: Awaited<ReturnType<typeof stripeOracle>>;
  beforeEach(async () => {
    o = await stripeOracle(paths);
    o.reply(cards);
    return async () => {
      cleanup();
      await o.close();
    };
  });
  const mount = connectorMount(providerId);
  async function saved() {
    const view = await configureNativeApiConnector(draft);
    const driver = nativeConnectorDriver("api-key", providerId);
    const invoke = (name: string, fields: Record<string, string> = {}) =>
      driver.invoke(view.connectionId, name, fields);
    return { id: view.connectionId, invoke, read: () => invoke(operation) };
  }

  it(`configures the common ${product} form, seals/reloads its key and reads only bounded card summaries over TLS`, async () => {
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
    const keyLabel = `${provider.label} API key`;
    await userEvent.type(screen.getByLabelText(keyLabel), stripeKey);
    await userEvent.click(
      screen.getByRole("button", {
        name: `Verify and connect ${provider.label}`,
      }),
    );
    const list = await screen.findByRole("button", action);
    expect(screen.getByLabelText(keyLabel)).toHaveProperty("value", "");
    const holder = { email: "private-holder@example.test" };
    const metadata = { private: "private-metadata-sentinel" };
    const last4 = "private-last4-sentinel";
    const fingerprint = "private-fingerprint-sentinel";
    const number = "private-pan-sentinel";
    const cvc = "private-cvc-sentinel";
    const privateFields = isVault
      ? { card: { brand: "visa", last4, fingerprint }, billing_details: holder }
      : { number, cvc, cardholder: holder };
    const sensitive = { ...card, ...privateFields, metadata };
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
    const secrets = [
      stripeKey,
      holder.email,
      metadata.private,
      number,
      cvc,
      last4,
      fingerprint,
    ];
    for (const secret of secrets)
      expect(region.textContent).not.toContain(secret);
    expect([...o.storage.files.values()].join()).not.toContain(stripeKey);
    expect(JSON.stringify(readDeviceRows())).not.toContain(stripeKey);
    await kvFlush();
    kvForgetAll();
    await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
    const row = stored();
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
      o.reply({ error: { message: stripeKey } }, status);
      await expect(configureNativeApiConnector(draft)).rejects.toMatchObject({
        code: status === 401 ? "authorization" : "permission",
      });
      expect(stored()).toBeUndefined();
      expect([...o.storage.files.values()].join()).not.toContain(stripeKey);
    },
  );
  it("refuses a wrong key at the independent native HTTPS header oracle", async () => {
    await expect(
      configureNativeApiConnector({
        ...draft,
        credentials: { api_key: "incorrect-owned-key" },
      }),
    ).rejects.toMatchObject({ code: "authorization" });
    expect(o.requests).toEqual([
      { authorized: false, emptyBody: true, path: paths[0] },
    ]);
    expect(stored()).toBeUndefined();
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
      o.reply(invalid);
      await expect(configureNativeApiConnector(draft)).rejects.toMatchObject({
        code: "response",
        message: "Provider did not return the expected response",
      });
      expect(stored()).toBeUndefined();
    },
  );

  const extra = isVault ? "brand" : "status/type";
  it(`accepts an empty real first page and additive ${extra} codes without authorizing spending`, async () => {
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
    const s = await saved();
    const reflected = isVault
      ? { ...vault.card, card: { brand: stripeKey } }
      : { ...issuing.card, status: stripeKey };
    o.reply({ ...cards, data: [reflected] });
    await expect(s.read()).rejects.toThrow();
    expect(o.browser).not.toHaveBeenCalled();
  });
  it("rejects arbitrary fields, card creation/retrieval and cross-provider balance operations before network", async () => {
    const s = await saved();
    const count = o.requests.length;
    for (const operation of [
      isVault ? "provider.cards.create" : "provider.issuing-cards.create",
      isVault ? "provider.card.read" : "provider.issuing-card.read",
      "provider.balance.read",
    ])
      await expect(s.invoke(operation)).rejects.toThrow();
    for (const [field, value] of Object.entries({
      url: "https://other.test",
      expand: "number",
      stripe_account: "acct_other",
      ...(isVault ? { customer: "cus_other" } : { card_id: "ic_other" }),
    }))
      await expect(
        s.invoke(operation, {
          [field]: value,
        }),
      ).rejects.toThrow();
    expect(o.requests).toHaveLength(count);
    expect(o.context.egressCalls).toEqual([]);
    expect(o.browser).not.toHaveBeenCalled();
  });
  it("invalidates retained proof after real auth loss and never falls back to browser fetch", async () => {
    const s = await saved();
    o.reply({ error: { message: stripeKey } }, 401);
    await expect(s.read()).rejects.toMatchObject({ code: "authorization" });
    expect(readNativeConnector(s.id)?.status).toBe("reauthorize");
    expect(o.browser).not.toHaveBeenCalled();
  });
  it.each(["lease", "node"])(
    "drains the actual held TLS socket on %s withdrawal",
    async (kind) => {
      const s = await saved();
      const hold = o.hold();
      const rejected = expect(s.read()).rejects.toThrow();
      await hold.arrived;
      if (kind === "lease") o.context.abort();
      else o.lifetime.abort();
      await rejected;
      await hold.closed;
      const count = o.requests.length;
      await expect(s.read()).rejects.toThrow();
      expect(o.requests).toHaveLength(count);
      expect(o.context.egressCalls).toEqual([]);
      expect(o.browser).not.toHaveBeenCalled();
    },
  );
  it("unmounting its actual common action cancels the original TLS stream with no stale result", async () => {
    const s = await saved();
    const page = mount(s.id);
    const hold = o.hold();
    await userEvent.click(await screen.findByRole("button", action));
    await hold.arrived;
    page.unmount();
    await hold.closed;
    expect(page.onFlash).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: provider.region })).toBeNull();
    expect(o.browser).not.toHaveBeenCalled();
  });
  if (isVault)
    it("takes a failed read's notice down once the retry works", async () => {
      const s = await saved();
      const page = mount(s.id);
      const read = () => userEvent.click(screen.getByRole("button", action));
      await screen.findByRole("button", action);
      o.reply({ error: { message: "private" } }, 503);
      await read();
      const text = "Provider did not return the expected response";
      await screen.findByRole("img", { name: text });
      expect(page.onFlash.mock.calls).toEqual([[{ tone: "err", text }]]);
      o.reply(cards);
      await read();
      await screen.findByRole("region", { name: "Showing 1 cards" });
      expect(screen.queryByRole("img", { name: text })).toBeNull();
      const [[raised]] = page.onFlash.mock.calls;
      expect(page.onFlash.mock.lastCall).toEqual([null, raised]);
      await read();
      await screen.findByRole("region", { name: "Showing 1 cards" });
      expect(page.onFlash).toHaveBeenCalledTimes(2);
    });
});
