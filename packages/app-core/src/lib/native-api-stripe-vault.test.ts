import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { renderPlanJson } from "../../scripts/emit-connect-presets.mjs";
import { catalogProvider } from "./connector-catalog.js";
import { nativeApiResourceActions } from "./native-api-resources.js";
import {
  parseNativeStripeVaultCards,
  projectNativeStripeVaultCards,
} from "./native-api-stripe-vault.js";
import { stripeCard } from "./native-api-stripe-vault.test-support.js";

const card = {
  object: "payment_method",
  id: "pm_first",
  type: "card",
  livemode: true,
  card: { brand: "visa" },
};
const cards = {
  object: "list",
  url: "/v1/payment_methods",
  has_more: false,
  data: [card],
};
const verify = {
  method: "GET",
  url: "https://api.stripe.com/v1/payment_methods?type=card&limit=1",
  headers: { "Stripe-Version": "2026-09-30.endive" },
};
type Read = { method: string; url: string; headers: Record<string, string> };
function plan(read: Read | null) {
  return renderPlanJson(
    { services: [] },
    {
      oauth: [],
      api_key: [
        {
          service: "stripe-vault",
          header: "Authorization",
          scheme: "Bearer",
          verify: read,
        },
      ],
    },
    {
      providers: [
        { id: "stripe-vault", category: "wallet", auth: { kind: "api_key" } },
      ],
    },
  )
    .map((row) => JSON.parse(row))
    .find((row) => row.id === "stripe-vault");
}

describe("Stripe Vault read-only contract", () => {
  it("is a wallet row reaching only PaymentMethods", () => {
    const row = catalogProvider("stripe-vault");
    expect(row?.category).toBe("wallet");
    expect(row?.egress).toMatchObject({
      authorities: ["api.stripe.com"],
      pathPrefixes: ["/v1/payment_methods"],
    });
  });

  it("offers one action, and it reads", () => {
    expect(nativeApiResourceActions("stripe-vault", "api-key")).toEqual([
      { id: "provider.cards.read", label: "List cards" },
    ]);
  });

  it("admits only the exact compiled read", () => {
    expect(plan(verify).refused).toBe(false);
    for (const read of [
      null,
      { ...verify, method: "POST" },
      { ...verify, headers: {} },
      { ...verify, url: `${verify.url}&expand[]=data.card` },
      { ...verify, url: "https://api.stripe.com/v1/forwarding/requests" },
      {
        ...verify,
        url: "https://api.stripe.com/v1/shared_payment/issued_tokens",
      },
    ])
      expect(plan(read)).toMatchObject({ refused: true, methods: [] });
  });

  it("projects ID, brand, whether it is saved and mode, and drops every other card and billing field", () => {
    const result = projectNativeStripeVaultCards({
      ...cards,
      has_more: true,
      data: [
        {
          ...card,
          customer: "cus_private",
          billing_details: { email: "private-holder@example.test" },
          metadata: { note: "private-metadata" },
          card: {
            brand: "visa",
            last4: "4242",
            exp_month: 8,
            exp_year: 2031,
            fingerprint: "private-fingerprint",
          },
        },
        {
          ...card,
          id: "card_legacy",
          livemode: false,
          customer: null,
          customer_account: "acct_private",
        },
        { ...card, id: "pm_guest", customer: null },
      ],
    });
    expect(result).toEqual({
      label: "Showing 3 cards from first page; more available",
      items: [
        { id: "pm_first", label: "pm_first — visa, saved (live)" },
        { id: "card_legacy", label: "card_legacy — visa, saved (sandbox)" },
        { id: "pm_guest", label: "pm_guest — visa, not saved (live)" },
      ],
    });
  });

  it("reads an empty vault", () => {
    expect(projectNativeStripeVaultCards({ ...cards, data: [] })).toEqual({
      label: "Showing 0 cards",
      items: [],
    });
  });

  it.each([
    { ...cards, object: "account" },
    { ...cards, url: "/v1/issuing/cards" },
    { ...cards, has_more: "false" },
    { ...cards, data: null },
    { ...cards, data: [card, card] },
    { ...cards, data: [{ ...card, id: "" }] },
    { ...cards, data: [{ ...card, id: "pm_first\nlabel" }] },
    { ...cards, data: [{ ...card, id: `pm_${"x".repeat(253)}` }] },
    { ...cards, data: [{ ...card, object: "issuing.card" }] },
    { ...cards, data: [{ ...card, type: "link" }] },
    { ...cards, data: [{ ...card, card: { brand: "visa\n" } }] },
    { ...cards, data: [{ ...card, card: null }] },
    { ...cards, data: [{ ...card, customer: 7 }] },
    {
      ...cards,
      data: Array.from({ length: 21 }, (_, i) => ({ ...card, id: `pm_${i}` })),
    },
    { ...cards, error: { message: "denied" } },
  ])("refuses a response that is not the documented list %#", (body) => {
    expect(() => parseNativeStripeVaultCards(body)).toThrow(
      "expected response",
    );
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
