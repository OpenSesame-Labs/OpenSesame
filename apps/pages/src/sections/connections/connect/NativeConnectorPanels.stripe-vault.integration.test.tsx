/** @vitest-environment jsdom */
import { configureNativeApiConnector } from "@opensesame/app-core/lib/native-api-connectors.js";
import { nativeConnectorDriver } from "@opensesame/app-core/lib/native-connector-drivers.js";
import { readNativeConnector } from "@opensesame/app-core/lib/native-connector-store.js";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { declareConnectionsTutorial } from "../tutorial.test-support.js";
import { connectorMount } from "./connector-mount.test-support.js";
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
const mount = connectorMount("stripe-vault");
async function saved() {
  const view = await configureNativeApiConnector(draft);
  const driver = nativeConnectorDriver("api-key", "stripe-vault");
  return {
    view,
    driver,
    read: () => driver.invoke(view.connectionId, "provider.cards.read", {}),
  };
}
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
