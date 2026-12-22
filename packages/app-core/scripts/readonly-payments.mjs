/** Only closed provider-specific read contracts can admit a payment connector. */
import { agentcardReadContract } from "./readonly-agentcard.mjs";
import { lithicReadContract } from "./readonly-lithic.mjs";
import { marqetaReadContract } from "./readonly-marqeta.mjs";
import { privacyReadContract } from "./readonly-privacy.mjs";
import { razorpayReadContract } from "./readonly-razorpay.mjs";

export const READONLY_PAYMENT_IDS = new Set([
  "agentcard",
  "stripe",
  "stripe-issuing",
  "stripe-vault",
  "razorpay",
  "lithic",
  "privacy",
  "marqeta",
]);

const STRIPE_READ_URLS = new Map([
  ["stripe", "https://api.stripe.com/v1/balance"],
  ["stripe-issuing", "https://api.stripe.com/v1/issuing/cards?limit=20"],
  [
    "stripe-vault",
    "https://api.stripe.com/v1/payment_methods?type=card&limit=20",
  ],
]);

function stripeReadContract(id, apiKey) {
  const url = STRIPE_READ_URLS.get(id);
  return (
    url !== undefined &&
    apiKey?.verify?.method === "GET" &&
    apiKey.verify.url === url &&
    (id === "stripe" ||
      apiKey.verify.headers?.["Stripe-Version"] === "2026-09-30.endive") &&
    apiKey.auth?.kind === "header" &&
    apiKey.auth.header === "Authorization" &&
    apiKey.auth.scheme === "Bearer"
  );
}

export function readonlyPaymentContract(id, apiKey) {
  return (
    (id === "agentcard" && agentcardReadContract(apiKey)) ||
    stripeReadContract(id, apiKey) ||
    (id === "razorpay" && razorpayReadContract(apiKey)) ||
    (id === "lithic" && lithicReadContract(apiKey)) ||
    (id === "privacy" && privacyReadContract(apiKey)) ||
    (id === "marqeta" && marqetaReadContract(apiKey))
  );
}
