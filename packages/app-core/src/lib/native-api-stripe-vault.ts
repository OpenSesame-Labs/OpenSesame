/** Fixed first-page Stripe Vault inventory; card and billing details never enter its result. */
import type { BoundaryValue } from "@opensesame/os-domain";
import { z } from "zod";
import { NativeApiError } from "./native-api-http.js";
import type { NativeApiReadResult } from "./native-api-verify.js";
import { zodJitless } from "./zod-jitless.js";

zodJitless();
const owner = z.string().min(1).max(256).nullish();
const cards = z.object({
  object: z.literal("list"),
  url: z.literal("/v1/payment_methods"),
  has_more: z.boolean(),
  data: z
    .array(
      z.object({
        object: z.literal("payment_method"),
        // Older cards keep a card_ or src_ ID and Stripe promises no prefix, so
        // an unfamiliar one must not cost the whole list.
        id: z.string().regex(/^[A-Za-z0-9_]{1,255}$/),
        type: z.literal("card"),
        livemode: z.boolean(),
        // Stripe sets neither on a card that was used but never saved.
        customer: owner,
        customer_account: owner,
        card: z.object({ brand: z.string().regex(/^[a-z0-9_]{1,64}$/) }),
      }),
    )
    .max(20),
  error: z.never().optional(),
  errors: z.never().optional(),
});

export function parseNativeStripeVaultCards(body: BoundaryValue) {
  const parsed = cards.safeParse(body);
  if (!parsed.success) throw new NativeApiError("response");
  if (
    new Set(parsed.data.data.map((card) => card.id)).size !==
    parsed.data.data.length
  )
    throw new NativeApiError("response");
  return parsed.data;
}

export function projectNativeStripeVaultCards(
  body: BoundaryValue,
): NativeApiReadResult {
  const value = parseNativeStripeVaultCards(body);
  return {
    label: `Showing ${value.data.length} cards${value.has_more ? " from first page; more available" : ""}`,
    items: value.data.map((card) => ({
      id: card.id,
      label: `${card.id} — ${card.card.brand}, ${card.customer || card.customer_account ? "saved" : "not saved"} (${card.livemode ? "live" : "sandbox"})`,
    })),
  };
}
