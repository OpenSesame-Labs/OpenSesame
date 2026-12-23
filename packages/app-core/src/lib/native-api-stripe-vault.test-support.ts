/**
 * A Stripe that is not ours. The emulator decides who may call and what shape
 * a list has; the cards are typed by the SDK generated from Stripe's published
 * spec, so a card Stripe could not send does not compile here.
 */

import { once } from "node:events";
import type { GetPaymentMethodsResponse } from "@distilled.cloud/stripe/stripe";
import { type Hono, createServer, serve } from "@emulators/core";
import { seedFromConfig, stripePlugin } from "@emulators/stripe";
import type { NativeProviderTransport } from "./native-connector-transport.js";

export type StripeCard = GetPaymentMethodsResponse["data"][number];
type Upstream = {
  cards: StripeCard[];
  /** Stands in for the answer once the emulator has accepted the key. */
  fault: (() => Response) | null;
  requests: Request[];
};
export const STRIPE_ORIGIN = "https://api.stripe.com";

let sequence = 0;
/** Every field Stripe requires on a card, filled in; most are private. */
export function stripeCard(
  over: Partial<StripeCard> = {},
  brand = "visa",
): StripeCard {
  sequence += 1;
  return {
    id: `pm_1NO6mA2eZvKYlo2C${String(sequence).padStart(8, "0")}`,
    object: "payment_method",
    type: "card",
    created: 1_687_991_030 + sequence,
    livemode: false,
    customer: null,
    customer_account: null,
    metadata: { order: "private-metadata" },
    billing_details: {
      address: null,
      email: "private-holder@example.test",
      name: "private-holder",
      phone: null,
      tax_id: null,
    },
    card: {
      brand,
      checks: null,
      country: "US",
      display_brand: brand,
      exp_month: 8,
      exp_year: 2031,
      fingerprint: "private-fingerprint",
      funding: "credit",
      generated_from: null,
      last4: "4242",
      networks: { available: [brand], preferred: null },
      regulated_status: "unregulated",
      three_d_secure_usage: { supported: true },
      wallet: null,
    },
    ...over,
  };
}

function page(cards: StripeCard[], query: URLSearchParams) {
  const type = query.get("type");
  // Stripe's own default, so a request that loses `limit` is noticed.
  const limit = Number(query.get("limit") ?? 10);
  const matching = cards.filter((card) => !type || card.type === type);
  return {
    object: "list",
    url: "/v1/payment_methods",
    has_more: matching.length > limit,
    data: matching.slice(0, limit),
  } satisfies GetPaymentMethodsResponse;
}

function answer(app: Hono, state: Upstream) {
  return async (request: Request) => {
    state.requests.push(request.clone());
    const admitted = await app.fetch(request);
    if (!admitted.ok) return admitted;
    if (state.fault) return state.fault();
    if (!state.cards.length) return admitted;
    return Response.json(page(state.cards, new URL(request.url).searchParams));
  };
}

export async function stripeVault(key: string) {
  const { app, store, baseUrl } = createServer(stripePlugin);
  const admit = (...keys: string[]) =>
    seedFromConfig(store, baseUrl, { strict_scopes: true, api_keys: keys });
  admit(key);
  const state: Upstream = { cards: [], fault: null, requests: [] };
  const server = serve({ fetch: answer(app, state), port: 0 });
  await once(server, "listening");
  const address = server.address();
  if (!(address instanceof Object)) throw new Error("Emulator address missing");
  const url = `http://127.0.0.1:${address.port}`;
  const transport: NativeProviderTransport = {
    assertCurrent: () => {},
    fetch: async (input, init) => {
      const target = new URL(String(input));
      if (target.origin !== STRIPE_ORIGIN)
        throw new Error("Unexpected provider origin");
      return fetch(`${url}${target.pathname}${target.search}`, {
        method: init?.method ?? "GET",
        headers: init?.headers ?? {},
        signal: init?.signal ?? null,
        redirect: init?.redirect ?? "follow",
      });
    },
  };
  return {
    state,
    url,
    transport,
    admit,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
