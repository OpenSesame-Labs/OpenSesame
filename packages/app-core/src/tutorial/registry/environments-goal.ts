import type { GuideGoalDescriptor } from "./goal-types.js";

/**
 * Environments in the vault (ADR 0194 as revised): an Environment item type,
 * not a key in the vault's strip. Offered only once the capability is approved,
 * because the item kind is not created before.
 */
export const ENVIRONMENTS_GOAL = {
  id: "vault.environments",
  title: "Create an Environment item",
  routes: [],
  capabilities: ["vault.environments"],
  guide: [
    "guide/1",
    'goal "vault.environments"',
    'say "An Environment item stores a varlock-compatible .env.schema and links its keys to vault items. Secret values remain in those items."',
    'wait state "vault.unlocked" is=true timeout=60000',
    'navigate "/vault"',
    'wait route "/vault" timeout=15000',
    'say "Press New item, choose Environment, name it, type the environment name, paste the schema, and add one KEY=vault/item/path alias for each key whose item name differs from the variable."',
    'success "Save the item, then copy or download its generated schema."',
    "end",
  ].join("\n"),
} satisfies GuideGoalDescriptor;

/**
 * Scan to fill: a new driving licence filled from the barcode on the back,
 * a passport or ID card from its machine-readable lines, and a payment card
 * or bank account from its printed numbers.
 * Offered only once `vault.scan-fill` is approved, since the key is its own.
 */
export const SCAN_FILL_GOAL = {
  id: "vault.scan-fill",
  title: "Fill a new item from a photo",
  routes: [],
  capabilities: ["vault.scan-fill"],
  guide: [
    "guide/1",
    'goal "vault.scan-fill"',
    'say "Scan to fill reads a driving licence barcode, the lines of letters and <<< on a passport or ID card, or the numbers on a payment card or bank statement, on this device. The picture is not uploaded or stored."',
    'wait state "vault.unlocked" is=true timeout=60000',
    'navigate "/vault"',
    'wait route "/vault" timeout=15000',
    'say "Press New item and choose Driving licence, Passport, Identity document, Card or Bank account. Then press the scan key beside the fields and take or pick a photo of the document."',
    'success "Check the filled fields, correct anything the card got wrong, then save."',
    "end",
  ].join("\n"),
} satisfies GuideGoalDescriptor;
