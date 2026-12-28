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
  object: "issuing.card",
  id: "ic_first",
  status: "active",
  type: "virtual",
  currency: "usd",
};
const cards = {
  object: "list",
  url: "/v1/issuing/cards",
  has_more: false,
  data: [card],
};
const draft = {
  providerId: "stripe-issuing",
  displayName: "Read-only Issuing inventory",
  parameters: {},
  credentials: { api_key: stripeKey },
};
declareConnectionsTutorial();

const fixtures: Awaited<ReturnType<typeof stripeOracle>>[] = [];
afterEach(async () => {
  cleanup();
  for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
});
async function oracle() {
  const o = await stripeOracle("/v1/issuing/cards?limit=20");
  fixtures.push(o);
  o.reply(cards);
  return o;
}
const mount = connectorMount("stripe-issuing");
async function saved() {
  const view = await configureNativeApiConnector(draft);
  const driver = nativeConnectorDriver("api-key", "stripe-issuing");
  return {
    view,
    driver,
    read: () =>
      driver.invoke(view.connectionId, "provider.issuing-cards.read", {}),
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
    await screen.findByRole("button", { name: "List Issuing cards" }),
  );
  await hold.arrived;
  page.unmount();
  await hold.closed;
  expect(page.onFlash).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: /Issuing cards/ })).toBeNull();
  expect(o.browser).not.toHaveBeenCalled();
});
