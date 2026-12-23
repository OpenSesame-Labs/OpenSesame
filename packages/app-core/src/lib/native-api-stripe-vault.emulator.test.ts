/** Stripe Vault against an emulated Stripe, checked by Stripe's own contract. */
import * as Stripe from "@distilled.cloud/stripe";
import { GetPaymentMethods } from "@distilled.cloud/stripe/stripe";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { readDeviceRows } from "./device-connector-records.js";
import {
  installNativeApiTests,
  syntheticNativeSecret,
} from "./native-api.test-support.js";
import {
  configureNativeApiConnector,
  verifyNativeApiConnector,
} from "./native-api-connectors.js";
import { invokeNativeApiResource } from "./native-api-resources.js";
import { projectNativeStripeVaultCards } from "./native-api-stripe-vault.js";
import {
  type StripeCard,
  stripeCard,
  stripeVault,
} from "./native-api-stripe-vault.test-support.js";
import { readNativeConnector } from "./native-connector-store.js";

installNativeApiTests();
const key = `rk_test_${syntheticNativeSecret(40)}`;
const open: Awaited<ReturnType<typeof stripeVault>>[] = [];
afterEach(async () => {
  for (const vault of open.splice(0)) await vault.close();
});
async function emulated(...cards: StripeCard[]) {
  const vault = await stripeVault(key);
  open.push(vault);
  vault.state.cards.push(...cards);
  const draft = (api_key = key) => ({
    providerId: "stripe-vault",
    displayName: "Card vault",
    parameters: {},
    credentials: { api_key },
  });
  return {
    ...vault,
    draft,
    connect: (api_key?: string) =>
      configureNativeApiConnector(draft(api_key), vault.transport),
    async read(id: string) {
      const result = await invokeNativeApiResource(
        "stripe-vault",
        id,
        "provider.cards.read",
        {},
        vault.transport,
      );
      if (!result) throw new Error("The connector offers no card list");
      return result;
    },
  };
}
/** The same call made by Stripe's typed SDK, the one Alchemy deploys with. */
function sdkCards(url: string, limit = 20) {
  return Effect.runPromise(
    GetPaymentMethods({ type: "card", limit }).pipe(
      Effect.provide(Stripe.ApiVersion.of("2026-09-30.endive")),
      Effect.provide(
        Stripe.credentials({
          apiKey: Redacted.make(key),
          apiBaseUrl: url,
        }),
      ),
      Effect.provide(FetchHttpClient.layer),
    ),
  );
}
function wire(request: Request | undefined) {
  if (!request) throw new Error("No request reached the emulator");
  const url = new URL(request.url);
  return {
    method: request.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    authorization: request.headers.get("authorization"),
    version: request.headers.get("stripe-version"),
  };
}
const saved = () =>
  readDeviceRows().filter((row) => row.providerId === "stripe-vault");

describe("agreement with Stripe's typed SDK", () => {
  it("sends the request the SDK sends", async () => {
    const vault = await emulated(stripeCard());
    const { connectionId } = await vault.connect();
    await vault.read(connectionId);
    await sdkCards(vault.url, 1);
    await sdkCards(vault.url, 20);
    const [connect, read, one, twenty] = vault.state.requests;
    expect(wire(connect)).toEqual(wire(one));
    expect(wire(read)).toEqual(wire(twenty));
    expect(wire(read).authorization).toBe(`Bearer ${key}`);
  });

  it("reads every card the SDK reads, across brands, wallets and owners", async () => {
    const brands =
      "amex cartes_bancaires diners discover eftpos_au jcb link mastercard unionpay visa unknown".split(
        " ",
      );
    const base = stripeCard();
    if (!base.card) throw new Error("Card details missing");
    const vault = await emulated(
      ...brands.map((brand) => stripeCard({}, brand)),
      stripeCard({ customer: "cus_private" }),
      stripeCard({ customer_account: "acct_private", livemode: true }),
      stripeCard({ metadata: null, allow_redisplay: "always" }),
      stripeCard({
        card: {
          ...base.card,
          wallet: { type: "apple_pay", apple_pay: {}, dynamic_last4: "9999" },
        },
      }),
    );
    const { connectionId } = await vault.connect();
    const theirs = await sdkCards(vault.url);
    const ours = await vault.read(connectionId);
    expect(theirs.data).toHaveLength(15);
    expect(ours).toEqual({
      label: "Showing 15 cards",
      items: theirs.data.map((card) => ({
        id: card.id,
        label: `${card.id} — ${card.card?.brand}, ${card.customer === null && card.customer_account === null ? "not saved" : "saved"} (${card.livemode ? "live" : "sandbox"})`,
      })),
    });
    expect(JSON.stringify(ours)).not.toMatch(/private|4242|9999|2031/);
  });
});

