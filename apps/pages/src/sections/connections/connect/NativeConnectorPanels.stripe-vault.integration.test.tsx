/** @vitest-environment jsdom */
import {
  DEVICE_CONNECTOR_KEYS,
  readDeviceRows,
} from "@opensesame/app-core/lib/device-connector-records.js";
import { deviceConnection } from "@opensesame/app-core/lib/device-connectors.js";
import { getBundledProviders } from "@opensesame/app-core/lib/embedded-catalog.js";
import {
  kvFlush,
  kvForgetAll,
  kvHydrate,
} from "@opensesame/app-core/lib/kv.js";
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import {
  hasConnectRoute,
  mergeVercelCatalog,
} from "@opensesame/app-core/lib/vercel-connect-catalog.js";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectorSettingsPage } from "../SettingsPage.js";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { stripeKey, stripeOracle } from "./native-stripe.test-support.js";

const card = {
  object: "payment_method",
  id: "pm_first",
  type: "card",
  livemode: false,
  card: { brand: "visa" },
};
const cards = {
  object: "list",
  url: "/v1/payment_methods",
  has_more: false,
  data: [card],
};
const draft = {
  providerId: "stripe-vault",
  displayName: "Read-only cards",
  parameters: {},
  credentials: { api_key: stripeKey },
};
declareConnectionsTutorial();

