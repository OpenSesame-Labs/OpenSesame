/** Provider-specific inventory validation runs before any verification proof is saved. */
import type { BoundaryValue } from "@opensesame/os-domain";
import { parseNativeAgentcardOrganization } from "./native-api-agentcard.js";
import { parseNativeLithicCards } from "./native-api-lithic.js";
import { parseNativeMarqetaUsers } from "./native-api-marqeta.js";
import { projectLinqMessagingLines } from "./native-api-messaging-inventories.js";
import { parseNativePrivacyCards } from "./native-api-privacy.js";
import { parseNativeRazorpayPayments } from "./native-api-razorpay.js";
import { parseNativeStripeBalance } from "./native-api-stripe.js";
import { parseNativeStripeIssuingCards } from "./native-api-stripe-issuing.js";
import { parseNativeStripeVaultCards } from "./native-api-stripe-vault.js";

export function validateNativeApiInventory(
  providerId: string,
  body: BoundaryValue,
): void {
  if (providerId === "linq") projectLinqMessagingLines(body);
  if (providerId === "agentcard") parseNativeAgentcardOrganization(body);
  if (providerId === "marqeta") parseNativeMarqetaUsers(body);
  if (providerId === "privacy") parseNativePrivacyCards(body);
  if (providerId === "lithic") parseNativeLithicCards(body);
  if (providerId === "razorpay") parseNativeRazorpayPayments(body);
  if (providerId === "stripe") parseNativeStripeBalance(body);
  if (providerId === "stripe-issuing") parseNativeStripeIssuingCards(body);
  if (providerId === "stripe-vault") parseNativeStripeVaultCards(body);
}