describe("a vault that changes", () => {
  it("asks for 20 cards of 25, skips other payment methods and says there are more", async () => {
    const cards = Array.from({ length: 25 }, () => stripeCard());
    const vault = await emulated(
      stripeCard({ type: "us_bank_account" }),
      ...cards,
    );
    const { connectionId } = await vault.connect();
    const result = await vault.read(connectionId);
    expect(result.label).toBe(
      "Showing 20 cards from first page; more available",
    );
    expect(result.items.map((item) => item.id)).toEqual(
      cards.slice(0, 20).map((card) => card.id),
    );
  });

  it("connects to an empty vault, then shows a card saved and later detached", async () => {
    const vault = await emulated();
    const { connectionId } = await vault.connect();
    expect(await vault.read(connectionId)).toEqual({
      label: "Showing 0 cards",
      items: [],
    });
    const card = stripeCard({ customer: "cus_private" });
    vault.state.cards.push(card);
    expect((await vault.read(connectionId)).items[0]?.label).toBe(
      `${card.id} — visa, saved (sandbox)`,
    );
    card.customer = null;
    expect((await vault.read(connectionId)).items[0]?.label).toBe(
      `${card.id} — visa, not saved (sandbox)`,
    );
  });

  // Stripe documents an ID as a unique string and promises no prefix.
  it("does not lose the whole list to one ID of an unfamiliar kind", async () => {
    const vault = await emulated(
      stripeCard(),
      stripeCard({ id: "card_1NO6mA2eZvKYlo2C" }),
      stripeCard({ id: "src_1NO6mA2eZvKYlo2C" }),
      stripeCard({ id: "pmx_test_1NO6mA2eZvKYlo2C" }),
    );
    const { connectionId } = await vault.connect();
    expect((await vault.read(connectionId)).items).toHaveLength(4);
  });
});

describe("keys", () => {
  it.each([
    ["a key Stripe never issued", `rk_test_${syntheticNativeSecret(40)}`],
    ["a key cut short", key.slice(0, -1)],
  ])("refuses %s and saves nothing", async (_name, wrong) => {
    const vault = await emulated(stripeCard());
    await expect(vault.connect(wrong)).rejects.toMatchObject({
      code: "authorization",
    });
    expect(saved()).toEqual([]);
  });

  it("asks for a new key once Stripe revokes the old one, and works with it", async () => {
    const vault = await emulated(stripeCard());
    const { connectionId } = await vault.connect();
    const next = `rk_test_${syntheticNativeSecret(40)}`;
    vault.admit(next);
    await expect(vault.read(connectionId)).rejects.toMatchObject({
      code: "authorization",
    });
    const stale = readNativeConnector(connectionId);
    expect(stale?.status).toBe("reauthorize");
    const calls = vault.state.requests.length;
    await expect(vault.read(connectionId)).rejects.toThrow();
    expect(vault.state.requests).toHaveLength(calls);
    if (!stale) throw new Error("Connection was lost");
    const rolled = await configureNativeApiConnector(
      { ...vault.draft(next), connectionId, revision: stale.revision },
      vault.transport,
    );
    expect(rolled).toMatchObject({ connectionId, status: "connected" });
    expect((await vault.read(connectionId)).items).toHaveLength(1);
    expect(saved()).toHaveLength(1);
  });

  it("keeps the working key when its replacement is refused", async () => {
    const vault = await emulated(stripeCard());
    const { connectionId, revision } = await vault.connect();
    await expect(
      configureNativeApiConnector(
        { ...vault.draft("rk_test_wrong"), connectionId, revision },
        vault.transport,
      ),
    ).rejects.toMatchObject({ code: "authorization" });
    expect((await vault.read(connectionId)).items).toHaveLength(1);
  });
});