const VERIFY = "/v1/payment_methods?type=card&limit=1";
const LIST = "/v1/payment_methods?type=card&limit=20";
const fixtures: Awaited<ReturnType<typeof stripeOracle>>[] = [];
afterEach(async () => {
  cleanup();
  for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
});
async function oracle() {
  const o = await stripeOracle([VERIFY, LIST]);
  fixtures.push(o);
  o.reply(cards);
  return o;
}
function mount(id?: string) {
  const onFlash = vi.fn();
  const provider = mergeVercelCatalog(getBundledProviders()).find(
    (row) => row.id === "stripe-vault",
  );
  if (!provider)
    throw new Error("Missing actual bundled Stripe Vault provider");
  expect(hasConnectRoute(provider.id)).toBe(true);
  return {
    ...render(
      <MemoryRouter initialEntries={["/settings/connections/stripe-vault"]}>
        <ConnectorSettingsPage
          provider={provider}
          providerId={provider.id}
          connection={id ? deviceConnection(id) : null}
          connections={[]}
          loading={false}
          online
          canConfigure
          configureHint=""
          flash={null}
          rememberOffer={null}
          onFlash={onFlash}
          onRememberOffer={() => {}}
          onChanged={() => {}}
        />
      </MemoryRouter>,
    ),
    onFlash,
  };
}
async function saved() {
  const view = await configureNativeApiConnector(draft);
  const driver = nativeConnectorDriver("api-key", "stripe-vault");
  return {
    view,
    driver,
    read: () => driver.invoke(view.connectionId, "provider.cards.read", {}),
  };
}
it("configures the common Stripe Vault form, seals/reloads its key and reads only bounded card summaries over TLS", async () => {
  const o = await oracle();
  mount();
  expect(screen.getAllByRole("heading", { name: "2 Connect" })).toHaveLength(1);
  expect(screen.queryByRole("img", { name: "Not available here" })).toBeNull();
  expect(screen.queryByText(/unavailable under the product/)).toBeNull();
  expect(screen.queryByText("Managed MCP")).toBeNull();
  expect(screen.getByText(/Read on PaymentMethods/)).toBeTruthy();
  await userEvent.type(
    screen.getByLabelText("Stripe Vault API key"),
    stripeKey,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Verify and connect Stripe Vault" }),
  );
  await screen.findByRole("button", { name: "List cards" });
  expect(screen.getByLabelText("Stripe Vault API key")).toHaveProperty(
    "value",
    "",
  );
  o.reply({
    ...cards,
    has_more: true,
    data: [
      {
        ...card,
        card: {
          brand: "visa",
          last4: "private-last4-sentinel",
          fingerprint: "private-fingerprint-sentinel",
        },
        billing_details: { email: "private-holder@example.test" },
        metadata: { private: "private-metadata-sentinel" },
      },
    ],
  });
  await userEvent.click(screen.getByRole("button", { name: "List cards" }));
  const region = await screen.findByRole("region", {
    name: "Showing 1 cards from first page; more available",
  });
  expect(
    within(region)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["pm_first — visa, not saved (sandbox)"]);
  for (const secret of [
    stripeKey,
    "private-last4-sentinel",
    "private-fingerprint-sentinel",
    "private-holder@example.test",
    "private-metadata-sentinel",
  ])
    expect(region.textContent).not.toContain(secret);
  expect([...o.storage.files.values()].join()).not.toContain(stripeKey);
  expect(JSON.stringify(readDeviceRows())).not.toContain(stripeKey);
  await kvFlush();
  kvForgetAll();
  await kvHydrate([...DEVICE_CONNECTOR_KEYS]);
  const row = readDeviceRows().find(
    (entry) => entry.providerId === "stripe-vault",
  );
  if (!row) throw new Error("Missing sealed Stripe Vault connection");
  const driver = nativeConnectorDriver("api-key", "stripe-vault");
  await driver.verify(row.connectionId);
  expect(
    await driver.invoke(row.connectionId, "provider.cards.read", {}),
  ).toMatchObject({ items: [{ id: "pm_first" }] });
  expect(
    o.requests.every(
      (request) =>
        request.authorized &&
        request.emptyBody &&
        (request.path === VERIFY || request.path === LIST),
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
      readDeviceRows().some((row) => row.providerId === "stripe-vault"),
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
    {
      authorized: false,
      emptyBody: true,
      path: VERIFY,
    },
  ]);
  expect(
    readDeviceRows().some((row) => row.providerId === "stripe-vault"),
  ).toBe(false);
});
it.each([
  { ...cards, object: "account" },
  { ...cards, url: "https://other.test/next" },
  { ...cards, has_more: "false" },
  { ...cards, data: null },
  { ...cards, data: [{ ...card, object: "cardholder" }] },
  { ...cards, data: [{ ...card, id: "" }] },
  { ...cards, data: [{ ...card, id: stripeKey }] },
  { ...cards, data: [{ ...card, livemode: "false" }] },
  { ...cards, data: [{ ...card, card: { brand: "visa\n" } }] },
  { ...cards, data: [{ ...card, type: "link" }] },
  { ...cards, data: [card, card] },
  {
    ...cards,
    data: Array.from({ length: 21 }, (_, i) => ({
      ...card,
      id: `pm_card${i}`,
    })),
  },
  { ...cards, error: { message: stripeKey } },
])(
  "never calls malformed HTTP200 Stripe Vault inventory verified %#",
  async (invalid) => {
    const o = await oracle();
    o.reply(invalid);
    await expect(configureNativeApiConnector(draft)).rejects.toMatchObject({
      code: "response",
      message: "Provider did not return the expected response",
    });
    expect(
      readDeviceRows().some((row) => row.providerId === "stripe-vault"),
    ).toBe(false);
  },
);
it("accepts an empty real first page and additive brand codes without authorizing spending", async () => {
  const o = await oracle();
  o.reply({ ...cards, data: [] });
  const s = await saved();
  expect(await s.read()).toEqual({
    label: "Showing 0 cards",
    items: [],
  });
  o.reply({
    ...cards,
    data: [{ ...card, livemode: true, card: { brand: "new_brand" } }],
  });
  expect(await s.read()).toEqual({
    label: "Showing 1 cards",
    items: [
      { id: "pm_first", label: "pm_first — new_brand, not saved (live)" },
    ],
  });
});
it("rejects a retained resource field reflecting the sealed credential before any result can render", async () => {
  const o = await oracle();
  const s = await saved();
  o.reply({ ...cards, data: [{ ...card, card: { brand: stripeKey } }] });
  await expect(s.read()).rejects.toThrow();
  expect(o.browser).not.toHaveBeenCalled();
});
it("rejects arbitrary fields, card creation/retrieval and cross-provider balance operations before network", async () => {
  const o = await oracle();
  const s = await saved();
  const count = o.requests.length;
  for (const operation of [
    "provider.cards.create",
    "provider.card.read",
    "provider.balance.read",
  ])
    await expect(
      s.driver.invoke(s.view.connectionId, operation, {}),
    ).rejects.toThrow();
  for (const [field, value] of Object.entries({
    url: "https://other.test",
    expand: "number",
    stripe_account: "acct_other",
    customer: "cus_other",
  }))
    await expect(
      s.driver.invoke(s.view.connectionId, "provider.cards.read", {
        [field]: value,
      }),
    ).rejects.toThrow();
  expect(o.requests).toHaveLength(count);
  expect(o.context.egressCalls).toEqual([]);
  expect(o.browser).not.toHaveBeenCalled();
});
it("invalidates retained proof after real auth loss and never falls back to browser fetch", async () => {
  const o = await oracle();
  const s = await saved();
  o.reply({ error: { message: stripeKey } }, 401);
  await expect(s.read()).rejects.toMatchObject({ code: "authorization" });
  expect(readNativeConnector(s.view.connectionId)?.status).toBe("reauthorize");
  expect(o.browser).not.toHaveBeenCalled();
});
it.each(["lease", "node"])(
  "drains the actual held TLS socket on %s withdrawal",
  async (kind) => {
    const o = await oracle();
    const s = await saved();
    const hold = o.hold();
    const pending = s.read();
    const rejected = expect(pending).rejects.toThrow();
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
  const o = await oracle();
  const s = await saved();
  const page = mount(s.view.connectionId);
  const hold = o.hold();
  await userEvent.click(
    await screen.findByRole("button", { name: "List cards" }),
  );
  await hold.arrived;
  page.unmount();
  await hold.closed;
  expect(page.onFlash).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("region", { name: /^Showing \d+ cards/ }),
  ).toBeNull();
  expect(o.browser).not.toHaveBeenCalled();
});
it("takes a failed read's notice down once the retry works", async () => {
  const o = await oracle();
  const s = await saved();
  const page = mount(s.view.connectionId);
  const read = () =>
    userEvent.click(screen.getByRole("button", { name: "List cards" }));
  await screen.findByRole("button", { name: "List cards" });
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