describe("Stripe's documented failures", () => {
  const failure = (status: number) => () =>
    Response.json(
      { error: { type: "api_error", message: `private-detail ${key}` } },
      { status, headers: { "request-id": "req_private" } },
    );
  const statuses: [number, string][] = [
    [400, "response"],
    [402, "response"],
    [403, "permission"],
    [404, "response"],
    [409, "response"],
    [424, "response"],
    [429, "rate-limit"],
    [500, "response"],
    [502, "response"],
    [503, "response"],
    [504, "response"],
  ];
  it.each(statuses)(
    "HTTP %i is reported as %s: it saves nothing new, and a saved connection recovers",
    async (status, code) => {
      const vault = await emulated(stripeCard());
      vault.state.fault = failure(status);
      await expect(vault.connect()).rejects.toMatchObject({ code, status });
      expect(saved()).toEqual([]);
      vault.state.fault = null;
      const { connectionId } = await vault.connect();
      vault.state.fault = failure(status);
      const error = await vault.read(connectionId).catch((caught) => caught);
      expect(error).toMatchObject({ code, status });
      expect(String(error)).not.toMatch(/private-detail|rk_test_/);
      await expect(
        verifyNativeApiConnector(connectionId, vault.transport),
      ).rejects.toMatchObject({ code });
      expect(readNativeConnector(connectionId)?.status).toBe("connected");
      vault.state.fault = null;
      expect((await vault.read(connectionId)).items).toHaveLength(1);
    },
  );

  it.each([
    ["an HTML error page", () => new Response("<h1>Bad gateway</h1>")],
    ["an empty body", () => new Response("")],
    ["half a list", () => new Response('{"object":"list","data":[{"id":"pm_')],
    ["an error sent as 200", () => failure(200)()],
    [
      "more than the size limit",
      () =>
        Response.json({
          object: "list",
          url: "/v1/payment_methods",
          has_more: false,
          data: [stripeCard({ metadata: { note: "x".repeat(1024 * 1024) } })],
        }),
    ],
    [
      "a redirect elsewhere",
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://other.test/v1/payment_methods" },
        }),
    ],
    [
      "a connection that drops",
      () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.error(new Error("dropped")),
          }),
        ),
    ],
  ])("never treats %s as a card list", async (_name, fault) => {
    const vault = await emulated(stripeCard());
    vault.state.fault = fault;
    await expect(vault.connect()).rejects.toMatchObject({
      name: "NativeApiError",
    });
    expect(saved()).toEqual([]);
    vault.state.fault = null;
    const { connectionId } = await vault.connect();
    vault.state.fault = fault;
    await expect(vault.read(connectionId)).rejects.toMatchObject({
      name: "NativeApiError",
    });
    vault.state.fault = null;
    expect((await vault.read(connectionId)).items).toHaveLength(1);
  });

  it("connects and lists when every card carries all the metadata Stripe allows", async () => {
    const metadata = Object.fromEntries(
      Array.from({ length: 50 }, (_, n) => [
        `${n}`.padEnd(40, "k"),
        "v".repeat(500),
      ]),
    );
    const vault = await emulated(
      ...Array.from({ length: 25 }, () => stripeCard({ metadata })),
    );
    const { connectionId } = await vault.connect();
    const result = await vault.read(connectionId);
    expect(result.items).toHaveLength(20);
    expect(JSON.stringify(result)).not.toContain("vvv");
  });

  it("never shows a response that echoes the key", async () => {
    const vault = await emulated(stripeCard());
    const { connectionId } = await vault.connect();
    vault.state.cards.push(stripeCard({ id: key }));
    await expect(vault.read(connectionId)).rejects.toMatchObject({
      code: "response",
    });
  });
});

it("shows only ID, brand, saved and mode for any card Stripe could send", () => {
  const private_ = fc.string({ minLength: 6 }).map((text) => `§${text}`);
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          brand: fc.stringMatching(/^[a-z0-9_]{1,30}$/),
          customer: fc.option(private_),
          customer_account: fc.option(private_),
          livemode: fc.boolean(),
          last4: private_,
          name: private_,
        }),
        { maxLength: 20 },
      ),
      fc.boolean(),
      (rows, has_more) => {
        const data = rows.map(({ brand, last4, name, ...row }) => {
          const card = stripeCard(row, brand);
          if (card.card) card.card.last4 = last4;
          card.billing_details.name = name;
          return card;
        });
        const result = projectNativeStripeVaultCards(
          JSON.parse(
            JSON.stringify({
              object: "list",
              url: "/v1/payment_methods",
              has_more,
              data,
            }),
          ),
        );
        expect(result.items).toEqual(
          rows.map((row, index) => ({
            id: data[index]?.id,
            label: `${data[index]?.id} — ${row.brand}, ${row.customer || row.customer_account ? "saved" : "not saved"} (${row.livemode ? "live" : "sandbox"})`,
          })),
        );
        expect(JSON.stringify(result)).not.toContain("§");
      },
    ),
  );
});
